import { CityCompass } from "@/components/city-compass";
import type { HudProps } from "@/components/hud";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { usePhone } from "@/components/use-phone";
import { isCompassShown } from "@/game/hud/city-view";

/** Under the row of round buttons a touch screen has along its top; only a phone's meets in the middle. */
const BELOW_BUTTONS = "top-[calc(max(var(--hud-edge),env(safe-area-inset-top))+3.5rem)]";

/** What leads the player round the open world: the compass. Nothing in any other scene, nor behind a menu. */
export function CityOverlay({ state, engine }: Pick<HudProps, "state" | "engine">) {
  const touch = useCoarsePointer();
  const phone = usePhone();
  if (state.city === null || (state.race?.menu ?? null) !== null) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-10">
      {isCompassShown(state.compass, touch && phone, state.city.selected !== null) ? <CityCompass city={state.city} engine={engine} friends={state.compassFriends} className={touch && phone ? BELOW_BUTTONS : "hud-top"} /> : null}
    </div>
  );
}
