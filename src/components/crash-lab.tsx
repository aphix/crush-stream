import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { dismissBootLoader } from "@/lib/boot-loader";
import { Hud } from "@/components/hud";
import { useDriver } from "@/components/use-driver";
import { savedRenderer, useQualityPrefs } from "@/components/use-quality";
import { RendererNotice } from "@/components/renderer-notice";
import { useStation } from "@/components/use-station";
import { useDeepLinkJoin } from "@/components/use-deep-link-join";
import type { CrashEngine } from "@/game/engine/engine";
import { runBenchPage } from "@/components/bench-run";
import { buildAfterFailure, buildAfterLoss, buildOn, FIRST_BUILD, RENDERER } from "@/game/kernel/renderer-kind";
import { EngineContext } from "@/components/engine-context";
import { NowPlaying } from "@/components/now-playing";
import { RoomNotice } from "@/components/room-notice";
import { SubmissionToast } from "@/components/submission-toast";
import { BuildLabel, UpdateNotice } from "@/components/update-notice";
import { autoReloadAsked, isBenchPage, rendererAsked } from "@/game/engine/bench-loop";
import { useUpdateCheck } from "@/components/use-update-check";
import { settleOnLoad, reloadOntoUpdate } from "@/lib/deploy/update-check";
import { updateNoticeShown } from "@/game/hud/submit-rules";
import { HudStore } from "@/game/hud/hud-store";

/** The page's address never changes under the page (every bench step is a page load), so there is nothing to subscribe to. */
function subscribeNever(): () => void {
  return () => {};
}

export function CrashLab() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const veilRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CrashEngine | null>(null);
  const [hudStore] = useState(() => new HudStore());
  const [bootError, setBootError] = useState<string | null>(null);
  const [booted, setBooted] = useState(false);
  /** The engine's build: another renderer picked, a lost device or a failed boot replaces it, on a new canvas. */
  const [build, setBuild] = useState(FIRST_BUILD);
  /** Why the renderer asked for is not the one that draws, until the player dismisses it. */
  const [refused, setRefused] = useState<string | null>(null);
  const driver = useDriver();
  const quality = useQualityPrefs();
  const station = useStation();
  useDeepLinkJoin(engineRef, booted);
  const newer = useUpdateCheck();
  const benchPage = useSyncExternalStore(subscribeNever, () => isBenchPage(window.location.search), () => false);
  // Only whether the update notice shows is read off the HUD here, so a HUD change re-renders the root only when that flips.
  const noticeShown = (): boolean => updateNoticeShown(newer, hudStore.get().race);
  const deployed = useSyncExternalStore(hudStore.subscribe, noticeShown, noticeShown) ? newer : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBooted(false);
    setBootError(null);
    let cancelled = false;
    let engine: CrashEngine | null = null;
    // If `ready` never comes, let the page (and the error UI) show.
    const bootTimeout = window.setTimeout(dismissBootLoader, 20_000);

    const asked = build.asked ?? rendererAsked(window.location.search, window.location.hash, savedRenderer());
    const current = { ...build, asked };
    // Not in the `#`, so a build that replaces another takes it from what the last one published.
    const { audioOn } = hudStore.get();

    const boot = async (): Promise<void> => {
      try {
        const { CrashEngine } = await import("@/game/engine/engine");
        const canvasNow = canvasRef.current;
        const veilNow = veilRef.current;
        if (cancelled || !canvasNow || !veilNow) return;
        // The WebGPU renderer is made and awaited before the engine is, so its first frame is already WebGPU's.
        const opened = await CrashEngine.open(canvasNow, hudStore, veilNow, asked, build.refused);
        if (cancelled) {
          opened.dispose();
          return;
        }
        engine = opened;
        engineRef.current = engine;
        engine.onDeviceLost(() => {
          if (!cancelled) setBuild(buildAfterLoss(current));
        });
        engine.onRendererPick({ build: (kind) => setBuild(buildOn(current, kind)), refuse: setRefused });
        setRefused(asked === RENDERER.webgpu ? hudStore.get().webgpuRefused : null);
        if (audioOn) engine.toggleAudio();
        engine.start();
        setBooted(true);
        void engine.ready.finally(dismissBootLoader);
        // `?bench=city` / `?bench=strip&…`: the phone-timing pages (engine-bench.ts), fetched only when asked for; on either renderer (`&gpu=webgpu` stays on every page of the loop).
        if (isBenchPage(window.location.search)) void runBenchPage(engine, hudStore.get);
      } catch (err) {
        const message = err instanceof Error ? err.stack ?? err.message : String(err);
        console.error("Crush Stream failed to start", err);
        const retry = buildAfterFailure(current);
        if (!cancelled && retry !== null) {
          setBuild(retry);
          return;
        }
        dismissBootLoader();
        if (!cancelled) setBootError(message);
      }
    };
    void boot();

    return () => {
      cancelled = true;
      window.clearTimeout(bootTimeout);
      engine?.dispose();
      engineRef.current = null;
    };
  }, [hudStore, build]);

  // The player's stored name and car reach the engine at boot and on every change (race setup, netplay hello).
  useEffect(() => {
    if (booted) engineRef.current?.setDriver(driver.name, driver.car);
  }, [booted, driver.name, driver.car]);

  // This browser's quality knobs reach the engine at boot and on every change; a bench page runs Auto unless its URL pins a knob.
  useEffect(() => {
    if (booted && !benchPage) engineRef.current?.setSavedQuality(quality.draw, quality.scale, quality.shadow);
  }, [booted, benchPage, quality.draw, quality.scale, quality.shadow]);

  // This browser's radio station reaches the engine at boot and on every change.
  useEffect(() => {
    if (booted) engineRef.current?.setStation(station.station);
  }, [booted, station.station]);

  // A reload that landed on the new build is done with; the `?v=` it carried goes from the address.
  useEffect(() => settleOnLoad(__BUILD_SHA__), []);

  // Auto-reload (`?auto=1`): onto a newly deployed build as soon as no race is under way. A bench page waits for its
  // bench to end (the loop's next page is the reload, `bench-run.ts`); a reload the backoff holds back is tried again each minute.
  useEffect(() => {
    if (deployed === null || !autoReloadAsked(window.location.search) || isBenchPage(window.location.search)) return;
    let timer = 0;
    const attempt = (): void => {
      if (!reloadOntoUpdate(deployed)) timer = window.setTimeout(attempt, 60_000);
    };
    attempt();
    return () => window.clearTimeout(timer);
  }, [deployed]);

  return (
    <EngineContext.Provider value={engineRef}>
      <main className="relative h-dvh w-full overflow-hidden bg-bg text-fg">
        <canvas key={build.turn} ref={canvasRef} className="block h-full w-full touch-none" aria-label="Crash simulation canvas" />
        {bootError ? (
          <p className="absolute inset-x-4 top-1/2 z-50 -translate-y-1/2 rounded-lg bg-black/80 px-4 py-3 text-center text-sm text-red-200">{bootError}</p>
        ) : null}
        <Hud store={hudStore} engine={engineRef} onlineShown={!benchPage} />
        {/* The scene switch's fade to black (`SceneFade`): the engine drives its opacity; it covers the HUD and takes no input. */}
        <div ref={veilRef} aria-hidden className="pointer-events-none fixed inset-0 z-[100] bg-black opacity-0" />
        <BuildLabel />
        <UpdateNotice newer={deployed} />
        <RendererNotice starting={build.turn > 0 && !booted && bootError === null} refused={refused} onDismiss={() => setRefused(null)} />
        <SubmissionToast />
        {benchPage ? null : <RoomNotice engine={engineRef} />}
        <NowPlaying store={hudStore} />
      </main>
    </EngineContext.Provider>
  );
}
