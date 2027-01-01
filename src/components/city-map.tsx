import { useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { X } from "lucide-react";
import { CityDrawing } from "@/components/city-drawing";
import type { HudProps } from "@/components/hud";
import { CameraDot, MarkerIcon, PlayerArrow } from "@/components/marker-icon";
import { Button } from "@/components/ui/button";
import { useCityFrame } from "@/components/use-city-frame";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { isLive, MARKER_KINDS, type CityMarker, type MarkerKind } from "@/game/hud/city-markers";
import { onPlan, type CityPlan } from "@/game/hud/city-plan";
import { CITY_VIEW, compassPoint, viewRow, type CityHud, type CityPlayer } from "@/game/hud/city-view";
import { cn } from "@/lib/utils";

const KINDS = Object.keys(MARKER_KINDS) as MarkerKind[];

type MapProps = { city: CityHud; engine: HudProps["engine"] };
/** The parts of the map that follow a player each frame, by his seat. */
type PerPlayer = RefObject<Map<number, HTMLElement>>;

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="hud-label mt-3 text-xs first:mt-0">{children}</h3>;
}

/** Names and icons for all that is on the map. The frame writes the headings of the players (`headings`) and shows the camera's row while it is away from the player (`camera`). */
function Legend({ city, headings, camera, onPick }: { city: CityHud; headings: PerPlayer; camera: RefObject<HTMLLIElement | null>; onPick: (id: string) => void }) {
  const live = city.markers.filter(({ kind }) => isLive(kind));
  const kinds = KINDS.filter((kind) => !isLive(kind) && city.markers.some((marker) => marker.kind === kind));
  const row = "flex min-h-8 items-center gap-2 py-0.5 text-sm";
  return (
    <div className="pointer-events-auto min-h-0 overflow-y-auto overscroll-contain landscape:w-[var(--legend)] landscape:shrink-0">
      <Heading>Players</Heading>
      <ul>
        {city.players.map(({ actor, name }) => (
          <li key={actor} className={row}>
            <span className="grid w-[1.8em] place-items-center">
              <PlayerArrow actor={actor} />
            </span>
            <span className="min-w-0 truncate">{name}</span>
            <span ref={(item) => void (item ? headings.current.set(actor, item) : headings.current.delete(actor))} className="text-fg/70" />
          </li>
        ))}
        <li ref={camera} hidden className={row}>
          <span className="grid w-[1.8em] place-items-center">
            <CameraDot />
          </span>
          Camera
        </li>
      </ul>
      {live.length === 0 ? null : <Heading>Going on now</Heading>}
      {live.map((marker) => (
        <button key={marker.id} type="button" className={cn(row, "w-full rounded text-left hover:bg-fg/10")} aria-pressed={marker.id === city.selected} onClick={() => onPick(marker.id)}>
          <MarkerIcon kind={marker.kind} picked={marker.id === city.selected} className="shrink-0" />
          <span className="leading-tight">
            {marker.name}
            <span className="block text-xs text-fg/70">{marker.note}</span>
          </span>
        </button>
      ))}
      <Heading>Places</Heading>
      <ul>
        {kinds.map((kind) => (
          <li key={kind} className={cn(row, city.markers.some((marker) => marker.kind === kind && marker.open) ? undefined : "opacity-45")}>
            <MarkerIcon kind={kind} className="shrink-0" />
            {MARKER_KINDS[kind].label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** East of this x (m) a place's name stands on its west side, and south of this z it grows upward: the sheet ends there. */
const NAMES_WEST_FROM = 40;
const NAMES_UP_FROM = 70;

/** What a place is called and whether it is open, beside its icon, on the side of it where the map has room. */
function PlaceName({ marker }: { marker: CityMarker }) {
  const isEast = marker.x > NAMES_WEST_FROM;
  const isSouth = marker.z > NAMES_UP_FROM;
  return (
    <span className={cn("pointer-events-none absolute z-30 w-max max-w-56 rounded-md bg-surface px-2 py-1 text-sm leading-tight shadow-[var(--shadow-border)]", isEast ? "right-full mr-1 text-right" : "left-full ml-1", isSouth ? "bottom-0" : "top-0")}>
      <span className="font-semibold">{marker.name}</span>
      <span className="block text-xs text-fg/70">{marker.note}</span>
    </span>
  );
}

/** A place on the map, to point at for its name and to click to be led there. */
function MapPlace({ plan, marker, picked, named, onPoint, onPick }: { plan: CityPlan; marker: CityMarker; picked: boolean; named: boolean; onPoint: (id: string | null) => void; onPick: (id: string) => void }) {
  return (
    <span className={cn("absolute -translate-x-1/2 -translate-y-1/2", isLive(marker.kind) && "z-10", named && "z-20")} style={onPlan(plan, marker.mapX, marker.mapZ)}>
      <button
        type="button"
        aria-label={`${marker.name}: ${marker.note}`}
        aria-pressed={picked}
        className={cn("block rounded-full pointer-coarse:p-1", marker.open || picked || named ? undefined : "opacity-45")}
        onPointerEnter={() => onPoint(marker.id)}
        onPointerLeave={() => onPoint(null)}
        onClick={() => onPick(marker.id)}
      >
        <MarkerIcon kind={marker.kind} picked={picked} />
      </button>
      {named ? <PlaceName marker={marker} /> : null}
    </span>
  );
}

/** The streets' names, each on its street: those that run east at the map's edge, the avenues' beside the first row of blocks, clear of the northmost street's name and of the button in the corner. */
function StreetNames({ plan }: { plan: CityPlan }) {
  const { avenues, streets, west, north } = plan;
  // The sheet begins half a street north of the first street's middle; the blocks begin as far south of it.
  const blocksFrom = 2 * streets[0]!.at - north;
  const name = "pointer-events-none absolute whitespace-nowrap text-[max(12px,0.8em)] leading-none text-fg/70";
  return (
    <>
      {avenues.map(({ name: street, at }) => {
        const { left, top } = onPlan(plan, at, blocksFrom);
        return (
          <span key={street} className={cn(name, "-translate-x-1/2 [writing-mode:vertical-rl]")} style={{ left, top: `max(${top}, 3.25rem)` }}>
            {street}
          </span>
        );
      })}
      {streets.map(({ name: street, at }) => (
        <span key={street} className={cn(name, "-translate-y-1/2 pl-0.5")} style={onPlan(plan, west, at)}>
          {street}
        </span>
      ))}
    </>
  );
}

function Players({ players, arrows }: { players: readonly CityPlayer[]; arrows: PerPlayer }) {
  return [...players].reverse().map(({ actor, name }) => (
    <span key={actor} ref={(item) => void (item ? arrows.current.set(actor, item) : arrows.current.delete(actor))} className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2">
      <PlayerArrow actor={actor} className="rotate-[var(--way)]" />
      <span className="hud-ink absolute left-full top-1/2 -translate-y-1/2 whitespace-nowrap pl-1 text-sm font-semibold">{name}</span>
    </span>
  ));
}

/** The whole town with everything there is to find in it, a legend beside it, and the players as they move: the game goes on behind it. A click on a place leads the player there, a click beside the map puts it away. */
export function CityFullMap({ city, engine }: MapProps) {
  const touch = useCoarsePointer();
  const [pointed, setPointed] = useState<string | null>(null);
  const arrows = useRef(new Map<number, HTMLElement>());
  const headings = useRef(new Map<number, HTMLElement>());
  const dot = useRef<HTMLSpanElement>(null);
  const cameraRow = useRef<HTMLLIElement>(null);
  useCityFrame(engine, (view) => {
    const isAway = view[CITY_VIEW.away] === 1;
    if (dot.current) Object.assign(dot.current.style, onPlan(city.plan, view[CITY_VIEW.eyeX]!, view[CITY_VIEW.eyeZ]!), { visibility: isAway ? "" : "hidden" });
    if (cameraRow.current) cameraRow.current.hidden = !isAway;
    for (const { actor } of city.players) {
      const row = viewRow(actor);
      const isKnown = view[row + CITY_VIEW.known] === 1;
      const turn = view[row + CITY_VIEW.turn]!;
      const arrow = arrows.current.get(actor);
      if (arrow) {
        Object.assign(arrow.style, onPlan(city.plan, view[row + CITY_VIEW.x]!, view[row + CITY_VIEW.z]!), { visibility: isKnown ? "" : "hidden" });
        arrow.style.setProperty("--way", `${turn}rad`);
      }
      const heading = headings.current.get(actor);
      const point = isKnown ? compassPoint(turn) : "";
      if (heading && heading.textContent !== point) heading.textContent = point;
    }
  });
  const { width, depth } = city.plan;
  const pick = (id: string): void => engine.current?.pickMarker(id);
  const close = (): void => engine.current?.showMap(false);
  const named = pointed ?? city.selected;
  return (
    // A button that keeps the focus would be clicked again by the Enter that gets him out of his car.
    <div className="pointer-events-auto fixed inset-0 z-40 grid place-items-center" onMouseDown={(e) => e.preventDefault()} onClick={(e) => (e.target === e.currentTarget ? close() : undefined)}>
      <section
        role="dialog"
        aria-label="Map of the city"
        className="hud-sheet-in relative flex max-h-[calc(100dvh-0.5rem)] gap-3 rounded-xl bg-surface p-3 font-display text-fg shadow-[var(--shadow-border)] [--legend:clamp(10.5rem,16vw,18rem)] portrait:flex-col-reverse"
        style={{ "--shape": width / depth } as CSSProperties}
      >
        <div className="flex min-h-0 flex-col gap-2 landscape:max-h-[calc(100dvh-2rem)]">
          <Legend city={city} headings={headings} camera={cameraRow} onPick={pick} />
          <p className="shrink-0 text-xs text-fg/70 landscape:w-[var(--legend)]">{touch ? "Tap a place to be led there, again to stop." : "Click a place to be led there, again to stop. M or Esc closes."}</p>
        </div>
        <div className="relative w-[min(calc(100vw-var(--legend)-4rem),calc((100dvh-3rem)*var(--shape)),90rem)] shrink-0 self-start overflow-hidden rounded-lg text-[length:clamp(12px,0.7vw,20px)] portrait:w-[calc(100vw-2rem)]" style={{ aspectRatio: width / depth }}>
          <CityDrawing plan={city.plan} />
          <StreetNames plan={city.plan} />
          {city.markers.map((marker) => (
            <MapPlace key={marker.id} plan={city.plan} marker={marker} picked={marker.id === city.selected} named={marker.id === named} onPoint={setPointed} onPick={pick} />
          ))}
          <span ref={dot} className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2">
            <CameraDot />
          </span>
          <Players players={city.players} arrows={arrows} />
        </div>
        {/* In the sheet's corner, not the map's: on a phone it would lie on the place in the town's corner. */}
        <Button variant="ghost" className="absolute right-0 top-0 z-40 size-11 px-0" aria-label="Close the map" onClick={close}>
          <X />
        </Button>
      </section>
    </div>
  );
}
