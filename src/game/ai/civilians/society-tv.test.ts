import { describe, expect, it } from "vitest";
import { CHANNEL } from "../../world/openworld/screens.ts";
import { NEED, PURPOSE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { placeIn, stageResident } from "./society.test-util.ts";
import { HomeTvs } from "./society-tv.ts";

const HOME = placeIn(societyMap, "Rowhome A1-1");
const NEXT_DOOR = placeIn(societyMap, "Rowhome A1-2");
const GAMES: readonly number[] = [CHANNEL.racer, CHANNEL.jumper];

/** Two people who rest at `HOME` from `hour` on for `stay` game hours, every other resident far from it; the sets of the city and the tick they came. */
function twoAtHome(hour: number, stay = 12, purpose: number = NEED.rest) {
  const cast = newCast(hour);
  const { state, resident, neighbour, tick } = cast;
  for (let other = state.cast.length; other < state.capacity; other++) stageResident(state, other, { place: NEXT_DOOR, tick, nextDecision: tick });
  for (const person of [resident, neighbour]) stageResident(state, person, { place: HOME, tick, nextDecision: tick + stay * TICKS_PER_GAME_HOUR, purpose });
  return { state, tick, tvs: new HomeTvs(state.index.placeCount), pair: [resident, neighbour] as const };
}

describe("given two people at home of an afternoon", () => {
  it("when they are up, then their TV is on, and the one next door, where nobody stays, is off", () => {
    const { state, tick, tvs } = twoAtHome(15);
    tvs.update(state, tick + 10);
    expect(tvs.channels[HOME]).not.toBe(CHANNEL.off);
    expect(tvs.channels[NEXT_DOOR]).toBe(CHANNEL.off);
  });

  it("when both have gone to bed, then it is off", () => {
    const { state, tick, tvs } = twoAtHome(15);
    tvs.update(state, tick + 10);
    tvs.update(state, tick + 9 * TICKS_PER_GAME_HOUR);
    expect(tvs.channels[HOME], "at midnight").toBe(CHANNEL.off);
  });

  it("when a machine that has watched all evening and one that has just joined look at the same moment, then both have the same on in every home", () => {
    const { state, tick, tvs } = twoAtHome(15);
    for (let at = 0; at < 4 * TICKS_PER_GAME_HOUR; at++) tvs.update(state, tick + at);
    const joined = new HomeTvs(state.index.placeCount);
    joined.update(state, tick + 4 * TICKS_PER_GAME_HOUR - 1);
    expect(joined.channels.join()).toBe(tvs.channels.join());
  });
});

describe("given two friends at a night of video games", () => {
  it("when any hour of it is looked at, then a video game is on, the same one all along", () => {
    const { state, tick, tvs } = twoAtHome(20, 6, PURPOSE.gamerNight);
    const seen = new Set<number>();
    for (let at = 0; at < 6 * TICKS_PER_GAME_HOUR; at += 7) {
      tvs.update(state, tick + at);
      seen.add(tvs.channels[HOME]!);
    }
    expect(seen.size, "different things on").toBe(1);
    expect(GAMES, "a game").toContain([...seen][0]);
  });
});
