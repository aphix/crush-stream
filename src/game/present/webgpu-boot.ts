import * as THREE from "three";
import { bool, pass } from "three/tsl";
import { NodeMaterial, RenderPipeline, ShadowNode, WebGPUBackend, WebGPURenderer, type Node, type RenderTarget } from "three/webgpu";
import { upscale, type UpscalerNode } from "@pmndrs/upscaler";
import { notYetOnWebGpu } from "../kernel/renderer-kind.ts";
import { inTurn, once, type Turn } from "../kernel/scalar.ts";
import { applyNodePatches, hasUnportedHook } from "../vehicle/material-seam.ts";
import { pageDeviceClass } from "./auto-fx.ts";
import { GpuFrame, PostChains, type DeviceLoss, type FramePipeline, type GpuDevice, type PostDrive, type PostKind, type WebGpuBoot } from "./gpu-frame.ts";
import { effectsAsked, type FrameEffects } from "./frame-effects.ts";
import { measureGpuCost } from "./gpu-cost.ts";
import { replaysDraws, webkitVersion } from "./gpu-adapter.ts";
import { MAKE_TEXTURE, type GpuTrail } from "./gpu-trail.ts";
import { sendAttributesOnChange, sendUniformsOnChange } from "./gpu-writes.ts";
import { LookChains } from "./look-chains.ts";
import { environmentPrefilter } from "./look-env-gpu.ts";
import { observeGameUpdates } from "./observer-seam.ts";
import { provideNodePatches } from "./node-patches.ts";
import type { SceneMotion } from "./motion-blur.ts";
import { composeFrame } from "./post-nodes.ts";
import { SceneEnvironment } from "./scene-environment.ts";
import { StreetMirror } from "./street-mirror.ts";
import { nodeFormOf } from "./shader-port.ts";
import { splitSlotNodes } from "./slot-nodes.ts";
import { endUntoned, renderUntoned, skipToneMapping } from "./untoned-nodes.ts";
import { budgetedVelocity, budgetVelocityAttributes, motionOutputs, REACTIVE_OUTPUT, sceneOutputs } from "./velocity-nodes.ts";

/** What the WebGL renderer is given (`makeRenderer`): the clear colour, ACES at the game's exposure, PCF shadows. */
const CLEAR_COLOR = 0x12141a;
const TONE_MAPPING_EXPOSURE = 1.45;

/** The renderer the frame's pipelines draw with, and what the game keeps beside it. */
type FrameRenderer = { renderer: WebGPURenderer; looks: LookChains; environment: SceneEnvironment; mirror: StreetMirror; turn: Turn; effects: FrameEffects };

/** Runs `compile` as a render inside another render (which the scene pass is, drawn by its pipeline's quad): three keeps a draw's buffers apart by that depth, so a compile outside made a set the frames never used. */
function insideARender(renderer: WebGPURenderer, compile: () => Promise<void>): Promise<void> {
  const DEPTH = "_callDepth";
  const step = (by: number): void => void Reflect.set(renderer, DEPTH, Reflect.get(renderer, DEPTH) + by);
  step(1);
  try {
    return compile();
  } finally {
    // The compile has only begun, and three has added its own to the depth, to be taken off at its end: a depth written back here would come out one lower each time.
    step(-1);
  }
}

/** Runs `start` with nothing in `scene` left out for being outside the camera's view: what a compile leaves out builds its shader in the frame that first sees it, and never got its other look (`LookChains`). */
function allInView<T>(scene: THREE.Scene, start: () => T): T {
  const culled: THREE.Object3D[] = [];
  scene.traverse((object) => {
    if (!object.frustumCulled) return;
    object.frustumCulled = false;
    culled.push(object);
  });
  try {
    return start();
  } finally {
    for (const object of culled) object.frustumCulled = true;
  }
}

/** A post chain on a render pipeline of its own, kept with it (`PostChains`): one pipeline given another chain's output builds its shader and the bloom's again. `toneMaps`: the pipeline tone maps, the chain does not. */
function postChain(renderer: WebGPURenderer, chain: { output: Node<"vec4">; dispose(): void }, toneMaps: boolean): { output: RenderPipeline; dispose(): void } {
  const output = new RenderPipeline(renderer, chain.output);
  output.outputColorTransform = toneMaps;
  return {
    output,
    dispose: () => {
      output.dispose();
      chain.dispose();
    },
  };
}

/**
 * One frame pipeline: the scene pass alone or, when `upscaled`, the scene drawn at `fraction` of the canvas per side and reconstructed to the canvas by the upscaler (the velocity it writes is
 * `budgetedVelocity`), then the post chain `kind` (`setPost`). The post chain takes bloom and the boost's taps from the render-resolution scene and everything else from the upscaled colour.
 * With `samples` the pass resolves its colour as it ends and keeps neither multisampled texture: nothing reads the scene's depth after a native pass.
 * The scene pass, and so every material's pipeline compiled for it, outlives a change of post chain.
 */
export function makeFramePipeline({ renderer, looks, environment, mirror, turn, effects }: FrameRenderer, scene: THREE.Scene, camera: THREE.Camera, upscaled: boolean, fraction: number, samples: number, kind: PostKind, drive: PostDrive): FramePipeline {
  const scenePass = pass(scene, camera, { samples, storeMultisampledColorBuffer: false, storeMultisampledDepthBuffer: false });
  const sceneColour = scenePass.getTextureNode("output");
  const disposers: (() => void)[] = [() => scenePass.dispose()];
  let colour: Node<"vec4"> = scenePass;
  let upscaler: UpscalerNode | null = null;
  if (upscaled) {
    const velocity = budgetedVelocity(drive);
    scenePass.setMRT(sceneOutputs(velocity, effects.blur));
    scenePass.setResolutionScale(fraction);
    const reconstructed = upscale(sceneColour, scenePass.getTextureNode("depth"), scenePass.getTextureNode("velocity"), camera, { velocityNode: velocity, reactive: scenePass.getTextureNode(REACTIVE_OUTPUT) });
    disposers.push(() => reconstructed.dispose());
    upscaler = reconstructed;
    colour = reconstructed;
  } else if (effects.blur) {
    scenePass.setMRT(motionOutputs(budgetedVelocity(drive)));
  }
  // Asked for here and not by the chain that reads it: the pass makes a target for the outputs asked for by its first draw.
  const motion: SceneMotion | null = effects.blur ? { velocity: scenePass.getTextureNode("velocity"), camera } : null;
  const chains = new PostChains((next) =>
    postChain(renderer, next === "none" ? { output: colour, dispose: () => {} } : composeFrame({ colour, scene: sceneColour, kind: next, drive, motion: next === "high" ? motion : null }, renderer.toneMapping, renderer.outputColorSpace), next === "none"),
  );
  let pipeline = chains.of(kind);
  const reset = (): void => {
    renderer.setRenderTarget(null);
    renderer.setMRT(null);
  };
  // A compile that yielded left its pass's target and MRT on the renderer (three's `_finishPreCompile`); the pipeline's quad draws to the canvas with one output.
  const draw = (chain: RenderPipeline): void => {
    reset();
    environment.follow(scene);
    endUntoned();
    mirror.draw(renderer, scene);
    reset();
    if (chain.outputColorTransform) renderUntoned(chain, scene, renderer.toneMappingExposure);
    else chain.render();
  };
  return {
    render: () => draw(pipeline),
    reset,
    compile: (staged = (start) => start()) =>
      turn(() => {
        environment.follow(scene);
        mirror.follow(scene);
        // three takes its list of draws before its first pause, so the scene is whole in view only until then.
        return insideARender(renderer, () => allInView(scene, () => staged(() => scenePass.compileAsync(renderer))));
      }),
    prime: (kinds) => {
      for (const next of kinds) draw(chains.of(next));
    },
    compileLooks: (other, step) => looks.buildOthers(scene, { target: scenePass.renderTarget, mrt: scenePass.getMRT() }, other, step),
    setPost: (next) => {
      pipeline = chains.of(next);
    },
    upscaler: () => upscaler?.upscaler ?? null,
    // The pass resizes its targets on its next draw and the upscaler reconfigures to the new input size: no rebuild.
    setFraction: (next) => {
      if (upscaled) scenePass.setResolutionScale(next);
    },
    dispose: () => {
      chains.dispose();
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
 * It also splits each texture slot's shared node by whether three reads its texture with a sampler (`splitSlotNodes`), and gives `toneMapped` off its meaning (`skipToneMapping`).
 */
export function installNodePatches(library: MaterialLibrary): void {
  splitSlotNodes();
  const stock = library.fromMaterial.bind(library);
  library.fromMaterial = (material) => {
    const ported = nodeFormOf(material);
    if (ported !== null) {
      observeGameUpdates(ported);
      return ported;
    }
    const built = stock(material);
    if (built === null) return discardingNodeMaterial(material);
    if (built !== material && built instanceof NodeMaterial) {
      applyNodePatches(material, built);
      if (!material.toneMapped) skipToneMapping(built);
      observeGameUpdates(built);
      if (hasUnportedHook(material)) notYetOnWebGpu(`the GLSL hook of "${material.name || material.type}"`);
    }
    return built;
  };
}

/**
 * three's default for a lost device only logs and marks the renderer lost, leaving the page frozen. This warns of it as the game's own message (the reason and message the browser gave), marks the renderer lost
 * as three does (it then draws nothing), and tells whoever asked through the returned function, which the page answers by building the renderer again. Whoever asks after the loss is told at once:
 * the page can ask only when its engine stands, and a device may go while the WebGPU code is still loading.
 */
export function watchDeviceLoss(renderer: WebGPURenderer): (listener: (loss: DeviceLoss) => void) => void {
  const listeners: ((loss: DeviceLoss) => void)[] = [];
  const losses: DeviceLoss[] = [];
  renderer.onDeviceLost = (info) => {
    console.warn(`WebGPU device lost (${info.reason ?? "no reason given"}): ${info.message}`);
    Reflect.set(renderer, "_isDeviceLost", true);
    const loss = { message: info.message, reason: info.reason ?? null };
    losses.push(loss);
    for (const listener of listeners) listener(loss);
  };
  return (listener) => {
    listeners.push(listener);
    for (const loss of losses) listener(loss);
  };
}

/** The method of three's shadow that makes its targets. */
const SHADOW_TARGETS = "setupRenderTarget";

/** three keeps a colour picture as large as the sun's depth map, for see-through shadows; the game has none. A phone's takes one byte a texel and not four: 48 MB less beside the 4096 map. */
const thinShadowColour = once((): true => {
  const setup: unknown = Reflect.get(ShadowNode.prototype, SHADOW_TARGETS);
  if (typeof setup !== "function") throw new Error(`three's shadow no longer makes its targets in ${SHADOW_TARGETS}`);
  Reflect.set(ShadowNode.prototype, SHADOW_TARGETS, function (this: ShadowNode, ...asked: unknown[]) {
    const made: { shadowMap: RenderTarget } = Reflect.apply(setup, this, asked);
    made.shadowMap.texture.format = THREE.RedFormat;
    return made;
  });
  return true;
});

/** Every compile of `renderer` tells `trail` how far it is. */
function followCompiles(renderer: WebGPURenderer, trail: GpuTrail): void {
  const compile = renderer.compileAsync.bind(renderer);
  renderer.compileAsync = (scene, camera, targetScene) => compile(scene, camera, targetScene, ({ loaded, total }) => trail.compiled(loaded, total));
}

/** The method of three's renderer that lists one draw for the compile under way. */
const LIST_DRAW = "_createObjectPipeline";

/**
 * three's compile walks its list of draws for seconds, a shader at a time, and cannot be told to stop. Returns what ends every compile of `renderer`, one under way and any to come: its list is emptied, so it
 * ends as it does at the list's end, with the pipelines it has asked the GPU for. Freed while one walked on, the renderer built pipelines without targets and counted uses of programs it had let go.
 */
export function endableCompiles(renderer: WebGPURenderer): () => void {
  const list: unknown = Reflect.get(renderer, LIST_DRAW);
  if (typeof list !== "function") throw new Error(`three's renderer no longer lists a compile's draws in ${LIST_DRAW}`);
  let ended = false;
  let listed: unknown[] = [];
  Reflect.set(renderer, LIST_DRAW, (...draw: unknown[]) => {
    Reflect.apply(list, renderer, draw);
    const under: unknown = Reflect.get(renderer, "_compilationPromises");
    if (!Array.isArray(under)) return;
    listed = under;
    if (ended) listed.length = 0;
  });
  return () => {
    ended = true;
    listed.length = 0;
  };
}

/** From this WebKit on, a transient attachment, which has no memory behind it, loses the device when it is cleared (WebKit bug 323873), and from the next it does not. */
const TRANSIENT_BREAKS = 27.01;
const TRANSIENT_HOLDS = 28;

/** On a WebKit that breaks on them, the multisampled textures three would make transient get memory of their own: a Mac's, and an iPad's with a trackpad, since a phone's scene has none. */
export function backAttachments(device: GpuDevice["device"]): void {
  const version = webkitVersion();
  if (version === null || version < TRANSIENT_BREAKS || version >= TRANSIENT_HOLDS) return;
  const usage: unknown = Reflect.get(globalThis, "GPUTextureUsage");
  const transient: unknown = typeof usage === "object" && usage !== null ? Reflect.get(usage, "TRANSIENT_ATTACHMENT") : undefined;
  const make: unknown = Reflect.get(device, MAKE_TEXTURE);
  if (typeof transient !== "number" || typeof make !== "function") return;
  Object.assign(device, { [MAKE_TEXTURE]: (descriptor: { usage: number }) => Reflect.apply(make, device, [{ ...descriptor, usage: descriptor.usage & ~transient }]) });
}

/** Where a page drawn by WebGPU keeps its cost table's reader (`measureGpuCost`). */
const COST_READER = "__crushGpuCost";

/**
 * Makes three's WebGPU renderer on the game's canvas, on the device `openWebGpu` requested, and waits for it to be ready. The device is passed so
 * three never falls back to a WebGL2 backend on this canvas (it would take the canvas's context); that it did not is asserted.
 */
export async function bootWebGpu(canvas: HTMLCanvasElement, gpu: GpuDevice): Promise<WebGpuBoot> {
  backAttachments(gpu.device);
  if (pageDeviceClass(gpu.name) !== "desktop") thinShadowColour();
  // `antialias` is the canvas's, which takes one full-screen triangle; the scene's edges are its pass's (`makeFramePipeline`).
  const renderer = new WebGPURenderer({ canvas, antialias: false, alpha: false, trackTimestamp: true, device: gpu.device });
  // Before three is ready: the device was asked for before this code was loaded, and three only logs a loss nobody took over.
  const onLost = watchDeviceLoss(renderer);
  const { trail } = gpu;
  onLost((loss) => trail.lost(loss));
  followCompiles(renderer, trail);
  trail.at("starting three");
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
  sendAttributesOnChange(renderer);
  sendUniformsOnChange(renderer);
  const endCompiles = endableCompiles(renderer);
  const turn = inTurn();
  const effects = effectsAsked(window.location.search);
  const drawing = { renderer, looks: new LookChains(renderer), environment: new SceneEnvironment(), mirror: new StreetMirror(turn, replaysDraws()), turn, effects };
  const frame = new GpuFrame((scene, camera, upscaled, fraction, samples, kind, drive) => makeFramePipeline(drawing, scene, camera, upscaled, fraction, samples, kind, drive), effects.blur);
  // `await window.__crushGpuCost(240)` reads the per-pass GPU and CPU table at the page's current Scale.
  const readCost = (frames = 120): ReturnType<typeof measureGpuCost> => measureGpuCost(renderer, frame, frames);
  Reflect.set(window, COST_READER, readCost);
  const dispose = once(async () => {
    trail.freed();
    if (Reflect.get(window, COST_READER) === readCost) Reflect.deleteProperty(window, COST_READER);
    endCompiles();
    await frame.end();
    await drawing.mirror.settled();
    frame.dispose();
    await renderer.dispose();
    // three keeps this renderer until another's takes its place, and the page that listens knows the engine.
    renderer.onDeviceLost = () => {};
    // three destroys only a device it asked for itself.
    gpu.device.destroy();
  });
  // three drops its timestamp queries when the device lacks `timestamp-query`, and every resolve then answers nothing.
  const timed = Reflect.get(renderer.backend, "trackTimestamp") === true;
  if (!timed) console.warn(`WebGPU: ${gpu.name} has no timestamp-query, so a frame's GPU time is not measured and Auto Scale judges the GPU from the frame interval`);
  return { renderer, frame, mirror: drawing.mirror, trail, adapterName: gpu.name, timed, onLost, prefilter: environmentPrefilter(renderer), dispose };
}
