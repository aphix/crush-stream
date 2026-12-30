import { GPU_POWER_PREFERENCE } from "../kernel/renderer-kind.ts";

/** The part of `navigator.gpu` the page asks: an adapter, whose `info` names it and which gives the device. */
type GpuAdapter = { info?: { description?: string; vendor?: string; architecture?: string }; features: Iterable<string>; requestDevice(descriptor: object): Promise<{ destroy(): void }> };
type GpuApi = { requestAdapter(options: object): Promise<GpuAdapter | null> };

function isGpuApi(value: unknown): value is GpuApi {
  return typeof value === "object" && value !== null && "requestAdapter" in value && typeof value.requestAdapter === "function";
}

function gpuApi(): GpuApi | null {
  const gpu: unknown = Reflect.get(navigator, "gpu");
  return isGpuApi(gpu) ? gpu : null;
}

/** Whether the browser has WebGPU at all; one that has may still give no adapter (`requestGpuAdapter`). */
export function hasWebGpu(): boolean {
  return gpuApi() !== null;
}

/** What the browser says of the device it runs on, in Chrome and its kin; undefined elsewhere. */
export function deviceHint(name: "mobile" | "platform"): unknown {
  const hints: unknown = Reflect.get(navigator, "userAgentData");
  return typeof hints === "object" && hints !== null ? Reflect.get(hints, name) : undefined;
}

/** Chrome on Windows ignores `powerPreference` and warns at every adapter request (crbug 369219127): there the GPU is the one Windows' Graphics settings give the browser. */
function runsOnWindows(): boolean {
  return String(deviceHint("platform") ?? navigator.userAgent).includes("Windows");
}

/** A WebKit that hides its version (an app's web view, Chrome on an iPad) counts as this one, which has every fault worked round here. */
const WORST_WEBKIT = 27.02;

/** WebKit's version as Safari counts it, the minor in hundredths (27.2 is 27.02): Safari's, and that of every browser on an iPad or iPhone; null in another engine. */
export function webkitVersion(): number | null {
  if (!String(navigator.vendor).startsWith("Apple")) return null;
  const named = /Version\/(\d+)(?:\.(\d+))?/.exec(navigator.userAgent);
  return named === null ? WORST_WEBKIT : Number(named[1]) + Number(named[2] ?? 0) / 100;
}

/** The first WebKit whose A12 iPads and iPhones survive an indexed draw in a render bundle (WebKit bug 323684): before it that draw takes the device, and no page can tell such a chip. */
const BUNDLES_HOLD = 28;

/** Whether this browser may be handed recorded draws. */
export function replaysDraws(): boolean {
  const version = webkitVersion();
  return version === null || version >= BUNDLES_HOLD;
}

export async function requestGpuAdapter(): Promise<GpuAdapter | null> {
  try {
    return (await gpuApi()?.requestAdapter(runsOnWindows() ? {} : { powerPreference: GPU_POWER_PREFERENCE })) ?? null;
  } catch (err) {
    console.warn("WebGPU path: the adapter request failed", err);
    return null;
  }
}
