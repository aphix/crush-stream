import { useSpeedUnit } from "@/components/use-speed-unit";
import { formatDistance } from "@/game/hud/speed-units";
import type { RaceHud } from "@/game/match/types";
import { metresTo, nextBend, type Bend } from "@/game/world/track-bends";
import { cn } from "@/lib/utils";

/** Nothing is called from farther off (m): on a long straight the chart is empty. */
const CALLED_FROM = 400;
const SHOWN = 3;
/** Grades from here down are drawn amber: the driver brakes for them. */
const TIGHT = 2;

/** An arrow's size in its own box, and how far it turns (degrees) and how wide (units) for a hairpin (0) and for each grade. */
const BOX = 24;
const WIDTH = 18;
const FOOT = 22;
const STEM = 6;
const TAIL = 5;
const BARB = 5;
const BARB_ANGLE = (140 * Math.PI) / 180;
const SWEEP = [180, 125, 95, 72, 52, 36, 22] as const;
const ROUND = [4, 4, 5, 7, 10, 15, 24] as const;

/** The arrow to the right for grade `at` as an SVG path, centred in its box; one to the left is its mirror. */
function arrowPath(at: number): string {
  const sweep = (SWEEP[at]! * Math.PI) / 180;
  const round = ROUND[at]!;
  const top = FOOT - (at === 0 ? 2 * STEM : STEM);
  const bend = { x: round * (1 - Math.cos(sweep)), y: top - round * Math.sin(sweep) };
  const tip = { x: bend.x + TAIL * Math.sin(sweep), y: bend.y - TAIL * Math.cos(sweep) };
  const barb = (turn: number): string => `${(tip.x + BARB * Math.sin(sweep + turn)).toFixed(1)} ${(tip.y - BARB * Math.cos(sweep + turn)).toFixed(1)}`;
  return `M0 ${FOOT}V${top}A${round} ${round} 0 0 1 ${bend.x.toFixed(1)} ${bend.y.toFixed(1)}L${tip.x.toFixed(1)} ${tip.y.toFixed(1)}M${barb(BARB_ANGLE)}L${tip.x.toFixed(1)} ${tip.y.toFixed(1)}L${barb(-BARB_ANGLE)}`;
}
const ARROWS = SWEEP.map((_, at) => arrowPath(at));
/** How far right each arrow is moved so its middle is its box's (`WIDTH` wide). */
const SHIFT = SWEEP.map((sweep, at) => (WIDTH - ROUND[at]! * (1 - Math.cos((sweep * Math.PI) / 180))) / 2);

function Arrow({ bend, isLeft }: { bend: Bend; isLeft: boolean }) {
  const at = bend.isHairpin ? 0 : bend.grade;
  return (
    <svg viewBox={`0 0 ${WIDTH} ${BOX}`} className={cn("h-[2em] w-[1.5em] shrink-0 overflow-visible fill-none", isLeft && "-scale-x-100")} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <g transform={`translate(${SHIFT[at]!.toFixed(1)} 0)`}>
        <path d={ARROWS[at]} stroke="rgb(0 0 0 / 0.6)" strokeWidth={5.5} />
        <path d={ARROWS[at]} stroke="currentColor" strokeWidth={2.5} />
      </g>
    </svg>
  );
}

/** Whether the turns ahead are called: he drives in a race or a Survival run, the course's way, and nothing louder is said. */
function isCalled(race: RaceHud): boolean {
  const { you } = race;
  return race.phase === "racing" && race.menu === null && race.spectating === null && you !== null && you.status === "racing" && !you.wrongWay && !you.missed && !you.driverOut;
}

/**
 * The next turns of the course, the nearest first and largest: an arrow the way each goes, its number (1 the tightest, 6 nearly flat out; a hairpin
 * its own arrow) and how far off it is. One he is past the tightest place of makes way for the next.
 */
export function TurnChart({ race, className }: { race: RaceHud; className?: string }) {
  const unit = useSpeedUnit();
  const { bends, lapLength, view } = race;
  if (view?.along === undefined || !isCalled(race)) return null;
  const { along, isBack = false } = view;
  const first = nextBend(bends, lapLength, along, isBack);
  const step = isBack ? bends.length - 1 : 1;
  const ahead = Array.from({ length: Math.min(SHOWN, bends.length) }, (_, i) => (first + i * step) % bends.length).filter((i) => metresTo(bends[i]!, lapLength, along, isBack) <= CALLED_FROM);
  if (ahead.length === 0) return null;
  return (
    <ol aria-label="Turns ahead" className={cn("hud-ink pointer-events-none flex items-center gap-3 font-display font-semibold leading-none tabular-nums text-fg", className)}>
      {ahead.map((i, place) => {
        const bend = bends[i]!;
        const isLeft = bend.isLeft !== isBack;
        const metres = metresTo(bend, lapLength, along, isBack);
        const far = metres === 0 ? "now" : formatDistance(metres, unit);
        return (
          <li
            key={i}
            aria-label={`${isLeft ? "Left" : "Right"} ${bend.isHairpin ? "hairpin " : ""}${bend.grade}, ${far}`}
            className={cn("flex items-center gap-1 transition-[font-size,opacity] duration-[var(--motion-fast)]", place === 0 ? "text-[clamp(1.5rem,1.5vw,2.5rem)] pointer-coarse:text-lg" : "text-[clamp(1rem,1.1vw,1.75rem)] opacity-80 pointer-coarse:text-sm", place === 2 && "phone-landscape:hidden portrait:pointer-coarse:hidden")}
          >
            <span className={cn("flex items-center gap-1", bend.grade <= TIGHT && "text-signal-amber")}>
              <Arrow bend={bend} isLeft={isLeft} />
              {bend.grade}
            </span>
            <span className="min-w-[4ch] text-[max(0.75rem,0.6em)] font-medium">{far}</span>
          </li>
        );
      })}
    </ol>
  );
}
