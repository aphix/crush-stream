import type { HudProps } from "@/components/hud";
import { AutoRow, ChangedDot } from "@/components/hud-controls";
import { Button } from "@/components/ui/button";
import { isChanged } from "@/game/hud/settings-changes";

/** An on/off setting of the compass or the minimap. */
function LookToggleRow({ id, label, title, state, engine }: Pick<HudProps, "state" | "engine"> & { id: "compassFriends" | "northUp"; label: string; title: string }) {
  const on = state[id];
  return (
    <Button className="h-11 justify-start gap-1.5 px-1.5 text-xs pointer-fine:h-8" variant={on ? "default" : "ghost"} aria-pressed={on} title={title} onClick={() => engine.current?.setCityLook({ [id]: !on })}>
      {label}
      <ChangedDot on={isChanged(state, id)} className="ml-auto size-1.5 shrink-0 rounded-full bg-current" />
    </Button>
  );
}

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
      <LookToggleRow id="northUp" label="North up" title="The minimap keeps north at its top; off, the way you look is up" state={state} engine={engine} />
      <LookToggleRow id="compassFriends" label="Friends on the compass" title="The other players in the room on the compass, a small arrow each" state={state} engine={engine} />
    </>
  );
}
