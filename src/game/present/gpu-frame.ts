import * as THREE from "three";
import type { Upscaler } from "@pmndrs/upscaler";
import type { WebGPURenderer } from "three/webgpu";
import { NO_MOTION } from "../vehicle/seat-motion.ts";
import type { GpuTrail } from "./gpu-trail.ts";
import type { OtherLook } from "./look-chains.ts";
import type { StreetMirror } from "./street-mirror.ts";

/** The smallest share of the canvas (per side) the scene is drawn at: Scale's 0.25 floor on Auto's largest canvas (1.5) is 0.17. */
const MIN_FRACTION = 0.1;
/** The upscaler smooths edges itself from one jittered sample a pixel: its compute passes bind no multisampled texture, and WebGPU has no depth resolve to give them. */
const UPSCALED_SAMPLES = 0;

/**
 * What one drawn frame is on the WebGPU path: a pipeline that renders the scene (through the upscaler or not, then the post chain) to the canvas. `setFraction` resizes the scene pass of an upscaling
 * pipeline in place; `setPost` changes the post chain after the scene pass; `compile` makes what its scene pass draws, `staged` run round the instant it takes its list of draws; `prime` draws the post chains of `kinds` once; `compileLooks` makes the other look of
 * what its scene pass has drawn (`LookChains.buildOthers`); `reset` puts the renderer's target and outputs back to the canvas's.
 */
export type FramePipeline = {
  compile(staged?: Staged): Promise<void>;
  render(): void;
  setFraction(fraction: number): void;
  setPost(kind: PostKind): void;
  prime(kinds: readonly PostKind[]): void;
  compileLooks(other: OtherLook, step: () => Promise<boolean>): Promise<void>;
  reset(): void;
  dispose(): void;
  upscaler?(): Upscaler | null;
};

/** Runs `start` with the scene dressed for it, and puts the scene back as `start` returns. */
export type Staged = <T>(start: () => T) => T;

/** The post chain a frame runs: none (off, minimal), the low tier's, or the high tier's (also ultra's). */
export type PostKind = "none" | "low" | "high";
const POST_KINDS: readonly PostKind[] = ["none", "low", "high"];

/**
 * One pipeline's post chains, each built the first time its kind is picked and kept until the pipeline goes: a change of FX tier (Auto's, the bench's
 * A/B blocks) swaps among them and builds no bloom targets, nodes or shaders again.
 */
export class PostChains<Output> {
  private readonly made = new Map<PostKind, { output: Output; dispose(): void }>();
  private readonly build: (kind: PostKind) => { output: Output; dispose(): void };

  constructor(build: (kind: PostKind) => { output: Output; dispose(): void }) {
    this.build = build;
  }

  of(kind: PostKind): Output {
    let chain = this.made.get(kind);
    if (chain === undefined) {
      chain = this.build(kind);
      this.made.set(kind, chain);
    }
    return chain.output;
  }

  dispose(): void {
    for (const chain of this.made.values()) chain.dispose();
    this.made.clear();
  }
}

/** How long the motion blur's shutter stands open (s): in seconds and not in frames, so 60 and 240 frames a second smear alike. */
const SHUTTER_SECONDS = 0.011;

/** The composite's strengths for this frame, written by `PostFX.render` and read by the pipeline's uniform nodes: plain numbers, so a frame writes without allocating. */
export class PostDrive {
  bloom = 0;
  vignette = 0;
  saturation = 1;
  contrast = 0;
  grade = 0;
  grain = 0;
  flash = 0;
  punch = 0;
  radial = 0;
  senses = 0;
  letterbox = 0;
  /** The blue noise's phase (0 to 1), stepped each frame. */
  phase = 0;
  /** The frame's wall time (s), and how fast what the picture follows goes (m/s): the motion blur's length. */
  frameSeconds = 0;
  pace = 0;
  shutter = SHUTTER_SECONDS;
  readonly center = new THREE.Vector2(0.5, 0.5);
  /** The number of the frame being drawn, one more each `GpuFrame.draw`. */
  drawn = 0;
}

/** Builds the pipeline for `scene` seen by `camera`, its scene pass with `samples` of MSAA, upscaling from `fraction` of the canvas per side when `upscaled`, with the post chain `kind`, whose strengths it reads from `drive`. */
type PipelineMaker = (scene: THREE.Scene, camera: THREE.Camera, upscaled: boolean, fraction: number, samples: number, kind: PostKind, drive: PostDrive) => FramePipeline;
/** The adapter's name (what `deviceClass` reads in place of a GL renderer string) and the device already requested from it, so the renderer never takes a canvas context of its own to fall back on. `trail`: what this run has done so far. */
export type GpuDevice = { name: string; device: { destroy(): void }; trail: GpuTrail };

/** What the browser said of a lost device: its message and its reason (null when it gave none). */
export type DeviceLoss = { message: string; reason: string | null };

/** A booted WebGPU renderer, its frame, the adapter's name (what `deviceClass` reads in place of a GL renderer string), whether its render passes are timed (the device has `timestamp-query`), how to hear that its device was lost, its PMREM prefilter for the outdoor environments, and how to free it all, the device too. */
export type WebGpuBoot = { renderer: WebGPURenderer; frame: GpuFrame; mirror: StreetMirror; trail: GpuTrail; adapterName: string; timed: boolean; onLost(listener: (loss: DeviceLoss) => void): void; prefilter(equirect: THREE.Texture): THREE.Texture; dispose(): Promise<void> };

/** A pipeline, the MSAA samples of its scene pass and the post chain it last ran. */
type Kept = { pipeline: FramePipeline; samples: number; kind: PostKind };

/**
 * The WebGPU frame. A native pipeline for each count of MSAA samples the FX tiers ask for (`samplesOf`) and the upscaled one (on a phone when first needed: `upscalerAtOnce`) are built for the scene and camera drawn and kept for the page's life, so a switch
 * of Scale or tier only picks which draws: a GPU pipeline is made for one sample count, and changing a pass's would make every material's again in that frame. `compile` makes them all ready.
 */
export class GpuFrame {
  /** The composite's strengths: `PostFX.render` writes them, the pipeline reads them. */
  readonly drive = new PostDrive();
  /** The MSAA samples the scene has at native size under each post chain, asked when the pipelines are built. */
  samplesOf: (kind: PostKind) => number = () => 0;
  /** Whether the upscaled pipeline is made with the native ones, asked when they are built. A phone's is made when a frame is first to be upscaled: its shaders are the scene's over again and its targets a fifth of the memory. */
  upscalerAtOnce: () => boolean = () => true;
  private readonly makePipeline: PipelineMaker;
  /** Every pipeline writes the scene's motion, not only the upscaled one. */
  private readonly alwaysMoves: boolean;
  /** The native pipeline each post chain draws with: one, shared, where their samples are the same. */
  private native: Record<PostKind, Kept> | null = null;
  private upscaledKept: Kept | null = null;
  /** The upscaled pipeline may draw: made with the native ones, or compiled since. */
  private upscalerReady = false;
  /** How the last whole compile dressed the scene, for the upscaled pipeline made after it. */
  private staged: Staged | undefined;
  /** Every pipeline built, once each. */
  private kept: readonly Kept[] = [];
  private builtScene: THREE.Scene | null = null;
  private builtCamera: THREE.Camera | null = null;
  private upscaled = false;
  private fraction = 1;
  private kind: PostKind = "none";
  private compiling: Promise<void> = Promise.resolve();
  private ended = false;

  constructor(makePipeline: PipelineMaker, alwaysMoves = false) {
    this.makePipeline = makePipeline;
    this.alwaysMoves = alwaysMoves;
  }

  /** Whether the scene is drawn at `fraction` (0 to 1) of the canvas per side and reconstructed by the upscaler. A changed fraction resizes the upscaled pass in place (the upscaler follows it). */
  setRender(upscaled: boolean, fraction: number): void {
    this.upscaled = upscaled;
    const next = Math.min(1, Math.max(MIN_FRACTION, fraction));
    if (next === this.fraction) return;
    this.fraction = next;
    this.upscaledKept?.pipeline.setFraction(next);
  }

  /** The post chain the next draw runs. */
  setPost(kind: PostKind): void {
    this.kind = kind;
  }

  draw(scene: THREE.Scene, camera: THREE.Camera): void {
    this.drive.drawn++;
    this.pickFor(scene, camera).pipeline.render();
  }

  /** The number of the frame being drawn, the same in every render of the scene it makes (the shadow pass's too), for what keeps last frame's data for the motion target; `NO_MOTION` when the pass that draws has none. */
  get motionFrame(): number {
    return (this.upscaled && this.upscalerReady) || this.alwaysMoves ? this.drive.drawn : NO_MOTION;
  }

  /** An upscaled frame is asked for and its pipeline is still being compiled: native ones are drawn meanwhile. */
  get preparing(): boolean {
    return this.upscaled && this.native !== null && !this.upscalerReady;
  }

  /** The drawing pipeline's upscaler: null when drawing native or before the first draw. */
  upscaler(): Upscaler | null {
    return this.drawing()?.pipeline.upscaler?.() ?? null;
  }

  /** The MSAA samples of the scene pass that draws; 0 before the first draw. */
  get samples(): number {
    return this.drawing()?.samples ?? 0;
  }

  /** Puts the renderer's target and outputs back to the canvas's: a compile in flight leaves its pass's on it between its steps, for whatever draws next. */
  clean(): void {
    this.kept[0]?.pipeline.reset();
  }

  /** Compiles what the scene pass of each pipeline draws, one pipeline after another and one call after another; `isReady` hears after each which share of them is. Resolves when all are ready; a failed compile is logged, and the first draw makes what is left. */
  async compile(scene: THREE.Scene, camera: THREE.Camera, staged?: Staged, isReady?: (share: number) => void): Promise<void> {
    this.staged = staged;
    this.build(scene, camera);
    let ready = 0;
    await this.inTurn(async (pipeline) => {
      await pipeline.compile(staged);
      isReady?.(++ready / this.kept.length);
    });
  }

  /** How many pipelines `compile` makes ready. */
  get pipelines(): number {
    return this.kept.length;
  }

  /** Under the boot veil every post chain each pipeline can be asked for draws once, as the GLSL chain's do (`PostFX.prime`): its shaders, targets and pipelines are made there, not in the frame a tier first picks it. */
  async prime(): Promise<void> {
    await this.inTurn(async (pipeline) => pipeline.prime(POST_KINDS.filter((kind) => pipeline === this.upscaledKept?.pipeline || pipeline === this.native?.[kind].pipeline)));
  }

  /** Makes ready the look a change of FX tier would give what each pipeline has drawn (`other` puts it on a material), a few ms at a time with `step` between, so the switch builds nothing. `step` answering false ends it. */
  async compileLooks(other: OtherLook, step: () => Promise<boolean>): Promise<void> {
    await this.inTurn((pipeline) => pipeline.compileLooks(other, step));
  }

  /** No pipeline is compiled from here on; resolves when none is under way. */
  async end(): Promise<void> {
    this.ended = true;
    await this.compiling;
  }

  dispose(): void {
    for (const { pipeline } of this.kept) pipeline.dispose();
    this.kept = [];
    this.native = null;
    this.upscaledKept = null;
    this.upscalerReady = false;
  }

  /** `work` on every pipeline once the compiles asked for before it are done. */
  private inTurn(work: (pipeline: FramePipeline) => Promise<void>): Promise<void> {
    this.compiling = this.workOnAll(this.compiling, work);
    return this.compiling;
  }

  private async workOnAll(turn: Promise<void>, work: (pipeline: FramePipeline) => Promise<void>): Promise<void> {
    await turn;
    for (const { pipeline } of this.kept) {
      if (this.ended) return;
      try {
        await work(pipeline);
      } catch (err) {
        console.error("Crush Stream pipeline compile failed", err);
      }
    }
  }

  /** The pipeline the Scale and the post chain asked for pick; null before the first draw. */
  private drawing(): Kept | null {
    return this.upscaled && this.upscalerReady ? this.upscaledKept : (this.native?.[this.kind] ?? null);
  }

  private pickFor(scene: THREE.Scene, camera: THREE.Camera): Kept {
    this.build(scene, camera);
    if (this.upscaled && this.upscaledKept === null) this.addUpscaler(scene, camera);
    const kept = this.drawing()!;
    if (kept.kind !== this.kind) {
      kept.pipeline.setPost(this.kind);
      kept.kind = this.kind;
    }
    return kept;
  }

  /** Makes the upscaled pipeline beside the native ones that draw, which go on drawing until its shaders are compiled, or have failed to be. */
  private addUpscaler(scene: THREE.Scene, camera: THREE.Camera): void {
    const made = this.make(scene, camera, true, UPSCALED_SAMPLES, this.kind);
    this.upscaledKept = made;
    this.kept = [...this.kept, made];
    const compile = async (turn: Promise<void>): Promise<void> => {
      await turn;
      if (this.ended || this.upscaledKept !== made) return;
      try {
        await made.pipeline.compile(this.staged);
      } catch (err) {
        console.error("Crush Stream upscaler compile failed", err);
      }
      if (this.upscaledKept === made) this.upscalerReady = true;
    };
    this.compiling = compile(this.compiling);
  }

  private make(scene: THREE.Scene, camera: THREE.Camera, upscaled: boolean, samples: number, kind: PostKind): Kept {
    return { pipeline: this.makePipeline(scene, camera, upscaled, this.fraction, samples, kind, this.drive), samples, kind };
  }

  private build(scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.native !== null && this.builtScene === scene && this.builtCamera === camera) return;
    this.dispose();
    const bySamples = new Map<number, Kept>();
    const nativeFor = (kind: PostKind): Kept => {
      const samples = this.samplesOf(kind);
      const kept = bySamples.get(samples) ?? this.make(scene, camera, false, samples, kind);
      bySamples.set(samples, kept);
      return kept;
    };
    this.native = { none: nativeFor("none"), low: nativeFor("low"), high: nativeFor("high") };
    this.kept = [...bySamples.values()];
    if (this.upscaled || this.upscalerAtOnce()) {
      this.upscaledKept = this.make(scene, camera, true, UPSCALED_SAMPLES, this.kind);
      this.upscalerReady = true;
      this.kept = [...this.kept, this.upscaledKept];
    }
    this.builtScene = scene;
    this.builtCamera = camera;
  }
}
