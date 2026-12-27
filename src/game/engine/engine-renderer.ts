import * as THREE from "three";
import { sortByProgram } from "../present/draw-order.ts";
import { GPU_POWER_PREFERENCE, pickRendererKind } from "../kernel/renderer-kind.ts";
import type { bootWebGpu } from "../present/webgpu-boot.ts";
import type { loadHdrEnvGpu } from "../present/look-env-gpu.ts";
import type { GpuDevice, WebGpuBoot } from "../present/gpu-frame.ts";

/**
 * Lit shaders skip a point or spot light's BRDF where the light adds nothing: past its range, outside its cone,
 * or at intensity 0. Every lit program carries the lamp pool's 4 head and 4 tail spots (`lamp-lights.ts`: changing
 * the count relinks every program), the impact flash and the derby winner's spot, and three ran the full BRDF
 * for each of them on every fragment. Exact: three already zeroes such a light's colour and clears `visible`.
 */
const RE_DIRECT = "RE_Direct( directLight, ";
const SKIP_DARK = `if ( directLight.visible ) ${RE_DIRECT}`;
const lightsChunk = THREE.ShaderChunk.lights_fragment_begin;
if (!lightsChunk.includes(RE_DIRECT)) throw new Error("three's lights_fragment_begin changed: re-check the dark-light skip");
if (!lightsChunk.includes(SKIP_DARK)) THREE.ShaderChunk.lights_fragment_begin = lightsChunk.replaceAll(RE_DIRECT, SKIP_DARK);

/** three moves `info.render.frame`, its key for "this geometry's buffers were looked at", on between the draw walk and the shadow pass. Held back for the pass, the pass looks only at what that walk did not. */
function shareBufferChecksWithShadows({ shadowMap, info }: THREE.WebGLRenderer): void {
  const drawShadows = shadowMap.render;
  shadowMap.render = (lights, scene, camera) => {
    info.render.frame--;
    drawShadows.call(shadowMap, lights, scene, camera);
    info.render.frame++;
  };
}

/**
 * The page's renderer: sRGB out, ACES at the game's exposure, PCF shadows; its pixel ratio is the Render scale (`PlayerQuality`). The
 * canvas has MSAA on a device of pixel ratio 1 or less, as it always has: the plain tiers (off, minimal), which draw straight to it,
 * take their edges from it. The post tiers draw the scene into their own target, antialiased at the tiers and device pixel ratios
 * `sceneSamples` picks (`engine-post.ts`).
 */
export function makeRenderer(canvas: HTMLCanvasElement, onContext?: (gl: WebGL2RenderingContext) => void): THREE.WebGLRenderer {
  // three r186 makes its own context with `alpha: true` whatever its `alpha` option says, compositing a transparent canvas.
  const context = canvas.getContext("webgl2", { alpha: false, antialias: (window.devicePixelRatio || 1) <= 1, powerPreference: GPU_POWER_PREFERENCE });
  if (!context) throw new Error("WebGL2 is not available");
  onContext?.(context);
  const renderer = new THREE.WebGLRenderer({ canvas, context });
  renderer.setClearColor(0x12141a, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.45;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  shareBufferChecksWithShadows(renderer);
  // three makes a new shadow pass for a context that came back; it hears of that first.
  canvas.addEventListener("webglcontextrestored", () => shareBufferChecksWithShadows(renderer));
  renderer.setOpaqueSort(sortByProgram((material) => renderer.properties.get(material) as object));
  return renderer;
}

/** The part of `navigator.gpu` the page asks: an adapter, whose `info` names it and which gives the device. */
type GpuAdapter = { info?: { description?: string; vendor?: string; architecture?: string }; features: Iterable<string>; requestDevice(descriptor: object): Promise<object> };
type GpuApi = { requestAdapter(options: object): Promise<GpuAdapter | null> };

function isGpuApi(value: unknown): value is GpuApi {
  return typeof value === "object" && value !== null && "requestAdapter" in value && typeof value.requestAdapter === "function";
}

/** Chrome on Windows ignores `powerPreference` and warns at every adapter request (crbug 369219127): there the GPU is the one Windows' Graphics settings give the browser. */
function runsOnWindows(): boolean {
  const hints: unknown = Reflect.get(navigator, "userAgentData");
  const platform = typeof hints === "object" && hints !== null ? Reflect.get(hints, "platform") : undefined;
  return String(platform ?? navigator.userAgent).includes("Windows");
}

/** The adapter's name and a device with every feature it has, as three would ask for one; null where the browser has no WebGPU adapter or device. The adapter's vendor, architecture and description are logged once, so a wrong GPU shows in the console. */
async function requestGpuDevice(): Promise<GpuDevice | null> {
  const gpu: unknown = Reflect.get(navigator, "gpu");
  if (!isGpuApi(gpu)) return null;
  try {
    const adapter = await gpu.requestAdapter(runsOnWindows() ? {} : { powerPreference: GPU_POWER_PREFERENCE });
    if (adapter === null) return null;
    const { description, vendor, architecture } = adapter.info ?? {};
    console.info(`WebGPU adapter: vendor "${vendor ?? ""}", architecture "${architecture ?? ""}", description "${description ?? ""}"`);
    const name = description || `${vendor ?? ""} ${architecture ?? ""}`.trim() || "WebGPU adapter";
    return { name, device: await adapter.requestDevice({ requiredFeatures: [...adapter.features] }) };
  } catch (err) {
    console.warn("WebGPU path: the adapter or device request failed", err);
    return null;
  }
}

/**
 * The WebGPU renderer, booted, when the page asked for it (`?gpu=webgpu`) and the browser gave an adapter and a device; null otherwise, and the
 * page draws with `makeRenderer` as it always has. The device is requested here, before three sees the canvas: three's own fallback to a WebGL2
 * backend would take the canvas's context with other settings than `makeRenderer`'s. The WebGPU code loads only for a page that asked.
 */
export async function openWebGpu(canvas: HTMLCanvasElement, search: string): Promise<WebGpuBoot | null> {
  if (pickRendererKind(search, true) !== "webgpu") return null;
  const gpu = await requestGpuDevice();
  if (gpu === null) {
    console.warn("WebGPU path: no adapter or device, drawing with WebGL");
    return null;
  }
  // A static import would put three/webgpu, the node materials and the upscaler in every page's chunks.
  const lazy: { bootWebGpu: typeof bootWebGpu } = await import("../present/webgpu-boot.ts");
  return lazy.bootWebGpu(canvas, gpu);
}

/** The studio environment prefiltered by the WebGPU renderer's PMREM generator (`loadHdrEnvGpu`), loaded with the WebGPU code only for a page that asked for it. */
export async function loadStudioEnvGpu(gpu: WebGpuBoot, stillWanted: () => boolean): Promise<THREE.Texture | null> {
  const lazy: { loadHdrEnvGpu: typeof loadHdrEnvGpu } = await import("../present/look-env-gpu.ts");
  return lazy.loadHdrEnvGpu(gpu.renderer, stillWanted);
}
