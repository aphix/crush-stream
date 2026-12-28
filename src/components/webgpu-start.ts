import { rendererAsked } from "../game/engine/bench-loop.ts";
import { FIRST_BUILD, RENDERER, WEBGPU_REFUSED, type RendererAsked } from "../game/kernel/renderer-kind.ts";
import { hasWebGpu } from "../game/present/gpu-adapter.ts";
import { forgetRenderer, savedRenderer } from "./use-quality.ts";
import { remember, remembered } from "./use-stored-string.ts";

/** localStorage key, there while WebGPU starts in a page he looks at: what a page load finds of a start that never ended. Also the lock that page holds, which the browser frees with its tab. */
const STARTING_KEY = "crush.webgpu.starting";

/** How long (ms) a start may keep him before the page: the boot loader goes then, and a start he leaves after it has failed, though its tab lived. */
export const START_LIMIT_MS = 20_000;

/** Holds the start's lock until the returned function is called. */
function holdStart(): () => void {
  let release = (): void => {};
  // Executor form: the tsconfig lib predates `Promise.withResolvers`.
  const ended = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Two pages starting at once: the second waits in the lock's queue, which `diedStarting` reads too.
  void navigator.locks.request(STARTING_KEY, () => ended);
  return release;
}

/**
 * Marks that WebGPU is starting; returns how to take the mark off when the start has ended, well or not. Leaving the page (a reload, another tab or app, where a phone may drop the tab) takes it off too,
 * unless he has looked at the start for `START_LIMIT_MS`: what keeps it is a tab that died before his eyes, or a start that never settles.
 */
export function markWebGpuStart(): () => void {
  // A browser that has WebGPU has locks; a page over plain http has neither.
  if (!hasWebGpu()) return () => {};
  let shownAt = performance.now();
  const follow = (): void => {
    if (!document.hidden) shownAt = performance.now();
    const leftEarly = document.hidden && performance.now() - shownAt < START_LIMIT_MS;
    remember(STARTING_KEY, leftEarly ? null : "1");
  };
  const release = holdStart();
  document.addEventListener("visibilitychange", follow);
  follow();
  return () => {
    document.removeEventListener("visibilitychange", follow);
    remember(STARTING_KEY, null);
    release();
  };
}

/** Whether the last start never ended: its mark is there, and no page of this browser is still starting. */
async function diedStarting(): Promise<boolean> {
  if (remembered(STARTING_KEY) === null) return false;
  const { held = [], pending = [] } = await navigator.locks.query();
  return ![...held, ...pending].some(({ name }) => name === STARTING_KEY);
}

/**
 * What a load of the page at `search` and `hash` builds on: the renderer its address or this browser's pick names. Where the last WebGPU start never ended it is WebGL, with why, and the mark and the
 * pick are forgotten: a tab that WebGPU kills must not die at every visit, and he may pick it again at the next.
 */
export async function firstBuild(search: string, hash: string): Promise<RendererAsked> {
  const asked = rendererAsked(search, hash, savedRenderer());
  if (asked !== RENDERER.webgpu || !(await diedStarting())) return { ...FIRST_BUILD, asked };
  remember(STARTING_KEY, null);
  forgetRenderer();
  return { ...FIRST_BUILD, asked, refused: WEBGPU_REFUSED.died };
}
