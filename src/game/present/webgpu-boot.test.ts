import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { RenderPipeline } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { standInRenderer } from "./gpu-device.test-util.ts";
import { PostDrive, type PostKind } from "./gpu-frame.ts";
import { LookChains } from "./look-chains.ts";
import { SceneEnvironment } from "./scene-environment.ts";
import { makeFramePipeline } from "./webgpu-boot.ts";

stubBrowser();

/** The native frame pipeline of a scene with one wall in it, whose draws are noted and not made: which render pipeline each used and whether that one had to build its shader first. */
async function compiledFrame() {
  const { renderer } = await standInRenderer();
  const draws: { pipeline: RenderPipeline; builds: boolean }[] = [];
  vi.spyOn(RenderPipeline.prototype, "render").mockImplementation(function (this: RenderPipeline) {
    draws.push({ pipeline: this, builds: this.needsUpdate });
    this.needsUpdate = false;
  });
  const depthOf = (): number => Reflect.get(renderer, "_callDepth");
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
  const compiles: { depth: number; culled: boolean }[] = [];
  vi.spyOn(renderer, "compileAsync").mockImplementation(async () => void compiles.push({ depth: depthOf(), culled: wall.frustumCulled }));
  const frame = makeFramePipeline({ renderer, looks: new LookChains(renderer), environment: new SceneEnvironment() }, new THREE.Scene().add(wall), new THREE.PerspectiveCamera(), false, 1, "none", new PostDrive());
  await frame.compile();
  return { frame, draws, compiles, wall, depthOf };
}

describe("given a scene compiled again and again, as each warm-up does", () => {
  it("when the compiles have ended, then three counts its nested draws as before the first: it files every draw by that count, and one off, the next frame would make all its records anew", async () => {
    const { renderer } = await standInRenderer();
    const depthOf = (): number => Reflect.get(renderer, "_callDepth");
    const frame = nativePipeline(renderer, hazyScene(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial())));
    const before = depthOf();
    for (let warm = 0; warm < 3; warm++) await frame.compile();
    expect(depthOf()).toBe(before);
  });
});

describe("given the WebGPU frame's pipeline once its scene is compiled", () => {
  it("when it is primed and the FX tiers' post chains are then drawn in turn, then none builds its shader again", async () => {
    const { frame, draws } = await compiledFrame();
    frame.prime();
    expect(draws.filter(({ builds }) => builds).length, "chains built by the priming").toBe(3);
    draws.length = 0;
    const kinds: PostKind[] = ["high", "low", "none", "high"];
    for (const kind of kinds) {
      frame.setPost(kind);
      frame.render();
    }
    expect(draws.map(({ builds }) => builds).join(), "chains built by the switches").toBe("false,false,false,false");
    expect(new Set(draws.map(({ pipeline }) => pipeline)).size, "pipelines drawn").toBe(3);
  });

  it("when the scene is compiled, then it is one render deep, as the scene pass is inside the pipeline's quad, and the renderer's depth is put back", async () => {
    const { compiles, depthOf } = await compiledFrame();
    expect(compiles.map(({ depth }) => depth).join(), "depth of the compile").toBe(String(depthOf() + 1));
    expect(depthOf(), "depth after it: no render is open").toBe(-1);
  });

  it("when the scene is compiled, then nothing is left out for being outside the camera's view, and the frames cull again", async () => {
    const { compiles, wall } = await compiledFrame();
    expect(compiles.map(({ culled }) => culled).join(), "culled at the compile").toBe("false");
    expect(wall.frustumCulled, "culled by the frames").toBe(true);
  });
});
