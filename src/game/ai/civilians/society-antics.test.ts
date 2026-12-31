import { describe, expect, it } from "vitest";
import { ACTIVITY } from "./civilian-activity.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { drunkOf } from "./civilian-body.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { sendResidentTo, standOutside } from "./civilian-plan.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { cueWayHome, runAntic } from "./society-antics.ts";
import { CUE } from "./society-cues.ts";
import { GROUP } from "./society-groups.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { intAt, placeIn, stageByTrait } from "./society.test-util.ts";

const HOME = placeIn(societyMap, "Rowhome A1-1");
const BAR = placeIn(societyMap, PLACE_NAMES.bar);
const LATE_EVENING = 21;
/** How drunk somebody reels from. */
const REELING = 0.45;
/** The love of thrills that has somebody play the fool sober. */
const DAREDEVIL = 0.8;

/** A lamp post and a bench stand every so many metres of the fixture's streets, which have none of their own. */
const FURNISHED = { every: 5, x: 200, z: 150 } as const;

function furnished(): Float32Array {
  const points: number[] = [];
  for (let x = -FURNISHED.x; x <= FURNISHED.x; x += FURNISHED.every) for (let z = -FURNISHED.z; z <= FURNISHED.z; z += FURNISHED.every) points.push(x, z);
  return Float32Array.from(points);
}

/** Everybody of a city `drunk` on their way from one home to the bar at nine, those who love thrills least first. */
function walkers(drunk: number) {
  const { state, tick } = newCast(LATE_EVENING, { ...societyMap, posts: furnished(), benches: furnished() });
  const people = stageByTrait(state, tick, HOME, TRAIT.thrill);
  for (const person of people) {
    state.floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk] = drunk;
    sendResidentTo(state, person, tick, BAR, PURPOSE.homeward, 100);
  }
  state.nextTick = tick;
  return { state, tick, people };
}

function planned(state: CityState, people: readonly number[]): number[] {
  return people.filter((person) => intAt(state, person, RESIDENT_INT.cue) === CUE.antic);
}

describe("given somebody a bat is swung at", () => {
  it("when it happens to one who stands in the street, then she runs home; one on her way somewhere goes home from there", () => {
    const { state, tick, people } = walkers(0);
    const [stands, walks] = people as [number, number];
    standOutside(state, stands, tick, PURPOSE.lookOn, 400, BAR);
    queueEvents(state, tick, [stands, walks].flatMap((person) => [EVENT_KIND.scared, person, tick / DECISION_HZ]));
    while (state.nextTick <= tick + 2 * EVENT_LEAD_TICKS) computeTick(state, state.nextTick);
    expect(intAt(state, stands, RESIDENT_INT.legPurpose), "what she is about").toBe(PURPOSE.flee);
    expect(intAt(state, stands, RESIDENT_INT.place), "where to").toBe(intAt(state, stands, RESIDENT_INT.home));
    expect(intAt(state, walks, RESIDENT_INT.groupKind), "the one on her way").toBe(GROUP.sentHome);
  });
});

describe("given people walking home at night", () => {
  // mutation: sed -i 's/  if (drunk < MERRY \&\& thrill < DAREDEVIL) return 0;//' src/game/ai/civilians/society-antics.ts
  it("when they are sober, then nobody but a daredevil means to do anything silly", () => {
    const { state, tick, people } = walkers(0);
    cueWayHome(state, Int32Array.from(people), people.length, tick);
    for (const person of planned(state, people)) expect(traitOf(state, person, TRAIT.thrill), `sober person ${person}'s love of thrills`).toBeGreaterThanOrEqual(DAREDEVIL);
    expect(planned(state, people).length, "sober people with something silly in mind").toBeLessThan(people.length / 10);
  });

  it("when they are drunk, then many of them do", () => {
    const { state, tick, people } = walkers(0.6);
    cueWayHome(state, Int32Array.from(people), people.length, tick);
    expect(planned(state, people).length, "drunk people with something silly in mind").toBeGreaterThan(people.length / 4);
  });
});

describe("given somebody on a long walk home who is only just drunk enough to reel", () => {
  it("when the drink wears off on the way, then she reels up to the tick she is under it and walks on from there", () => {
    const { state, tick, people } = walkers(REELING + 0.01);
    const [person] = people as [number];
    state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.bodyTick] = tick;
    let under = tick;
    while (drunkOf(state, person, under) >= REELING) under++;
    expect(under, "control: she is still walking then").toBeLessThan(intAt(state, person, RESIDENT_INT.arriveTick));
    expect([under - 2, under - 1, under, under + 1].map((at) => doing(state, person, at) === ACTIVITY.stagger), "whether she reels").toEqual([true, true, false, false]);
  });
});

/** The first of the drunk walkers who can be held in the street for something silly, doing it from tick `began`. */
function fool() {
  const { state, tick, people } = walkers(0.6);
  const began = tick + 40;
  while (state.nextTick < began) computeTick(state, state.nextTick);
  for (const person of people) {
    runAntic(state, person, began);
    if (intAt(state, person, RESIDENT_INT.asideTick) > began + 2 * EVENT_LEAD_TICKS) return { state, person, began, ends: intAt(state, person, RESIDENT_INT.actUntilTick) };
  }
  throw new Error("nobody could be held for something silly");
}

function doing(state: CityState, person: number, tick: number): number {
  const reading = new ActivityReading();
  readActivity(state, person, tick / DECISION_HZ, reading);
  return reading.code;
}

describe("given somebody doing something silly in the street", () => {
  it("when nobody stops her, then she does it to its end and walks on", () => {
    const { state, person, began, ends } = fool();
    expect(doing(state, person, began + EVENT_LEAD_TICKS), "a while into it").toBe(intAt(state, person, RESIDENT_INT.act));
    while (state.nextTick <= ends) computeTick(state, state.nextTick);
    expect(intAt(state, person, RESIDENT_INT.act), "after its end").toBe(ACTIVITY.none);
    expect(intAt(state, person, RESIDENT_INT.legPurpose), "on the walk she was on").toBe(PURPOSE.homeward);
  });

  // mutation: sed -i 's/    if (held) letGo(state, resident, until);//' src/game/ai/civilians/society-antics.ts
  it("when a cop sends her home, then she has stopped before its end and is on her way", () => {
    const { state, person, began, ends } = fool();
    const told = began + 2;
    queueEvents(state, told, [EVENT_KIND.sentHome, person, told / DECISION_HZ]);
    while (state.nextTick <= told + 2 * EVENT_LEAD_TICKS) computeTick(state, state.nextTick);
    expect(state.nextTick, "control: it would still be going on").toBeLessThan(ends);
    expect(intAt(state, person, RESIDENT_INT.act), "what she does").toBe(ACTIVITY.none);
    expect(intAt(state, person, RESIDENT_INT.groupKind), "sent home").toBe(GROUP.sentHome);
  });
});
