/** Seconds the reset control (R, the pad's D-pad ↓, the thumb pad's button) is held before the car goes back keeping its damage. */
export const RESET_HOLD = 0.8;

/** Seconds any of the three is held on foot before it puts him in his car: he would lose his place, so past any slip of a finger; the HUD shows it from `FOOT_RESET_SHOWN` on. */
export const FOOT_RESET_HOLD = 1.5;
export const FOOT_RESET_SHOWN = 0.1;

/**
 * One reset control, from press to release: a press released before `RESET_HOLD` is a tap (a reset as it always was: repaired, after
 * its pause), one still down at `RESET_HOLD` is a hold (back on the road at once with its damage kept) and acts once, then the release
 * does nothing.
 */
export class ResetHold {
  private held = 0;
  private fired = false;

  /** How far the hold is, 0 to 1, while the control is down and the hold has not acted; the HUD's fill. */
  get fill(): number {
    return this.fired ? 0 : Math.min(1, this.held / RESET_HOLD);
  }

  /** Advance `dt` s with the control `down` or not: "hold" on the step the hold completes, "tap" on the release of a press that never did, else null. */
  step(down: boolean, dt: number): "tap" | "hold" | null {
    if (down) {
      this.held += dt;
      if (this.fired || this.held < RESET_HOLD) return null;
      this.fired = true;
      return "hold";
    }
    const tap = this.held > 0 && !this.fired;
    this.cancel();
    return tap ? "tap" : null;
  }

  /** The press is void (a menu opened, the race ended, it was made on foot): neither a tap nor a hold. `down`: it goes on, and does nothing until its release. */
  cancel(down = false): void {
    this.held = 0;
    this.fired = down;
  }
}
