import type { CrashEngine } from "@/game/engine/engine";
import { buildAfterFailure, buildAfterLoss, buildOn, RENDERER, type RendererAsked, type RendererBuild } from "../game/kernel/renderer-kind.ts";
import { webkitVersion } from "../game/present/gpu-adapter.ts";
import { markWebGpuStart } from "./webgpu-start.ts";

/** What a build asks of its engine. */
type BuiltEngine = Pick<CrashEngine, "dispose" | "onDeviceLost" | "onRendererPick" | "settled" | "start">;

/** The page an engine is built for: how it makes one, and what it is told of it until it cancels the build. */
type EnginePage<E extends BuiltEngine> = {
  /** The build begins: the player is told that a renderer starts until the page hears `draws` or `fails`, for a slow phone may need longer for it than the boot loader stays up. */
  starts(): void;
  /** The engine on the page's canvas; null when `wanted` says no before it is made. */
  open(build: RendererAsked, wanted: () => boolean): Promise<E | null>;
  /** The engine of `build` runs, and the page's controls may reach it; nothing of what it draws is to be seen yet. */
  runs(engine: E, build: RendererAsked): void;
  /** The canvas shows the game as it will be played, and runs evenly. */
  draws(): void;
  /** Whether nothing of the start has moved for so long that it counts as failed. */
  isStalled(): boolean;
  /** Another build takes this one's place. */
  rebuild(next: RendererBuild): void;
  /** Why the renderer the player asked for in the page cannot be had. */
  refuse(reason: string): void;
  /** No renderer starts. */
  fails(message: string): void;
};

/** Builds the page's engine as `asked` says; returns how to cancel it, at any point, and dispose of what it made. */
export function buildEngine<E extends BuiltEngine>(asked: Promise<RendererAsked>, page: EnginePage<E>): () => void {
  let cancelled = false;
  let engine: E | null = null;
  let unmark = (): void => {};
  const rebuild = (next: RendererBuild): void => {
    if (!cancelled) page.rebuild(next);
  };
  const start = async (): Promise<void> => {
    const build = await asked;
    if (cancelled) return;
    const onWebGpu = build.asked === RENDERER.webgpu && build.refused === null;
    if (onWebGpu) unmark = markWebGpuStart(page.isStalled);
    page.starts();
    try {
      const opened = await page.open(build, () => !cancelled);
      if (cancelled || opened === null) {
        opened?.dispose();
        return;
      }
      engine = opened;
      // WebKit's GPU process went with the device, and it gives this page no adapter again (WebKit bug 331190).
      opened.onDeviceLost(() => rebuild(buildAfterLoss(build, webkitVersion() === null)));
      opened.onRendererPick({ build: (kind) => rebuild(buildOn(build, kind)), refuse: page.refuse });
      opened.start();
      page.runs(opened, build);
      void opened.settled().finally(() => {
        // A cancelled build's mark is off already, and what stands now is the next one's.
        if (cancelled) return;
        unmark();
        page.draws();
      });
    } catch (err) {
      console.error("Crush Stream failed to start", err);
      if (cancelled) return;
      unmark();
      const retry = buildAfterFailure(build);
      if (retry !== null) page.rebuild(retry);
      else page.fails(err instanceof Error ? err.stack ?? err.message : String(err));
    }
  };
  void start();
  return () => {
    if (!cancelled) unmark();
    cancelled = true;
    engine?.dispose();
  };
}
