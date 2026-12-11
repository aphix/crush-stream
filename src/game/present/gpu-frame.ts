import * as THREE from "three";
import type { Upscaler } from "@pmndrs/upscaler";
import type { WebGPURenderer } from "three/webgpu";

/** The smallest share of the canvas (per side) the scene is drawn at: Scale's 0.25 floor on Auto's largest canvas (1.5) is 0.17. */
const MIN_FRACTION = 0.1;

/** The share of the canvas the upscaled pipeline kept ready is made at: a middle rung, resized to the one asked when it takes over, so waiting costs the smaller targets. */
const WARM_FRACTION = 0.5;

/**
 * What one drawn frame is on the WebGPU path: a pipeline that renders the scene (through the upscaler or not, then the post chain) to the canvas. `setFraction` resizes the scene pass of an upscaling
 * pipeline in place; `prepare` compiles what its scene pass draws (a pipeline made for the same scene is prepared while the live one still draws).
 */
export type FramePipeline = { render(): void; setFraction(fraction: number): void; dispose(): void; prepare?(): Promise<void>; upscaler?(): Upscaler | null };

/** The post chain a frame runs: none (off, minimal), the low tier's, or the high tier's (also ultra's). */
export type PostKind = "none" | "low" | "high";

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

/** A booted WebGPU renderer, its frame, the adapter's name (what `deviceClass` reads in place of a GL renderer string) and how to hear that its device was lost. */
export type WebGpuBoot = { renderer: WebGPURenderer; frame: GpuFrame; adapterName: string; onLost(listener: (loss: DeviceLoss) => void): void };

/** A pipeline and what it was built for. */
type Built = { pipeline: FramePipeline; upscaled: boolean; fraction: number; kind: PostKind; scene: THREE.Scene; camera: THREE.Camera };

/** A pipeline being prepared: `ready` once its compile has settled, `dropped` once nothing wants it (it is then let go as soon as it is ready). */
type Preparing = Built & { ready: boolean; dropped: boolean; speculative: boolean };

/**
 * The WebGPU frame: the pipeline is built on the first draw. When upscaling or the post chain is switched for the scene and camera already drawn, the new pipeline is prepared (its materials compiled for
 * its scene pass, asynchronously) while the live one keeps drawing, and takes over on the first draw after that; three would otherwise create every material's pipeline inside that first draw (about ten
 * seconds of no frames on the open world). A different scene or camera is built and drawn at once.
 */
export class GpuFrame {
  /** The composite's strengths: `PostFX.render` writes them, the pipeline reads them. */
  readonly drive = new PostDrive();
  private readonly makePipeline: PipelineMaker;
  private live: Built | null = null;
  private preparing: Preparing | null = null;
  private upscaled = false;
  private fraction = 1;
  private kind: PostKind = "none";
  private swapped = 0;
  private warmsAhead = false;

  constructor(makePipeline: PipelineMaker) {
    this.makePipeline = makePipeline;
  }

  /** Whether the scene is drawn at `fraction` (0 to 1) of the canvas per side and reconstructed by the upscaler. A changed fraction resizes the live pass (the upscaler follows it); only switching upscaling rebuilds the pipeline. */
  setRender(upscaled: boolean, fraction: number): void {
    this.upscaled = upscaled;
    const next = Math.min(1, Math.max(MIN_FRACTION, fraction));
    if (next === this.fraction) return;
    this.fraction = next;
    if (this.upscaled === this.live?.upscaled) this.live.pipeline.setFraction(next);
  }

  /** The post chain the next draw runs; only a changed kind rebuilds the pipeline. */
  setPost(kind: PostKind): void {
    this.kind = kind;
  }

  draw(scene: THREE.Scene, camera: THREE.Camera): void {
    this.pipelineFor(scene, camera).render();
  }

  /** The live pipeline's upscaler: null when drawing native or before the first draw. */
  upscaler(): Upscaler | null {
    return this.live?.pipeline.upscaler?.() ?? null;
  }

  dispose(): void {
    this.live?.pipeline.dispose();
    this.live = null;
    this.dropPreparing();
  }

  /** Whether the scene on the screen is not yet the one asked for (a pipeline is being prepared): the frames drawn meanwhile are the old picture's. */
  get switching(): boolean {
    return this.live !== null && (this.live.upscaled !== this.upscaled || this.live.kind !== this.kind);
  }

  /** How many times a prepared pipeline has taken over: a change means what was asked has just reached the screen. */
  get swaps(): number {
    return this.swapped;
  }

  /** From now on, while the frame draws native, an upscaled pipeline is kept prepared in the background, so the first switch to upscaling takes over at once. Call once the first frame has drawn. */
  warmAhead(): void {
    this.warmsAhead = true;
  }

  private pipelineFor(scene: THREE.Scene, camera: THREE.Camera): FramePipeline {
    const live = this.live;
    if (live !== null && live.upscaled === this.upscaled && live.kind === this.kind && live.scene === scene && live.camera === camera) {
      this.keepSpare();
      return live.pipeline;
    }
    if (live === null || live.scene !== scene || live.camera !== camera) {
      this.dropPreparing();
      live?.pipeline.dispose();
      this.live = this.build(scene, camera, this.upscaled, this.fraction);
      return this.live.pipeline;
    }
    const preparing = this.preparing;
    if (preparing !== null && preparing.upscaled === this.upscaled && preparing.kind === this.kind) {
      preparing.speculative = false;
      return preparing.ready ? this.takeOver(live, preparing) : live.pipeline;
    }
    this.dropPreparing();
    const next = this.prepareNext(this.build(scene, camera, this.upscaled, this.fraction), false);
    return next.ready ? this.takeOver(live, next) : live.pipeline;
  }

  /** The live pipeline is what is asked for: a pipeline prepared for a request that has gone is let go, and while drawing native one is kept ready for upscaling. */
  private keepSpare(): void {
    const live = this.live!;
    const spare = this.preparing;
    if (spare !== null && (!spare.speculative || spare.kind !== live.kind || live.upscaled)) this.dropPreparing();
    if (this.preparing === null && this.warmsAhead && !live.upscaled) this.prepareNext(this.build(live.scene, live.camera, true, WARM_FRACTION), true);
  }

  private prepareNext(built: Built, speculative: boolean): Preparing {
    const next: Preparing = { ...built, ready: built.pipeline.prepare === undefined, dropped: false, speculative };
    this.preparing = next;
    if (!next.ready) void this.prepare(next);
    return next;
  }

  private build(scene: THREE.Scene, camera: THREE.Camera, upscaled: boolean, fraction: number): Built {
    const pipeline = this.makePipeline(scene, camera, upscaled, fraction, this.kind, this.drive);
    return { pipeline, upscaled, fraction, kind: this.kind, scene, camera };
  }

  private takeOver(live: Built, next: Preparing): FramePipeline {
    live.pipeline.dispose();
    this.live = next;
    this.preparing = null;
    this.swapped++;
    if (next.fraction !== this.fraction) next.pipeline.setFraction(this.fraction);
    return next.pipeline;
  }

  /** A pipeline whose compile fails is taken as it is (its first draw then compiles what is left, as it did before). */
  private async prepare(next: Preparing): Promise<void> {
    try {
      await next.pipeline.prepare?.();
    } catch (err) {
      console.error("Crush Stream pipeline compile failed", err);
    }
    next.ready = true;
    if (next.dropped) next.pipeline.dispose();
  }

  private dropPreparing(): void {
    const preparing = this.preparing;
    if (preparing === null) return;
    this.preparing = null;
    preparing.dropped = true;
    if (preparing.ready) preparing.pipeline.dispose();
  }
}
