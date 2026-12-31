import { Magnet, Radio, Scissors, SkipForward } from "lucide-react";
import type { HudProps } from "@/components/hud";
import { PadButton } from "@/components/touch-pedals";
import { FOOT_TOUCH } from "@/game/vehicle/gamepad";

const BUTTON = "size-12";

/** The radio of the car he sits in, whose owner had it on: Next (D-pad right) and Radio (D-pad left), where the cables' buttons are while one is out. */
function RadioTouch({ state, engine }: Pick<HudProps, "state" | "engine">) {
  if (state.radio === null) return null;
  return (
    <div role="group" aria-label="Car radio" className="flex gap-2">
      <PadButton engine={engine} button={FOOT_TOUCH.reel} name="radio-next" label="Next song (tap)" caption="Next" showCaption className={BUTTON}>
        <SkipForward />
      </PadButton>
      <PadButton engine={engine} button={FOOT_TOUCH.cut} name="radio-switch" label={state.radio === "on" ? "Radio off (tap)" : "Radio on (tap)"} caption="Radio" showCaption className={BUTTON}>
        <Radio />
      </PadButton>
    </div>
  );
}

/**
 * The hook's cables on a touch screen (the touch Fire button fires the hook) while one is out: Reel (hold, D-pad right) and Cut (tap, D-pad left).
 * In the row beside the on-foot column's Weapon button (`OnFootTap`), at the wheel beside Out: that column or the pedal strip fills the screen's edge. Each writes the pad, so the pad bindings run it.
 */
export function TetherTouch({ state, engine }: Pick<HudProps, "state" | "engine">) {
  if (state.tether === null || state.tether.count === 0) return <RadioTouch state={state} engine={engine} />;
  return (
    <div role="group" aria-label="Tether" className="flex gap-2">
      <PadButton engine={engine} button={FOOT_TOUCH.reel} name="tether-reel" label="Reel the cable in (hold)" caption="Reel" showCaption className={BUTTON}>
        <Magnet />
      </PadButton>
      <PadButton engine={engine} button={FOOT_TOUCH.cut} name="tether-cut" label="Cut the cables (tap)" caption="Cut" showCaption className={BUTTON}>
        <Scissors />
      </PadButton>
    </div>
  );
}
