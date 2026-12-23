import * as THREE from "three";
import type { Upscaler } from "@pmndrs/upscaler";
import type { WebGPURenderer } from "three/webgpu";
import { NO_MOTION } from "../vehicle/seat-motion.ts";
import type { OtherLook } from "./look-chains.ts";

/** The smallest share of the canvas (per side) the scene is drawn at: Scale's 0.25 floor on Auto's largest canvas (1.5) is 0.17. */
const MIN_FRACTION = 0.1;

/**
 * What one drawn frame is on the WebGPU path: a pipeline that renders the scene (through the upscaler or not, then the post chain) to the canvas. `setFraction` resizes the scene pass of an upscaling
 * pipeline in place; `setPost` changes the post chain after the scene pass; `compile` makes what its scene pass draws; `prime` draws every post chain once; `compileLooks` makes the other look of what its
 * scene pass has drawn (`LookChains.buildOthers`); `reset` puts the renderer's target and outputs back to the canvas's.
 */
export type FramePipeline = {
  render(): void;
  setFraction(fraction: number): void;
  setPost(kind: PostKind): void;
  compile(): Promise<void>;
  prime(): void;
  compileLooks(other: OtherLook, step: () => Promise<boolean>): Promise<void>;
  reset(): void;
  dispose(): void;
  upscaler?(): Upscaler | null;
};

/** The post chain a frame runs: none (off, minimal), the low tier's, or the high tier's (also ultra's). */
export type PostKind = "none" | "low" | "high";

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
  letterbox = 0;
  /** The blue noise's phase (0 to 1), stepped each frame. */
  phase = 0;
  readonly center = new THREE.Vector2(0.5, 0.5);
}

/** Builds the pipeline for `scene` seen by `camera`, upscaling from `fraction` of the canvas per side when `upscaled`, with the post chain `kind`, whose strengths it reads from `drive`. */
type PipelineMaker = (scene: THREE.Scene, camera: THREE.Camera, upscaled: boolean, fraction: number, kind: PostKind, drive: PostDrive) => FramePipeline;
/** The adapter's name (what `deviceClass` reads in place of a GL renderer string) and the device already requested from it, so the renderer never takes a canvas context of its own to fall back on. */
export type GpuDevice = { name: string; device: object };

/** What the browser said of a lost device: its message and its reason (null when it gave none). */
export type DeviceLoss = { message: string; reason: string | null };

/** A booted WebGPU renderer, its frame, the adapter's name (what `deviceClass` reads in place of a GL renderer string), whether its render passes are timed (the device has `timestamp-query`), how to hear that its device was lost, and its PMREM prefilter for the outdoor environments. */
export type WebGpuBoot = { renderer: WebGPURenderer; frame: GpuFrame; adapterName: string; timed: boolean; onLost(listener: (loss: DeviceLoss) => void): void; prefilter(equirect: THREE.Texture): THREE.Texture };

/** A pipeline and the post chain it last ran. */
type Kept = { pipeline: FramePipeline; kind: PostKind };

/**
 * The WebGPU frame. The native pipeline and the upscaled one are both built for the scene and camera drawn and kept for the page's life, so a Scale switch only picks which draws; `compile`
 * makes both ready (three keys a material's pipeline by the pass that draws it, so only the passes drawn later are worth compiling). A different scene or camera builds both again.
 */
export class GpuFrame {
  /** The composite's strengths: `PostFX.render` writes them, the pipeline reads them. */
  readonly drive = new PostDrive();
  private readonly makePipeline: PipelineMaker;
  private native: Kept | null = null;
  private upscaledKept: Kept | null = null;
  private builtScene: THREE.Scene | null = null;
  private builtCamera: THREE.Camera | null = null;
  private upscaled = false;
  private drawn = 0;
  private fraction = 1;
  private kind: PostKind = "none";
  private compiling: Promise<void> = Promise.resolve();

  constructor(makePipeline: PipelineMaker) {
    this.makePipeline = makePipeline;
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
    this.drawn++;
    this.pickFor(scene, camera).pipeline.render();
  }

  /** The number of the frame being drawn, the same in every render of the scene it makes (the shadow pass's too), for what keeps last frame's data for the upscaler; `NO_MOTION` when drawing native, which reads none. */
  get motionFrame(): number {
    return this.upscaled ? this.drawn : NO_MOTION;
  }

  /** The drawing pipeline's upscaler: null when drawing native or before the first draw. */
  upscaler(): Upscaler | null {
    return (this.upscaled ? this.upscaledKept : this.native)?.pipeline.upscaler?.() ?? null;
  }

  /** Puts the renderer's target and outputs back to the canvas's: a compile in flight leaves its pass's on it between its steps, for whatever draws next. */
  clean(): void {
    this.native?.pipeline.reset();
  }

  /** Compiles what the scene pass of each pipeline draws, one pipeline after another and one call after another. Resolves when both are ready; a failed compile is logged, and the first draw makes what is left. */
  async compile(scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
    this.build(scene, camera);
    await this.inTurn((pipeline) => pipeline.compile());
  }

  /** Under the boot veil every post chain of both pipelines draws once, as the GLSL chain's do (`PostFX.prime`): its shaders, targets and pipelines are made there, not in the frame a tier first picks it. */
  async prime(): Promise<void> {
    await this.inTurn(async (pipeline) => pipeline.prime());
  }

  /** Makes ready the look a change of FX tier would give what each pipeline has drawn (`other` puts it on a material), a few ms at a time with `step` between, so the switch builds nothing. `step` answering false ends it. */
  async compileLooks(other: OtherLook, step: () => Promise<boolean>): Promise<void> {
    await this.inTurn((pipeline) => pipeline.compileLooks(other, step));
  }

  dispose(): void {
    this.native?.pipeline.dispose();
    this.upscaledKept?.pipeline.dispose();
    this.native = null;
    this.upscaledKept = null;
  }

  /** `work` on both pipelines once the compiles asked for before it are done. */
  private inTurn(work: (pipeline: FramePipeline) => Promise<void>): Promise<void> {
    this.compiling = this.workBoth(this.compiling, work);
    return this.compiling;
  }

  private async workBoth(turn: Promise<void>, work: (pipeline: FramePipeline) => Promise<void>): Promise<void> {
    await turn;
    for (const kept of [this.native, this.upscaledKept]) {
      try {
        if (kept !== null) await work(kept.pipeline);
      } catch (err) {
        console.error("Crush Stream pipeline compile failed", err);
      }
    }
  }

  private pickFor(scene: THREE.Scene, camera: THREE.Camera): Kept {
    this.build(scene, camera);
    const kept = this.upscaled ? this.upscaledKept! : this.native!;
    if (kept.kind !== this.kind) {
      kept.pipeline.setPost(this.kind);
      kept.kind = this.kind;
    }
    return kept;
  }

  private build(scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.native !== null && this.builtScene === scene && this.builtCamera === camera) return;
    this.dispose();
    this.native = { pipeline: this.makePipeline(scene, camera, false, this.fraction, this.kind, this.drive), kind: this.kind };
    this.upscaledKept = { pipeline: this.makePipeline(scene, camera, true, this.fraction, this.kind, this.drive), kind: this.kind };
    this.builtScene = scene;
    this.builtCamera = camera;
  }
}
