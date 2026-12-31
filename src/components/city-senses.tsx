import { useLayoutEffect, useRef, useState } from "react";
import type { HudProps } from "@/components/hud";
import { MarkerIcon, PlayerArrow } from "@/components/marker-icon";
import { useCityFrame } from "@/components/use-city-frame";
import { useSpeedUnit } from "@/components/use-speed-unit";
import { isLive, type CityMarker } from "@/game/hud/city-markers";
import { CITY_VIEW, distanceText, viewRow, type CityHud, type CityPlayer } from "@/game/hud/city-view";
import { pickSensed, SENSES_MOST, SensesLayout } from "@/game/hud/senses-layout";
import { hypot2 } from "@/game/kernel/physics-core";
import { cn } from "@/lib/utils";

/** A place's label stands this high (m) over the street, about a shop's sign; a player's over his head. */
const PLACE_UP = 4;
const PLAYER_UP = 2.2;
/** The light over the picked place begins this high (m), clear of the roofs: it is drawn on the page, so lower down it would shine through the houses. */
const BEAM_FROM = 14;

/** How far it is, under a name. The frame writes the words, so the line has its height without them: labels are measured before. */
const DISTANCE = "h-[1.25em] min-w-[4.5em] text-center text-fg/80";

/** What of the HUD is read or pressed while the senses are held: no label lies on it. */
const KEPT_CLEAR = "[data-keep-clear], [data-touch-control], .drive-cluster";

type Parts = { labels: Map<number, HTMLElement>; words: Map<number, HTMLElement> };

/** Hands `layout` where everything is now: the markers first, then the players. */
function gather(layout: SensesLayout, view: Float32Array, own: number, markers: readonly CityMarker[], players: readonly CityPlayer[], selected: string | null): void {
  const x = view[own + CITY_VIEW.x]!;
  const z = view[own + CITY_VIEW.z]!;
  layout.wanted.fill(1);
  pickSensed(markers, x, z, selected, layout.wanted);
  const put = (at: number, toX: number, up: number, toZ: number, isFirst: boolean): void => {
    layout.points[at * 3] = toX;
    layout.points[at * 3 + 1] = up;
    layout.points[at * 3 + 2] = toZ;
    layout.away[at] = hypot2(toX - x, toZ - z);
    layout.first[at] = isFirst ? 1 : 0;
  };
  for (const [at, marker] of markers.entries()) put(at, marker.x, PLACE_UP, marker.z, marker.id === selected || isLive(marker.kind));
  for (const [at, { actor }] of players.entries()) put(markers.length + at, view[viewRow(actor) + CITY_VIEW.x]!, PLAYER_UP, view[viewRow(actor) + CITY_VIEW.z]!, true);
}

/** The light that stands over the picked place, from over the roofs to the top of the page; away while the place is not in the view. */
function drawBeam(beam: HTMLElement, clip: ArrayLike<number>, picked: CityMarker | undefined): void {
  const { x, z } = picked ?? { x: NaN, z: NaN };
  const depth = clip[3]! * x + clip[7]! * BEAM_FROM + clip[11]! * z + clip[15]!;
  const across = (clip[0]! * x + clip[4]! * BEAM_FROM + clip[8]! * z + clip[12]!) / depth;
  const up = (clip[1]! * x + clip[5]! * BEAM_FROM + clip[9]! * z + clip[13]!) / depth;
  const isSeen = depth > 0 && Math.abs(across) < 1 && up < 1;
  beam.style.visibility = isSeen ? "" : "hidden";
  if (!isSeen) return;
  beam.style.left = `${(across / 2 + 0.5) * 100}%`;
  beam.style.height = `${(0.5 - up / 2) * 100}%`;
}

/** While the senses are held: the best place of each kind there is to find in town (`pickSensed`) and the players stand in the view with name and distance, the nearest largest, none on another or on the HUD, and at the view's side what is beside or behind the player. `veiled`: a gray veil under it, where the picture itself cannot be made paler. */
export function CitySenses({ city, engine, veiled }: { city: CityHud; engine: HudProps["engine"]; veiled: boolean }) {
  const unit = useSpeedUnit();
  const [layout] = useState(() => new SensesLayout());
  const root = useRef<HTMLDivElement>(null);
  const beam = useRef<HTMLDivElement>(null);
  const parts = useRef<Parts>({ labels: new Map(), words: new Map() });
  const [self, ...friends] = city.players;
  const markers = city.markers.slice(0, SENSES_MOST - friends.length);
  useLayoutEffect(() => {
    for (const [at, { offsetWidth, offsetHeight }] of parts.current.labels) {
      layout.boxes[at * 2] = offsetWidth;
      layout.boxes[at * 2 + 1] = offsetHeight;
    }
    layout.keepOff([...document.querySelectorAll(KEPT_CLEAR)].map((part) => part.getBoundingClientRect()).filter(({ width }) => width > 0));
  }, [layout, city.markers, city.players, unit]);
  useCityFrame(engine, (view) => {
    const clip = engine.current?.cityClip();
    if (!root.current || clip === undefined) return;
    root.current.style.opacity = String(view[CITY_VIEW.sense]!);
    gather(layout, view, viewRow(self?.actor ?? 0), markers, friends, city.selected);
    layout.lay(clip, markers.length + friends.length, window.innerWidth, window.innerHeight);
    for (const [at, label] of parts.current.labels) {
      label.style.visibility = layout.shown[at] === 1 ? "" : "hidden";
      label.style.transform = `translate(${layout.left[at]!}px, ${layout.top[at]!}px) scale(${layout.size[at]!})`;
      const words = parts.current.words.get(at);
      const away = distanceText(layout.away[at]!, unit);
      const text = layout.beyond[at]! < 0 ? `‹ ${away}` : layout.beyond[at]! > 0 ? `${away} ›` : away;
      if (words && words.textContent !== text) words.textContent = text;
    }
    if (beam.current) drawBeam(beam.current, clip, markers.find(({ id }) => id === city.selected));
  });
  const keep = (part: keyof Parts, at: number) => (item: HTMLElement | null) => void (item ? parts.current[part].set(at, item) : parts.current[part].delete(at));
  const label = "absolute left-0 top-0 flex origin-top-left flex-col items-center gap-0.5 whitespace-nowrap leading-tight will-change-transform";
  return (
    <div ref={root} aria-hidden className="hud-ink pointer-events-none fixed inset-0 z-20 overflow-hidden font-display text-[length:clamp(12px,0.35vw+8px,17px)] tabular-nums text-fg opacity-0">
      {veiled ? <div className="absolute inset-0 bg-[#85888c]/45" /> : null}
      <div ref={beam} className="absolute top-0 w-1 -translate-x-1/2 bg-linear-to-t from-signal-amber/80 to-signal-amber/10" />
      {markers.map((marker, at) => (
        <div key={marker.id} ref={keep("labels", at)} className={cn(label, marker.open || marker.id === city.selected ? undefined : "opacity-55")}>
          <MarkerIcon kind={marker.kind} picked={marker.id === city.selected} />
          <span className="font-semibold">{marker.name}</span>
          <span ref={keep("words", at)} className={DISTANCE} />
        </div>
      ))}
      {friends.map(({ actor, name }, at) => (
        <div key={actor} ref={keep("labels", markers.length + at)} className={label}>
          <PlayerArrow actor={actor} className="rotate-180" />
          <span className="font-semibold">{name}</span>
          <span ref={keep("words", markers.length + at)} className={DISTANCE} />
        </div>
      ))}
    </div>
  );
}
