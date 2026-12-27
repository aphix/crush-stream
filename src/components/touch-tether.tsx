import { Magnet, Scissors } from "lucide-react";
import type { HudProps } from "@/components/hud";
import { PadButton } from "@/components/touch-pedals";
import { PAD_BUTTON } from "@/game/vehicle/gamepad";
import { cn } from "@/lib/utils";

const BUTTON = "size-12";

/**
 * The hook's cables on a touch screen (the touch Fire button fires the hook): while a cable is out or a first end is held, Reel (hold, D-pad right) and Cut (tap, D-pad left).
 * A row beside the on-foot column's Weapon button (`OnFootTap`, its parent), at the wheel beside Out: that column or the pedal strip fills the screen's edge. Each writes the pad, so the pad bindings run it.
 */
export function TetherTouch({ state, engine, mirror }: Pick<HudProps, "state" | "engine"> & { mirror: boolean }) {
  const tether = state.tether;
  if (tether === null || (tether.count === 0 && !tether.pending)) return null;
  return (
    <div role="group" aria-label="Tether" className={cn("pointer-events-none absolute top-0 flex gap-2", mirror ? "left-full ml-2" : "right-full mr-2")}>
      <PadButton engine={engine} button={PAD_BUTTON.right} name="tether-reel" label="Reel the cable in (hold)" caption="Reel" showCaption className={BUTTON}>
        <Magnet />
      </PadButton>
      <PadButton engine={engine} button={PAD_BUTTON.left} name="tether-cut" label="Cut the cables (tap)" caption="Cut" showCaption className={BUTTON}>
        <Scissors />
      </PadButton>
    </div>
  );
}
