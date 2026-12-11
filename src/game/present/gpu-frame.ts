import type * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import { UPSCALE_MAX, UPSCALE_OFF } from "../kernel/renderer-kind.ts";

/** What one drawn frame is on the WebGPU path: a pipeline that renders the scene (through the upscaler or not) to the canvas. */
export type FramePipeline = { render(): void; dispose(): void };

/** Builds the pipeline for `scene` seen by `camera` at upscale `ratio` (1: no upscale). */
type PipelineMaker = (scene: THREE.Scene, camera: THREE.Camera, ratio: number) => FramePipeline;
/** The adapter's name (what `deviceClass` reads in place of a GL renderer string) and the device already requested from it, so the renderer never takes a canvas context of its own to fall back on. */
export type GpuDevice = { name: string; device: object };

/** A booted WebGPU renderer, its frame and the adapter's name (what `deviceClass` reads in place of a GL renderer string). */
export type WebGpuBoot = { renderer: WebGPURenderer; frame: GpuFrame; adapterName: string };

/** The WebGPU frame: the pipeline is built on the first draw and again only when the upscale ratio, the scene or the camera is not the one it was built for. */
export class GpuFrame {
  private readonly makePipeline: PipelineMaker;
  private pipeline: FramePipeline | null = null;
  private ratio = UPSCALE_OFF;
  private builtRatio = UPSCALE_OFF;
  private builtScene: THREE.Scene | null = null;
  private builtCamera: THREE.Camera | null = null;

  constructor(makePipeline: PipelineMaker) {
    this.makePipeline = makePipeline;
  }

  /** The ratio the render is upscaled by: 1 is off, up to `UPSCALE_MAX`. Takes effect at the next draw, and only a changed ratio rebuilds the pipeline. */
  setUpscale(ratio: number): void {
    this.ratio = Math.min(UPSCALE_MAX, Math.max(UPSCALE_OFF, ratio));
  }

  draw(scene: THREE.Scene, camera: THREE.Camera): void {
    this.pipelineFor(scene, camera).render();
  }

  dispose(): void {
    this.pipeline?.dispose();
    this.pipeline = null;
  }

  private pipelineFor(scene: THREE.Scene, camera: THREE.Camera): FramePipeline {
    if (this.pipeline !== null && this.builtRatio === this.ratio && this.builtScene === scene && this.builtCamera === camera) return this.pipeline;
    this.pipeline?.dispose();
    this.pipeline = this.makePipeline(scene, camera, this.ratio);
    this.builtRatio = this.ratio;
    this.builtScene = scene;
    this.builtCamera = camera;
    return this.pipeline;
  }
}
