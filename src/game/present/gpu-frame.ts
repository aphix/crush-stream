import * as THREE from "three";
import type { Upscaler } from "@pmndrs/upscaler";
import type { WebGPURenderer } from "three/webgpu";

/** The smallest share of the canvas (per side) the scene is drawn at: Scale's 0.25 floor on Auto's largest canvas (1.5) is 0.17. */
const MIN_FRACTION = 0.1;

/** What one drawn frame is on the WebGPU path: a pipeline that renders the scene (through the upscaler or not, then the post chain) to the canvas. `setFraction` resizes the scene pass of an upscaling pipeline in place. */
export type FramePipeline = { render(): void; setFraction(fraction: number): void; dispose(): void; upscaler?(): Upscaler | null };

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

/** A booted WebGPU renderer, its frame and the adapter's name (what `deviceClass` reads in place of a GL renderer string). */
export type WebGpuBoot = { renderer: WebGPURenderer; frame: GpuFrame; adapterName: string };

/** The WebGPU frame: the pipeline is built on the first draw and again only when upscaling is switched, or the post chain, the scene or the camera is not the one it was built for. */
export class GpuFrame {
  /** The composite's strengths: `PostFX.render` writes them, the pipeline reads them. */
  readonly drive = new PostDrive();
  private readonly makePipeline: PipelineMaker;
  private pipeline: FramePipeline | null = null;
  private upscaled = false;
  private builtUpscaled = false;
  private fraction = 1;
  private kind: PostKind = "none";
  private builtKind: PostKind = "none";
  private builtScene: THREE.Scene | null = null;
  private builtCamera: THREE.Camera | null = null;

  constructor(makePipeline: PipelineMaker) {
    this.makePipeline = makePipeline;
  }

  /** Whether the scene is drawn at `fraction` (0 to 1) of the canvas per side and reconstructed by the upscaler. A changed fraction resizes the live pass (the upscaler follows it); only switching upscaling rebuilds the pipeline. */
  setRender(upscaled: boolean, fraction: number): void {
    this.upscaled = upscaled;
    const next = Math.min(1, Math.max(MIN_FRACTION, fraction));
    if (next === this.fraction) return;
    this.fraction = next;
    if (this.upscaled === this.builtUpscaled) this.pipeline?.setFraction(next);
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
    return this.pipeline?.upscaler?.() ?? null;
  }

  dispose(): void {
    this.pipeline?.dispose();
    this.pipeline = null;
  }

  private pipelineFor(scene: THREE.Scene, camera: THREE.Camera): FramePipeline {
    if (this.pipeline !== null && this.builtUpscaled === this.upscaled && this.builtKind === this.kind && this.builtScene === scene && this.builtCamera === camera) return this.pipeline;
    this.pipeline?.dispose();
    this.pipeline = this.makePipeline(scene, camera, this.upscaled, this.fraction, this.kind, this.drive);
    this.builtUpscaled = this.upscaled;
    this.builtKind = this.kind;
    this.builtScene = scene;
    this.builtCamera = camera;
    return this.pipeline;
  }
}
