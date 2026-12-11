export type RendererKind = "webgl" | "webgpu";

const GPU_PARAM = "gpu";
const WEBGPU_VALUE = "webgpu";
const UPSCALE_PARAM = "up";
const UPSCALE_OFF = 1;
const UPSCALE_MAX = 5;

/** `webgpu` only when the page asks for it (`?gpu=webgpu`) and an adapter answered; everything else draws as the game always has. */
export function pickRendererKind(search: string, hasAdapter: boolean): RendererKind {
  return hasAdapter && new URLSearchParams(search).get(GPU_PARAM) === WEBGPU_VALUE ? "webgpu" : "webgl";
}

/** The page's upscale ratio (`?up=2`): 1 (off) when absent or not a number, otherwise clamped to 5. */
export function upscaleRatioOf(search: string): number {
  const asked = Number(new URLSearchParams(search).get(UPSCALE_PARAM));
  return Number.isFinite(asked) && asked > UPSCALE_OFF ? Math.min(asked, UPSCALE_MAX) : UPSCALE_OFF;
}
