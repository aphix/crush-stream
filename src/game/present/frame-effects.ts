/** Looks only the WebGPU frame has, each asked for by the page's address (`?blur=1`, `?shafts=1`) and costing nothing unasked. */
export type FrameEffects = { readonly blur: boolean; readonly shafts: boolean };

/** Read once, as the renderer boots: the blur's motion target is part of every material's pipeline. */
export function effectsAsked(search: string): FrameEffects {
  const query = new URLSearchParams(search);
  return { blur: query.get("blur") === "1", shafts: query.get("shafts") === "1" };
}
