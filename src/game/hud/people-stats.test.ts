import { describe, expect, it } from "vitest";
import { FLAG, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { societyMap } from "../ai/civilians/society-scenes.test-util.ts";
import { isAnimal } from "./mind-readers.ts";
import { PEOPLE_STATS, rankPeople } from "./people-stats.ts";

const statOf = (label: string): number => PEOPLE_STATS.findIndex((stat) => stat.label === label);

describe("given a city of sixty people of whom one is wanted", () => {
  const state = createCityState(5, societyMap, 60);
  const poses = createCrowdPoses(state.capacity);
  const wanted = state.cast.length + 3;
  const base = wanted * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.flags]! |= FLAG.wanted;
  state.ints[base + RESIDENT_INT.wantedUntilTick] = 1000;

  it("when they are lined up by who is wanted, then that one is listed alone, and nobody once it has run out", () => {
    const { people } = rankPeople(state, poses, 0, statOf("Wanted"), 8);
    expect(people).toHaveLength(1);
    expect(people[0]!.resident).toBe(wanted);
    expect(rankPeople(state, poses, 1000, statOf("Wanted"), 8).people).toHaveLength(0);
  });

  it("when they are lined up by hunger, then the list goes from most to least, no longer than asked for, with no cat or dog in it", () => {
    const { people } = rankPeople(state, poses, 0, statOf("Hungry"), 8);
    expect(people).toHaveLength(8);
    for (let at = 1; at < people.length; at++) expect(people[at]!.level, `place ${at + 1}`).toBeLessThanOrEqual(people[at - 1]!.level);
    expect(people.some(({ resident }) => isAnimal(state, resident)), "an animal").toBe(false);
  });
});
