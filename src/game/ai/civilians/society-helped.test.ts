import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { historyLines, moodOf } from "./civilian-mood.ts";
import { MOOD } from "./civilian-names.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import { sendResidentTo } from "./civilian-plan.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { runAntic } from "./society-antics.ts";
import { canWake } from "./society-helped.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { intAt, placeIn, stageResident } from "./society.test-util.ts";
import { createCityState } from "./society.ts";

const HOME = placeIn(societyMap, "Rowhome A1-1");
const FAR = placeIn(societyMap, "Rowhome A1-1") + 6;
const NIGHT = 23;
const NOON = 12;
/** A bench every so many metres of the fixture's streets, which have none of their own. */
const BENCH_EVERY = 5;

function benches(): Float32Array {
  const points: number[] = [];
  for (let x = -200; x <= 200; x += BENCH_EVERY) for (let z = -150; z <= 150; z += BENCH_EVERY) points.push(x, z);
  return Float32Array.from(points);
}

function read(state: CityState, resident: number, tick: number): ActivityReading {
  const reading = new ActivityReading();
  readActivity(state, resident, tick / DECISION_HZ, reading);
  return reading;
}

/** Somebody dead drunk on a walk home who has lain down on a bench at tick `lay`. */
function napper() {
  const { state, tick, resident } = newCast(NIGHT, { ...societyMap, benches: benches() });
  stageResident(state, resident, { place: HOME, tick });
  state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk] = 0.9;
  sendResidentTo(state, resident, tick, FAR, PURPOSE.homeward, 100);
  state.nextTick = tick;
  for (let at = tick + 4; at < tick + 120; at += 2) {
    while (state.nextTick < at) computeTick(state, state.nextTick);
    runAntic(state, resident, at);
    if (intAt(state, resident, RESIDENT_INT.act) === ACTIVITY.asleep) return { state, resident, lay: at, ends: intAt(state, resident, RESIDENT_INT.actUntilTick) };
  }
  throw new Error("he found no bench");
}

describe("given somebody drunk asleep on a bench on the way home", () => {
  it("when a player wakes him, then he sits up on it at once, is on his way long before he would have been, and may not be woken twice", () => {
    const { state, resident, lay, ends } = napper();
    const at = lay + 20;
    while (state.nextTick < at) computeTick(state, state.nextTick);
    const slept = read(state, resident, at);
    expect(slept.code, "control: he sleeps").toBe(ACTIVITY.asleep);
    expect(canWake(state, resident, at), "he may be woken").toBe(true);
    queueEvents(state, at, [EVENT_KIND.helped, resident, at / DECISION_HZ]);
    const woken = read(state, resident, at + 1);
    expect(woken.code, "half a second on").toBe(ACTIVITY.sit);
    expect(Math.hypot(woken.x - slept.x, woken.z - slept.z), "metres from where he lay").toBe(0);
    expect(Math.abs(Math.cos(woken.yaw - slept.yaw)), "he sits across the way he lay").toBeLessThan(1e-6);
    expect(canWake(state, resident, at + 1), "he may be woken again").toBe(false);
    while (state.nextTick <= at + 2 * EVENT_LEAD_TICKS) computeTick(state, state.nextTick);
    expect(state.nextTick, "control: he would still be asleep").toBeLessThan(ends);
    expect(intAt(state, resident, RESIDENT_INT.act), "what he does").toBe(ACTIVITY.none);
    expect(historyLines(state, resident)[0], "his log").toContain("was woken by a stranger");
  });

  it("when he is in a cell, then no passer-by may wake him", () => {
    const { state, resident, lay } = napper();
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! |= FLAG.custody;
    expect(canWake(state, resident, lay + 20)).toBe(false);
  });
});

describe("given somebody with no home asleep in a shop's doorway at eleven at night", () => {
  const city = buildOpenWorldMap(layOutLots());
  const SHOP = placeIn(city, PLACE_NAMES.bodega);
  const SHELTER = placeIn(city, PLACE_NAMES.shelter);
  /** Most have a bed at the shelter to go back to; some of so many would take the next doorway. */
  const SLEEPERS = 24;

  it("when a player wakes her, then she lies down in no doorway for the next hour", () => {
    let slept = 0;
    for (let sleeper = 0; sleeper < SLEEPERS; sleeper++) {
      const state = createCityState(5, city, 60);
      const resident = state.cast.length + sleeper;
      const tick = tickOfHour(state, 1, NIGHT);
      stageResident(state, resident, { place: SHOP, home: SHELTER, tick, dwell: 100, nextDecision: tick + 600, purpose: PURPOSE.sleepRough });
      state.nextTick = tick;
      if (canWake(state, resident, tick)) slept++;
      queueEvents(state, tick, [EVENT_KIND.helped, resident, tick / DECISION_HZ]);
      const woken = tick + 2 * EVENT_LEAD_TICKS;
      while (state.nextTick < tick + TICKS_PER_GAME_HOUR) {
        computeTick(state, state.nextTick);
        if (state.nextTick > woken) expect(intAt(state, resident, RESIDENT_INT.legPurpose), `sleeper ${sleeper}, ${(state.nextTick - tick) / DECISION_HZ} s after`).not.toBe(PURPOSE.sleepRough);
      }
    }
    expect(slept, "control: who slept").toBe(SLEEPERS);
  });
});

describe("given somebody who fell in the street", () => {
  function helpedAt(isHurt: boolean): { state: CityState; resident: number; tick: number } {
    const { state, tick, resident } = newCast(NOON);
    stageResident(state, resident, { place: HOME, tick, dwell: 1000, nextDecision: tick + 1000 });
    if (isHurt) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! |= FLAG.hurt;
    state.nextTick = tick;
    queueEvents(state, tick, [EVENT_KIND.helped, resident, tick / DECISION_HZ]);
    while (state.nextTick <= tick + EVENT_LEAD_TICKS) computeTick(state, state.nextTick);
    return { state, resident, tick: tick + EVENT_LEAD_TICKS };
  }

  it("when a player gives her a hand, then she is happier for it and her log says so; one who lies hurt has no such line", () => {
    const { state, resident, tick } = helpedAt(false);
    expect(moodOf(state, resident, tick), "her mood").toBe(MOOD.happy);
    expect(historyLines(state, resident).join("|"), "her log").toContain("was helped up off the street by a stranger");
    const hurt = helpedAt(true);
    expect(historyLines(hurt.state, hurt.resident).join("|"), "the hurt one's log").not.toContain("helped up");
  });
});
