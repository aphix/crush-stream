import { useRef } from "react";
import { CityDrawing } from "@/components/city-drawing";
import type { HudProps } from "@/components/hud";
import { MarkerIcon, PlayerArrow } from "@/components/marker-icon";
import { useCityFrame } from "@/components/use-city-frame";
import { isLive, type CityMarker } from "@/game/hud/city-markers";
import { onPlan } from "@/game/hud/city-plan";
import { bearingOf, CITY_VIEW, MINIMAP, minimapSpot, viewRow, type CityHud } from "@/game/hud/city-view";
import { cn } from "@/lib/utils";

const _spot = { left: 0, top: 0, beyond: false };

/** Puts `item` where something (dx, dz) m from the middle belongs. Beyond the edge it lies on it, and what in it points (`data-points`) points there. */
function place(item: HTMLElement, dx: number, dz: number): void {
  minimapSpot(dx, dz, _spot);
  item.style.left = `${_spot.left * 100}%`;
  item.style.top = `${_spot.top * 100}%`;
  item.toggleAttribute("data-beyond", _spot.beyond);
  if (_spot.beyond) item.style.setProperty("--way", `${bearingOf(dx, dz)}rad`);
}

/** A marker the player should not lose: it stays on the map's edge, with a small point toward it, while it lies beyond. */
function Kept({ marker, picked, keep }: { marker: CityMarker; picked: boolean; keep: (item: HTMLElement | null) => void }) {
  return (
    <span ref={keep} className={cn("group absolute -translate-x-1/2 -translate-y-1/2", marker.open || picked ? undefined : "opacity-45")}>
      <MarkerIcon kind={marker.kind} picked={picked} />
      <span className={cn("absolute inset-0 hidden rotate-[var(--way)] group-data-beyond:block", picked ? "text-signal-amber" : "text-fg")}>
        <span className="absolute -top-[0.42em] left-1/2 h-[0.45em] w-[0.7em] -translate-x-1/2 bg-current [clip-path:polygon(50%_0,100%_100%,0_100%)]" />
      </span>
    </span>
  );
}

/** The streets round the player, north up, moving under his arrow. Places stand on it, faint while shut; what he picked, what goes on now and his friends stay on its edge while they are farther off. A click brings up the full map. */
export function CityMinimap({ city, engine, className }: { city: CityHud; engine: HudProps["engine"]; className?: string }) {
  const sheet = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<string, HTMLElement>());
  const keepAs = (key: string) => (item: HTMLElement | null) => void (item ? items.current.set(key, item) : items.current.delete(key));
  const isKept = ({ id, kind }: CityMarker): boolean => id === city.selected || isLive(kind);
  const kept = city.markers.filter(isKept);
  const { west, north, width, depth } = city.plan;
  useCityFrame(engine, (view) => {
    const own = viewRow(city.players[0]?.actor ?? 0);
    const x = view[own + CITY_VIEW.x]!;
    const z = view[own + CITY_VIEW.z]!;
    if (sheet.current) sheet.current.style.transform = `translate(${((west - x) / width) * 100}%, ${((north - z) / depth) * 100}%)`;
    for (const marker of kept) {
      const item = items.current.get(marker.id);
      if (item) place(item, marker.mapX - x, marker.mapZ - z);
    }
    for (const { actor } of city.players) {
      const item = items.current.get(`player:${actor}`);
      const row = viewRow(actor);
      if (!item) continue;
      item.style.visibility = view[row + CITY_VIEW.known] === 1 ? "" : "hidden";
      item.style.setProperty("--way", `${view[row + CITY_VIEW.turn]!}rad`);
      place(item, view[row + CITY_VIEW.x]! - x, view[row + CITY_VIEW.z]! - z);
    }
  });
  return (
    <button
      type="button"
      aria-label="Map of the streets around you; opens the map of the city"
      data-keep-clear
      className={cn("pointer-events-auto w-[clamp(12.5rem,12.5vw,20rem)] overflow-hidden rounded-lg bg-surface/85 shadow-[var(--shadow-border)]", className)}
      style={{ aspectRatio: MINIMAP.aspect }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => engine.current?.showMap(true)}
    >
      <div className="relative size-full text-[length:clamp(11px,0.3vw+7px,15px)]">
        <div ref={sheet} className="absolute left-1/2 top-1/2 origin-top-left opacity-90 will-change-transform" style={{ width: `${(width / MINIMAP.across) * 100}%`, aspectRatio: width / depth }}>
          <CityDrawing plan={city.plan} />
          {city.markers.map((marker) =>
            isKept(marker) ? null : (
              <span key={marker.id} className={cn("absolute -translate-x-1/2 -translate-y-1/2", marker.open ? undefined : "opacity-45")} style={onPlan(city.plan, marker.mapX, marker.mapZ)}>
                <MarkerIcon kind={marker.kind} />
              </span>
            ),
          )}
        </div>
        {kept.map((marker) => (
          <Kept key={marker.id} marker={marker} picked={marker.id === city.selected} keep={keepAs(marker.id)} />
        ))}
        {[...city.players].reverse().map(({ actor }) => (
          <span key={actor} ref={keepAs(`player:${actor}`)} className="absolute -translate-x-1/2 -translate-y-1/2">
            <PlayerArrow actor={actor} className="rotate-[var(--way)]" />
          </span>
        ))}
      </div>
    </button>
  );
}
