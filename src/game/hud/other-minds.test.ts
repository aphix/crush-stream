import { describe, expect, it } from "vitest";
import { CASE_KIND } from "../ai/openworld-crime/case-table.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { residentNameText } from "../ai/civilians/civilian-mood.ts";
import { TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { giveHome, putOnStreet } from "../ai/civilians/dog-homes.ts";
import { DOG, NOBODY } from "../ai/civilians/dog-table.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { societyMap } from "../ai/civilians/society-scenes.test-util.ts";
import { COP_MODE } from "../ai/openworld-crime/foot-cops.ts";
import { animalMind, isAnimal, subjectOf, type MindHud } from "./mind-readers.ts";
import { copMind, dogMind } from "./other-minds.ts";

const PEOPLE = 60;
const NOW = 40 * TICKS_PER_GAME_HOUR;

const factOf = (mind: MindHud, label: string): string | undefined => mind.facts.find((fact) => fact.label === label)?.text;

describe("given a city with its cops, its cats and its dogs", () => {
  const state = createCityState(5, societyMap, PEOPLE);
  const poses = createCrowdPoses(state.capacity + state.dogs.capacity);
  const owner = state.cast.length + 1;

  it("when a cop who leads somebody away is watched, then the panel has the cop's name and duty, whom he leads and the officer with him", () => {
    const cops = createCrowdPoses(2);
    cops.activity[0] = ACTIVITY.escorting;
    const mind = copMind(state, cops, 0, { suspect: { subject: owner, kind: CASE_KIND.crime }, duty: { mode: COP_MODE.escort, partners: [1] } });
    expect(mind.title).toMatch(/^Officer \w+/);
    expect(factOf(mind, "Duty")).toBe("taking somebody in");
    expect(factOf(mind, "With")).toContain(`leading away ${residentNameText(state, owner)} for`);
    expect(factOf(mind, "On the same case")).toMatch(/^Officer \w+/);
  });

  it("when a guest in a room watches a cop, then nothing is said of a duty his machine is not told", () => {
    const mind = copMind(state, createCrowdPoses(1), 0, { suspect: null, duty: null });
    expect(factOf(mind, "Duty")).toBeUndefined();
    expect(factOf(mind, "With")).toBe("nobody");
  });

  it("when a dog with a home is watched, then the panel has its owner, who it is out with and how much it wants a walk", () => {
    giveHome(state, 0, owner);
    state.dogs.set(0, DOG.out, NOBODY);
    state.dogs.set(0, DOG.walkedTick, NOW - 9 * TICKS_PER_GAME_HOUR);
    const inside = dogMind(state, poses, 0, NOW);
    expect(factOf(inside, "Owner")).toBe(residentNameText(state, owner));
    expect(inside.levels, "nine hours indoors").toEqual([{ label: "Wants a walk", level: 1 }]);
    state.dogs.set(0, DOG.out, owner);
    state.dogs.set(0, DOG.leashed, 1);
    expect(factOf(dogMind(state, poses, 0, NOW), "Out with")).toBe(`${residentNameText(state, owner)}, on the leash`);
  });

  it("when a stray is watched, then the panel says so, how hungry it is and who feeds it", () => {
    putOnStreet(state, 1, 0, NOW);
    state.dogs.set(1, DOG.fedTick, NOW);
    state.dogs.set(1, DOG.friend, owner);
    state.dogs.set(1, DOG.trust, 2);
    const fed = dogMind(state, poses, 1, NOW);
    expect(factOf(fed, "Owner")).toBe("nobody, a stray");
    expect(fed.levels, "just fed").toEqual([{ label: "Hungry", level: 0 }]);
    expect(factOf(fed, "Friend")).toBe(`${residentNameText(state, owner)}, who has fed it 2 times`);
    expect(dogMind(state, poses, 1, NOW + 9 * TICKS_PER_GAME_HOUR).levels, "nine hours later").toEqual([{ label: "Hungry", level: 1 }]);
  });

  it("when the orange cat is watched, then the panel has its hunger and tiredness and what it is, and no job or money", () => {
    const biscuit = Array.from({ length: state.capacity }, (_, resident) => resident).find((resident) => isAnimal(state, resident) && residentNameText(state, resident) === "Biscuit")!;
    const mind = animalMind(subjectOf(state, poses, biscuit, state.nextTick));
    expect(mind.title).toBe("Biscuit");
    expect(mind.levels.map(({ label }) => label).sort()).toEqual(["Hungry", "Tired"]);
    expect(factOf(mind, "Is")).toBe("an orange cat");
    expect(mind.facts.map(({ label }) => label).filter((label) => label === "Job" || label === "Money")).toEqual([]);
  });
});
