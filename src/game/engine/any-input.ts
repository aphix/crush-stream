import type { PadState } from "../vehicle/gamepad.ts";

const PRESSES = ["keydown", "pointerdown", "wheel"] as const;
/** Heard on the way down, so a panel that keeps a press to itself still counts. */
const HEARD_FIRST = { capture: true };
/** A stick or trigger pushed this much (of 1) past where it was held is the player's hand, not a worn stick's drift. By feel. */
const PUSHED = 0.3;
const AXES = 6;

/** Whether the player has pressed or pushed anything new since `listen`: a key, button or stick he held then, as a driver does in a crash, is nothing new. */
export class AnyInput {
  private readonly pad: PadState;
  private readonly held = new Float64Array(AXES);
  private pressed = false;
  private readonly onPress = (e: Event): void => {
    if (!("repeat" in e && e.repeat === true)) this.pressed = true;
  };

  constructor(pad: PadState) {
    this.pad = pad;
  }

  listen(): void {
    const { pad, held } = this;
    this.pressed = false;
    held.set([pad.lx, pad.ly, pad.rx, pad.ry, pad.lt, pad.rt]);
    for (const type of PRESSES) window.addEventListener(type, this.onPress, HEARD_FIRST);
  }

  stop(): void {
    for (const type of PRESSES) window.removeEventListener(type, this.onPress, HEARD_FIRST);
  }

  /** Once a frame, after the pad's poll. */
  touched(): boolean {
    const { pad } = this;
    return this.pressed || pad.pressed !== 0 || this.isPushed(0, pad.lx) || this.isPushed(1, pad.ly) || this.isPushed(2, pad.rx) || this.isPushed(3, pad.ry) || this.isPushed(4, pad.lt) || this.isPushed(5, pad.rt);
  }

  private isPushed(axis: number, value: number): boolean {
    const held = this.held[axis]!;
    if (Math.abs(value) >= Math.abs(held)) return Math.abs(value - held) > PUSHED;
    this.held[axis] = value;
    return false;
  }
}
