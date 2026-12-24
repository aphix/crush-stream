import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { RenderPipeline, type WebGPURenderer } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { standInRenderer } from "./gpu-device.test-util.ts";
import { PostDrive, type PostKind } from "./gpu-frame.ts";
import { LookChains } from "./look-chains.ts";
import { SceneEnvironment } from "./scene-environment.ts";
import { makeFramePipeline } from "./webgpu-boot.ts";

stubBrowser();

/** The native frame pipeline of a scene with one wall in it, its pass drawn with `samples` of MSAA. */
function wallPipeline(renderer: WebGPURenderer, wall: THREE.Mesh, samples = 0) {
  return makeFramePipeline({ renderer, looks: new LookChains(renderer), environment: new SceneEnvironment() }, new THREE.Scene().add(wall), new THREE.PerspectiveCamera(), false, 1, samples, "none", new PostDrive());
}

/** `wallPipeline` whose draws are noted and not made: which render pipeline each used and whether that one had to build its shader first. */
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
  const frame = wallPipeline(renderer, wall);
  await frame.compile();
  return { frame, draws, compiles, wall, depthOf };
}

describe("given the WebGPU frame's pipeline once its scene is compiled", () => {
  it("when it is primed and the FX tiers' post chains are then drawn in turn, then none builds its shader again", async () => {
    const { frame, draws } = await compiledFrame();
    frame.prime(["none", "low", "high"]);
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

describe("given the WebGPU frame's native scene pass, whose targets three makes at its compile", () => {
  /** The textures three made on the GPU for a pass of `samples`, each its name and the samples of its texels, and what the pass keeps of its multisampled ones when it ends. */
  async function targetsOf(samples: number) {
    const { renderer, gpu } = await standInRenderer();
    const made = vi.spyOn(gpu, "createTexture");
    const kept: string[] = [];
    const compileAsync = renderer.compileAsync.bind(renderer);
    vi.spyOn(renderer, "compileAsync").mockImplementation((...asked) => {
      const target = renderer.getRenderTarget()!;
      kept.push(`colour ${target.storeMultisampledColorBuffer}, depth ${target.storeMultisampledDepthBuffer}, resolved colour ${target.resolveColorBuffer}`);
      return compileAsync(...asked);
    });
    await wallPipeline(renderer, new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial()), samples).compile();
    const textures = made.mock.calls.map(([descriptor]) => `${Reflect.get(descriptor, "label")} ${Reflect.get(descriptor, "sampleCount")}`).filter((name) => /^(output|depth)/.test(name));
    return { textures: textures.join(", "), kept: kept.join() };
  }

  it("when it has 4 samples, then three makes a 4-sample colour and depth beside the one-sample colour the post chain reads, resolves into that as the pass ends and keeps neither of the others", async () => {
    const { textures, kept } = await targetsOf(4);
    expect(textures).toBe("output 1, output-msaa 4, depth 4");
    expect(kept).toBe("colour false, depth false, resolved colour true");
  });

  it("when it has none, then three makes a one-sample colour and depth alone (guard)", async () => {
    expect((await targetsOf(0)).textures).toBe("output 1, depth 1");
  });
});
