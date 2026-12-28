import { describe, expect, it } from "vitest";
import { BusyCity, cityOf, DAY_SECONDS } from "./busy-city.test-util.ts";
import { cityDifference } from "./city-compare.test-util.ts";
import { EVENT_TRIPLE } from "./civilian-constants.ts";
import { EVENT_LOG_CAPACITY } from "./civilian-crowd-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";

/** A city whose log still has room after half a day. */
const SEED = 1;
const PEOPLE = 60;
/** The ticks a guest takes in a frame when he is behind. */
const A_FRAME = 120;

/** `guest` goes on towards `seconds` for `frames` frames or until he may step there: how many it took, and the most ticks in one. */
function goOn(guest: CivilianCrowd, seconds: number, frames: number): { frames: number; most: number; isThere: boolean } {
  let most = 0;
  for (let frame = 0; frame < frames; frame++) {
    const from = guest.state.nextTick;
    if (guest.catchUp(seconds)) return { frames: frame, most, isThere: true };
    most = Math.max(most, guest.state.nextTick - from);
  }
  return { frames, most, isThere: false };
}

describe("given a guest who has only the log of a host's busy city", () => {
  // mutation: sed -i 's/^    this.takeTicks(this.advancedThrough + CATCH_UP_TICKS);/    this.advanceBrain(this.advancedThrough + CATCH_UP_TICKS);/' src/game/ai/civilians/civilian-crowd.ts
  it("when he goes the first half day's way in parts, then he is there after a dozen frames, in the host's city", () => {
    const city = new BusyCity(PEOPLE, SEED);
    city.live(DAY_SECONDS / 2);
    expect(city.host.eventLog().length, "control: the log has room").toBeLessThan(EVENT_LOG_CAPACITY * EVENT_TRIPLE);
    const guest = cityOf(PEOPLE, SEED);
    guest.hear(city.host.eventLog());
    const way = goOn(guest, city.seconds, 100);
    expect(way.isThere, "he may step there").toBe(true);
    expect(way.frames, "frames on the way").toBe(12);
    expect(way.most, "the most ticks in a frame").toBe(A_FRAME);
    guest.step(city.seconds, [], false);
    expect(cityDifference(city.host.state, guest.state), "his city and the host's").toBe(null);
  });

  // mutation: sed -i 's/^const CATCH_UP_TICKS = 120;/const CATCH_UP_TICKS = 1e12;/' src/game/ai/civilians/civilian-crowd.ts
  it("when the host's clock names a second nobody lives to, or none at all, then no frame takes more than its part of the way and he never steps there", () => {
    for (const claimed of [1e9, 1e300, Infinity, NaN]) {
      const way = goOn(cityOf(PEOPLE, SEED), claimed, 20);
      expect(way.isThere, `${claimed} s: he may step there`).toBe(false);
      expect(way.most, `${claimed} s: the most ticks in a frame`).toBe(A_FRAME);
    }
  });
});
