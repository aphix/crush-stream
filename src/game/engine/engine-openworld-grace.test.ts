import { describe, expect, it } from "vitest";
import { GRACE_SECONDS, PlayerGrace } from "./engine-openworld-grace.ts";

const DRIVING = 8;

describe("given a player who has just been set down in the city", () => {
  // mutation: sed -i 's/if (speed > SETS_OUT \&\& this.has(actor))/if (this.has(actor))/' src/game/engine/engine-openworld-grace.ts
  it("when he sits for a minute before he drives off, then his grace is whole as he sets out, and is over once he has been on the move for its length", () => {
    const grace = new PlayerGrace();
    grace.give(2);
    grace.spend(2, 0, 60);
    expect(grace.has(2), "after a minute at rest").toBe(true);
    grace.spend(2, DRIVING, GRACE_SECONDS - 0.5);
    expect(grace.has(2), "half a second before its end").toBe(true);
    grace.spend(2, DRIVING, 1);
    expect(grace.has(2), "past its end").toBe(false);
  });

  // mutation: sed -i 's/    if (this.left\[actor\] !== undefined) this.left\[actor\] = GRACE_SECONDS;/    this.giveAll();/' src/game/engine/engine-openworld-grace.ts
  it("when one player is given it, then nobody else has it, a car nobody drives (-1) neither", () => {
    const grace = new PlayerGrace();
    grace.give(-1);
    grace.give(2);
    expect([-1, 0, 1, 2, 3].filter((actor) => grace.has(actor))).toEqual([2]);
  });
});
