import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, HURT_PACE, NO_INDEX, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, SPECIES, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { queueEvents, spotSubject } from "./civilian-events.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import { runTicks, stateDigest } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { createCityState } from "./society.ts";
import { intAt } from "./society.test-util.ts";

const MAP = buildFixtureMap();
const pose = new LegPose();
const reading = new ActivityReading();

/** A city at the first tick somebody is three ticks into a walk with half a minute of it to go, on foot all the way (or with a car or bus in it: `rides`), and who; `animal`: a cat or dog among the residents. */
function outWalking(rides = false, animal = false): { state: CityState; walker: number } {
  const state = createCityState(9, MAP, 60);
  for (let step = 0; step < 3 * TICKS_PER_GAME_DAY; step++) {
    computeTick(state, state.nextTick);
    for (let walker = animal ? 0 : state.cast.length; walker < state.capacity; walker++) {
      if ((intAt(state, walker, RESIDENT_INT.species) !== SPECIES.person) !== animal || intAt(state, walker, RESIDENT_INT.alive) === 0 || intAt(state, walker, RESIDENT_INT.pathCount) < 3 || (intAt(state, walker, RESIDENT_INT.driveFirst) !== NO_INDEX) !== rides) continue;
      const ends = rides ? intAt(state, walker, RESIDENT_INT.driveLeaveTick) : intAt(state, walker, RESIDENT_INT.arriveTick);
      if (intAt(state, walker, RESIDENT_INT.departTick) <= state.nextTick - 3 && ends - state.nextTick >= (rides ? 4 : 60)) return { state, walker };
    }
  }
  throw new Error("nobody walked");
}

/** Where `resident` is drawn at tick `tick`. */
function drawn(state: CityState, resident: number, tick: number): { x: number; z: number } {
  readActivity(state, resident, tick / DECISION_HZ, reading);
  if (reading.placed) return { x: reading.x, z: reading.z };
  expect(legPose(state, resident, tick / DECISION_HZ, pose), `she is out on her walk at tick ${tick}`).toBe(true);
  return { x: pose.x, z: pose.z };
}

const fall = (resident: number, tick: number, x: number, z: number): number[] => {
  const at = tick / DECISION_HZ;
  return [EVENT_KIND.fell, resident, at, EVENT_KIND.spotX, spotSubject(x), at, EVENT_KIND.spotZ, spotSubject(z), at];
};

describe("given somebody on her walk who is knocked off her feet and lies two metres beside it", () => {
  // mutation: sed -i 's/^  state.floats\[speed\] = pace;/  void pace;/' src/game/ai/civilians/society-falls.ts
  it("when her row hears of it, then she is where she lay, not where she would have walked to, goes on from there at a hurt person's pace with no step longer than a run, and gets there later", () => {
    const { state, walker } = outWalking();
    const struck = state.nextTick;
    const was = drawn(state, walker, struck);
    const lay = { x: was.x + 2, z: was.z };
    const arrive = intAt(state, walker, RESIDENT_INT.arriveTick);
    queueEvents(state, struck, fall(walker, struck, lay.x, lay.z));
    runTicks(state, EVENT_LEAD_TICKS + 1);
    const heard = struck + EVENT_LEAD_TICKS;
    const stands = drawn(state, walker, heard);
    expect(hypot2(stands.x - lay.x, stands.z - lay.z), "metres from where she lay when the row knows").toBeLessThan(0.05);
    runTicks(state, 16);
    let last = stands;
    for (let tick = heard + 1; tick < heard + 16; tick++) {
      const at = drawn(state, walker, tick);
      expect(hypot2(at.x - last.x, at.z - last.z) * DECISION_HZ, `m/s in tick ${tick}`).toBeLessThan(3.5);
      last = at;
    }
    expect(state.floats[walker * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed], "her pace on this walk (m/s)").toBeCloseTo(HURT_PACE, 5);
    expect(intAt(state, walker, RESIDENT_INT.arriveTick) - arrive, "ticks later").toBeGreaterThan(EVENT_LEAD_TICKS / 2);
    expect(intAt(state, walker, RESIDENT_INT.flags) & FLAG.hurt, "no hospital").toBe(0);
  });

  // mutation: sed -i 's/const reactionTick = Math.max(happened + EVENT_LEAD_TICKS, postTick);/const reactionTick = Math.max(happened, postTick);/' src/game/ai/civilians/civilian-events.ts
  it("when one peer's brain hears of it at once and another's nine ticks on, then an hour later both have the same city", () => {
    const cities = [0, 9].map((late) => {
      const { state, walker } = outWalking();
      const struck = state.nextTick;
      const was = drawn(state, walker, struck);
      runTicks(state, late);
      queueEvents(state, state.nextTick, fall(walker, struck, was.x + 1, was.z));
      runTicks(state, 130 - late);
      return stateDigest(state);
    });
    expect(cities[1]).toBe(cities[0]);
  });
});

describe("given somebody who fell on her way and was dragged 25 m from it", () => {
  // mutation: sed -i 's/^    if (!walkOnFrom(state, resident, nearestNode(state.map, x, z), tick)) return;/    return;/' src/game/ai/civilians/society-falls.ts
  it("when her row hears of it, then she is where she was left and sets out for the same place from there", () => {
    const { state, walker } = outWalking();
    const struck = state.nextTick;
    const was = drawn(state, walker, struck);
    const place = intAt(state, walker, RESIDENT_INT.place);
    queueEvents(state, struck, fall(walker, struck, was.x + 25, was.z));
    runTicks(state, EVENT_LEAD_TICKS + 1);
    const at = drawn(state, walker, struck + EVENT_LEAD_TICKS);
    expect(hypot2(at.x - was.x - 25, at.z - was.z), "metres from where she was left").toBeLessThan(0.05);
    expect(intAt(state, walker, RESIDENT_INT.place), "bound for the same place").toBe(place);
    expect(intAt(state, walker, RESIDENT_INT.arriveTick), "still on her way").toBeGreaterThan(state.nextTick);
  });
});

describe("given somebody who falls on her way to the car or the bus she is about to take", () => {
  // mutation: sed -i 's/^    leaveCar(state, resident, tick);/    void tick;/;s/^  clearDriveLeg(state, resident);/  void resident;/' src/game/ai/civilians/society-falls.ts src/game/ai/civilians/society-outage.ts
  it("when her row hears of it, then she takes neither: she walks from where she fell", () => {
    const { state, walker } = outWalking(true);
    const struck = state.nextTick;
    const was = drawn(state, walker, struck);
    queueEvents(state, struck, fall(walker, struck, was.x, was.z));
    runTicks(state, EVENT_LEAD_TICKS + 1);
    const at = drawn(state, walker, struck + EVENT_LEAD_TICKS);
    expect(hypot2(at.x - was.x, at.z - was.z), "metres from where she fell").toBeLessThan(0.05);
    expect(intAt(state, walker, RESIDENT_INT.driveFirst), "no ride in her walk").toBe(NO_INDEX);
  });
});

describe("given a cat or dog among the residents, struck off its feet on its way", () => {
  // mutation: sed -i 's/^  if (state.ints\[base + RESIDENT_INT.alive\] === 0) return;/  if (state.ints[base + RESIDENT_INT.species] !== 0) return;/' src/game/ai/civilians/society-falls.ts
  it("when its row hears of it, then it is where it lay and goes on from there, and has not gone on without its body", () => {
    const { state, walker } = outWalking(false, true);
    const struck = state.nextTick;
    const was = drawn(state, walker, struck);
    queueEvents(state, struck, fall(walker, struck, was.x + 2, was.z));
    runTicks(state, EVENT_LEAD_TICKS + 1);
    const heard = struck + EVENT_LEAD_TICKS;
    const stands = drawn(state, walker, heard);
    expect(hypot2(stands.x - was.x - 2, stands.z - was.z), "metres from where it lay when the row knows").toBeLessThan(0.05);
    runTicks(state, 16);
    const later = drawn(state, walker, heard + 15);
    expect(hypot2(later.x - stands.x, later.z - stands.z), "metres it has gone since").toBeGreaterThan(1);
    expect(hypot2(later.x - stands.x, later.z - stands.z), "metres it has gone since: at a hurt one's pace").toBeLessThan(12);
  });

  // mutation: sed -i 's/return resident < this.poses.count \&\& this.raiseAt(/return this.raiseAt(/' src/game/ai/civilians/civilian-crowd.ts
  it("when a dog that is no resident falls, then the log has nothing of it and its body is told to run after its row; a resident's fall is in the log", () => {
    const crowd = newCrowd(MAP, 20);
    crowd.step(1, [], true);
    const before = crowd.eventLog().length;
    expect(crowd.raiseFall(crowd.poses.count, 3, 4), "the dog's").toBe(false);
    expect(crowd.eventLog().length, "entries of the dog's").toBe(before);
    expect(crowd.raiseFall(0, 3, 4), "a resident's").toBe(true);
    expect(crowd.eventLog().length, "entries of the resident's").toBeGreaterThan(before);
  });
});
