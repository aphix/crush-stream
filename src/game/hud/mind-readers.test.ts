import { describe, expect, it } from "vitest";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { FLAG, NEED, RESIDENT_INT, TICKS_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { computeTick } from "../ai/civilians/civilian-tick.ts";
import { weighLastDecision } from "../ai/civilians/civilian-weighed.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { DOG } from "../ai/civilians/dog-table.ts";
import { isOnWhim } from "../ai/civilians/society-ideas.ts";
import { livedThrough, takeIdeas } from "../ai/civilians/society-ideas.test-util.ts";
import { societyMap } from "../ai/civilians/society-scenes.test-util.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { intAt } from "../ai/civilians/society.test-util.ts";
import { mindOf, subjectOf, type MindHud } from "./mind-readers.ts";

const DOG_WAITS = "The dog has been in for hours: home to it";
const EVENING_IN = "Their evening in together: home for it";
const SEED = 5;
/** On its first day some who are out have the time to go home and round the block with the dog. */
const DOG_SEED = 4;
const PEOPLE = 60;

/** Whether `resident`, not a named one, has just set out for `need`. */
function setsOut(state: CityState, resident: number, need: number, tick: number): boolean {
  const isNamed = (intAt(state, resident, RESIDENT_INT.flags) & FLAG.cast) !== 0;
  return !isNamed && intAt(state, resident, RESIDENT_INT.legPurpose) === need && intAt(state, resident, RESIDENT_INT.pathCount) > 0 && intAt(state, resident, RESIDENT_INT.departTick) >= tick;
}

/** The mind of everybody who sets out for `need` in a city's day, read as she sets out. */
function mindsSettingOut(need: number): MindHud[] {
  const state = createCityState(SEED, societyMap, PEOPLE);
  const poses = createCrowdPoses(state.capacity);
  const minds: MindHud[] = [];
  while (state.nextTick < TICKS_PER_GAME_DAY) {
    const tick = state.nextTick;
    for (const resident of computeTick(state, tick).residents) {
      if (setsOut(state, resident, need, tick)) minds.push(mindOf(subjectOf(state, poses, resident, tick), weighLastDecision(state, resident), null));
    }
  }
  return minds;
}

/** What the panel says of everybody who does something on a whim, a second after she decided on it. */
function verdictsOnWhims(): (string | null)[] {
  const verdicts: (string | null)[] = [];
  const decided = new Map<number, number>();
  livedThrough((host, seconds) => {
    takeIdeas(host, seconds);
    for (let resident = 0; resident < host.state.capacity; resident++) {
      const count = intAt(host.state, resident, RESIDENT_INT.decisionCount);
      if (decided.get(resident) !== count && isOnWhim(host.state, resident)) verdicts.push(mindOf(subjectOf(host.state, host.poses, resident, tickAt(seconds)), weighLastDecision(host.state, resident), null).verdict);
      decided.set(resident, count);
    }
  });
  return verdicts;
}

describe("given the minds of people who took an idea", () => {
  // mutation: sed -i 's/^  if (isOnWhim(state, resident)) return .*$//' src/game/hud/mind-readers.ts
  it("when they do it though something else scored best, then the panel says it was Needle's idea", () => {
    const verdicts = verdictsOnWhims().filter((verdict) => verdict !== null);
    expect(verdicts.length, "went for less than their best").toBeGreaterThan(3);
    expect(verdicts.filter((verdict) => verdict !== "On a whim: it was Needle's idea").length, "told another reason").toBe(0);
  });
});

describe("given somebody who has just lost one of the family", () => {
  // mutation: sed -i 's/ | (isMourning(state, resident, tick) ? MARK.mourning : 0)//' src/game/hud/mind-readers.ts
  it("when her mind is read before she has changed her clothes, then the panel says that she mourns", () => {
    const state = createCityState(SEED, societyMap, PEOPLE);
    const poses = createCrowdPoses(state.capacity);
    const shows = (): string | undefined => mindOf(subjectOf(state, poses, 0, 0), weighLastDecision(state, 0), null).facts.find(({ label }) => label === "Shows")?.text;
    expect(shows() ?? "", "control: before").not.toContain("mourning");
    state.ints[RESIDENT_INT.mournUntil] = TICKS_PER_GAME_DAY;
    expect(shows()).toContain("in mourning");
  });
});

describe("given the minds of people as they set out", () => {
  // mutation: sed -i 's/^  if (purpose === NEED.work) return .*$//' src/game/hud/mind-readers.ts
  it("when they go to work though something else scored best, then the panel says the shift was due, or that somebody driving there took them along", () => {
    const passedOver = mindsSettingOut(NEED.work).filter((mind) => mind.options[0]?.chosen !== true);
    expect(passedOver.filter((mind) => mind.verdict === "The shift was due").length, "went to work over something better").toBeGreaterThan(0);
    expect(passedOver.filter((mind) => mind.verdict !== "The shift was due" && mind.verdict !== "Got a ride: somebody was driving the same way").length, "told another reason").toBe(0);
  });

  // mutation: in mind-readers.ts `verdictOf`, leave out the line with `isTooLateFor`
  it("when going home scored best, then nothing more is said; when something else did, then the panel says what sent them home: a small child, a lift, that it was too late for the other thing, that they were done shopping, or a place that had shut or was full", () => {
    const minds = mindsSettingOut(NEED.rest);
    const byChoice = minds.filter((mind) => mind.options[0]?.chosen === true);
    const sent = minds.filter((mind) => mind.options.length > 0 && !mind.options[0]!.chosen);
    expect(byChoice.length, "went by choice").toBeGreaterThan(0);
    expect(byChoice.filter((mind) => mind.verdict !== null).length, "by choice, with a verdict").toBe(0);
    expect(sent.length, "were sent home").toBeGreaterThan(0);
    const isTold = ({ verdict }: MindHud): boolean => verdict === "Bedtime" || verdict === EVENING_IN || verdict === DOG_WAITS || verdict === "The small child is taken home" || verdict === "Small children are alone at home" || verdict!.endsWith("home before bedtime") || verdict!.endsWith("had shut or was full: home") || verdict!.startsWith("Got a lift") || verdict!.startsWith("Done shopping");
    expect(sent.some(({ verdict }) => verdict!.endsWith("home before bedtime")), "control: some were too far from home for it").toBe(true);
    expect(sent.some(({ verdict }) => verdict === EVENING_IN), "control: a couple went home for their evening in").toBe(true);
    expect(sent.filter((mind) => !isTold(mind)).length, "sent home for another reason").toBe(0);
  });

  // mutation: sed -i 's/ return "Hungry: a meal at home comes first";/ return null;/' src/game/hud/mind-readers.ts
  it("when they sit down to eat at home though something else scored best, then the panel says the meal came first", () => {
    const state = createCityState(SEED, societyMap, PEOPLE);
    const poses = createCrowdPoses(state.capacity);
    const told: (string | null)[] = [];
    while (state.nextTick < TICKS_PER_GAME_DAY) {
      const tick = state.nextTick;
      for (const resident of computeTick(state, tick).residents) {
        const eatsIn = intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.food && intAt(state, resident, RESIDENT_INT.place) === intAt(state, resident, RESIDENT_INT.home);
        if (!eatsIn || intAt(state, resident, RESIDENT_INT.pathCount) > 0 || intAt(state, resident, RESIDENT_INT.departTick) < tick) continue;
        const mind = mindOf(subjectOf(state, poses, resident, tick), weighLastDecision(state, resident), null);
        if (mind.options.length > 0 && !mind.options[0]!.chosen) told.push(mind.verdict);
      }
    }
    expect(told.length, "ate in over something else").toBeGreaterThan(0);
    expect(told.filter((verdict) => verdict !== "Hungry: a meal at home comes first").length, "told another reason").toBe(0);
  });

  // mutation: in mind-readers.ts `verdictOf`, leave out the line with `isDogWaiting`
  it("when a dog has been in all night and she goes home to it, then the panel says so", () => {
    const state = createCityState(DOG_SEED, societyMap, PEOPLE);
    const poses = createCrowdPoses(state.capacity);
    const told: (string | null)[] = [];
    while (state.nextTick < TICKS_PER_GAME_DAY) {
      const tick = state.nextTick;
      for (let dog = 0; dog < state.dogs.capacity; dog++) if (state.dogs.isDog(dog)) state.dogs.set(dog, DOG.walkedTick, tick - TICKS_PER_GAME_DAY / 2);
      const { residents } = computeTick(state, tick);
      for (const resident of residents) if (setsOut(state, resident, NEED.rest, tick)) told.push(mindOf(subjectOf(state, poses, resident, tick), weighLastDecision(state, resident), null).verdict);
    }
    expect(told, "what sent them home").toContain(DOG_WAITS);
  });
});
