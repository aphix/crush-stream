import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { CubeRenderTarget, type WebGPURenderer } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { EYE_HEIGHT, STREET_NODE } from "../vehicle/street-node.ts";
import { drawNextFrame, type GpuStandIn, standInRenderer } from "./gpu-device.test-util.ts";
import { LookChains } from "./look-chains.ts";
import { StreetMirror } from "./street-mirror.ts";

stubBrowser();

/** Frames that draw a cube twice over, whatever share of them draws a face. */
const TWO_ROUNDS = 40;
/** A second of a parked car's frames. */
const PARKED = 60;

/** A sky as three's prefilter leaves one. */
function skyOf(renderer: WebGPURenderer): THREE.Texture {
  const target = new CubeRenderTarget(4);
  Object.assign(target.texture, { isPMREMTexture: true, mipmaps: [{ width: 4, height: 4 }] });
  renderer.initRenderTarget(target);
  return target.texture;
}

/** A course of one house under a sky and a sun, its mirror ready to draw. */
async function street() {
  const { renderer } = await standInRenderer();
  const scene = new THREE.Scene().add(new THREE.DirectionalLight());
  scene.environment = skyOf(renderer);
  const course = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(8, 12, 8), new THREE.MeshStandardMaterial()));
  scene.add(course);
  // As the game's frame has it: three builds one shader without a pause.
  new LookChains(renderer);
  const mirror = new StreetMirror();
  const at = new THREE.Vector3();
  /** One frame's mirror, its car `step` m further on: the faces it drew. */
  const frame = (step: number): number => {
    at.x += step;
    mirror.aim(course, at);
    const draws = vi.spyOn(renderer, "render");
    mirror.draw(renderer, scene);
    const faces = draws.mock.calls.length;
    draws.mockRestore();
    return faces;
  };
  frame(0);
  // The course's shaders are built between frames.
  await vi.waitFor(() => expect(mirror["built"]).toBe(true));
  return { renderer, scene, mirror, at, frame };
}

afterEach(() => {
  STREET_NODE.amount.value = 0;
});

describe("given a car driving on a course whose street its paint mirrors", () => {
  it("when the cube is drawn a face at a time, then nothing is mirrored before the sixth, and from then on the street is", async () => {
    const { frame } = await street();
    let faces = 0;
    const seen: { faces: number; amount: number }[] = [];
    for (let k = 0; k < TWO_ROUNDS; k++) {
      const drew = frame(0.5);
      expect(drew, "faces a frame").toBeLessThanOrEqual(1);
      faces += drew;
      seen.push({ faces, amount: STREET_NODE.amount.value });
    }
    expect(seen.filter((at) => at.faces < 6 && at.amount !== 0).length, "frames that mirror with faces missing").toBe(0);
    expect(seen.filter((at) => at.faces >= 6 && at.amount !== 1).length, "frames that mirror nothing with six faces drawn").toBe(0);
    expect(faces, "control: more than one round").toBeGreaterThanOrEqual(12);
    expect(STREET_NODE.eye.value.y, "the eye over the road").toBeCloseTo(EYE_HEIGHT);
  });

  it("when another course comes, then the sky alone is mirrored at once, and with the setting off too", async () => {
    const { renderer, scene, mirror, at, frame } = await street();
    const drive = (): number => {
      for (let k = 0; k < TWO_ROUNDS; k++) frame(0.5);
      return STREET_NODE.amount.value;
    };
    expect(drive(), "control: the first course is mirrored").toBe(1);
    const other = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(8, 8, 8), new THREE.MeshStandardMaterial()));
    scene.add(other);
    mirror.aim(other, at);
    mirror.draw(renderer, scene);
    expect(STREET_NODE.amount.value, "the first course's street on the second").toBe(0);
    frame(0);
    await vi.waitFor(() => expect(mirror["built"]).toBe(true));
    expect(drive(), "control: mirrored again").toBe(1);
    mirror.aim(null, at);
    mirror.draw(renderer, scene);
    expect(STREET_NODE.amount.value, "off").toBe(0);
  });

  it("when the car stands still, then a second's frames draw no more than one round of six faces", async () => {
    const { frame } = await street();
    let driving = 0;
    for (let k = 0; k < PARKED; k++) driving += frame(0.5);
    let parked = 0;
    for (let k = 0; k < PARKED; k++) parked += frame(0);
    expect(parked).toBeLessThanOrEqual(6);
    expect(driving, "control: faces drawn in a second of driving").toBeGreaterThan(6);
  });
});

/** `cube` on the GPU, holding `texels` in place of a picture. */
function hold(gpu: GpuStandIn, renderer: WebGPURenderer, cube: CubeRenderTarget, texels: string): void {
  renderer.initRenderTarget(cube);
  const { backend } = renderer;
  Object(Reflect.apply(Reflect.get(backend, "get"), backend, [cube.texture])).texture.texels = texels;
  gpu.forget();
}

describe("given paint that mirrors the street's two cubes in turn", () => {
  it("when the other cube is shown, then that very frame reads it", async () => {
    const { renderer, gpu } = await standInRenderer();
    const [first, second] = STREET_NODE.targets;
    hold(gpu, renderer, first, "first");
    hold(gpu, renderer, second, "second");
    STREET_NODE.value = skyOf(renderer);
    const { library } = renderer;
    const stock = library.fromMaterial.bind(library);
    library.fromMaterial = (source: THREE.Material) => Object.assign(stock(source)!, { envNode: STREET_NODE });
    const paint = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
    paint.frustumCulled = false;
    const scene = new THREE.Scene().add(paint);
    const camera = new THREE.PerspectiveCamera();
    const read = (cube: CubeRenderTarget): string => {
      STREET_NODE.show(cube, new THREE.Vector3());
      // The car drives on.
      paint.position.x += 1;
      gpu.forget();
      drawNextFrame(renderer, scene, camera);
      return ["first", "second"].filter((texels) => gpu.drawn[0]!.split("|").includes(texels)).join();
    };
    expect([first, second, first, second].map(read).join(" ")).toBe("first second first second");
  });
});
