import type { DeviceLoss } from "./gpu-frame.ts";

/** localStorage key of the last two runs, the newest first, a line each. */
const TRAIL_KEY = "crush.webgpu.trail";
/** A submission's setting holds no longer text. */
const LINE_MAX = 200;
/** What a browser says of an error or a loss is cut here, so the numbers before it fit the line. */
const SAID_MAX = 60;
const MB = 1024 * 1024;
/** Memory grown by this much is written down at once: a tab that takes too much dies while it grows. */
const GROWTH_TOLD = 64 * MB;
/** A compile tells of itself this often (ms), and a run that draws at 1, 2, 4 and 8 s, then this often (s): storage is written on the main thread. */
const COMPILE_TOLD_MS = 1000;
const DRAWN_TOLD_S = 10;
const NO_ADAPTER = "; then no adapter";
/** The device's methods more than one place takes over. */
export const MAKE_TEXTURE = "createTexture";
const DESTROY = "destroy";

type GpuMemory = "textures" | "buffers";

/** The last two runs of WebGPU in this browser, the newest first; empty where none is known. */
export function gpuTrails(): string[] {
  try {
    return (localStorage.getItem(TRAIL_KEY) ?? "").split("\n").filter((line) => line !== "");
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;
    return [];
  }
}

function keep(lines: readonly string[]): void {
  try {
    localStorage.setItem(TRAIL_KEY, lines.join("\n"));
  } catch (err) {
    // Storage blocked or full: the game runs on without its trail.
    if (!(err instanceof DOMException)) throw err;
  }
}

/** The browser gave no adapter. After WebGPU's process died it gives none, so the run before keeps its line and only this is added. */
export function noAdapter(): void {
  const [last, ...older] = gpuTrails();
  if (last !== undefined && !last.endsWith(NO_ADAPTER)) keep([last.slice(0, LINE_MAX - NO_ADAPTER.length) + NO_ADAPTER, ...older]);
}

/** What one run of WebGPU did last, kept in localStorage as it goes: a tab the system kills says nothing itself. */
export class GpuTrail {
  private readonly adapter: string;
  private readonly before: readonly string[];
  private readonly began = new Date().toISOString().slice(5, 16);
  private readonly held: Record<GpuMemory, number> = { textures: 0, buffers: 0 };
  private step = "asked for a device";
  private tier = "";
  private pipelines = 0;
  private seconds = 0;
  private nextTold = 1;
  private peak = 0;
  private growthTold = 0;
  private compileTold = 0;
  private errors = 0;
  private firstError = "";
  private end = "";
  /** Told how far each compile is, as it goes. */
  onCompiled: ((done: number, listed: number) => void) | null = null;
  private readonly onVisibility = (): void => this.write();

  constructor(adapter: string) {
    this.adapter = adapter.replace(/\s+/g, " ").slice(0, SAID_MAX);
    this.before = gpuTrails().slice(0, 1);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.write();
  }

  at(step: string): void {
    this.step = step;
    this.write();
  }

  compiled(done: number, listed: number): void {
    this.step = `compiled ${done} of ${listed}`;
    this.onCompiled?.(done, listed);
    const now = performance.now();
    if (done < listed && now - this.compileTold < COMPILE_TOLD_MS) return;
    this.compileTold = now;
    this.write();
  }

  /** A frame of `dt` s was drawn at `tier`. */
  frame(dt: number, tier: string): void {
    this.seconds += dt;
    if (tier === this.tier && this.seconds < this.nextTold) return;
    this.tier = tier;
    while (this.nextTold <= this.seconds) this.nextTold += Math.min(this.nextTold, DRAWN_TOLD_S);
    this.write();
  }

  /** `bytes` of `kind` were made, or (negative) freed. */
  holds(kind: GpuMemory, bytes: number): void {
    this.held[kind] += bytes;
    const all = this.held.textures + this.held.buffers;
    this.peak = Math.max(this.peak, all);
    if (all < this.growthTold + GROWTH_TOLD) return;
    this.growthTold = all;
    this.write();
  }

  pipelineMade(): void {
    this.pipelines++;
  }

  /** The browser refused a call the game made. Only the first is told: the ones after it mostly follow from it. */
  error(message: string): void {
    if (this.errors++ > 0) return;
    this.firstError = message.replace(/\s+/g, " ").slice(0, SAID_MAX);
    this.write();
  }

  lost({ message, reason }: DeviceLoss): void {
    this.close(`lost (${reason ?? "no reason"}) ${message.replace(/\s+/g, " ").slice(0, SAID_MAX)}`.trim());
  }

  /** The game let the renderer go itself. */
  freed(): void {
    this.close("freed");
  }

  /** The run is over: `end` is its last word, and whatever comes after it is not told. */
  private close(end: string): void {
    if (this.end !== "") return;
    this.end = end;
    this.write();
    document.removeEventListener("visibilitychange", this.onVisibility);
  }

  private write(): void {
    const drawn = this.seconds > 0 ? `drew ${Math.floor(this.seconds)} s at ${this.tier}, ` : "";
    const memory = `${Math.round(this.held.textures / MB)}+${Math.round(this.held.buffers / MB)} MB (most ${Math.round(this.peak / MB)})`;
    const parts = [`${this.began} ${this.adapter}: ${drawn}${this.step}`, memory, `${this.pipelines} pipelines`];
    if (this.end !== "") parts.push(this.end);
    else if (document.hidden) parts.push("page hidden");
    if (this.errors > 0) parts.push(`error: ${this.firstError}`);
    keep([parts.join("; ").slice(0, LINE_MAX), ...this.before]);
  }
}

/** Bytes of one block of `format` and the block's side in texels: colour formats name their channels and bits, compressed ones their block. */
function blockOf(format: string): { bytes: number; wide: number; high: number } {
  const astc = /^astc-(\d+)x(\d+)/.exec(format);
  if (astc !== null) return { bytes: 16, wide: Number(astc[1]), high: Number(astc[2]) };
  if (/^(bc[14]-|etc2-rgb8|eac-r11)/.test(format)) return { bytes: 8, wide: 4, high: 4 };
  if (/^(bc|etc2|eac)/.test(format)) return { bytes: 16, wide: 4, high: 4 };
  const plain = /^(rgba|bgra|rg|r)(8|16|32)(?!b10)/.exec(format);
  // What is left packs its texel into 4 bytes: 24 and 32 bit depth, rgb10a2, rg11b10, rgb9e5.
  const bytes = plain === null ? 4 : (plain[1]!.length * Number(plain[2])) / 8;
  return { bytes: format === "depth16unorm" ? 2 : bytes, wide: 1, high: 1 };
}

type TextureAsked = { size: { width: number; height?: number; depthOrArrayLayers?: number }; format: string; mipLevelCount?: number; sampleCount?: number };

/** The bytes a texture made as `asked` takes, its mip levels and samples too; what the driver adds is not known here. */
function textureBytes({ size, format, mipLevelCount = 1, sampleCount = 1 }: TextureAsked): number {
  const { bytes, wide, high } = blockOf(format);
  const layers = size.depthOrArrayLayers ?? 1;
  let sum = 0;
  for (let level = 0; level < mipLevelCount; level++) {
    const across = Math.ceil(Math.max(1, size.width >> level) / wide);
    const down = Math.ceil(Math.max(1, (size.height ?? 1) >> level) / high);
    sum += across * down * layers * bytes * sampleCount;
  }
  return sum;
}

/** Tells `trail` of every texture, buffer and pipeline `device` makes from here on, and of every call it refuses. */
export function followDevice(device: object, trail: GpuTrail): void {
  const watch = <Asked>(name: string, made: (asked: Asked, result: object) => void): void => {
    const make: unknown = Reflect.get(device, name);
    if (typeof make !== "function") return;
    Reflect.set(device, name, (asked: Asked) => {
      const result: object = Reflect.apply(make, device, [asked]);
      made(asked, result);
      return result;
    });
  };
  const hold = (kind: GpuMemory, bytes: number, thing: object): void => {
    trail.holds(kind, bytes);
    const destroy: unknown = Reflect.get(thing, DESTROY);
    if (typeof destroy !== "function") return;
    let left = bytes;
    Reflect.set(thing, DESTROY, () => {
      if (left > 0) trail.holds(kind, -left);
      left = 0;
      Reflect.apply(destroy, thing, []);
    });
  };
  watch<TextureAsked>(MAKE_TEXTURE, (asked, texture) => hold("textures", textureBytes(asked), texture));
  watch<{ size: number }>("createBuffer", (asked, buffer) => hold("buffers", asked.size, buffer));
  for (const name of ["createRenderPipeline", "createRenderPipelineAsync", "createComputePipeline", "createComputePipelineAsync"]) watch(name, () => trail.pipelineMade());
  if (device instanceof EventTarget) device.addEventListener("uncapturederror", (event) => trail.error(String(Reflect.get(Object(Reflect.get(event, "error")), "message"))));
}
