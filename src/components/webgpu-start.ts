import { rendererAsked } from "../game/engine/bench-loop.ts";
import { FIRST_BUILD, RENDERER, WEBGPU_REFUSED, type RendererAsked } from "../game/kernel/renderer-kind.ts";
import { forgetRenderer, savedRenderer } from "./use-quality.ts";
import { remember, remembered } from "./use-stored-string.ts";

/** localStorage key, there while WebGPU starts: what a page load finds of a start that never ended. */
const STARTING_KEY = "crush.webgpu.starting";

/** Marks that WebGPU is starting; returns how to take the mark off when the start has ended, well or not. A page he leaves or reloads takes it off too: only a tab that died or hung in the start keeps it. */
export function markWebGpuStart(): () => void {
  const unmark = (): void => {
    window.removeEventListener("pagehide", unmark);
    remember(STARTING_KEY, null);
  };
  window.addEventListener("pagehide", unmark);
  remember(STARTING_KEY, "1");
  return unmark;
}

/**
 * What a load of the page at `search` and `hash` builds on: the renderer its address or this browser's pick names. Where the last WebGPU start never ended it is WebGL, with why, and the mark and the
 * pick are forgotten: a tab that WebGPU kills must not die at every visit, and he may pick it again at the next.
 */
export function firstBuild(search: string, hash: string): RendererAsked {
  const asked = rendererAsked(search, hash, savedRenderer());
  if (asked !== RENDERER.webgpu || remembered(STARTING_KEY) === null) return { ...FIRST_BUILD, asked };
  remember(STARTING_KEY, null);
  forgetRenderer();
  return { ...FIRST_BUILD, asked, refused: WEBGPU_REFUSED.died };
}
