import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { sendUniformsOnChange } from "./gpu-writes.ts";
import { provideNodePatches } from "./node-patches.ts";
import { applyScratch, scratchStateOf } from "./paint-scratch.ts";
import { installNodePatches } from "./webgpu-boot.ts";

stubBrowser();

/** A wear mask of one texel, `level` in every channel. */
function maskOf(level: number): THREE.DataTexture {
  const mask = new THREE.DataTexture(new Uint8Array([level, level, level, level]), 1, 1);
  mask.needsUpdate = true;
  return mask;
}

const texelsOf = (mask: THREE.DataTexture): string => Buffer.from(Uint8Array.from(mask.image.data!)).toString("base64");

/** Two sedans' paints, each wearing a mask of its own, on two quads drawn by three's WebGPU renderer; `shaders` counts the shaders built. */
async function wornPaints() {
  const { renderer, gpu } = await standInRenderer();
  provideNodePatches();
  installNodePatches(renderer.library);
  sendUniformsOnChange(renderer);
  const shaders = vi.spyOn(Object(renderer.backend), "createNodeBuilder");
  const scene = new THREE.Scene();
  const masks = [maskOf(51), maskOf(204)];
  for (const mask of masks) {
    const car = new DeformableCar({ body: 0x808080, accent: 0, name: "worn" }, new THREE.Scene(), null, "sedan");
    applyScratch(car);
    const paint = car.lookMeshes().bodyPaint;
    scratchStateOf(paint)!.wearMap.value = mask;
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(), paint);
    quad.frustumCulled = false;
    scene.add(quad);
  }
  const camera = new THREE.PerspectiveCamera();
  const draw = (): void => {
    gpu.forget();
    drawNextFrame(renderer, scene, camera);
  };
  return { gpu, masks, draw, shaders };
}

describe("given two cars whose paints share one WebGPU shader, each with wear of its own", () => {
  it("when they are drawn, then each reads its own car's wear, in the first frame and in a later one", async () => {
    const { gpu, masks, draw, shaders } = await wornPaints();
    const worn = (): string => gpu.drawn.map((held) => masks.map((mask) => Number(held.split("|").includes(texelsOf(mask)))).join("")).sort().join();
    draw();
    expect(shaders, "control: shaders built for the two").toHaveBeenCalledTimes(1);
    expect(worn(), "whose wear each draw of the first frame reads").toBe("01,10");
    draw();
    draw();
    expect(worn(), "whose wear each draw of the third frame reads").toBe("01,10");
  });
});
