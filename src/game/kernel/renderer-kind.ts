/** What can draw the game: the renderer it was written for, or three's WebGPU one. */
export const RENDERER = { webgl: "webgl", webgpu: "webgpu" } as const;
export type RendererKind = (typeof RENDERER)[keyof typeof RENDERER];
/** In the order the settings panel offers them. */
export const RENDERER_KINDS: readonly RendererKind[] = [RENDERER.webgl, RENDERER.webgpu];

export const RENDERER_NAME: Record<RendererKind, string> = { webgl: "WebGL", webgpu: "WebGPU" };

/** The power preference the WebGL context asks the browser's GPU for, and the WebGPU adapter request off Windows (where Chrome ignores it). */
export const GPU_POWER_PREFERENCE = "high-performance";

/** The Renderer setting's key in the page's `#`; a bench page, which reads no `#`, takes it as a query like its other arms. */
export const GPU_PARAM = "gpu";

/** The renderer `text` names (an address's, this browser's saved pick), null for none. */
export function rendererNamed(text: string | null): RendererKind | null {
  return RENDERER_KINDS.find((kind) => kind === text) ?? null;
}

/** Why WebGPU cannot be picked, as the player reads it. */
export const WEBGPU_REFUSED = {
  // A page over plain http has none either, whatever the browser.
  absent: "No WebGPU here (it takes a new browser and an https page)",
  noDevice: "The browser gave no WebGPU device",
  failed: "WebGPU did not start",
  died: "WebGPU did not finish starting last time",
  lost: "The WebGPU device was lost twice",
  lostHere: "The WebGPU device was lost: reload the page to try it again",
} as const;

/** Why no renderer can be picked in a room, which would end with the engine that is in it. */
export const RENDERER_IN_ROOM = "Leave the room to change it";

/** What the page builds its engine on. `asked` null: not read yet; `refused`: why WebGPU is out for the rest of the visit; `turn`: a new one is a new canvas, since a canvas keeps its first context. */
export type RendererBuild = { readonly asked: RendererKind | null; readonly refused: string | null; readonly losses: number; readonly turn: number };
/** A build whose renderer is known. */
export type RendererAsked = RendererBuild & { readonly asked: RendererKind };

export const FIRST_BUILD: RendererBuild = { asked: null, refused: null, losses: 0, turn: 0 };

/** Lost devices answered by WebGPU on a new one; the next is answered by WebGL. */
const DEVICE_LOSSES_REBUILT = 1;

export function buildOn(build: RendererBuild, asked: RendererKind): RendererBuild {
  return { ...build, asked, turn: build.turn + 1 };
}

/** `givesAnother`: the browser gives this page another adapter after a loss. */
export function buildAfterLoss(build: RendererBuild, givesAnother: boolean): RendererBuild {
  const losses = build.losses + 1;
  return { ...build, losses, refused: losses > DEVICE_LOSSES_REBUILT ? WEBGPU_REFUSED.lost : givesAnother ? null : WEBGPU_REFUSED.lostHere, turn: build.turn + 1 };
}

/** The next try after a boot that threw: WebGL, since WebGPU would fail alike. Null when it was WebGL's: there is no other renderer, and the error shows. */
export function buildAfterFailure(build: RendererBuild): RendererBuild | null {
  if (build.asked !== RENDERER.webgpu || build.refused !== null) return null;
  return { ...build, refused: WEBGPU_REFUSED.failed, turn: build.turn + 1 };
}

const reportedGaps = new Set<string>();

/** Under WebGPU a piece with no WebGPU form yet says so once (the first time it is asked to act) and then does nothing. */
export function notYetOnWebGpu(what: string): void {
  if (reportedGaps.has(what)) return;
  reportedGaps.add(what);
  console.warn(`WebGPU path: ${what} is not ported yet and does nothing here`);
}
