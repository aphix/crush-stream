import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BootCover } from "@/lib/boot-loader";
import { Hud } from "@/components/hud";
import { useDriver } from "@/components/use-driver";
import { buildEngine } from "@/components/engine-build";
import { useQualityPrefs } from "@/components/use-quality";
import { RendererNotice } from "@/components/renderer-notice";
import { useStation } from "@/components/use-station";
import { useDeepLinkJoin } from "@/components/use-deep-link-join";
import { firstBuild } from "@/components/webgpu-start";
import type { CrashEngine } from "@/game/engine/engine";
import { runBenchPage } from "@/components/bench-run";
import { FIRST_BUILD, RENDERER } from "@/game/kernel/renderer-kind";
import { EngineContext } from "@/components/engine-context";
import { NowPlaying } from "@/components/now-playing";
import { RoomNotice } from "@/components/room-notice";
import { LastTenSender } from "@/components/last-ten";
import { SubmissionToast } from "@/components/submission-toast";
import { BuildLabel, UpdateNotice } from "@/components/update-notice";
import { autoReloadAsked, isBenchPage } from "@/game/engine/bench-loop";
import { useUpdateCheck } from "@/components/use-update-check";
import { settleOnLoad, reloadOntoUpdate } from "@/lib/deploy/update-check";
import { updateNoticeShown } from "@/game/hud/submit-rules";
import { HudStore } from "@/game/hud/hud-store";

/** How much of the start (0 to 1) is behind the page as its script runs, as the engine's code is in, and as the engine runs; the engine's own (`startShare`) is up to the last, which leaves the first frames. */
const STARTED = { page: 0.03, code: 0.1, engine: 0.2, warm: 0.97 } as const;

/** The page's address never changes under the page (every bench step is a page load), so there is nothing to subscribe to. */
function subscribeNever(): () => void {
  return () => {};
}

export function CrashLab() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const veilRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CrashEngine | null>(null);
  const [hudStore] = useState(() => new HudStore());
  const [cover] = useState(() => new BootCover());
  const [bootError, setBootError] = useState<string | null>(null);
  /** Which build's engine runs (its turn; null: none yet). Not whether one does: a build that replaces another within one render would look the same, and its engine be handed nothing. */
  const [running, setRunning] = useState<number | null>(null);
  /** The player is told that a renderer is starting: until its warm-up is over the page is black. */
  const [starting, setStarting] = useState(false);
  /** The engine's build: another renderer picked, a lost device or a failed boot replaces it, on a new canvas. */
  const [build, setBuild] = useState(FIRST_BUILD);
  /** Why the renderer asked for is not the one that draws, until the player dismisses it. */
  const [refused, setRefused] = useState<string | null>(null);
  const driver = useDriver();
  const quality = useQualityPrefs();
  const station = useStation();
  useDeepLinkJoin(engineRef, running !== null);
  const newer = useUpdateCheck();
  const benchPage = useSyncExternalStore(subscribeNever, () => isBenchPage(window.location.search), () => false);
  // Only whether the update notice shows is read off the HUD here, so a HUD change re-renders the root only when that flips.
  const noticeShown = (): boolean => updateNoticeShown(newer, hudStore.get().race);
  const deployed = useSyncExternalStore(hudStore.subscribe, noticeShown, noticeShown) ? newer : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    const veil = veilRef.current;
    if (!canvas || !veil) return;
    setRunning(null);
    setBootError(null);
    let started: () => number = () => STARTED.page;
    cover.follow(() => started());
    // Not in the `#`, so a build that replaces another takes it from what the last one published.
    const { audioOn } = hudStore.get();
    const asked = build.asked === null ? firstBuild(window.location.search, window.location.hash) : Promise.resolve({ ...build, asked: build.asked });
    const cancel = buildEngine(asked, {
      starts: () => setStarting(true),
      open: async ({ asked: kind, refused: why }, wanted) => {
        const { CrashEngine } = await import("@/game/engine/engine");
        started = () => STARTED.code;
        // The WebGPU renderer is made and awaited before the engine is, so its first frame is already WebGPU's.
        return wanted() ? CrashEngine.open(canvas, hudStore, veil, kind, why) : null;
      },
      runs: (engine, { asked: kind, turn }) => {
        engineRef.current = engine;
        engine.onSceneLoad((load) => void cover.over(() => STARTED.warm * engine.startShare, load));
        started = () => STARTED.engine + (STARTED.warm - STARTED.engine) * engine.startShare;
        setRefused(kind === RENDERER.webgpu ? hudStore.get().webgpuRefused : null);
        if (audioOn) engine.toggleAudio();
        setRunning(turn);
        // `?bench=city` / `?bench=strip&…`: the phone-timing pages (engine-bench.ts), fetched only when asked for; on either renderer (`&gpu=webgpu` stays on every page of the loop).
        if (isBenchPage(window.location.search)) void runBenchPage(engine, hudStore.get);
      },
      draws: () => {
        setStarting(false);
        started = () => 1;
      },
      isStalled: () => cover.isStalled,
      rebuild: setBuild,
      refuse: setRefused,
      fails: (message) => {
        setStarting(false);
        cover.dismiss();
        setBootError(message);
      },
    });

    return () => {
      cancel();
      engineRef.current = null;
    };
  }, [hudStore, cover, build]);

  // The player's stored name and car reach the engine at boot and on every change (race setup, netplay hello).
  useEffect(() => {
    if (running !== null) engineRef.current?.setDriver(driver.name, driver.car);
  }, [running, driver.name, driver.car]);

  // This browser's quality knobs reach the engine at boot and on every change; a bench page runs Auto unless its URL pins a knob.
  useEffect(() => {
    if (running !== null && !benchPage) engineRef.current?.setSavedQuality(quality.draw, quality.scale, quality.shadow);
  }, [running, benchPage, quality.draw, quality.scale, quality.shadow]);

  // This browser's radio station reaches the engine at boot and on every change.
  useEffect(() => {
    if (running !== null) engineRef.current?.setStation(station.station);
  }, [running, station.station]);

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
        <RendererNotice starting={starting} refused={refused} onDismiss={() => setRefused(null)} />
        <SubmissionToast />
        <LastTenSender store={hudStore} engine={engineRef} />
        {benchPage ? null : <RoomNotice engine={engineRef} />}
        <NowPlaying store={hudStore} />
      </main>
    </EngineContext.Provider>
  );
}
