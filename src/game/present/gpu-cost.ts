import type { Upscaler } from "@pmndrs/upscaler";
import type { WebGPURenderer } from "three/webgpu";
import type { GpuFrame } from "./gpu-frame.ts";

/** One pass's mean GPU time (ms) a frame, and what it drew into (`colour+velocity 1428x738`, `canvas 1904x985`). */
type PassCost = { pass: string; ms: number };

/** What `window.__crushGpuCost(frames)` resolves to. */
type GpuCostTable = {
  frames: number;
  fps: number;
  /** CPU ms of the pipeline's render call a frame (what `GpuFrame.draw` takes). */
  cpuDrawMs: number;
  /** Sum of the render passes' GPU ms (shadow, scene, post), without the upscaler's. */
  renderGpuMs: number;
  passes: PassCost[];
  upscalerGpuMs: number;
  upscaler: PassCost[];
  /** The upscaler's render size and its display size, empty drawing native. */
  upscalerSizes: string;
};

/** A render pass's timestamp key: `r:<call>:<context id>:f<frame>`. */
const PASS_KEY = /^r:\d+:(\d+):f(\d+)$/;

const measuring = new WeakSet<GpuFrame>();

/** The kind of timestamp query three keeps a pool for the render passes under, and the backend method that names each pass's query. */
const QUERY_TYPE = "render";
const UID_HOOK = "updateTimeStampUID";

function mean(sum: number, count: number): number {
  return count === 0 ? 0 : Math.round((sum / count) * 100) / 100;
}

/** The render timestamps three resolved last (key to ms); null where the backend keeps none. */
function resolvedTimestamps(renderer: WebGPURenderer): ReadonlyMap<string, number> | null {
  const pools: unknown = Reflect.get(renderer.backend, "timestampQueryPool");
  const pool: unknown = typeof pools === "object" && pools !== null ? Reflect.get(pools, QUERY_TYPE) : null;
  const stamps: unknown = typeof pool === "object" && pool !== null ? Reflect.get(pool, "timestamps") : null;
  return stamps instanceof Map ? stamps : null;
}

/** A pass's name from the render context it drew in: the target's textures (or `canvas`) and its size. */
function passName(context: object): string {
  const textures: unknown = Reflect.get(context, "textures");
  const names = Array.isArray(textures) ? textures.map((texture: unknown) => (typeof texture === "object" && texture !== null ? Reflect.get(texture, "name") : "")).filter(Boolean) : [];
  const into = Reflect.get(context, "renderTarget") === null ? "canvas" : names.join("+") || "target";
  return `${into} ${Reflect.get(context, "width")}x${Reflect.get(context, "height")}`;
}

/**
 * Measures where a WebGPU frame's time goes: the GPU time of every render pass (three's timestamp queries), of each pass of the upscaler (its own `gpuTimings`),
 * and the CPU time of the draw call. It hooks the frame and the backend only while it runs and lets both go when it is done, so a page that does not ask pays nothing.
 */
class GpuCostMeter {
  private readonly renderer: WebGPURenderer;
  private readonly frame: GpuFrame;
  private readonly contexts = new Map<number, object>();
  private readonly seen = new Set<string>();
  private readonly perFrame = new Map<number, Map<number, number>>();
  private readonly upscalerMs = new Map<string, { sum: number; count: number }>();
  private cpuMs = 0;
  private upscaler: Upscaler | null = null;
  private upscalerWasTiming = false;
  /** `GpuFrame.draw` and the backend's timestamp-key hook as they were, put back when the run ends. */
  private readonly drawn: GpuFrame["draw"];
  private uidHooked: unknown = null;

  constructor(renderer: WebGPURenderer, frame: GpuFrame) {
    this.renderer = renderer;
    this.frame = frame;
    this.drawn = frame.draw;
  }

  async run(frames: number): Promise<GpuCostTable> {
    let first = 0;
    let last = 0;
    try {
      this.hookDraw();
      this.hookContexts();
      for (let n = 0; n <= frames; n++) {
        // Executor form: the project's TS lib predates Promise.withResolvers.
        last = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
        if (n === 0) first = last;
        await this.renderer.resolveTimestampsAsync(QUERY_TYPE);
        this.collectPasses();
        this.collectUpscaler();
      }
    } finally {
      this.release();
    }
    return this.table(frames, last - first);
  }

  private hookDraw(): void {
    this.frame.draw = (scene, camera) => {
      const start = performance.now();
      this.drawn.call(this.frame, scene, camera);
      this.cpuMs += performance.now() - start;
    };
  }

  private hookContexts(): void {
    const backend = this.renderer.backend;
    this.uidHooked = Reflect.get(backend, UID_HOOK);
    const original = this.uidHooked;
    if (typeof original !== "function") throw new Error("the WebGPU backend has no timestamp keys to read");
    Reflect.set(backend, UID_HOOK, (context: object, ...rest: unknown[]) => {
      const id: unknown = Reflect.get(context, "id");
      if (typeof id === "number") this.contexts.set(id, context);
      return Reflect.apply(original, backend, [context, ...rest]);
    });
  }

  private release(): void {
    this.frame.draw = this.drawn;
    if (typeof this.uidHooked === "function") Reflect.set(this.renderer.backend, UID_HOOK, this.uidHooked);
    if (this.upscaler !== null) this.upscaler.gpuTiming = this.upscalerWasTiming;
  }

  private collectPasses(): void {
    const stamps = resolvedTimestamps(this.renderer);
    if (stamps === null) return;
    for (const [key, ms] of stamps) {
      const parsed = this.seen.has(key) ? null : PASS_KEY.exec(key);
      this.seen.add(key);
      if (parsed === null || typeof ms !== "number") continue;
      const frame = Number(parsed[2]);
      const context = Number(parsed[1]);
      const inFrame = this.perFrame.get(frame) ?? new Map<number, number>();
      inFrame.set(context, (inFrame.get(context) ?? 0) + ms);
      this.perFrame.set(frame, inFrame);
    }
  }

  private collectUpscaler(): void {
    const upscaler = this.frame.upscaler();
    if (upscaler === null) return;
    if (this.upscaler === null) {
      this.upscaler = upscaler;
      this.upscalerWasTiming = upscaler.gpuTiming;
      upscaler.gpuTiming = true;
    }
    for (const [pass, ms] of upscaler.gpuTimings) {
      const total = this.upscalerMs.get(pass) ?? { sum: 0, count: 0 };
      total.sum += ms;
      total.count++;
      this.upscalerMs.set(pass, total);
    }
  }

  private table(frames: number, elapsedMs: number): GpuCostTable {
    const drawn = this.perFrame.size;
    const sums = new Map<string, number>();
    for (const inFrame of this.perFrame.values()) {
      for (const [context, ms] of inFrame) {
        const name = passName(this.contexts.get(context) ?? {});
        sums.set(name, (sums.get(name) ?? 0) + ms);
      }
    }
    const passes = [...sums].map(([pass, sum]) => ({ pass, ms: mean(sum, drawn) })).sort((a, b) => b.ms - a.ms);
    const upscaler = [...this.upscalerMs].map(([pass, { sum, count }]) => ({ pass, ms: mean(sum, count) })).sort((a, b) => b.ms - a.ms);
    const up = this.upscaler;
    return {
      frames: drawn,
      fps: Math.round((frames / elapsedMs) * 1e5) / 100,
      cpuDrawMs: mean(this.cpuMs, frames + 1),
      renderGpuMs: Math.round(passes.reduce((sum, { ms }) => sum + ms, 0) * 100) / 100,
      passes,
      upscalerGpuMs: Math.round(upscaler.reduce((sum, { ms }) => sum + ms, 0) * 100) / 100,
      upscaler,
      upscalerSizes: up === null ? "" : `${up.renderWidth}x${up.renderHeight} -> ${up.displayWidth}x${up.displayHeight}`,
    };
  }
}

/** Measures `frames` drawn frames of `frame` (the page keeps running as it does), one measurement at a time. */
export async function measureGpuCost(renderer: WebGPURenderer, frame: GpuFrame, frames: number): Promise<GpuCostTable> {
  if (measuring.has(frame)) throw new Error("a GPU cost measurement is already running");
  measuring.add(frame);
  try {
    return await new GpuCostMeter(renderer, frame).run(frames);
  } finally {
    measuring.delete(frame);
  }
}
