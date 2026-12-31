import type { HudProps } from "@/components/hud";
import { AutoRow, ChangedDot } from "@/components/hud-controls";
import { Button } from "@/components/ui/button";
import { isChanged } from "@/game/hud/settings-changes";

/** The settings of what leads the player round the open world. */
export function CityRows({ state, engine }: Pick<HudProps, "state" | "engine">) {
  return (
    <>
      <AutoRow
        label="Compass"
        title="Which way you look, and the way to the place you picked on the map"
        autoTitle="Up on a computer or a tablet, on a phone while it leads somewhere"
        value={state.compass}
        changed={isChanged(state, "compass")}
        onPick={(compass) => engine.current?.setCityLook({ compass })}
      />
      <AutoRow
        label="Minimap"
        title="The streets round you in the top right corner"
        autoTitle="On, but for a phone"
        value={state.minimap}
        changed={isChanged(state, "minimap")}
        onPick={(minimap) => engine.current?.setCityLook({ minimap })}
      />
      <Button className="h-11 justify-start gap-1.5 px-1.5 text-xs pointer-fine:h-8" variant={state.compassFriends ? "default" : "ghost"} aria-pressed={state.compassFriends} aria-label="Toggle friends on the compass" onClick={() => engine.current?.setCityLook({ compassFriends: !state.compassFriends })}>
        Friends on the compass
        <ChangedDot on={isChanged(state, "compassFriends")} className="ml-auto size-1.5 shrink-0 rounded-full bg-current" />
      </Button>
    </>
  );
}
