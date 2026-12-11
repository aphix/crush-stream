import * as THREE from "three";
import { bool, pass, vec4 } from "three/tsl";
import { NodeMaterial, PointsNodeMaterial, RenderPipeline, WebGPUBackend, WebGPURenderer, type Node } from "three/webgpu";
import { upscale, type UpscalerNode } from "@pmndrs/upscaler";
import { GPU_POWER_PREFERENCE, notYetOnWebGpu } from "../kernel/renderer-kind.ts";
import { materialProperty } from "../vehicle/node-parts.ts";
import { applyNodePatches, hasUnportedHook } from "../vehicle/material-seam.ts";
import { GpuFrame, type DeviceLoss, type FramePipeline, type GpuDevice, type PostDrive, type PostKind, type WebGpuBoot } from "./gpu-frame.ts";
import { measureGpuCost } from "./gpu-cost.ts";
import { provideNodePatches } from "./node-patches.ts";
import { composeFrame } from "./post-nodes.ts";
import { nodeFormOf } from "./shader-port.ts";
import { budgetedVelocity, budgetVelocityAttributes, REACTIVE_OUTPUT, sceneOutputs } from "./velocity-nodes.ts";

/** What the WebGL renderer is given (`makeRenderer`): the clear colour, ACES at the game's exposure, PCF shadows. */
const CLEAR_COLOR = 0x12141a;
const TONE_MAPPING_EXPOSURE = 1.45;

/**
 * The frame with the post chain `kind`: the scene pass alone, or when `upscaled` the scene drawn at `fraction` of the canvas per side and reconstructed to it by the upscaler (the velocity it
 * writes is `budgetedVelocity`). The post chain, when there is one, takes bloom and the boost's taps from the render-resolution scene and everything else from the upscaled colour.
 */
function makeFramePipeline(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, upscaled: boolean, fraction: number, kind: PostKind, drive: PostDrive): FramePipeline {
  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const sceneColour = scenePass.getTextureNode("output");
  const disposers: (() => void)[] = [() => scenePass.dispose()];
  let colour: Node<"vec4"> = scenePass;
  let upscaler: UpscalerNode | null = null;
  if (upscaled) {
    const velocity = budgetedVelocity();
    scenePass.setMRT(sceneOutputs(velocity));
    scenePass.setResolutionScale(fraction);
    const reconstructed = upscale(sceneColour, scenePass.getTextureNode("depth"), scenePass.getTextureNode("velocity"), camera, { velocityNode: velocity, reactive: scenePass.getTextureNode(REACTIVE_OUTPUT) });
    disposers.push(() => reconstructed.dispose());
    upscaler = reconstructed;
    colour = reconstructed;
  }
  if (kind === "none") pipeline.outputNode = colour;
  else {
    const post = composeFrame({ colour, scene: sceneColour, kind, drive }, renderer.toneMapping, renderer.outputColorSpace);
    pipeline.outputColorTransform = false;
    pipeline.outputNode = post.output;
    disposers.push(post.dispose);
  }
  return {
    // A compile still going on when this draws leaves the renderer on its own pass's MRT after each of its steps (three's `_finishPreCompile`).
    render: () => {
      renderer.setMRT(null);
      pipeline.render();
    },
    prepare: async () => {
      const target = renderer.getRenderTarget();
      const outputs = renderer.getMRT();
      const compiled = scenePass.compileAsync(renderer);
      // The pass's compile keeps its target and MRT on the renderer until it ends: the live pipeline draws in between, so they go back now (the compile holds its own).
      renderer.setRenderTarget(target);
      renderer.setMRT(outputs);
      await compiled;
    },
    upscaler: () => upscaler?.upscaler ?? null,
    // The pass resizes its targets on its next draw and the upscaler reconfigures to the new input size: no rebuild.
    setFraction: (next) => {
      if (upscaled) scenePass.setResolutionScale(next);
    },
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
 * three's default for a lost device only logs and marks the renderer lost, leaving the page frozen. This warns of it as the game's own message (the reason and message the browser gave), marks the renderer lost
 * as three does (it then draws nothing), and tells whoever asked through the returned function, which the page answers by building the renderer again.
 */
export function watchDeviceLoss(renderer: WebGPURenderer): (listener: (loss: DeviceLoss) => void) => void {
  const listeners: ((loss: DeviceLoss) => void)[] = [];
  renderer.onDeviceLost = (info) => {
    console.warn(`WebGPU device lost (${info.reason ?? "no reason given"}): ${info.message}`);
    Reflect.set(renderer, "_isDeviceLost", true);
    for (const listener of listeners) listener({ message: info.message, reason: info.reason ?? null });
  };
  return (listener) => void listeners.push(listener);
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
  provideNodePatches();
  installNodePatches(renderer.library);
  budgetVelocityAttributes(renderer);
  const frame = new GpuFrame((scene, camera, upscaled, fraction, kind, drive) => makeFramePipeline(renderer, scene, camera, upscaled, fraction, kind, drive));
  // `await window.__crushGpuCost(240)` reads the per-pass GPU and CPU table at the page's current Scale.
  Reflect.set(window, "__crushGpuCost", (frames = 120) => measureGpuCost(renderer, frame, frames));
  return { renderer, frame, adapterName: gpu.name, onLost: watchDeviceLoss(renderer) };
}
