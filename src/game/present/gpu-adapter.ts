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

/** Chrome on Windows ignores `powerPreference` and warns at every adapter request (crbug 369219127): there the GPU is the one Windows' Graphics settings give the browser. */
function runsOnWindows(): boolean {
  const hints: unknown = Reflect.get(navigator, "userAgentData");
  const platform = typeof hints === "object" && hints !== null ? Reflect.get(hints, "platform") : undefined;
  return String(platform ?? navigator.userAgent).includes("Windows");
}

export async function requestGpuAdapter(): Promise<GpuAdapter | null> {
  try {
    return (await gpuApi()?.requestAdapter(runsOnWindows() ? {} : { powerPreference: GPU_POWER_PREFERENCE })) ?? null;
  } catch (err) {
    console.warn("WebGPU path: the adapter request failed", err);
    return null;
  }
}
