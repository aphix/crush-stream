/** Which renderer draws the page: the address picks it (`pickRendererKind`), and a bench card records it so a WebGL card and a WebGPU card are never read as one kind. */
export type RendererKind = "webgl" | "webgpu";

/** The power preference the WebGL context asks the browser's GPU for, and the WebGPU adapter request off Windows (where Chrome ignores it). */
export const GPU_POWER_PREFERENCE = "high-performance";

/** The address's renderer choice (`?gpu=webgpu`); a bench loop carries it to every step. */
export const GPU_PARAM = "gpu";
const WEBGPU_VALUE = "webgpu";

/** `webgpu` only when the page asks for it (`?gpu=webgpu`) and an adapter answered; everything else draws as the game always has. */
export function pickRendererKind(search: string, hasAdapter: boolean): RendererKind {
  return hasAdapter && new URLSearchParams(search).get(GPU_PARAM) === WEBGPU_VALUE ? "webgpu" : "webgl";
}

/** Device losses a page answers by building the WebGPU renderer again on a new device; the next one draws with WebGL instead. */
const DEVICE_LOSSES_REBUILT = 1;

/** Whether the page, after `losses` lost devices, draws with WebGPU (a new device each time) rather than WebGL. */
export function drawsWithWebGpuAfter(losses: number): boolean {
  return losses <= DEVICE_LOSSES_REBUILT;
}

/**
 * The loss count a page takes on after a boot that threw, null when it has no other renderer to try (the error shows). A WebGPU boot that fails is no lost
 * device, and the next one would fail alike: the page goes straight to WebGL.
 */
export function lossesAfterFailedBoot(search: string, losses: number): number | null {
  return pickRendererKind(search, true) === "webgpu" && drawsWithWebGpuAfter(losses) ? DEVICE_LOSSES_REBUILT + 1 : null;
}

const reportedGaps = new Set<string>();

/** Under WebGPU a piece with no WebGPU form yet says so once (the first time it is asked to act) and then does nothing. */
export function notYetOnWebGpu(what: string): void {
  if (reportedGaps.has(what)) return;
  reportedGaps.add(what);
  console.warn(`WebGPU path: ${what} is not ported yet and does nothing here`);
}
