import { PLAYER_ACTORS } from "../ai/civilians/civilian-constants.ts";

/** Seconds on the move, about a block's drive: one who sits and looks round first loses none of it. */
export const GRACE_SECONDS = 10;
/** Golf balls go for nobody's head this long (s) after he was set down, whether he moves or not: one who stands in the park and waits for it is a target. */
export const HEAD_GRACE_SECONDS = 30;
/** Slower than this (m/s) he has not set out yet. */
const SETS_OUT = 1;

/** The players just set down (the start, a reset, a new car, out of the station): the police start nothing over small things of theirs, and no golf ball goes for their heads. */
export class PlayerGrace {
  private readonly left = new Float64Array(PLAYER_ACTORS);
  private readonly headLeft = new Float64Array(PLAYER_ACTORS);

  give(actor: number): void {
    if (this.left[actor] === undefined) return;
    this.left[actor] = GRACE_SECONDS;
    this.headLeft[actor] = HEAD_GRACE_SECONDS;
  }

  giveAll(): void {
    this.left.fill(GRACE_SECONDS);
    this.headLeft.fill(HEAD_GRACE_SECONDS);
  }

  has(actor: number): boolean {
    return (this.left[actor] ?? 0) > 0;
  }

  /** Whether his head is still safe from golf balls. */
  hasHead(actor: number): boolean {
    return (this.headLeft[actor] ?? 0) > 0;
  }

  /** `dt` seconds in which player `actor` moved at `speed` m/s. */
  spend(actor: number, speed: number, dt: number): void {
    if (speed > SETS_OUT && this.has(actor)) this.left[actor]! -= dt;
  }

  /** `dt` seconds went by for everybody. */
  pass(dt: number): void {
    for (let actor = 0; actor < this.headLeft.length; actor++) this.headLeft[actor] = Math.max(0, this.headLeft[actor]! - dt);
  }
}
