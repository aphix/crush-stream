import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import { UPSCALE_MAX, UPSCALE_OFF } from "../kernel/renderer-kind.ts";

/** What one drawn frame is on the WebGPU path: a pipeline that renders the scene (through the upscaler or not, then the post chain) to the canvas. */
export type FramePipeline = { render(): void; dispose(): void };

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

/** Builds the pipeline for `scene` seen by `camera` at upscale `ratio` (1: no upscale) with the post chain `kind`, whose strengths it reads from `drive`. */
type PipelineMaker = (scene: THREE.Scene, camera: THREE.Camera, ratio: number, kind: PostKind, drive: PostDrive) => FramePipeline;
/** The adapter's name (what `deviceClass` reads in place of a GL renderer string) and the device already requested from it, so the renderer never takes a canvas context of its own to fall back on. */
export type GpuDevice = { name: string; device: object };

/** A booted WebGPU renderer, its frame and the adapter's name (what `deviceClass` reads in place of a GL renderer string). */
export type WebGpuBoot = { renderer: WebGPURenderer; frame: GpuFrame; adapterName: string };

/** The WebGPU frame: the pipeline is built on the first draw and again only when the upscale ratio, the post chain, the scene or the camera is not the one it was built for. */
export class GpuFrame {
  /** The composite's strengths: `PostFX.render` writes them, the pipeline reads them. */
  readonly drive = new PostDrive();
  private readonly makePipeline: PipelineMaker;
  private pipeline: FramePipeline | null = null;
  private ratio = UPSCALE_OFF;
  private builtRatio = UPSCALE_OFF;
  private kind: PostKind = "none";
  private builtKind: PostKind = "none";
  private builtScene: THREE.Scene | null = null;
  private builtCamera: THREE.Camera | null = null;

  constructor(makePipeline: PipelineMaker) {
    this.makePipeline = makePipeline;
  }

  /** The ratio the render is upscaled by: 1 is off, up to `UPSCALE_MAX`. Takes effect at the next draw, and only a changed ratio rebuilds the pipeline. */
  setUpscale(ratio: number): void {
    this.ratio = Math.min(UPSCALE_MAX, Math.max(UPSCALE_OFF, ratio));
  }

  /** The post chain the next draw runs; only a changed kind rebuilds the pipeline. */
  setPost(kind: PostKind): void {
    this.kind = kind;
  }

  draw(scene: THREE.Scene, camera: THREE.Camera): void {
    this.pipelineFor(scene, camera).render();
  }

  dispose(): void {
    this.pipeline?.dispose();
    this.pipeline = null;
  }

  private pipelineFor(scene: THREE.Scene, camera: THREE.Camera): FramePipeline {
    if (this.pipeline !== null && this.builtRatio === this.ratio && this.builtKind === this.kind && this.builtScene === scene && this.builtCamera === camera) return this.pipeline;
    this.pipeline?.dispose();
    this.pipeline = this.makePipeline(scene, camera, this.ratio, this.kind, this.drive);
    this.builtRatio = this.ratio;
    this.builtKind = this.kind;
    this.builtScene = scene;
    this.builtCamera = camera;
    return this.pipeline;
  }
}
