type RendererKind = "webgl" | "webgpu";

/** The power preference both renderers ask the browser's GPU for. */
export const GPU_POWER_PREFERENCE = "high-performance";

const GPU_PARAM = "gpu";
const WEBGPU_VALUE = "webgpu";
const UPSCALE_PARAM = "up";
/** The upscale ratio that means no upscale, and the most the upscaler takes. */
export const UPSCALE_OFF = 1;
export const UPSCALE_MAX = 5;

/** `webgpu` only when the page asks for it (`?gpu=webgpu`) and an adapter answered; everything else draws as the game always has. */
export function pickRendererKind(search: string, hasAdapter: boolean): RendererKind {
  return hasAdapter && new URLSearchParams(search).get(GPU_PARAM) === WEBGPU_VALUE ? "webgpu" : "webgl";
}

/** The page's upscale ratio (`?up=2`): 1 (off) when absent or not a number, otherwise clamped to 5. */
export function upscaleRatioOf(search: string): number {
  const asked = Number(new URLSearchParams(search).get(UPSCALE_PARAM));
  return Number.isFinite(asked) && asked > UPSCALE_OFF ? Math.min(asked, UPSCALE_MAX) : UPSCALE_OFF;
}

const reportedGaps = new Set<string>();

/** Under WebGPU a piece with no WebGPU form yet says so once (the first time it is asked to act) and then does nothing. */
export function notYetOnWebGpu(what: string): void {
  if (reportedGaps.has(what)) return;
  reportedGaps.add(what);
  console.warn(`WebGPU path: ${what} is not ported yet and does nothing here`);
}
