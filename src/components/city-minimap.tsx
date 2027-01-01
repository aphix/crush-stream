import { useRef, type ReactNode } from "react";
import { CityDrawing } from "@/components/city-drawing";
import type { HudProps } from "@/components/hud";
import { CameraDot, MarkerIcon, PlayerArrow } from "@/components/marker-icon";
import { useCityFrame } from "@/components/use-city-frame";
import { isLive, type CityMarker } from "@/game/hud/city-markers";
import { bearingOf, CITY_VIEW, MINIMAP, minimapSpot, viewRow, type CityHud } from "@/game/hud/city-view";
import { cn } from "@/lib/utils";

const _spot = { left: 0, top: 0, beyond: false };

/** Puts `item` where something (dx, dz) m from the middle belongs with the bearing `up` at the top; what is `kept` lies on the rim while it is beyond it, and what in it points is turned there. */
function place(item: HTMLElement, dx: number, dz: number, up: number, kept: boolean): void {
  minimapSpot(dx, dz, up, kept, _spot);
  item.style.transform = `translate(${(_spot.left - 0.5) * 100}%, ${(_spot.top - 0.5) * 100}%)`;
  if (!kept) return;
  item.toggleAttribute("data-beyond", _spot.beyond);
  if (_spot.beyond) item.style.setProperty("--way", `${bearingOf(dx, dz) - up}rad`);
}

/** Something on the minimap. Its box is the whole map, moved by a share of itself: a step or a turn lays nothing out again. */
function Placed({ keep, className, children }: { keep: (item: HTMLElement | null) => void; className?: string; children: ReactNode }) {
  return (
    <span ref={keep} className={cn("group pointer-events-none absolute inset-0 grid place-items-center", className)}>
      {children}
    </span>
  );
}

/** A marker the player should not lose: it stays on the map's rim, with a small point toward it, while it lies beyond. */
function KeptIcon({ marker, picked }: { marker: CityMarker; picked: boolean }) {
  return (
    <span className="relative">
      <MarkerIcon kind={marker.kind} picked={picked} />
      <span className={cn("absolute inset-0 hidden rotate-[var(--way)] group-data-beyond:block", picked ? "text-signal-amber" : "text-fg")}>
        <span className="absolute -top-[0.42em] left-1/2 h-[0.45em] w-[0.7em] -translate-x-1/2 bg-current [clip-path:polygon(50%_0,100%_100%,0_100%)]" />
      </span>
    </span>
  );
}

/** North on the rim: a tick across it and an upright N inside it. The frame turns it round the map (`--north`). */
function North({ keep }: { keep: (item: HTMLElement | null) => void }) {
  return (
    <span ref={keep} className="pointer-events-none absolute inset-0 rotate-[var(--north)]">
      <span className="absolute -top-[0.3em] left-1/2 h-[0.65em] w-[0.2em] -translate-x-1/2 rounded-full bg-fg" />
      <span className="hud-ink absolute left-1/2 top-[0.3em] -translate-x-1/2 rotate-[calc(-1*var(--north))] font-display text-[1.1em] font-bold leading-none text-fg">N</span>
    </span>
  );
}

/**
 * The streets round whatever the camera looks at, in a circle, the way it looks up (`northUp`: north up). Places stand on it, faint while shut; what the player picked, what goes on now and the
 * players stay on its rim while they are farther off. While the camera is away from the player a dot marks it in the middle. A click brings up the full map.
 */
export function CityMinimap({ city, engine, northUp, className }: { city: CityHud; engine: HudProps["engine"]; northUp: boolean; className?: string }) {
  const sheet = useRef<HTMLDivElement>(null);
  const north = useRef<HTMLElement>(null);
  const camera = useRef<HTMLElement>(null);
  const items = useRef(new Map<string, HTMLElement>());
  const keepAs = (key: string) => (item: HTMLElement | null) => void (item ? items.current.set(key, item) : items.current.delete(key));
  const isKept = ({ id, kind }: CityMarker): boolean => id === city.selected || isLive(kind);
  const { plan } = city;
  useCityFrame(engine, (view) => {
    const up = northUp ? 0 : view[CITY_VIEW.bearing]!;
    const x = view[CITY_VIEW.eyeX]!;
    const z = view[CITY_VIEW.eyeZ]!;
    if (sheet.current) sheet.current.style.transform = `rotate(${-up}rad) translate(${((plan.west - x) / plan.width) * 100}%, ${((plan.north - z) / plan.depth) * 100}%)`;
    north.current?.style.setProperty("--north", `${-up}rad`);
    if (camera.current) camera.current.style.visibility = view[CITY_VIEW.away] === 1 ? "" : "hidden";
    for (const marker of city.markers) {
      const item = items.current.get(marker.id);
      if (item) place(item, marker.mapX - x, marker.mapZ - z, up, isKept(marker));
    }
    for (const { actor } of city.players) {
      const item = items.current.get(`player:${actor}`);
      const row = viewRow(actor);
      if (!item) continue;
      item.style.visibility = view[row + CITY_VIEW.known] === 1 ? "" : "hidden";
      item.style.setProperty("--way", `${view[row + CITY_VIEW.turn]! - up}rad`);
      place(item, view[row + CITY_VIEW.x]! - x, view[row + CITY_VIEW.z]! - z, up, true);
    }
  });
  return (
    <button
      type="button"
      aria-label="Map of the streets around you; opens the map of the city"
      data-keep-clear
      className={cn("pointer-events-auto relative aspect-square w-[clamp(11rem,11vw,17.6rem)] rounded-full text-[length:clamp(11px,0.3vw+7px,15px)] phone-landscape:w-[8.5rem]", className)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => engine.current?.showMap(true)}
    >
      <span className="absolute inset-0 overflow-hidden rounded-full bg-surface/85">
        <div ref={sheet} className="absolute left-1/2 top-1/2 origin-top-left opacity-90 will-change-transform" style={{ width: `${(plan.width / MINIMAP.across) * 100}%`, aspectRatio: plan.width / plan.depth }}>
          <CityDrawing plan={plan} />
        </div>
        {city.markers.map((marker) =>
          isKept(marker) ? null : (
            <Placed key={marker.id} keep={keepAs(marker.id)} className={marker.open ? undefined : "opacity-45"}>
              <MarkerIcon kind={marker.kind} />
            </Placed>
          ),
        )}
      </span>
      <span className="absolute inset-0 rounded-full border-2 border-fg/55 shadow-[var(--shadow-border)]" />
      <North keep={(item) => void (north.current = item)} />
      {city.markers.filter(isKept).map((marker) => (
        <Placed key={marker.id} keep={keepAs(marker.id)} className={marker.open || marker.id === city.selected ? undefined : "opacity-45"}>
          <KeptIcon marker={marker} picked={marker.id === city.selected} />
        </Placed>
      ))}
      <Placed keep={(item) => void (camera.current = item)}>
        <CameraDot />
      </Placed>
      {[...city.players].reverse().map(({ actor }) => (
        <Placed key={actor} keep={keepAs(`player:${actor}`)}>
          <PlayerArrow actor={actor} className="rotate-[var(--way)]" />
        </Placed>
      ))}
    </button>
  );
}
