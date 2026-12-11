import * as THREE from "three";
import { bool, pass } from "three/tsl";
import { NodeMaterial, RenderPipeline, WebGPUBackend, WebGPURenderer } from "three/webgpu";
import { upscaleScene } from "@pmndrs/upscaler";
import { GPU_POWER_PREFERENCE, notYetOnWebGpu, UPSCALE_OFF } from "../kernel/renderer-kind.ts";
import { provideSurfaceNodes } from "../vehicle/material-class-nodes.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { provideCardboardNodes } from "./cardboard-nodes.ts";
import { GpuFrame, type FramePipeline, type WebGpuBoot } from "./gpu-frame.ts";

/** What the WebGL renderer is given (`makeRenderer`): the clear colour, ACES at the game's exposure, PCF shadows. */
const CLEAR_COLOR = 0x12141a;
const TONE_MAPPING_EXPOSURE = 1.45;

/** The frame at `ratio`: the scene pass alone at 1, else the scene drawn at 1/ratio of the canvas and reconstructed to it by the upscaler. */
function makeFramePipeline(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, ratio: number): FramePipeline {
  const pipeline = new RenderPipeline(renderer);
  if (ratio <= UPSCALE_OFF) {
    pipeline.outputNode = pass(scene, camera);
    return { render: () => pipeline.render(), dispose: () => pipeline.dispose() };
  }
  const upscaled = upscaleScene(scene, camera, { ratio });
  pipeline.outputNode = upscaled;
  return {
    render: () => pipeline.render(),
    dispose: () => {
      pipeline.dispose();
      upscaled.dispose();
    },
  };
}

/** A node material that discards every fragment: what a hand-written GLSL `ShaderMaterial` (the sky dome, the mark stamps) draws as until it is ported. */
function discardingNodeMaterial(source: THREE.Material): NodeMaterial {
  notYetOnWebGpu(`the GLSL ShaderMaterial "${source.name || source.type}"`);
  const material = new NodeMaterial();
  material.maskNode = bool(false);
  return material;
}

/**
 * Makes every node material the renderer builds from a game material wear that material's node patches (`patchMaterial`), and gives a material
 * with no node form (`ShaderMaterial`) one that draws nothing, in place of three's error on every build.
 */
function installNodePatches(renderer: WebGPURenderer): void {
  const library = renderer.library;
  const stock = library.fromMaterial.bind(library);
  library.fromMaterial = (material) => {
    const built = stock(material);
    if (built === null) return discardingNodeMaterial(material);
    if (built !== material) applyNodePatches(material, built);
    return built;
  };
}

/**
 * Makes three's WebGPU renderer on the game's canvas and waits for its device. Null, with a warning, when three chose its WebGL2 backend instead
 * (the upscaler needs the WebGPU one): the caller then draws as the game always has.
 */
export async function bootWebGpu(canvas: HTMLCanvasElement, adapterName: string): Promise<WebGpuBoot | null> {
  const renderer = new WebGPURenderer({ canvas, antialias: false, alpha: false, powerPreference: GPU_POWER_PREFERENCE, trackTimestamp: true });
  await renderer.init();
  if (!(renderer.backend instanceof WebGPUBackend)) {
    console.warn("WebGPU path: three chose its WebGL2 backend; drawing with the WebGL renderer instead");
    renderer.dispose();
    return null;
  }
  renderer.setClearColor(CLEAR_COLOR, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = TONE_MAPPING_EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  provideSurfaceNodes();
  provideCardboardNodes();
  installNodePatches(renderer);
  return { renderer, frame: new GpuFrame((scene, camera, ratio) => makeFramePipeline(renderer, scene, camera, ratio)), adapterName };
}
