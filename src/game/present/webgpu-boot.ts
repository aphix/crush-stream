import * as THREE from "three";
import { bool, pass } from "three/tsl";
import { NodeMaterial, RenderPipeline, WebGPUBackend, WebGPURenderer } from "three/webgpu";
import { upscaleScene } from "@pmndrs/upscaler";
import { GPU_POWER_PREFERENCE, notYetOnWebGpu, UPSCALE_OFF } from "../kernel/renderer-kind.ts";
import { provideSurfaceNodes } from "../vehicle/material-class-nodes.ts";
import { applyNodePatches, hasUnportedHook } from "../vehicle/material-seam.ts";
import { provideCardboardNodes } from "./cardboard-nodes.ts";
import { provideCarLookNodes } from "./car-look-nodes.ts";
import { GpuFrame, type FramePipeline, type GpuDevice, type WebGpuBoot } from "./gpu-frame.ts";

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

/** The part of three's node library the seam wraps: the node material built from a game material, null where it has no node form. */
type MaterialLibrary = { fromMaterial(material: THREE.Material): THREE.Material | null };

/**
 * Makes every node material three builds from a game material wear that material's node patches (`patchMaterial`), says once of each GLSL
 * hook with no node form that it does nothing, and gives a material with no node form (`ShaderMaterial`) one that draws nothing, in place of three's error on every build.
 */
export function installNodePatches(library: MaterialLibrary): void {
  const stock = library.fromMaterial.bind(library);
  library.fromMaterial = (material) => {
    const built = stock(material);
    if (built === null) return discardingNodeMaterial(material);
    if (built !== material && built instanceof NodeMaterial) {
      applyNodePatches(material, built);
      if (hasUnportedHook(material)) notYetOnWebGpu(`the GLSL hook of "${material.name || material.type}"`);
    }
    return built;
  };
}

/**
 * Makes three's WebGPU renderer on the game's canvas, on the device `openWebGpu` requested, and waits for it to be ready. The device is passed so
 * three never falls back to a WebGL2 backend on this canvas (it would take the canvas's context); that it did not is asserted.
 */
export async function bootWebGpu(canvas: HTMLCanvasElement, gpu: GpuDevice): Promise<WebGpuBoot> {
  const renderer = new WebGPURenderer({ canvas, antialias: false, alpha: false, powerPreference: GPU_POWER_PREFERENCE, trackTimestamp: true, device: gpu.device });
  await renderer.init();
  if (!(renderer.backend instanceof WebGPUBackend)) throw new Error("three chose a backend other than WebGPU's on a WebGPU device");
  renderer.setClearColor(CLEAR_COLOR, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = TONE_MAPPING_EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  provideSurfaceNodes();
  provideCardboardNodes();
  provideCarLookNodes();
  installNodePatches(renderer.library);
  return { renderer, frame: new GpuFrame((scene, camera, ratio) => makeFramePipeline(renderer, scene, camera, ratio)), adapterName: gpu.name };
}
