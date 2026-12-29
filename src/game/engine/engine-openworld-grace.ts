import { PLAYER_ACTORS } from "../ai/civilians/civilian-constants.ts";

/** Seconds on the move, about a block's drive: one who sits and looks round first loses none of it. */
export const GRACE_SECONDS = 10;
/** Slower than this (m/s) he has not set out yet. */
const SETS_OUT = 1;

/** The players just set down (the start, a reset, a new car, out of the station): the police start nothing over small things of theirs. */
export class PlayerGrace {
  private readonly left = new Float64Array(PLAYER_ACTORS);

  give(actor: number): void {
    if (this.left[actor] !== undefined) this.left[actor] = GRACE_SECONDS;
  }

  giveAll(): void {
    this.left.fill(GRACE_SECONDS);
  }

  has(actor: number): boolean {
    return (this.left[actor] ?? 0) > 0;
  }

  /** `dt` seconds in which player `actor` moved at `speed` m/s. */
  spend(actor: number, speed: number, dt: number): void {
    if (speed > SETS_OUT && this.has(actor)) this.left[actor]! -= dt;
  }
}
