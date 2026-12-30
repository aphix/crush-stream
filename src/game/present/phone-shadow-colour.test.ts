import { afterAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { standInDevice } from "./gpu-device.test-util.ts";
import { GpuTrail } from "./gpu-trail.ts";
import { bootWebGpu } from "./webgpu-boot.ts";

stubBrowser();
afterAll(() => vi.unstubAllGlobals());

/** The textures of the sun's shadow map that a frame of a sunlit scene makes on a page whose main pointer is `fine`, each its name, size and format. */
async function shadowTextures(fine: boolean): Promise<string> {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: fine && query === "(pointer: fine)", addEventListener() {} }));
  const device = standInDevice();
  const boot = await bootWebGpu(element(), { name: "apple", device, trail: new GpuTrail("apple") });
  Reflect.get(boot.renderer, "_animation").setContext({ requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  const sun = new THREE.DirectionalLight();
  sun.position.set(0, 5, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  box.castShadow = box.receiveShadow = true;
  const camera = new THREE.PerspectiveCamera();
  camera.position.z = 5;
  const made = vi.spyOn(device, "createTexture");
  boot.renderer.setRenderTarget(new THREE.RenderTarget(8, 8));
  boot.renderer.render(new THREE.Scene().add(sun, box), camera);
  const names = made.mock.calls.map(([asked]) => `${Reflect.get(asked, "label")} ${asked.size.width} ${asked.format}`).filter((name) => name.startsWith("Shadow"));
  await boot.dispose();
  return names.sort().join(", ");
}

describe("given the sun's shadow map at the largest pick, 4096 texels a side, drawn with WebGPU", () => {
  it("when a desktop and then a phone draw a frame, then both have the same depth map, and the picture three keeps beside it, which nothing reads, takes a quarter of the memory on the phone", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const depth = "ShadowDepthTexture 4096 depth24plus";
    expect(await shadowTextures(true), "desktop").toBe(`${depth}, ShadowMap 4096 rgba8unorm`);
    expect(await shadowTextures(false), "phone").toBe(`${depth}, ShadowMap 4096 r8unorm`);
  });
});
