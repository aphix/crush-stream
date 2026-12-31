import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Crown,
  Eye,
  Film,
  Flag,
  Focus,
  LayoutGrid,
  PanelsTopLeft,
  Play,
  RotateCcw,
  Skull,
  SlidersHorizontal,
  TriangleAlert,
  Trophy,
  UserX,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { FullscreenButton } from "@/components/touch-controls";
import { SchemePicker } from "@/components/controls-section";
import { copyText } from "@/lib/clipboard";
import { DriverRows } from "@/components/race-driver";
import { CARD, MenuShell, NavButton, PINNED_BAR } from "@/components/race-menu-shell";
import { BustedBanner } from "@/components/race-busted";
import { AudioRows } from "@/components/race-audio";
import { useBackKeys } from "@/components/use-pad-menu";
import { SEAT_KEYS } from "@/game/engine/engine-keys";
import type { AudioLevels } from "@/game/hud/audio-levels";
import { ReelList, SavedList } from "@/components/race-reel";
import { Choice, CourseCard, Stepper, TimeOfDayRow, WeatherMark, WeatherRow } from "@/components/race-rows";
import { ResetPrompt } from "@/components/reset-prompt";
import { StartLights } from "@/components/start-lights";
import { SurvivalMenu, SurvivalResults } from "@/components/survival-hud";
import { useReelCover } from "@/components/use-reel-cover";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { AI_DIFFICULTIES } from "@/game/ai/constants";
import { missedCheckpointText, type ResetInput } from "@/game/hud/reset-prompt";
import { courseTap, selectAll, weatherTap } from "@/game/hud/setup-patch";
import { LEAVE_MS, nextFlashUntil, rowsUnmoved, STANDING_LI, standingsVisible, withLeavers, type StandingSlot } from "@/game/hud/standings-motion";
import { MAX_LAPS, type CarStatus, type RaceCommand, type RaceHud, type RaceHudRow, type RaceOptions } from "@/game/match/types";
import { fmtGap, fmtTime } from "@/game/hud/race-clock";
import { cn } from "@/lib/utils";

type Send = (cmd: RaceCommand) => void;

/** A click handler that watches car `id` through the latest `send`, the same function every render: React re-assigns `onclick` (a new listener object, garbage by the thousand) whenever the prop's identity changes. */
function useWatch(send: Send, id: number): () => void {
  const latest = useRef(send);
  // Written in render, not in an effect: an effect per row per HUD publish costs more than the ref it saves.
  latest.current = send;
  return useCallback(() => latest.current({ type: "watch", id }), [id]);
}

/** Keeps a click from parking focus on a HUD button while driving (Space / Enter would press it). */
const keepFocus = (e: { preventDefault: () => void }): void => e.preventDefault();

const STATUS_ICON: Partial<Record<CarStatus, { Icon: typeof Flag; label: string }>> = {
  finished: { Icon: Flag, label: "Finished" },
  respawning: { Icon: RotateCcw, label: "Respawning" },
  out: { Icon: Skull, label: "Out" },
  dnf: { Icon: Ban, label: "Did not finish" },
};

/** FLIP over `ref`'s rows: one whose top moved since the last commit starts at its old place, and its CSS transition (`STANDING_LI`) slides it home. A commit that leaves the rows' order and classes as they were measures nothing (an `offsetTop` read forces a layout each HUD commit); a window resize measures again. */
function useSlide(ref: RefObject<HTMLOListElement | null>): void {
  const tops = useRef(new Map<Element, number>());
  const stood = useRef<{ el: Element; cls: string }[]>([]);
  const resized = useRef(false);
  useEffect(() => {
    const mark = (): void => {
      resized.current = true;
    };
    window.addEventListener("resize", mark);
    return () => window.removeEventListener("resize", mark);
  }, []);
  useLayoutEffect(() => {
    const ol = ref.current;
    if (!ol) return;
    if (!resized.current && rowsUnmoved(stood.current, ol.children as HTMLCollectionOf<HTMLElement>)) return;
    resized.current = false;
    const next = new Map<Element, number>();
    stood.current = [];
    for (const li of Array.from(ol.children) as HTMLElement[]) {
      stood.current.push({ el: li, cls: li.className });
      const top = li.offsetTop;
      const was = tops.current.get(li);
      next.set(li, top);
      if (was === undefined || was === top) continue;
      li.style.transition = "none";
      li.style.transform = `translateY(${was - top}px)`;
      void li.offsetHeight;
      li.style.transition = "";
      li.style.transform = "";
    }
    tops.current = next;
  });
}

/** `rows` plus the rows that left in the last `LEAVE_MS`, flagged leaving, so they fade out instead of vanishing. */
function useLeavers(rows: readonly RaceHudRow[]): StandingSlot[] {
  const seen = useRef(rows);
  const [gone, setGone] = useState<readonly RaceHudRow[]>([]);
  useEffect(() => {
    const left = seen.current.filter((p) => !rows.some((r) => r.id === p.id));
    seen.current = rows;
    if (left.length === 0) return;
    setGone((g) => [...g, ...left]);
    setTimeout(() => setGone((g) => g.filter((r) => !left.includes(r))), LEAVE_MS);
  }, [rows]);
  return withLeavers(rows, gone);
}

/** One standings row's `li`: it mounts faded (`data-fading`) and a frame later fades in; a leaver (`leaving`) fades out. A row the DOM only moves keeps its state, so a pass never re-fades it. */
function StandingItem({ leaving, className, children }: { leaving: boolean; className: string; children: ReactNode }) {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setArrived(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <li data-fading={leaving || !arrived ? "" : undefined} className={className}>
      {children}
    </li>
  );
}

/**
 * Whether a phone's standings list is up (`standingsVisible`): the viewer's place is watched here for a pass either way, and a
 * timer ends the pass flash (the race clock keeps ticking the HUD, but nothing re-renders it at the flash's end).
 */
function useStandingsVisible(race: RaceHud): boolean {
  const place = race.you?.place ?? null;
  const previousPlace = useRef<number | null>(null);
  const [flashUntil, setFlashUntil] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const before = previousPlace.current;
    const at = Date.now();
    previousPlace.current = place;
    setFlashUntil((until) => nextFlashUntil(before, place, at, until));
  }, [place]);
  useEffect(() => {
    if (flashUntil === 0) return;
    // A timer can fire a hair early: the clock it sets is never before the end it waited for.
    const timer = setTimeout(() => setNow(Math.max(Date.now(), flashUntil)), Math.max(0, flashUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [flashUntil]);
  return standingsVisible({ spectating: race.spectating !== null, phase: race.phase, raceTime: race.time, reel: race.reel !== null, flashUntil, now });
}

/**
 * Live order, panel-free. A name click follows that car (spectating or finished). Phones show P1, you, and the cars around
 * you (around the watched car while spectating). Over the results reel its box goes to the engine (`useReelCover`). A pass
 * slides the two rows past each other, a row that arrives or leaves fades (`STANDING_LI`). On a phone the list sits under the
 * read-outs and is up only when it is news (`standingsVisible`); otherwise it fades out and stops taking taps.
 */
export function RaceStandings({ race, onCommand }: { race: RaceHud; onCommand: Send }) {
  const ref = useRef<HTMLOListElement>(null);
  const touch = useCoarsePointer();
  const up = useStandingsVisible(race);
  const shown = race.phase !== null && race.standings.length > 0;
  useReelCover(ref, "standings", shown && race.reel ? onCommand : null);
  useSlide(ref);
  const slots = useLeavers(race.standings);
  if (!shown) return null;
  const faded = touch && !up;
  const watched = race.standings.find((r) => r.watched)?.place;
  const focusPlace = (race.spectating !== null ? watched : race.you?.place) ?? watched ?? 1;
  return (
    <ol
      ref={ref}
      aria-label="Standings"
      inert={faded}
      className={cn(
        "relative max-h-full w-36 space-y-px overflow-y-auto sm:w-48",
        // The 7rem (3 on a phone on its side) are the read-outs and the turns above (`RaceReadouts`); the list never reaches into the road zone's middle.
        "pointer-coarse:hud-fade pointer-coarse:hud-left pointer-coarse:absolute pointer-coarse:top-[calc(max(var(--hud-edge),env(safe-area-inset-top))+7rem)] phone-landscape:top-[calc(max(var(--hud-edge),env(safe-area-inset-top))+3rem)] pointer-coarse:w-36 portrait:pointer-coarse:w-28",
        faded ? "pointer-events-none opacity-0" : "pointer-events-auto idle:opacity-60",
      )}
    >
      {race.spectating !== null ? (
        <li>
          <AutoRow on={race.auto} onCommand={onCommand} />
        </li>
      ) : null}
      {slots.map(({ row, leaving }) => (
        <StandingItem
          key={row.id}
          leaving={leaving}
          className={cn(STANDING_LI, row.place !== 1 && !row.you && row.place !== focusPlace && "max-sm:hidden", row.place !== 1 && row.place !== focusPlace && "phone-landscape:hidden")}
        >
          <StandingRow row={row} lead={race.standings[0]!.lap} onCommand={onCommand} />
        </StandingItem>
      ))}
    </ol>
  );
}

/** The standings' Auto entry (spectating): the director picks the car. Same row as a driver's. */
function AutoRow({ on, onCommand }: { on: boolean; onCommand: Send }) {
  const onWatch = useWatch(onCommand, -1);
  return (
    <button
      type="button"
      onMouseDown={keepFocus}
      onClick={onWatch}
      aria-pressed={on}
      aria-label="Watch Auto"
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-md px-1.5 text-left font-display text-sm transition-colors duration-[var(--motion-quick)] pointer-fine:h-6 pointer-coarse:h-11",
        on ? "bg-surface/80 text-fg" : "hud-ink text-fg hover:bg-surface/60",
      )}
    >
      <span className="w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">Auto</span>
      {on ? <Eye className="size-3.5 shrink-0" aria-label="Watching" /> : null}
    </button>
  );
}

/** "+1 lap" / "+2 laps" behind a leader on `lead` laps; empty when level. */
function lapsDown(lead: number, laps: number): string {
  const d = lead - laps;
  return d <= 0 ? "" : `+${d} lap${d === 1 ? "" : "s"}`;
}

function StandingRow({ row, lead, onCommand }: { row: RaceHudRow; lead: number; onCommand: Send }) {
  const onWatch = useWatch(onCommand, row.id);
  const status = STATUS_ICON[row.status];
  const gone = row.status === "out" || row.status === "dnf";
  // On a phone the viewer's row is a pill of translucent light with a ring, not a solid white block: readable on any road, and in the HUD's round, see-through style. Elsewhere it keeps the solid accent.
  const dim = row.you ? "text-accent-fg pointer-coarse:text-fg/85" : "text-fg/85";
  return (
    <button
      type="button"
      onMouseDown={keepFocus}
      onClick={onWatch}
      aria-pressed={row.watched}
      aria-label={`Watch ${row.name}`}
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-md px-1.5 text-left font-display text-sm transition-colors duration-[var(--motion-quick)] pointer-fine:h-6 pointer-coarse:h-11",
        row.you ? "bg-accent text-accent-fg pointer-coarse:rounded-full pointer-coarse:bg-surface/55 pointer-coarse:px-3 pointer-coarse:text-fg pointer-coarse:ring-1 pointer-coarse:ring-inset pointer-coarse:ring-fg/40" : row.watched ? "bg-surface/80 text-fg pointer-coarse:rounded-full" : "hud-ink text-fg hover:bg-surface/60",
      )}
    >
      <span className={cn("w-4 shrink-0 tabular-nums", dim)}>{row.place}</span>
      <span className={cn("min-w-0 flex-1 truncate", row.you && "font-semibold", gone && "line-through opacity-60")}>{row.name}</span>
      {row.watched && !row.you ? <Eye className="size-3.5 shrink-0" aria-label="Watching" /> : null}
      {row.place !== 1 && !gone && (row.gap !== null || row.status === "finished") ? (
        <span className={cn("shrink-0 text-xs tabular-nums", dim)}>{row.gap !== null ? fmtGap(row.gap) : lapsDown(lead, row.lap)}</span>
      ) : null}
      {status ? <status.Icon className="size-3.5 shrink-0" aria-label={status.label} /> : null}
    </button>
  );
}

/**
 * Follow-cam chip while spectating: the car's name, previous / next, and the camera (`cam`, its name; `onCam` cycles it). In the
 * free view `freeHelp` is its controls, in a line under the chip. On a phone it is the one bottom-centre piece (nothing else
 * sits there while spectating), with the help line above it.
 */
export function SpectateBar({ race, pad, cam, freeHelp, cycles, onCommand, onCam }: { race: RaceHud; pad: boolean; cam: string | null; freeHelp: string | null; cycles: boolean; onCommand: Send; onCam: () => void }) {
  if (race.spectating === null || race.menu !== null) return null;
  return (
    <div className="flex flex-col items-start gap-1 pointer-coarse:hud-bottom pointer-coarse:absolute pointer-coarse:inset-x-0 pointer-coarse:flex-col-reverse pointer-coarse:items-center">
      <div className="hud-panel pointer-events-auto flex shrink-0 items-center gap-1 p-1 pointer-coarse:max-w-[calc(100%-2rem)]" role="status">
        {cycles ? (
          <Button variant="ghost" size="icon" className="pointer-fine:size-8 pointer-coarse:size-11" aria-label="Previous car" onMouseDown={keepFocus} onClick={() => onCommand({ type: "cycle", dir: -1 })}>
            <ChevronLeft />
          </Button>
        ) : null}
        <div className="min-w-0 px-1 text-center">
          <p className="hud-label">
            Spectating<span className="pointer-coarse:hidden">{cycles ? ` · ${pad ? "LB / RB" : "Q / E"}` : ""}</span>
          </p>
          <p className="truncate font-display text-base font-semibold leading-tight">{race.auto ? `Auto · ${race.spectating}` : race.spectating}</p>
        </div>
        {cycles ? (
          <Button variant="ghost" size="icon" className="pointer-fine:size-8 pointer-coarse:size-11" aria-label="Next car" onMouseDown={keepFocus} onClick={() => onCommand({ type: "cycle", dir: 1 })}>
            <ChevronRight />
          </Button>
        ) : null}
        {cam ? (
          <Button variant="ghost" className="h-10 gap-1.5 px-2 pointer-fine:h-8 pointer-coarse:h-11" aria-label="Camera view" title={`Camera view · ${pad ? "B" : "V"}`} onMouseDown={keepFocus} onClick={onCam}>
            <Video />
            <span className="text-xs">{cam}</span>
          </Button>
        ) : null}
      </div>
      {freeHelp ? <p className="hud-ink max-w-md text-xs leading-snug text-fg/80 pointer-coarse:text-center">{freeHelp}</p> : null}
    </div>
  );
}

/**
 * Race focus view ↔ full sandbox HUD; the engine binds H to the same command. `compact` hides the
 * label on phones; `bare` draws it straight on the view (focus view) instead of in the dock.
 */
export function RaceViewToggle({ race, onCommand, compact, bare }: { race: RaceHud; onCommand: Send; compact?: boolean; bare?: boolean }) {
  const label = race.fullUi ? "Race view" : "Full menu";
  return (
    <Button
      variant="ghost"
      onMouseDown={keepFocus}
      onClick={() => onCommand({ type: "fullUi", on: !race.fullUi })}
      aria-label={label}
      aria-keyshortcuts="H"
      title={`${label} (H)`}
      className={cn(bare ? "hud-ink pointer-events-auto px-2 text-fg/80 hover:bg-surface/60 hover:text-fg pointer-fine:h-8" : "text-muted hover:text-fg")}
    >
      {race.fullUi ? <Focus /> : <PanelsTopLeft />}
      <span className={cn(compact && "hidden sm:inline")}>{label}</span>
      <kbd className="hidden rounded bg-surface-2 px-1.5 font-display text-xs text-muted shadow-[var(--shadow-border)] text-shadow-none sm:inline pointer-coarse:hidden">H</kbd>
    </Button>
  );
}

/**
 * Race moments (lights, wrong way, respawn, finish) and the modal race menus. The reset prompt heads the column, so it holds its
 * spot while the banners come and go beneath it. On a phone the column hangs from the top centre, small banners stacked tight
 * and never below the top third, so the road and the car stay clear.
 */
export function RaceOverlay({
  race,
  pad,
  reset,
  onReset,
  onCommand,
  inRoom,
  isGuest,
  audio,
  settings,
  onOpenHome,
}: {
  race: RaceHud;
  pad: boolean;
  reset: ResetInput | null;
  onReset: () => void;
  onCommand: Send;
  /** This browser is in a netplay room: Survival's course is the lobby gate's, so its results card offers no way back to the course menu. */
  inRoom: boolean;
  /** A guest's match is his host's: his result cards offer no weather. */
  isGuest: boolean;
  /** The sound settings the setup and pause menus show (the modal covers the settings panel). */
  audio: AudioLevels;
  /** Every setting as a sheet with a way back: the Pause card's Settings button shows it in the card's place. */
  settings: (onClose: () => void) => ReactNode;
  /** Opens the Home menu (the mode cards): the touch Pause card's Modes button calls it, and the button is hidden when this is absent. */
  onOpenHome?: () => void;
}) {
  if (race.menu !== null) return <RaceMenu race={race} pad={pad} onCommand={onCommand} inRoom={inRoom} isGuest={isGuest} audio={audio} settings={settings} onOpenHome={onOpenHome} />;
  const you = race.you;
  return (
    // Portrait drops the stack under the top strip (48 px buttons and a gap) so a banner never sits over the read-outs; a phone on its side has the width beside the read-outs.
    <div className="pointer-events-none absolute inset-x-0 top-1/3 z-10 flex flex-col items-center gap-3 px-3 sm:top-1/4 pointer-coarse:top-[calc(max(var(--hud-edge),env(safe-area-inset-top))+3.5rem)] pointer-coarse:gap-1 phone-landscape:hud-top">
      <ResetPrompt view={race.view} input={reset} race onTap={onReset} className="max-sm:hidden pointer-coarse:hidden" />
      {race.phase === null ? null : <StartLights time={race.time} />}
      {you?.driverOut && race.spectating === null ? (
        <div
          className="flex items-center gap-2 rounded-xl bg-signal-red px-4 py-2 font-display text-2xl font-semibold uppercase tracking-widest text-fg shadow-lg sm:text-3xl pointer-coarse:py-1 pointer-coarse:text-lg"
          role="alert"
        >
          <UserX className="size-6 pointer-coarse:size-5" />
          Driver out
        </div>
      ) : null}
      {you?.wrongWay ? (
        <div
          className="flex items-center gap-2 rounded-xl bg-signal-red px-4 py-2 font-display text-2xl font-semibold uppercase tracking-widest text-fg shadow-lg sm:text-3xl pointer-coarse:py-1 pointer-coarse:text-lg"
          role="alert"
        >
          <TriangleAlert className="size-6 pointer-coarse:size-5" />
          Wrong way
        </div>
      ) : null}
      {you?.missed && !you.wrongWay ? (
        <div
          className="flex items-center gap-2 rounded-xl bg-signal-amber px-4 py-2 font-display text-xl font-semibold uppercase tracking-widest text-accent-fg shadow-lg sm:text-2xl pointer-coarse:py-1 pointer-coarse:text-lg"
          role="alert"
        >
          <TriangleAlert className="size-5" />
          {missedCheckpointText(race.view, reset)}
        </div>
      ) : null}
      {race.view?.resetHold ? (
        <div
          className="flex w-72 flex-col gap-2 rounded-xl bg-surface px-4 py-2 shadow-lg ring-2 ring-signal-amber pointer-coarse:w-56 pointer-coarse:gap-1 pointer-coarse:py-1"
          role="progressbar"
          aria-label="Hold to reset"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={race.view.resetHold}
        >
          <p className="font-display text-xl font-semibold uppercase leading-none tracking-widest text-fg sm:text-2xl pointer-coarse:text-base">Hold to reset</p>
          <div className="h-3 overflow-hidden rounded-full bg-fg/25 pointer-coarse:h-2">
            <div className="h-full origin-left bg-signal-amber" style={{ transform: `scaleX(${race.view.resetHold})` }} />
          </div>
        </div>
      ) : null}
      {you?.respawnIn != null ? (
        <div className={cn(CARD, "px-4 py-2 text-center pointer-coarse:flex pointer-coarse:items-baseline pointer-coarse:gap-2 pointer-coarse:py-1")} role="status">
          <p className="hud-label">Respawning</p>
          <p className="font-display text-4xl font-semibold leading-none tabular-nums pointer-coarse:text-2xl">{you.respawnIn.toFixed(1)}</p>
        </div>
      ) : null}
      {you?.status === "finished" ? <FinishCard race={race} /> : null}
      <BustedBanner race={race} />
    </div>
  );
}

/** Gap to P1 for a finisher (P1 = 0), null for anyone still running or out. */
function finishGap(row: RaceHudRow | undefined): number | null {
  if (!row || row.status !== "finished") return null;
  return row.place === 1 ? 0 : row.gap;
}

function FinishCard({ race }: { race: RaceHud }) {
  const you = race.you!;
  const at = (place: number) => race.standings.find((r) => r.place === place);
  const mine = finishGap(at(you.place));
  const ahead = at(you.place - 1);
  const behind = at(you.place + 1);
  const aheadGap = finishGap(ahead);
  const behindGap = finishGap(behind);
  return (
    <div className={cn(CARD, "w-full max-w-xs px-4 py-3 text-center", "pointer-coarse:flex pointer-coarse:flex-wrap pointer-coarse:items-baseline pointer-coarse:justify-center pointer-coarse:gap-x-3 pointer-coarse:px-3 pointer-coarse:py-1.5")} role="status">
      <p className="hud-label pointer-coarse:hidden">Finished</p>
      <p className="mt-1 font-display text-5xl font-semibold leading-none tracking-tight pointer-coarse:mt-0 pointer-coarse:text-3xl">
        P{you.place}
        <span className="text-xl font-medium text-muted pointer-coarse:text-base">/{race.field}</span>
      </p>
      <p className="mt-1 font-display text-xl font-semibold tabular-nums pointer-coarse:mt-0 pointer-coarse:text-base">{you.finishTime === null ? "–" : fmtTime(you.finishTime)}</p>
      {/* On a phone each neighbour is one line (label, name, gap) so the card stays within the top third. */}
      <dl className="mt-3 grid grid-cols-2 gap-2 text-left pointer-coarse:mt-1 pointer-coarse:basis-full pointer-coarse:gap-1">
        <div className="min-w-0 pointer-coarse:flex pointer-coarse:items-baseline pointer-coarse:gap-1.5">
          <dt className="hud-label">Ahead</dt>
          <dd className="truncate font-display text-sm pointer-coarse:min-w-0 pointer-coarse:flex-1">{ahead ? ahead.name : "Nobody"}</dd>
          <dd className="font-display text-lg font-semibold tabular-nums pointer-coarse:shrink-0 pointer-coarse:text-sm">
            {ahead && mine !== null && aheadGap !== null ? fmtGap(mine - aheadGap) : "–"}
          </dd>
        </div>
        <div className="min-w-0 pointer-coarse:flex pointer-coarse:items-baseline pointer-coarse:gap-1.5">
          <dt className="hud-label">Behind</dt>
          <dd className="truncate font-display text-sm pointer-coarse:min-w-0 pointer-coarse:flex-1">{behind ? behind.name : "Nobody"}</dd>
          <dd className="font-display text-lg font-semibold tabular-nums pointer-coarse:shrink-0 pointer-coarse:text-sm">
            {!behind ? "–" : behindGap !== null && mine !== null ? fmtGap(behindGap - mine) : STATUS_ICON[behind.status]?.label ?? "Racing"}
          </dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * The Pause card's body on a phone: Resume, Restart, End, then Modes and Quit side by side; sound and the touch controls under
 * them (the modal covers the settings panel, so the player changes how the car is driven without leaving the race). One column
 * in portrait, two on a phone on its side (the buttons left, the settings right) so the card needs no scrolling at 340 px tall.
 * No "Full menu" here: the phone's race view has no use for it.
 */
function PauseTouchBody({ race, onCommand, audio, onOpenSettings, onOpenHome }: { race: RaceHud; onCommand: Send; audio: AudioLevels; onOpenSettings: () => void; onOpenHome?: () => void }) {
  const resume = () => onCommand({ type: "resume" });
  return (
    <div className="grid gap-2 phone-landscape:grid-cols-2 phone-landscape:items-start phone-landscape:gap-x-3">
      <div className="grid content-start gap-2 phone-landscape:gap-1">
        <NavButton onClick={resume}>
          <Play />
          Resume
        </NavButton>
        <NavButton variant="secondary" onClick={() => onCommand({ type: "retry" })}>
          <RotateCcw />
          Restart
        </NavButton>
        <NavButton variant="secondary" onClick={() => onCommand({ type: "end" })}>
          <Flag />
          {race.survival ? "End run" : "End race"}
        </NavButton>
        <NavButton variant="secondary" onClick={onOpenSettings}>
          <SlidersHorizontal />
          Settings
        </NavButton>
        <div className="flex gap-2 phone-landscape:gap-1">
          {/* Fullscreen is also the top-right corner's button while the race runs; the card covers that corner, so it has its own here. */}
          <FullscreenButton className="h-12 w-12 shrink-0 rounded-md bg-surface-2 shadow-[var(--shadow-border)] phone-landscape:h-11" />
          {onOpenHome ? (
            <NavButton variant="secondary" className="min-w-0 flex-1" onClick={onOpenHome}>
              <LayoutGrid />
              Modes
            </NavButton>
          ) : null}
          <NavButton variant="ghost" className="min-w-0 flex-1" onClick={() => onCommand({ type: "quit" })}>
            Quit to menu
          </NavButton>
        </div>
      </div>
      <div className="grid content-start gap-2 phone-landscape:gap-1">
        <AudioRows audio={audio} />
        <div>
          <p className="hud-label px-1 pb-1">Controls</p>
          <SchemePicker />
        </div>
      </div>
    </div>
  );
}

/** The Pause card, or, once Settings is picked (H does it too, the key of the full menu in a race), the settings in its place, beside the paused view. */
function PauseMenu({ race, pad, onCommand, audio, settings, onOpenHome }: Pick<Parameters<typeof RaceOverlay>[0], "race" | "pad" | "onCommand" | "audio" | "settings" | "onOpenHome">) {
  const touch = useCoarsePointer();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = () => setSettingsOpen(false);
  useBackKeys(settingsOpen ? closeSettings : null);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const typing = e.target instanceof HTMLInputElement && e.target.type !== "range";
      if (e.code === SEAT_KEYS.raceView && !e.repeat && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) setSettingsOpen((open) => !open);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  if (settingsOpen) return settings(closeSettings);
  const resume = () => onCommand({ type: "resume" });
  return (
    <MenuShell
      id="pause"
      eyebrow={race.survival ? `${race.trackName} · Survival` : `${race.trackName} · Lap ${race.you?.lap ?? 1}/${race.laps}`}
      title="Paused"
      pad={pad}
      twoColumns
      online={false}
      adjust
      onBack={resume}
      onStart={resume}
    >
      {touch ? (
        <PauseTouchBody race={race} onCommand={onCommand} audio={audio} onOpenSettings={() => setSettingsOpen(true)} onOpenHome={onOpenHome} />
      ) : (
        <div className="grid gap-2">
          <NavButton onClick={resume}>
            <Play />
            Resume
          </NavButton>
          <NavButton variant="secondary" onClick={() => onCommand({ type: "retry" })}>
            <RotateCcw />
            Restart
          </NavButton>
          <NavButton variant="secondary" onClick={() => onCommand({ type: "end" })}>
            <Flag />
            {race.survival ? "End run" : "End race"}
          </NavButton>
          <NavButton variant="secondary" onClick={() => setSettingsOpen(true)} aria-keyshortcuts="H">
            <SlidersHorizontal />
            Settings
            <kbd className="rounded bg-surface px-1.5 font-display text-xs text-muted shadow-[var(--shadow-border)]">H</kbd>
          </NavButton>
          <AudioRows audio={audio} />
          <NavButton variant="ghost" onClick={() => onCommand({ type: "quit" })}>
            Quit to menu
          </NavButton>
        </div>
      )}
    </MenuShell>
  );
}

function RaceMenu({ race, pad, onCommand, inRoom, isGuest, audio, settings, onOpenHome }: Omit<Parameters<typeof RaceOverlay>[0], "reset" | "onReset">) {
  const retry = () => onCommand({ type: "retry" });
  const end = () => onCommand({ type: "end" });
  switch (race.menu) {
    case "setup":
      return <SetupMenu race={race} pad={pad} onCommand={onCommand} audio={audio} />;
    case "survival":
      return <SurvivalMenu race={race} pad={pad} onCommand={onCommand} audio={audio} />;
    case "pause":
      return <PauseMenu race={race} pad={pad} onCommand={onCommand} audio={audio} settings={settings} onOpenHome={onOpenHome} />;
    case "dead":
      return (
        <MenuShell id="dead" eyebrow={race.trackName} title={race.you?.driverOut ? "Driver out" : "Wrecked"} pad={pad} onBack={null} onStart={null}>
          <p className="text-sm leading-relaxed text-muted">
            No resets: you are out{race.you ? ` in P${race.you.place} of ${race.field}` : ""}. The last car running wins.
          </p>
          <div className="mt-3 grid gap-1.5">
            <NavButton onClick={retry}>
              <RotateCcw />
              Restart
            </NavButton>
            <NavButton variant="secondary" onClick={end}>
              <Flag />
              End race
            </NavButton>
            <NavButton variant="secondary" onClick={() => onCommand({ type: "spectate" })}>
              <Eye />
              Spectate
            </NavButton>
          </div>
        </MenuShell>
      );
    case "results":
      return race.survival ? <SurvivalResults race={race} pad={pad} canChange={!inRoom} isGuest={isGuest} onCommand={onCommand} /> : <ResultsMenu race={race} pad={pad} isGuest={isGuest} onCommand={onCommand} />;
    case "standings":
      return <StandingsMenu race={race} pad={pad} isGuest={isGuest} onCommand={onCommand} />;
    case null:
      return null;
  }
}

function SetupMenu({ race, pad, onCommand, audio }: { race: RaceHud; pad: boolean; onCommand: Send; audio: AudioLevels }) {
  const o = race.options;
  const options = (patch: Partial<RaceOptions>) => onCommand({ type: "options", options: patch });
  const campaign = o.mode === "campaign";
  const all = race.courses.map((c) => c.id);
  const allOn = all.every((id) => o.campaign.includes(id));
  return (
    <MenuShell id="setup" eyebrow="Race" title={campaign ? "Pick the campaign" : "Pick a course"} pad={pad} wide twoColumns adjust onBack={() => onCommand({ type: "quit" })} onStart={null}>
      {/* A phone on its side: the course grid left, the options and the pinned Start right. */}
      <div className="phone-landscape:grid phone-landscape:grid-cols-2 phone-landscape:items-start phone-landscape:gap-x-3">
        <div>
          <div className="mb-2 grid gap-1.5">
            <Choice label="Mode" off="Single race" on="Campaign" value={campaign} onSet={(on) => options({ mode: on ? "campaign" : "single" })} />
            {campaign ? (
              <NavButton variant="secondary" onClick={() => options(selectAll(o, all))}>
                {allOn ? "Unselect all" : "Select all"}
              </NavButton>
            ) : null}
          </div>
          <div className="grid gap-2 sm:grid-cols-3 phone-landscape:grid-cols-2">
            {race.courses.map((c) => {
              const place = o.campaign.indexOf(c.id) + 1;
              const mark = campaign && place > 0 ? <WeatherMark course={c.name} value={o.campaignWeather[c.id]} onTap={() => options({ campaignWeather: weatherTap(o.campaignWeather, c.id) })} className="rounded-t-none" /> : null;
              return <CourseCard key={c.id} name={c.name} blurb={c.blurb} on={campaign ? place > 0 : c.id === o.trackId} round={campaign ? place : undefined} mark={mark} onPick={() => options(courseTap(o, c.id))} />;
            })}
          </div>
        </div>
        <div>
          <div className="mt-3 grid grid-cols-1 gap-1.5 phone-landscape:mt-0">
            <DriverRows />
            <Choice label="You" off="Drive" on="Watch" value={o.spectate} onSet={(spectate) => options({ spectate })} />
            <Stepper label="Laps" value={o.laps} min={1} max={MAX_LAPS} step={1} shown={String(o.laps)} onSet={(laps) => options({ laps })} />
            <Stepper label="AI cars" value={o.aiCount} min={1} max={15} step={1} shown={String(o.aiCount)} onSet={(aiCount) => options({ aiCount })} />
            <Stepper
              label="Max aggression"
              value={o.aggression}
              min={0}
              max={1}
              step={0.05}
              shown={`${Math.round(o.aggression * 100)}%`}
              slider
              hint="Each rival rolls its own 0–max, kept all campaign · 0 avoids hits · 50% hits weaker cars when safe · 100% rams"
              onSet={(aggression) => options({ aggression })}
            />
            <Stepper
              label="AI difficulty"
              value={AI_DIFFICULTIES.indexOf(o.aiDifficulty)}
              min={0}
              max={AI_DIFFICULTIES.length - 1}
              step={1}
              shown={o.aiDifficulty}
              hint="How well rivals drive: hard never slips and reacts every physics step; easy brakes late, runs wide and drifts off the line"
              onSet={(k) => options({ aiDifficulty: AI_DIFFICULTIES[k]! })}
            />
            <TimeOfDayRow value={o.timeOfDay} onSet={(timeOfDay) => options({ timeOfDay })} />
            <WeatherRow value={race.weather} onSet={(weather) => onCommand({ type: "weather", weather })} />
            <Choice label="Wrecks" off="Respawn" on="No reset" value={o.noReset} onSet={(noReset) => options({ noReset })} />
            <Choice label="Police" off="Off" on="Chase" value={o.police} onSet={(police) => options({ police })} />
            <AudioRows audio={audio} />
          </div>
          <div className={cn("mt-3 grid grid-cols-2 gap-1.5 phone-landscape:grid-cols-[2fr_1fr]", PINNED_BAR)}>
            <NavButton className="col-span-2 phone-landscape:col-span-1" disabled={campaign && o.campaign.length === 0} onClick={() => onCommand({ type: campaign ? "campaign" : "start" })}>
              {campaign ? <Trophy /> : <Flag />}
              {campaign ? `Start campaign (${o.campaign.length})` : "Start race"}
            </NavButton>
            <NavButton variant="ghost" className="col-span-2 phone-landscape:col-span-1" onClick={() => onCommand({ type: "quit" })}>
              Back
            </NavButton>
          </div>
          <SavedList saved={race.saved} outdated={race.outdated} autoPurge={race.autoPurge} onCommand={onCommand} />
        </div>
      </div>
    </MenuShell>
  );
}

const RESULT_STATUS: Record<CarStatus, string> = { racing: "Racing", respawning: "Racing", finished: "", out: "Out", dnf: "DNF" };

/**
 * The results and standings buttons: stacked on phones, one row from `sm` with even shares, but never narrower than a button's
 * label (`min-w-fit`), so a long course name takes the room it needs and the rest share what is left. On touch the bar stays
 * pinned to the card's bottom (`PINNED_BAR`) while the rows scroll.
 */
const NAV_ROW = cn("mt-3 flex flex-col gap-1.5 sm:flex-row sm:*:min-w-fit sm:*:flex-1", PINNED_BAR);

/** A results or standings row's cell: a 36 px row on touch. */
const CELL = "py-1 pointer-coarse:py-2";

/** The finished race's link (the address bar already holds this run's share fragment), copied on a tap: muted, under the results. */
function RunLink() {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <button
      type="button"
      className="mt-2 h-10 w-full text-xs text-muted underline-offset-2 hover:underline pointer-fine:h-7 pointer-coarse:hidden"
      onClick={() => void copyText(window.location.href).then((ok) => setSaid(ok ? "Link copied" : "Copy failed: the link is in the address bar"))}
    >
      {said ?? "Copy link to this run"}
    </button>
  );
}

function ResultsMenu({ race, pad, isGuest, onCommand }: { race: RaceHud; pad: boolean; isGuest: boolean; onCommand: Send }) {
  const rows = race.results ?? [];
  const campaign = race.mode === "campaign";
  const quit = () => onCommand({ type: "quit" });
  const th = "py-1 font-normal";
  return (
    // Esc / B must not throw a campaign away: its round only counts on Standings (`next`), so Back is off there.
    <MenuShell
      id="results"
      eyebrow={`${race.trackName} · ${race.laps} laps`}
      title="Results"
      pad={pad}
      wide
      online={false}
      sheet={race.reel ? onCommand : null}
      adjust={!campaign && !isGuest}
      onBack={campaign ? null : quit}
      onStart={null}
    >
      {race.winnerName ? (
        <p className="flex items-center gap-2 font-display text-lg font-semibold">
          <Trophy className="size-4 text-muted" />
          {race.winnerName} wins{race.winBy === "survival" ? ", last car running" : ""}
        </p>
      ) : null}
      {race.team ? (
        <p className="mt-1 text-sm text-muted">
          {[race.team.won === null ? null : race.team.won ? "Team wins" : "Team loses", `${race.team.won === null ? "Team: " : ""}best place ${race.team.place ?? "–"}`].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      <table className="mt-3 w-full font-display text-sm tabular-nums">
        <thead>
          <tr className="hud-label text-left">
            <th className={cn(th, "w-8")}>Pos</th>
            <th className={th}>Driver</th>
            <th className={cn(th, "text-right")}>Time</th>
            <th className={cn(th, "text-right")}>Gap</th>
            <th className={cn(th, "text-right max-sm:hidden")}>Best lap</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={cn("border-t border-border", r.kind === "player" ? "bg-surface-2 font-semibold text-fg" : "text-fg")}>
              <td className={cn(CELL, "pl-1 text-muted")}>{r.place}</td>
              <td className={cn(CELL, "max-w-0 truncate pr-2")}>{r.name}</td>
              <td className={cn(CELL, "text-right")}>{r.time === null ? (r.busted ? "Busted" : RESULT_STATUS[r.status]) : fmtTime(r.time)}</td>
              <td className={cn(CELL, "text-right text-muted")}>
                {r.gap !== null ? (r.gap === 0 ? "" : fmtGap(r.gap)) : r.status === "finished" ? lapsDown(rows[0]!.laps, r.laps) : `${r.laps}/${race.laps} laps`}
              </td>
              <td className={cn(CELL, "pr-1 text-right text-muted max-sm:hidden")}>{r.bestLap === null ? "–" : fmtTime(r.bestLap)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {campaign || isGuest ? null : (
        <div className="mt-3 pointer-coarse:mb-1">
          <WeatherRow value={race.weather} onSet={(weather) => onCommand({ type: "weather", weather })} />
        </div>
      )}
      {/* The reel's side sheet is narrow: the long "next" label takes its own row. */}
      <div className={race.reel ? cn("mt-3 grid grid-cols-2 gap-1.5", PINNED_BAR) : NAV_ROW}>
        {campaign ? (
          <NavButton className={race.reel ? "col-span-2" : undefined} onClick={() => onCommand({ type: "next" })}>
            {race.team?.won === false ? <RotateCcw /> : <Trophy />}
            {race.team?.won === false ? "Retry round" : "Standings"}
          </NavButton>
        ) : race.nextCourse !== null ? (
          <NavButton className={race.reel ? "col-span-2" : undefined} onClick={() => onCommand({ type: "next" })}>
            <ChevronRight />
            Next course: {race.nextCourse}
          </NavButton>
        ) : null}
        <NavButton variant="secondary" className={race.reel ? "col-span-2" : undefined} onClick={() => onCommand({ type: "podium", on: true })}>
          <Trophy />
          Podium
        </NavButton>
        <NavButton variant="secondary" onClick={() => onCommand({ type: "retry" })}>
          <RotateCcw />
          Retry
        </NavButton>
        <NavButton variant="ghost" onClick={quit}>
          Menu
        </NavButton>
      </div>
      <RunLink />
      {race.reel ? <ReelList reel={race.reel} shown={race.shown} onCommand={onCommand} /> : null}
    </MenuShell>
  );
}

function StandingsMenu({ race, pad, isGuest, onCommand }: { race: RaceHud; pad: boolean; isGuest: boolean; onCommand: Send }) {
  const c = race.campaign;
  const rows = c?.standings ?? [];
  const rounds = c?.tracks.length ?? 0;
  const quit = () => onCommand({ type: "quit" });
  const nextId = c?.tracks[c.round];
  const { campaignWeather } = race.options;
  const champion = race.nextCourse === null ? rows[0] : undefined;
  const th = "py-1 font-normal";
  return (
    <MenuShell
      id="standings"
      eyebrow={champion ? "Campaign complete" : `Campaign · after round ${Math.min(c?.round ?? 0, rounds)} of ${rounds}`}
      title="Championship"
      pad={pad}
      wide
      online={false}
      sheet={race.reel ? onCommand : null}
      onBack={null}
      onStart={null}
    >
      {champion ? (
        <div className="mb-2 flex items-center gap-2 rounded-md bg-accent px-3 py-2 text-accent-fg">
          <Crown className="size-6 shrink-0" />
          <div className="min-w-0">
            <p className="font-display text-xs uppercase tracking-widest">Champion</p>
            <p className="truncate font-display text-2xl font-semibold leading-tight">{champion.name}</p>
          </div>
        </div>
      ) : null}
      {/* Names never truncate: on a narrow phone the round columns give way to their content instead (measured whole at 320 px with a
          16-character name beside eight round columns). */}
      <table className="w-full font-display text-sm tabular-nums">
        <thead>
          <tr className="hud-label text-left">
            <th className={cn(th, "w-8")}>#</th>
            <th className={cn(th, "pr-2")}>Driver</th>
            {Array.from({ length: rounds }, (_, i) => (
              <th key={i} className={cn(th, "w-8 text-center")} title={c?.tracks[i]}>
                R{i + 1}
              </th>
            ))}
            <th className={cn(th, "w-10 text-right")}>Wins</th>
            <th className={cn(th, "w-10 pr-1 text-right")}>Pts</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id} className={cn("border-t border-border", r.kind === "player" ? "bg-surface-2 font-semibold text-fg" : "text-fg")}>
              <td className={cn(CELL, "pl-1 text-muted")}>{i + 1}</td>
              <td className={cn(CELL, "whitespace-nowrap pr-2")}>{r.name}</td>
              {Array.from({ length: rounds }, (_, k) => (
                <td key={k} className={cn(CELL, "text-center text-muted")}>
                  {k < r.places.length ? (r.places[k] === 0 ? "–" : r.places[k]) : ""}
                </td>
              ))}
              <td className={cn(CELL, "text-right text-muted")}>{r.wins}</td>
              <td className={cn(CELL, "pr-1 text-right font-semibold")}>{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={NAV_ROW}>
        {race.nextCourse !== null ? (
          <div className="flex gap-1.5">
            <NavButton onClick={() => onCommand({ type: "next" })}>
              <ChevronRight />
              Next round: {race.nextCourse}
            </NavButton>
            {nextId === undefined || isGuest ? null : (
              <WeatherMark course={race.nextCourse} value={campaignWeather[nextId]} onTap={() => onCommand({ type: "options", options: { campaignWeather: weatherTap(campaignWeather, nextId) } })} className="pointer-coarse:h-12" />
            )}
          </div>
        ) : (
          <>
            <NavButton variant="secondary" onClick={() => onCommand({ type: "podium", on: true })}>
              <Trophy />
              Podium
            </NavButton>
            {race.campaignReel > 0 ? (
              <NavButton variant="secondary" onClick={() => onCommand({ type: "campaignReel" })}>
                <Film />
                View the highlight reel
              </NavButton>
            ) : null}
          </>
        )}
        <NavButton variant={race.nextCourse === null ? "default" : "ghost"} onClick={quit}>
          Menu
        </NavButton>
      </div>
      {race.reel ? <ReelList reel={race.reel} shown={race.shown} onCommand={onCommand} /> : null}
    </MenuShell>
  );
}
