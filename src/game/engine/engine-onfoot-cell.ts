import type { HeldIn } from "./engine-openworld-cells.ts";

/** A player is held this long (s) in a cell at most: long enough to look round in it. */
export const CELL_STAY_S = 8;

/** The player's own hold in a cell of the police station: he walks about in it and does nothing else, until the officer lets him out. */
export class OnFootCell {
  /** The cell he is held in, -1 for none. */
  index = -1;
  private seconds = 0;
  private officerAfter = 0;
  private asked = false;

  enter(held: HeldIn): void {
    this.index = held.index;
    this.seconds = 0;
    this.officerAfter = held.officerAfter;
    this.asked = false;
  }

  end(): void {
    this.index = -1;
  }

  /** He asks to be let out: at once with the officer at the door, else as soon as he is there. */
  ask(): void {
    this.asked = true;
  }

  /** `wallDt` seconds on: true when he is let out, by his asking or because his time is up. */
  served(wallDt: number): boolean {
    this.seconds += wallDt;
    if (this.seconds < CELL_STAY_S && !(this.asked && this.isOfficerThere())) return false;
    this.end();
    return true;
  }

  words(): { verb: string; text: string } {
    return this.isOfficerThere() ? { verb: "Leave", text: "Ask to be let out" } : { verb: "Held", text: "Held by the police" };
  }

  private isOfficerThere(): boolean {
    return this.seconds >= this.officerAfter;
  }
}
