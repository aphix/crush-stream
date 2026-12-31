import { memo, useRef, type RefObject } from "react";
import type { HudProps } from "@/components/hud";
import { MarkerIcon, PLAYER_COLORS } from "@/components/marker-icon";
import { useCityFrame } from "@/components/use-city-frame";
import { useSpeedUnit } from "@/components/use-speed-unit";
import type { CityMarker } from "@/game/hud/city-markers";
import { bearingOf, CITY_VIEW, COMPASS_SPAN, compassShare, distanceText, offAhead, viewRow, type CityHud } from "@/game/hud/city-view";
import type { SpeedUnit } from "@/game/hud/speed-units";
import { hypot2 } from "@/game/kernel/physics-core";
import { cn } from "@/lib/utils";

const LETTERS: Readonly<Record<number, string>> = { 0: "N", 90: "E", 180: "S", 270: "W" };
const TICK_EVERY = 15;
const LABEL_EVERY = 30;
/** The drawn scale runs from this many degrees before north to as many past the next one: a labelled tick, and past half of `COMPASS_SPAN`, so the view never sees its end. */
const RUN_ON = 90;
const DRAWN = 360 + 2 * RUN_ON;
const TICKS = Array.from({ length: Math.floor(DRAWN / TICK_EVERY) + 1 }, (_, at) => at * TICK_EVERY - RUN_ON);
/** A label or a friend's arrow nearer than this (degrees) to the picked icon would lie under it. */
const ICON_COVERS = 9;
/** Of two friends nearer to each other than this (degrees) only the one nearer to the player is drawn. */
const ARROW_COVERS = 4;

/** The ticks, letters and numbers of the whole horizon and a little more, drawn once; the strip is moved along under the middle. */
const Scale = memo(function Scale() {
  return TICKS.map((at) => {
    const degrees = (at + 360) % 360;
    const labelled = degrees % LABEL_EVERY === 0;
    const letter = LETTERS[degrees];
    return (
      <span key={at} className="absolute bottom-0 flex -translate-x-1/2 flex-col items-center" style={{ left: `${((at + RUN_ON) / DRAWN) * 100}%` }}>
        {labelled ? (
          <span data-bearing={degrees} className={cn("mb-0.5 leading-none", letter ? "text-[1.35em] font-semibold" : "text-fg/70")}>
            {letter ?? degrees}
          </span>
        ) : null}
        <span className={cn("w-px bg-fg", labelled ? "h-[0.6em]" : "h-[0.3em]")} />
      </span>
    );
  });
});

/** Takes away the label the icon at `bearing` (degrees) would lie on (NaN: there is no icon). */
function clearLabel(strip: HTMLElement, bearing: number): void {
  const nearest = (Math.round(bearing / LABEL_EVERY) * LABEL_EVERY + 360) % 360;
  const covered = Math.abs(bearing - Math.round(bearing / LABEL_EVERY) * LABEL_EVERY) < ICON_COVERS ? String(nearest) : "";
  if (strip.dataset.covered === covered) return;
  strip.dataset.covered = covered;
  for (const label of strip.querySelectorAll<HTMLElement>("[data-bearing]")) label.style.visibility = label.dataset.bearing === covered ? "hidden" : "";
}

type Parts = { strip: RefObject<HTMLDivElement | null>; icon: RefObject<HTMLDivElement | null>; words: RefObject<HTMLSpanElement | null>; friends: RefObject<Map<number, HTMLSpanElement>> };

/** Puts the picked icon and its distance where they belong for a player at (x, z) whose camera looks along `ahead`; how far it is off straight ahead (degrees), NaN with none picked. */
function drawPicked(parts: Parts, picked: CityMarker | undefined, x: number, z: number, ahead: number, unit: SpeedUnit): number {
  const { strip, icon, words } = parts;
  if (picked === undefined || icon.current === null || words.current === null) {
    if (strip.current) clearLabel(strip.current, NaN);
    return NaN;
  }
  const bearing = bearingOf(picked.x - x, picked.z - z);
  const off = offAhead(bearing, ahead);
  const share = compassShare(off, true);
  icon.current.style.left = `${share * 100}%`;
  const beyond = share !== compassShare(off);
  const away = distanceText(hypot2(picked.x - x, picked.z - z), unit);
  const text = beyond ? (off < 0 ? `‹ ${away}` : `${away} ›`) : away;
  if (words.current.textContent !== text) words.current.textContent = text;
  const shownAt = beyond ? ((ahead * 180) / Math.PI + (share - 0.5) * COMPASS_SPAN + 360) % 360 : ((bearing * 180) / Math.PI + 360) % 360;
  if (strip.current) clearLabel(strip.current, shownAt);
  return (share - 0.5) * COMPASS_SPAN;
}

/** Puts each friend's arrow under the line; none on another or under the picked icon's distance: the nearer one stays. */
function drawFriends(friends: Map<number, HTMLSpanElement>, view: Float32Array, x: number, z: number, ahead: number, pickedOff: number): void {
  const offOf = (row: number): number => offAhead(bearingOf(view[row + CITY_VIEW.x]! - x, view[row + CITY_VIEW.z]! - z), ahead);
  const awayOf = (row: number): number => hypot2(view[row + CITY_VIEW.x]! - x, view[row + CITY_VIEW.z]! - z);
  for (const [actor, arrow] of friends) {
    const row = viewRow(actor);
    const off = offOf(row);
    let shown = view[row + CITY_VIEW.known] === 1 && Math.abs(off) < COMPASS_SPAN / 2 && !(Math.abs(off - pickedOff) < ICON_COVERS);
    for (const other of friends.keys()) if (other !== actor && Math.abs(offOf(viewRow(other)) - off) < ARROW_COVERS && awayOf(viewRow(other)) < awayOf(row)) shown = false;
    arrow.style.visibility = shown ? "" : "hidden";
    arrow.style.left = `${compassShare(off) * 100}%`;
  }
}

/** The horizon as a thin line at the top of the view: ticks, letters and a few numbers, a mark for straight ahead, and the one place the player has picked with how far off it is. `friends`: the other players too, an arrow each. */
export function CityCompass({ city, engine, friends, className }: { city: CityHud; engine: HudProps["engine"]; friends: boolean; className?: string }) {
  const unit = useSpeedUnit();
  const parts: Parts = { strip: useRef(null), icon: useRef(null), words: useRef(null), friends: useRef(new Map()) };
  const picked = city.markers.find(({ id }) => id === city.selected);
  const [self, ...others] = city.players;
  useCityFrame(engine, (view) => {
    const ahead = view[CITY_VIEW.bearing]!;
    const own = viewRow(self?.actor ?? 0);
    const x = view[own + CITY_VIEW.x]!;
    const z = view[own + CITY_VIEW.z]!;
    const middle = (((ahead * 180) / Math.PI + 360) % 360) + RUN_ON - COMPASS_SPAN / 2;
    if (parts.strip.current) parts.strip.current.style.transform = `translateX(${(-middle / DRAWN) * 100}%)`;
    drawFriends(parts.friends.current, view, x, z, ahead, drawPicked(parts, picked, x, z, ahead, unit));
  });
  return (
    <div role="img" aria-label={picked === undefined ? "Compass" : `Compass, leading to ${picked.name}`} className={cn("hud-ink pointer-events-none absolute left-1/2 h-[4.2em] w-[clamp(13rem,25vw,40rem)] -translate-x-1/2 font-display text-[length:clamp(12px,0.35vw+8px,18px)] tabular-nums text-fg", className)}>
      <div className="absolute inset-0 overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_20%,black_80%,transparent)]">
        <div ref={parts.strip} className="absolute top-0 h-[2.3em] border-b border-fg/80 will-change-transform" style={{ width: `${(DRAWN / COMPASS_SPAN) * 100}%` }}>
          <Scale />
        </div>
      </div>
      <span aria-hidden className="absolute left-1/2 top-[1.95em] h-[0.7em] w-0.5 -translate-x-1/2 rounded-full bg-fg" />
      {picked === undefined ? null : (
        <div ref={parts.icon} className="absolute top-[0.3em] flex -translate-x-1/2 flex-col items-center gap-[0.55em]">
          <MarkerIcon kind={picked.kind} picked />
          <span ref={parts.words} className="whitespace-nowrap font-semibold leading-none" />
        </div>
      )}
      {(friends ? others : []).map(({ actor }) => (
        <span
          key={actor}
          aria-hidden
          ref={(arrow) => {
            if (arrow) parts.friends.current.set(actor, arrow);
            else parts.friends.current.delete(actor);
          }}
          className="absolute top-[2.5em] size-[0.6em] -translate-x-1/2 [clip-path:polygon(50%_0,100%_100%,0_100%)]"
          style={{ background: PLAYER_COLORS[actor] }}
        />
      ))}
    </div>
  );
}
