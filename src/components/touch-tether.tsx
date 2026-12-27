import { Magnet, Scissors } from "lucide-react";
import type { HudProps } from "@/components/hud";
import { PadButton } from "@/components/touch-pedals";
import { PAD_BUTTON } from "@/game/vehicle/gamepad";

const BUTTON = "size-12";

/**
 * The hook's cables on a touch screen (the touch Fire button fires the hook) while one is out: Reel (hold, D-pad right) and Cut (tap, D-pad left).
 * In the row beside the on-foot column's Weapon button (`OnFootTap`), at the wheel beside Out: that column or the pedal strip fills the screen's edge. Each writes the pad, so the pad bindings run it.
 */
export function TetherTouch({ state, engine }: Pick<HudProps, "state" | "engine">) {
  if (state.tether === null || state.tether.count === 0) return null;
  return (
    <div role="group" aria-label="Tether" className="flex gap-2">
      <PadButton engine={engine} button={PAD_BUTTON.right} name="tether-reel" label="Reel the cable in (hold)" caption="Reel" showCaption className={BUTTON}>
        <Magnet />
      </PadButton>
      <PadButton engine={engine} button={PAD_BUTTON.left} name="tether-cut" label="Cut the cables (tap)" caption="Cut" showCaption className={BUTTON}>
        <Scissors />
      </PadButton>
    </div>
  );
}
