import { afterEach, describe, expect, it, vi } from "vitest";
import type * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { SkidMarks } from "../present/engine-marks.ts";
import { PostFX } from "../present/engine-post.ts";
import { GpuFrame, type FramePipeline } from "../present/gpu-frame.ts";
import { GpuTrail } from "../present/gpu-trail.ts";
import { StreetMirror } from "../present/street-mirror.ts";
import { shaderRenderer } from "../present/wgsl-build.test-util.ts";
import { activeGround, setGround } from "../world/ground.ts";
import { frame, newBeat, type Beat } from "./bench-frame.ts";
import { deviceOf, settingsOf, tap, windowGpuMs, WINDOW_BLOCK, type BenchParts, type Tap } from "./bench-measure.ts";
import { frameCalls, programCount, rendererKind } from "./bench-renderer.ts";
import { CrashEngine } from "./engine.ts";
import { runBench } from "./engine-bench.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

stubBrowser();
// `summarize` reads the build's commit as it runs (vite's `define` in a build).
Object.assign(globalThis, { __BUILD_SHA__: "test" });

const ADAPTER = "Stub Adapter";
/** What the stand-in timestamp query answers for every frame (ms). */
const READING_MS = 2.5;
/** What each draw of the stand-in pipeline adds to three's frame counters. */
const DRAWS = 7;
const TRIANGLES = 2100;
const FRAME_MS = 1000 / 60;
const WINDOW_FRAMES = 12;
/** A whole quick bench step runs 25 s of frames: about 25 s of wall time here. */
const STEP_TIMEOUT_MS = 180_000;

/** The stand-in display's last stamp (ms), and how many times the stand-in pipeline has drawn. */
const run = { stamp: 1000, pipelineDraws: 0 };

/** A WebGPU renderer that draws and compiles nothing, and answers its timestamp query with `READING_MS`. */
function silentRenderer(): WebGPURenderer {
  const silent = {
    setSize() {},
    setPixelRatio() {},
    setAnimationLoop() {},
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(64, 64),
    getPixelRatio: () => 1,
    render() {},
    resolveTimestampsAsync: () => Promise.resolve(READING_MS),
  };
  return Object.assign(shaderRenderer(element()), silent);
}

/** A frame pipeline whose draw adds `DRAWS` draw calls and `TRIANGLES` triangles to the renderer's own counters, as three's would. */
function pipelineOn(renderer: WebGPURenderer): FramePipeline {
  return {
    render() {
      run.pipelineDraws++;
      renderer.info.render.drawCalls += DRAWS;
      renderer.info.render.triangles += TRIANGLES;
    },
    setFraction() {},
    setPost() {},
    prime() {},
    compileLooks: () => Promise.resolve(),
    reset() {},
    dispose() {},
    compile: () => Promise.resolve(),
  };
}

/** The card's DOM and the page state the bench reads, as stand-ins that hold nothing, and a display that hands each frame its stamp. */
function stubBenchPage(): void {
  const node = (): HTMLElement => new Proxy(element(), { get: (target, key) => (key in target ? Reflect.get(target, key) : () => node()) });
  const nextStamp = (callback: FrameRequestCallback): number => {
    setImmediate(() => callback((run.stamp += FRAME_MS)));
    return 0;
  };
  Object.assign(globalThis.document, { querySelectorAll: () => [], createElement: node, body: node(), hasFocus: () => true, hidden: false, fullscreenElement: null });
  Object.assign(globalThis, { requestAnimationFrame: nextStamp, screen: { width: 1920, height: 1080 } });
}

/** The real engine on a WebGPU host whose device has `timestamp-query`. */
async function bootStubEngine(hud: HudStore): Promise<CrashEngine> {
  const renderer = silentRenderer();
  const pipeline = pipelineOn(renderer);
  const engine = new CrashEngine(element(), hud, element(), { renderer, frame: new GpuFrame(() => pipeline), mirror: new StreetMirror(), trail: new GpuTrail("stub"), adapterName: ADAPTER, timed: true, onLost() {}, prefilter: (equirect) => equirect, dispose: async () => {} });
  await engine.ready;
  engine.fadeScenes = false;
  stubBenchPage();
  return engine;
}

/** `engine`'s bench parts with the cine's GPU timer replaced by `gpuMs`. */
function partsReading(engine: CrashEngine, gpuMs: () => number): BenchParts {
  const real = engine.benchParts();
  return { ...real, cine: { render() {}, tier: real.cine.tier, marks: real.cine.marks, gpuMs, post: real.cine.post } };
}

/** One bench frame; how many times the stand-in pipeline drew in it. */
async function pipelineDrawsOfOneFrame(engine: CrashEngine, parts: BenchParts, t: Tap, beat: Beat): Promise<number> {
  const before = run.pipelineDraws;
  await frame(engine, parts.renderer, t, beat);
  return run.pipelineDraws - before;
}

const hud = new HudStore();
const engine = await bootStubEngine(hud);

describe("given the bench's counters and timer on a page drawing with WebGPU, on a device that times its passes", () => {
  it("when frames run under the bench's tap, then a frame's draw calls and triangles are three's own for that frame alone, not a running total", async () => {
    const parts = engine.benchParts();
    const t = tap(engine.pace, parts);
    const beat = newBeat(parts, run.stamp, null, 1);
    for (let f = 0; f < 3; f++) {
      const draws = await pipelineDrawsOfOneFrame(engine, parts, t, beat);
      expect(draws, `frame ${f}: the pipeline drew`).toBeGreaterThan(0);
      expect(frameCalls(parts.renderer), `frame ${f}: draw calls`).toBe(draws * DRAWS);
      expect(parts.renderer.info.render.triangles, `frame ${f}: triangles`).toBe(draws * TRIANGLES);
    }
    await t.finish();
  });

  it("when the window's frames run, then its GPU times are the cine's timer readings, one or more, and the bench makes no WebGL query", async () => {
    const parts = engine.benchParts();
    const t = tap(engine.pace, parts);
    const beat = newBeat(parts, run.stamp, null, 1);
    t.timing = true;
    t.block = WINDOW_BLOCK;
    for (let f = 0; f < WINDOW_FRAMES; f++) await frame(engine, parts.renderer, t, beat);
    t.timing = false;
    const times = Array.from(windowGpuMs(await t.finish()));
    expect(times.length, "readings landed").toBeGreaterThan(0);
    expect(firstMismatch(times, times.map(() => READING_MS))).toBeUndefined();
  });

  it("when readings come while the tap is not timing, then they are dropped, and the ones after are filed under the block running; the cine's own timer is back after the run", async () => {
    const readings = [3, 4, 5];
    const parts = partsReading(engine, () => readings.shift() ?? -1);
    const original = parts.cine.gpuMs;
    const t = tap(engine.pace, parts);
    parts.cine.gpuMs();
    t.timing = true;
    t.block = WINDOW_BLOCK;
    parts.cine.gpuMs();
    parts.cine.gpuMs();
    parts.cine.gpuMs();
    const times = Array.from(windowGpuMs(await t.finish()));
    expect(firstMismatch(times, [4, 5]), "the untimed 3 and the empty -1 are not logged").toBeUndefined();
    expect(parts.cine.gpuMs, "the cine's timer is put back").toBe(original);
  });

  it("when the device gives no timestamp reading, then the window has no GPU times", async () => {
    const parts = partsReading(engine, () => -1);
    const t = tap(engine.pace, parts);
    t.timing = true;
    t.block = WINDOW_BLOCK;
    for (let f = 0; f < 3; f++) parts.cine.gpuMs();
    expect(windowGpuMs(await t.finish()).length).toBe(0);
  });

  it("when the renderer holds programs, then the count is three's active programs", () => {
    const { renderer } = engine.benchParts();
    Object.assign(renderer.info.memory, { programs: 5 });
    expect(programCount(renderer)).toBe(5);
    Object.assign(renderer.info.memory, { programs: 0 });
  });

  it("when the card's settings and device are read, then the renderer is WebGPU, the depth probe is null with every other setting still there, and the GPU is the adapter's name", async () => {
    const parts = engine.benchParts();
    expect(rendererKind(parts.renderer)).toBe("webgpu");
    const settings = settingsOf(parts, { ...hud.get() }, "high");
    expect(settings.depth, "the GL-only depth probe").toBeNull();
    expect(Object.entries(settings).filter(([, value]) => value === undefined).map(([key]) => key), "settings left unread").toHaveLength(0);
    const device = await deviceOf(parts, 0.1, null);
    expect(device.gpu).toBe(ADAPTER);
    expect(device.gpuMasked).toBe(false);
  });

  it("when a desktop's high tier draws at native size and then through the upscaler, then the card says MSAA of the native scene alone: the upscaled one has none", () => {
    const parts = engine.benchParts();
    const post = new PostFX(parts.renderer, 1, new GpuFrame(() => pipelineOn(engine["webgpu"]!.renderer)));
    post.setTier("high");
    const cine = { render() {}, tier: "high", marks: new SkidMarks(1), gpuMs: () => -1, post } as const;
    const saysMsaa = (upscaled: boolean): boolean => {
      post.setRender(upscaled, 0.5);
      post.render(parts.scene, parts.camera, FRAME_MS / 1000);
      return settingsOf({ ...parts, cine }, { ...hud.get() }, "high").antialias;
    };
    expect(saysMsaa(false), "native").toBe(true);
    expect(saysMsaa(true), "upscaled").toBe(false);
  });
});

/** A quick bench step on `on`: "over" when it ends, why when it throws, or what `stuck` says first; and the cards it posted. */
async function stepEnds(on: CrashEngine, stuck: Promise<string>[] = []): Promise<{ end: string; posts: number }> {
  let posts = 0;
  const step = runBench(on, () => hud.get(), "?bench=strip", { auto: true, loopProgress: null, wake: null, stepOfPage: 0, options: null, submit: async () => ({ id: `TEST-${++posts}` }) });
  const end = await Promise.race([step.then(() => "over", (err: unknown) => String(err)), ...stuck]);
  return { end, posts };
}

describe("given a bench page whose engine is replaced after its device was lost", () => {
  const REPLACED = "Error: Crush Stream: this engine was replaced";
  const display = globalThis.requestAnimationFrame;
  afterEach(() => {
    globalThis.requestAnimationFrame = display;
    setGround(null);
  });

  it("when that is in the step's frames, then the old bench ends there and posts no card", async () => {
    const replaced = await bootStubEngine(new HudStore());
    let frames = 0;
    const stuck = new Promise<string>((resolve) => {
      globalThis.requestAnimationFrame = (callback) => {
        if (++frames === 20) replaced.dispose();
        if (frames < 60) return display(callback);
        // No frame comes any more: a bench still running would draw on into the next rows.
        resolve("still running 40 frames later");
        return 0;
      };
    });
    const { end, posts } = await stepEnds(replaced, [stuck]);
    expect(`${end}; cards ${posts}`).toBe(`${REPLACED}; cards 0`);
  }, STEP_TIMEOUT_MS);

  it("when that is in the warm-up, then the old bench ends without loading its course: the ground stays the new engine's", async () => {
    const replaced = await bootStubEngine(new HudStore());
    replaced.dispose();
    setGround(null);
    const ground = activeGround();
    expect((await stepEnds(replaced)).end).toBe(REPLACED);
    expect(activeGround() === ground, "the page's ground").toBe(true);
  }, STEP_TIMEOUT_MS);
});

describe("given a quick bench step run on that page", () => {
  it("when the step throws after it has held the adaptive settings, then the hold is released: the page plays on adapting", async () => {
    const parts = vi.spyOn(engine, "benchParts").mockImplementationOnce(() => {
      throw new Error("staged failure");
    });
    const run = runBench(engine, () => hud.get(), "?bench=strip", { auto: true, loopProgress: null, wake: null, stepOfPage: 0, options: null, submit: () => Promise.resolve({ id: "TEST-0000" }) });
    await expect(run).rejects.toThrow("staged failure");
    parts.mockRestore();
    expect(engine["adaptiveHeld"], "the adaptive settings are still held").toBe(false);
  }, STEP_TIMEOUT_MS);

  it("when it ends, then its card says WebGPU, the depth probe is null, the GPU ms and the draw counts are the WebGPU side's, no key of the card is lost, and the post carries the same card", async () => {
    const sent: object[] = [];
    const submit = (payload: object): Promise<{ id: string }> => {
      sent.push(payload);
      return Promise.resolve({ id: "TEST-0001" });
    };
    const result = await runBench(engine, () => hud.get(), "?bench=strip", { auto: true, loopProgress: null, wake: null, stepOfPage: 0, options: null, submit });
    if (result === null) throw new Error("the strip bench has a plan");
    expect(result.renderer).toBe("webgpu");
    expect(result.settings.depth, "the GL-only depth probe").toBeNull();
    expect(result.gpuMs?.mean, "the window's GPU ms are the timer's readings").toBe(READING_MS);
    expect(result.calls, "draw calls a frame").toBe(DRAWS);
    expect(result.triangles, "triangles a frame").toBe(TRIANGLES);
    expect(result.device.gpu, "the device is the adapter").toBe(ADAPTER);
    expect(Object.entries(result).filter(([, value]) => value === undefined).map(([key]) => key), "card keys left unread").toHaveLength(0);
    expect(sent.length, "the card was posted").toBe(1);
    const posted: unknown = Reflect.get(sent[0]!, "result");
    if (typeof posted !== "object" || posted === null) throw new Error("the post carries no card");
    expect(firstMismatch(Object.keys(posted).sort(), Object.keys(result).sort()), "the posted card's keys").toBeUndefined();
    expect(Reflect.get(posted, "renderer")).toBe("webgpu");
  }, STEP_TIMEOUT_MS);
});
