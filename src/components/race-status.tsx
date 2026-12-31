import { Siren } from "lucide-react";
import { copCount } from "@/components/cop-count";
import { TurnChart } from "@/components/turn-chart";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { useSpeedUnit } from "@/components/use-speed-unit";
import { WHY, WHY_TEXT } from "@/game/ai/openworld-crime/chase-ladder";
import type { RaceHud, RaceView } from "@/game/match/types";
import { formatDistance, type SpeedUnit } from "@/game/hud/speed-units";
import { cn } from "@/lib/utils";

/** Distance to the line (in the viewer's unit: yards with mph, metres with km/h) at which the last lap's countdown banner comes up. */
const NEAR_GOAL = 500;

/** Top-centre column offset of the touch strips: the start-lights strip is 44 px (2.75 rem) tall, plus a 0.5 rem gap. */
const BELOW_LIGHTS = "pt-[3.25rem] phone-landscape:pt-0";

/** The steps of an open-world chase, by number. */
const CHASE_STEPS = ["", "One after you", "Backup on the way", "They hunt as a pack", "Every car they have"] as const;

/**
 * The pursuit strip: police are chasing the viewed car. Cop count, what for (the open world's) and, while the cops hold it slow beside one (the bust rule counting), the bust hold running out
 * with the seconds left. `touch`: smaller, top centre; `band`: smaller still, left-aligned under Survival's phone read-outs (`race-readouts.tsx`).
 */
export function PursuitStrip({ chase, size }: { chase: NonNullable<RaceView["chase"]>; size: "desk" | "touch" | "band" }) {
  const desk = size === "desk";
  const why = WHY_TEXT[chase.why ?? WHY.unknown];
  return (
    <div className={cn("hud-ink relative flex flex-col gap-1 whitespace-nowrap font-display", size === "band" ? "items-start py-0.5 pl-1 pr-6" : "items-center", size === "touch" && "px-6 py-0.5", desk && "px-8 py-1 md:min-w-80 md:px-16 md:py-1.5")} role="status">
      <div className={cn("absolute inset-0 bg-linear-to-r to-transparent", size === "band" ? "from-signal-red/60" : "from-transparent via-signal-red/60")} aria-hidden />
      <p className={cn("relative flex items-center gap-2 font-semibold uppercase text-fg", size === "band" ? "gap-1.5 text-sm tracking-[0.12em]" : "tracking-[0.2em]", size === "touch" && "text-base", desk && "text-lg md:text-2xl")}>
        <Siren className={cn(desk ? "size-5 md:size-6" : "size-4", chase.hold > 0.6 && "motion-safe:animate-pulse")} />
        {chase.cops > 0 ? `Chased by ${copCount(chase.cops)}` : "The police are looking for you"}
      </p>
      {why ? <p className="relative text-sm font-semibold text-fg first-letter:uppercase">{why}</p> : null}
      {chase.step ? (
        <p className="relative text-sm font-semibold tabular-nums text-fg/80">
          Step {chase.step} of 4: {CHASE_STEPS[chase.step]}
          {chase.hide ? ` · out of sight, ${chase.hide} s to shake them` : ""}
        </p>
      ) : null}
      {chase.hold > 0 ? (
        <div className="relative flex items-center gap-2">
          <div className={cn("h-2 overflow-hidden rounded-full bg-fg/25 shadow-[var(--shadow-border)]", desk ? "w-48" : "w-32")} role="meter" aria-label="Bust hold" aria-valuenow={Math.round(chase.hold * 100)}>
            <div className="h-full w-full origin-left bg-signal-red transition-transform duration-150 ease-linear will-change-transform" style={{ transform: `scaleX(${chase.hold})` }} />
          </div>
          <span className="w-12 text-sm font-semibold tabular-nums">{chase.left.toFixed(1)} s</span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The open world's pursuit strip: patrol cars chase the player's car and, while they hold it slow beside one, the bust hold running out: the race's own strip in the race's own places (bottom centre, or the top column under the
 * start lights on a touch screen). It has no race behind it, so it stands on its own.
 */
export function BustStatus({ chase, corner }: { chase: NonNullable<RaceView["chase"]>; corner: boolean }) {
  const touch = useCoarsePointer();
  if (touch) {
    return (
      <div className={cn("pointer-events-none absolute inset-x-0 hud-top z-10 flex flex-col items-center gap-1", BELOW_LIGHTS)}>
        <PursuitStrip chase={chase} size="touch" />
      </div>
    );
  }
  return (
    <div className={cn("pointer-events-none absolute inset-x-0 z-10 flex justify-center", corner ? "bottom-[7%]" : "bottom-[30%]")}>
      <PursuitStrip chase={chase} size="desk" />
    </div>
  );
}

/** Distance left on the last lap in `unit`; null while the banner stays down. */
function remaining(race: RaceHud, view: RaceView, unit: SpeedUnit): string | null {
  const r = view.racer;
  if (!r || r.toGo === null || r.done === null || r.lap < race.laps || r.done < 0.5 || r.toGo <= 0) return null;
  const left = formatDistance(r.toGo, unit);
  return parseInt(left, 10) > NEAR_GOAL ? null : left;
}

/**
 * The race's status strips, over the 3D view and clear of every control: the pursuit strip (bottom centre) while police chase
 * the viewed car, and the near-goal banner (top centre) for the last stretch of the last lap. With a touch pad (`!corner`) both
 * ride above it instead, in the gap between the standings and the thumb controls. On a touch screen (`useCoarsePointer`) both
 * stack in the top-centre column under the start lights instead, smaller, never in the road zone; they are events, so `calm`
 * never fades them. Survival's touch strip rides under its read-outs instead (`race-readouts.tsx`), clear of the top strip's buttons.
 * Top centre, over them, the turns ahead (`turns`: his setting); a touch screen has those under its read-outs.
 * None under a menu or the reel.
 */
export function RaceStatus({ race, corner, turns }: { race: RaceHud; corner: boolean; turns: boolean }) {
  const unit = useSpeedUnit();
  const touch = useCoarsePointer();
  const view = race.view;
  if (!view || race.phase !== "racing" || race.menu !== null || race.reel !== null) return null;
  const left = remaining(race, view, unit);
  if (touch) {
    const chase = race.survival ? null : view.chase;
    if (left === null && chase === null) return null;
    return (
      <div className={cn("pointer-events-none absolute inset-x-0 hud-top z-10 flex flex-col items-center gap-1", BELOW_LIGHTS)}>
        {left === null ? null : (
          <p
            className="hud-ink whitespace-nowrap bg-linear-to-r from-transparent via-scene-race/75 to-transparent px-6 py-0.5 font-display text-base font-semibold uppercase tracking-wide tabular-nums text-fg"
            role="status"
          >
            {left} remaining
          </p>
        )}
        {chase === null ? null : <PursuitStrip chase={chase} size="touch" />}
      </div>
    );
  }
  return (
    <>
      {turns ? (
        // Under the line a new song is named on.
        <div className="pointer-events-none absolute inset-x-0 top-10 z-10 flex justify-center">
          <TurnChart race={race} />
        </div>
      ) : null}
      {left === null ? null : (
        <div className={cn("pointer-events-none absolute inset-x-0 z-10 flex justify-center", corner ? "top-[12%]" : "bottom-[37%]")}>
          <p
            className="hud-ink whitespace-nowrap bg-linear-to-r from-transparent via-scene-race/75 to-transparent px-10 py-1 font-display text-2xl font-semibold uppercase tracking-wide tabular-nums text-fg md:px-16 md:text-4xl"
            role="status"
          >
            {left} remaining
          </p>
        </div>
      )}
      {view.chase === null ? null : (
        <div className={cn("pointer-events-none absolute inset-x-0 z-10 flex justify-center", corner ? "bottom-[7%]" : "bottom-[30%]")}>
          <PursuitStrip chase={view.chase} size="desk" />
        </div>
      )}
    </>
  );
}
