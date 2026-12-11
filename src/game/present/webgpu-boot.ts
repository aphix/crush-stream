import * as THREE from "three";
import { bool, mrt, output, pass, vec4 } from "three/tsl";
import { NodeMaterial, PointsNodeMaterial, RenderPipeline, WebGPUBackend, WebGPURenderer, type Node } from "three/webgpu";
import { upscale } from "@pmndrs/upscaler";
import { GPU_POWER_PREFERENCE, notYetOnWebGpu, UPSCALE_OFF } from "../kernel/renderer-kind.ts";
import { provideSurfaceNodes } from "../vehicle/material-class-nodes.ts";
import { materialProperty } from "../vehicle/node-parts.ts";
import { applyNodePatches, hasUnportedHook } from "../vehicle/material-seam.ts";
import { provideCardboardNodes } from "./cardboard-nodes.ts";
import { provideCarLookNodes } from "./car-look-nodes.ts";
import { provideGroundNodes } from "./ground-nodes.ts";
import { GpuFrame, type FramePipeline, type GpuDevice, type PostDrive, type PostKind, type WebGpuBoot } from "./gpu-frame.ts";
import { composeFrame } from "./post-nodes.ts";
import { nodeFormOf } from "./shader-port.ts";
import { provideSkyNodes } from "./sky-nodes.ts";
import { budgetedVelocity, budgetVelocityAttributes } from "./velocity-nodes.ts";

/** What the WebGL renderer is given (`makeRenderer`): the clear colour, ACES at the game's exposure, PCF shadows. */
const CLEAR_COLOR = 0x12141a;
const TONE_MAPPING_EXPOSURE = 1.45;

/**
 * The frame at `ratio` with the post chain `kind`: the scene pass alone at 1, else the scene drawn at 1/ratio of the canvas and reconstructed to it by the upscaler (the velocity it
 * writes is `budgetedVelocity`). The post chain, when there is one, takes bloom and the boost's taps from the render-resolution scene and everything else from the upscaled colour.
 */
function makeFramePipeline(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, ratio: number, kind: PostKind, drive: PostDrive): FramePipeline {
  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const sceneColour = scenePass.getTextureNode("output");
  const disposers: (() => void)[] = [() => scenePass.dispose()];
  let colour: Node<"vec4"> = scenePass;
  if (ratio > UPSCALE_OFF) {
    const velocity = budgetedVelocity();
    scenePass.setMRT(mrt({ output, velocity }));
    scenePass.setResolutionScale(1 / ratio);
    const upscaled = upscale(sceneColour, scenePass.getTextureNode("depth"), scenePass.getTextureNode("velocity"), camera, { velocityNode: velocity });
    disposers.push(() => upscaled.dispose());
    colour = upscaled;
  }
  if (kind === "none") pipeline.outputNode = colour;
  else {
    const post = composeFrame({ colour, scene: sceneColour, kind, drive }, renderer.toneMapping, renderer.outputColorSpace);
    pipeline.outputColorTransform = false;
    pipeline.outputNode = post.output;
    disposers.push(post.dispose);
  }
  return {
    render: () => pipeline.render(),
    dispose: () => {
      pipeline.dispose();
      for (const dispose of disposers) dispose();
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
 * hook with no node form that it does nothing, gives a `ShaderMaterial` that has a port (`portShader`) its node material, and one that has none a material that draws nothing, in place of three's error on every build.
 */
export function installNodePatches(library: MaterialLibrary): void {
  const stock = library.fromMaterial.bind(library);
  library.fromMaterial = (material) => {
    const ported = nodeFormOf(material);
    if (ported !== null) return ported;
    const built = stock(material);
    if (built === null) return discardingNodeMaterial(material);
    if (built !== material && built instanceof NodeMaterial) {
      // A point is one pixel on WebGPU: its sprite map has no uv to read there, and three reads the map off the source material.
      if (built instanceof PointsNodeMaterial) built.colorNode = vec4(materialProperty("color", "color"), 1);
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
  provideSkyNodes();
  provideGroundNodes();
  provideCarLookNodes();
  installNodePatches(renderer.library);
  budgetVelocityAttributes(renderer);
  return { renderer, frame: new GpuFrame((scene, camera, ratio, kind, drive) => makeFramePipeline(renderer, scene, camera, ratio, kind, drive)), adapterName: gpu.name };
}
