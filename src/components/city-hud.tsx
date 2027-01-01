import type { ReactNode } from "react";
import { CityCompass } from "@/components/city-compass";
import { CityFullMap } from "@/components/city-map";
import { CityMinimap } from "@/components/city-minimap";
import { CitySenses } from "@/components/city-senses";
import type { HudProps } from "@/components/hud";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { usePhone } from "@/components/use-phone";
import { isCompassShown, isMinimapShown } from "@/game/hud/city-view";
import { cn } from "@/lib/utils";

/** Under the row of round buttons a touch screen has along its top: on a tablet too it reaches past the middle, and it grows with what there is to press. */
const BELOW_BUTTONS = "top-[calc(max(var(--hud-edge),env(safe-area-inset-top))+3.5rem)]";

/** The minimap's N reaches a little over its rim; on an upright phone the buttons stand in two rows. */
const UNDER_STRIP = "mt-1 max-sm:mt-15 max-sm:w-[8.5rem]";

type CityProps = Pick<HudProps, "state" | "engine">;

/** The city while the HUD may show it: null in every other scene and behind a menu. */
const cityInView = (state: HudProps["state"]): HudProps["state"]["city"] => ((state.race?.menu ?? null) === null ? state.city : null);

/** The top right corner of a screen with a mouse: the minimap, and what else is read there under it. */
export function CityCorner({ state, engine, children }: CityProps & { children: ReactNode }) {
  const city = cityInView(state);
  const phone = usePhone();
  if (city === null || !isMinimapShown(state.minimap, phone)) return children;
  return (
    <div className="flex flex-col items-end gap-2 self-start justify-self-end" style={{ gridArea: "readouts" }}>
      <CityMinimap city={city} engine={engine} northUp={state.northUp} />
      {children}
    </div>
  );
}

/** What leads the player round the open world: the compass, on a touch screen the minimap under its buttons, the full map while it is up, and what the senses show while they are held. */
export function CityOverlay({ state, engine }: CityProps) {
  const touch = useCoarsePointer();
  const phone = usePhone();
  const city = cityInView(state);
  if (city === null) return null;
  return (
    // The map lies over everything, the phone's corner button too, which else would lie on the one that closes the map.
    <div className={cn("pointer-events-none fixed inset-0", city.open ? "z-30" : "z-10")}>
      {isCompassShown(state.compass, touch && phone, city.selected !== null) ? <CityCompass city={city} engine={engine} friends={state.compassFriends} className={touch ? BELOW_BUTTONS : "hud-top"} /> : null}
      {touch && isMinimapShown(state.minimap, phone) ? <CityMinimap city={city} engine={engine} northUp={state.northUp} className={cn("absolute hud-right", UNDER_STRIP, BELOW_BUTTONS)} /> : null}
      {city.open ? <CityFullMap city={city} engine={engine} /> : null}
      {city.sensing ? <CitySenses city={city} engine={engine} veiled={state.fxTier === "off" || state.fxTier === "minimal"} /> : null}
    </div>
  );
}
