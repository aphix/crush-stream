import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { uploadRange } from "../vehicle/buffer-store.ts";
import { markSkinDynamic } from "../deform/fast-normals.ts";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { sendAttributesOnChange } from "./gpu-writes.ts";

stubBrowser();

const SKIN = "skin";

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
    expect(gpu.sent("_object_").length, "sends of the body's place").toBeGreaterThanOrEqual(3);
    expect(gpu.sent(SKIN), "sends of its skin").toHaveLength(0);
  });

  it("when one corner is dented and the body then drives on, then that corner alone is sent, once, and the body is drawn with it", async () => {
    const { gpu, skin, drive } = await drivenBody();
    skin.setXYZ(1, 0.5, 0.25, -0.125);
    uploadRange(skin, 3, 3);
    drive();
    drive();
    expect(firstMismatch(gpu.sent(SKIN), [3 * Float32Array.BYTES_PER_ELEMENT]), "bytes sent of the skin, a send each").toBeUndefined();
    const dented = Buffer.from(new Uint8Array(skin.array.buffer)).toString("base64");
    expect(gpu.drawn.filter((held) => held.split("|").includes(dented)).length, "frames drawn with the dent").toBe(2);
  });
});
