import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { CubeRenderTarget, type WebGPURenderer } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { SceneEnvironment } from "./scene-environment.ts";

stubBrowser();

const EDGE = 4;

/** A prefiltered environment as three's PMREM generator leaves one, its GPU texture holding `name` in place of texels. */
function skyOf(renderer: WebGPURenderer, name: string): THREE.Texture {
  const target = new CubeRenderTarget(EDGE);
  Object.assign(target.texture, { isPMREMTexture: true, mipmaps: [{ width: EDGE, height: EDGE }] });
  renderer.initRenderTarget(target);
  const { backend } = renderer;
  Object(Reflect.apply(Reflect.get(backend, "get"), backend, [target.texture])).texture.texels = name;
  return target.texture;
}

describe("given a lit surface drawn by WebGPU under the day's sky, standing still", () => {
  it("when the night's sky comes and the day's returns, then no shader is built and each frame is lit by the sky the scene has", async () => {
    const { renderer, gpu } = await standInRenderer();
    const [day, night] = [skyOf(renderer, "day"), skyOf(renderer, "night")];
    const environment = new SceneEnvironment();
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
    surface.frustumCulled = false;
    const scene = new THREE.Scene().add(surface);
    const camera = new THREE.PerspectiveCamera();
    const drawUnder = (sky: THREE.Texture): string => {
      scene.environment = sky;
      environment.follow(scene);
      gpu.forget();
      drawNextFrame(renderer, scene, camera);
      return ["day", "night"].filter((name) => gpu.drawn[0]!.split("|").includes(name)).join();
    };
    expect(drawUnder(day), "control: lit by the day's sky").toBe("day");
    const builds = vi.spyOn(Object(renderer.backend), "createNodeBuilder");
    expect([night, day, night].map(drawUnder).join(" "), "the sky each frame is lit by").toBe("night day night");
    expect(builds, "shaders built").not.toHaveBeenCalled();
  });
});
