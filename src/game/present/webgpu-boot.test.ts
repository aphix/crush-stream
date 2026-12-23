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

/** The native frame pipeline of an empty scene, whose draws are noted and not made: which render pipeline each used and whether that one had to build its shader first. */
async function compiledFrame() {
  const { renderer } = await standInRenderer();
  const draws: { pipeline: RenderPipeline; builds: boolean }[] = [];
  vi.spyOn(RenderPipeline.prototype, "render").mockImplementation(function (this: RenderPipeline) {
    draws.push({ pipeline: this, builds: this.needsUpdate });
    this.needsUpdate = false;
  });
  const depthOf = (): number => Reflect.get(renderer, "_callDepth");
  const compiledAt: number[] = [];
  vi.spyOn(renderer, "compileAsync").mockImplementation(async () => void compiledAt.push(depthOf()));
  const frame = makeFramePipeline({ renderer, looks: new LookChains(renderer), environment: new SceneEnvironment() }, new THREE.Scene(), new THREE.PerspectiveCamera(), false, 1, "none", new PostDrive());
  await frame.compile();
  return { frame, draws, compiledAt, depthOf };
}

describe("given the WebGPU frame's pipeline once its scene is compiled", () => {
  it("when the FX tiers' post chains are drawn in turn, then none builds its shader again: the compile drew each once", async () => {
    const { frame, draws } = await compiledFrame();
    expect(draws.filter(({ builds }) => builds).length, "chains built by the compile").toBe(3);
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
    const { compiledAt, depthOf } = await compiledFrame();
    expect(compiledAt.join(), "depth of the compile").toBe(String(depthOf() + 1));
    expect(depthOf(), "depth after it: no render is open").toBe(-1);
  });
});
