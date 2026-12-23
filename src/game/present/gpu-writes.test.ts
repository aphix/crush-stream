import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { uniform, uniformArray } from "three/tsl";
import { NodeMaterial } from "three/webgpu";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { uploadRange } from "../vehicle/buffer-store.ts";
import { markSkinDynamic } from "../deform/fast-normals.ts";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { sendAttributesOnChange, sendUniformsOnChange } from "./gpu-writes.ts";

stubBrowser();

const SKIN = "skin";
/** What three labels a draw's own group of single uniforms with, and a uniform array's own buffer. */
const OBJECT_GROUP = "_object_";
const TABLE = "UniformBuffer_";

const asText = (floats: Float32Array<ArrayBuffer>): string => Buffer.from(new Uint8Array(floats.buffer)).toString("base64");

/** A car body whose skin a crash rewrites, drawn twice by WebGPU: once made, once as it moves. */
async function drivenBody() {
  const { renderer, gpu } = await standInRenderer();
  sendAttributesOnChange(renderer);
  const skin = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3);
  skin.name = SKIN;
  const geometry = new THREE.BufferGeometry().setAttribute("position", skin).setAttribute("normal", new THREE.BufferAttribute(new Float32Array(12).fill(1), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const body = new THREE.Mesh(markSkinDynamic(geometry), new THREE.MeshBasicMaterial());
  body.frustumCulled = false;
  const scene = new THREE.Scene().add(body);
  const camera = new THREE.PerspectiveCamera();
  const drive = (): void => {
    body.position.x += 1;
    drawNextFrame(renderer, scene, camera);
  };
  drive();
  drive();
  gpu.forget();
  return { gpu, skin, drive };
}

describe("given a car body drawn by WebGPU whose skin is marked as one a crash rewrites", () => {
  it("when it drives on undented for three frames, then its new place is sent each frame and its skin never again", async () => {
    const { gpu, drive } = await drivenBody();
    for (let frame = 0; frame < 3; frame++) drive();
    expect(gpu.drawn.length, "frames drawn").toBe(3);
    expect(gpu.sent(OBJECT_GROUP).length, "sends of the body's place").toBeGreaterThanOrEqual(3);
    expect(gpu.sent(SKIN), "sends of its skin").toHaveLength(0);
  });

  it("when one corner is dented and the body then drives on, then that corner alone is sent, once, and the body is drawn with it", async () => {
    const { gpu, skin, drive } = await drivenBody();
    skin.setXYZ(1, 0.5, 0.25, -0.125);
    uploadRange(skin, 3, 3);
    drive();
    drive();
    expect(firstMismatch(gpu.sent(SKIN), [3 * Float32Array.BYTES_PER_ELEMENT]), "bytes sent of the skin, a send each").toBeUndefined();
    const dented = asText(Float32Array.from(skin.array));
    expect(gpu.drawn.filter((held) => held.split("|").includes(dented)).length, "frames drawn with the dent").toBe(2);
  });
});

/** Two cars whose paints read one table of spatter colours, drawn once by WebGPU. */
async function spatteredCars() {
  const { renderer, gpu } = await standInRenderer();
  sendUniformsOnChange(renderer);
  const colours = [new THREE.Vector4(0.25, 0.5, 0.75, 1), new THREE.Vector4(1, 0, 0, 1)];
  const paint = new NodeMaterial();
  paint.colorNode = uniformArray<"vec4">(colours, "vec4").element(1);
  const cars = [0, 1].map(() => new THREE.Mesh(new THREE.PlaneGeometry(), paint));
  const scene = new THREE.Scene();
  for (const car of cars) {
    car.frustumCulled = false;
    scene.add(car);
  }
  const camera = new THREE.PerspectiveCamera();
  const draw = (): void => drawNextFrame(renderer, scene, camera);
  /** The draws since the last `forget` whose shader read the colours as they stand. */
  const drawnAsTheyStand = (): number => {
    const table = asText(Float32Array.from(colours.flatMap((colour) => colour.toArray())));
    return gpu.drawn.filter((held) => held.split("|").includes(table)).length;
  };
  draw();
  return { gpu, colours, cars, draw, drawnAsTheyStand };
}

describe("given two cars drawn by WebGPU whose paints read one table of colours", () => {
  it("when three more frames are drawn and no colour changes, then the table is not sent again and every draw reads it", async () => {
    const { gpu, draw, drawnAsTheyStand } = await spatteredCars();
    expect(gpu.sent(TABLE).length, "sends of the table in the first frame, one a car").toBe(2);
    gpu.forget();
    for (let frame = 0; frame < 3; frame++) draw();
    expect(gpu.sent(TABLE), "sends of the unchanged table").toHaveLength(0);
    expect(drawnAsTheyStand(), "draws that read the table: two cars, three frames").toBe(6);
  });

  it("when a colour changes while one car is hidden, then the shown car reads it in that frame and the other when it is shown again", async () => {
    const { gpu, colours, cars, draw, drawnAsTheyStand } = await spatteredCars();
    gpu.forget();
    cars[1]!.visible = false;
    colours[1]!.set(0, 1, 0, 1);
    draw();
    draw();
    expect(gpu.sent(TABLE).length, "sends to the shown car, over two frames").toBe(1);
    expect(drawnAsTheyStand(), "draws of the shown car in the new colour").toBe(2);
    gpu.forget();
    cars[1]!.visible = true;
    draw();
    expect(gpu.sent(TABLE).length, "sends to the car that is back").toBe(1);
    expect(drawnAsTheyStand(), "both cars in the new colour").toBe(2);
  });
});

describe("given a mesh drawn by WebGPU whose paint multiplies three uniforms", () => {
  it("when it moves and the first and the last of them change, then one write carries it all and the draw reads the new two and the old one between", async () => {
    const { renderer, gpu } = await standInRenderer();
    sendUniformsOnChange(renderer);
    const [first, middle, last] = [0.3125, 0.4375, 0.5625].map((value) => uniform(new THREE.Vector4().setScalar(value)));
    const paint = new NodeMaterial();
    paint.colorNode = first!.mul(middle!).mul(last!);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), paint);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene().add(mesh);
    const camera = new THREE.PerspectiveCamera();
    drawNextFrame(renderer, scene, camera);
    gpu.forget();
    mesh.position.x = 0.8125;
    first!.value.setScalar(0.6875);
    last!.value.setScalar(0.9375);
    drawNextFrame(renderer, scene, camera);
    expect(gpu.sent(OBJECT_GROUP).length, "writes of the draw's own uniforms").toBe(1);
    const read = gpu.drawn.flatMap((held) => held.split("|")).flatMap((bytes) => Array.from(new Float32Array(Uint8Array.from(Buffer.from(bytes, "base64")).buffer)));
    for (const value of [0.8125, 0.6875, 0.4375, 0.9375]) expect(read.includes(value), `the draw reads ${value}`).toBe(true);
    for (const value of [0.3125, 0.5625]) expect(read.includes(value), `the draw still reads ${value}`).toBe(false);
  });
});
