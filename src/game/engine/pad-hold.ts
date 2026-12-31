import type { PadState } from "../vehicle/gamepad.ts";

/** A pad button with two jobs: held for `seconds` in one go it does the one, once; let go sooner it is the press it always was, which then comes on its release. A finger's button on the screen is not the pad's. */
export class PadHold {
  private readonly bit: number;
  private readonly seconds: number;
  /** Seconds held in this press (-1: up, or its hold has been spent). */
  private heldFor = -1;

  constructor(button: number, seconds: number) {
    this.bit = 1 << button;
    this.seconds = seconds;
  }

  /** Once a frame of `dt` s, before anything reads `pad.pressed`; true in the frame the hold is complete. */
  step(pad: PadState, dt: number): boolean {
    if ((pad.pressed & ~pad.touched & this.bit) !== 0) {
      pad.pressed &= ~this.bit;
      this.heldFor = 0;
    } else if (this.heldFor < 0) return false;
    if ((pad.held & this.bit) === 0) {
      pad.pressed |= this.bit;
      this.heldFor = -1;
      return false;
    }
    this.heldFor += dt;
    if (this.heldFor < this.seconds) return false;
    this.heldFor = -1;
    return true;
  }
}
