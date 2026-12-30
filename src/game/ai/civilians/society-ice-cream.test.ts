import { beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { HELD } from "../../world/openworld/held-items.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { buildCityTransit, TruckClock } from "./city-transit.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { ADULT_AGE, ALONE_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, NEVER_TICK, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { heldOf } from "./civilian-held.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { readIceCream } from "./ice-cream.ts";
import { goesForIceCream } from "./ice-cream-line.ts";
import { SERVICE } from "./litter-table.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { outageOf } from "./society-outage.ts";
import { rainsAt } from "./society-rain.ts";
import { VENUE } from "./society-venues.ts";
import { createCityState } from "./society.ts";
import { intAt } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const reading = new ActivityReading();
const walking = new LegPose();
const clock = new TruckClock();
/** Seconds the driver is called before the round: as long as the traffic calls her. */
const LEAD = 118;

/** A city of 150 stepped to the first stop some people (`isMeant`) come out for; `drives`: somebody is called to drive the truck. */
function cityAtJingle(seed: number, drives = true, isMeant: (state: CityState, goers: readonly number[]) => boolean = (state, goers) => goers.length >= 4 && goers.some((resident) => isSmall(state, resident))): { state: CityState; goers: number[]; stops: number } {
  const state = createCityState(seed, map, 150);
  state.transit = buildCityTransit(map, 150);
  let isOut = false;
  let stops = 0;
  for (let tick = 0; tick < 12 * 24 * 60 * DECISION_HZ; tick++) {
    runTicks(state, 1);
    const seconds = state.nextTick / DECISION_HZ;
    const isDue = readIceCream(state, seconds + LEAD, clock);
    if (isDue && !isOut) {
      stops++;
      if (drives) queueEvents(state, state.nextTick - 1, [EVENT_KIND.iceOut, freeGrownUp(state), seconds]);
    }
    isOut = isDue;
    const goers = Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => intAt(state, resident, RESIDENT_INT.alive) === 1 && goesForIceCream(state, resident));
    if (goers.length > 0 && isMeant(state, goers)) return { state, goers, stops };
  }
  return { state, goers: [], stops };
}

const isSmall = (state: CityState, resident: number): boolean => ageOf(state, resident, dayOf(state.nextTick, state.startHour)) < ALONE_AGE;

function freeGrownUp(state: CityState): number {
  for (let resident = state.cast.length; resident < state.capacity; resident++) if (intAt(state, resident, RESIDENT_INT.place) === intAt(state, resident, RESIDENT_INT.home) && ageOf(state, resident, dayOf(state.nextTick, state.startHour)) > 25 && intAt(state, resident, RESIDENT_INT.alive) === 1) return resident;
  throw new Error("nobody to drive the truck");
}

/** Where `resident` is drawn at crowd second `seconds`, what she does in `reading`; null: out of sight. */
function spotAt(state: CityState, resident: number, seconds: number): { x: number; z: number } | null {
  readActivity(state, resident, seconds, reading);
  if (reading.placed) return { x: reading.x, z: reading.z };
  return legPose(state, resident, seconds, walking) ? { x: walking.x, z: walking.z } : null;
}

/** Whether the way `resident` is on, or about to go, begins at the school's door. */
function comesFromSchool(state: CityState, resident: number): boolean {
  const spot = spotAt(state, resident, secondOf(state, resident, RESIDENT_INT.departTick) + 0.5);
  const door = map.places[state.venues.byVenue[VENUE.school]![0]!]!;
  return spot !== null && hypot2(spot.x - door.doorX, spot.z - door.doorZ) < 5;
}

const secondOf = (state: CityState, resident: number, field: number): number => intAt(state, resident, field) / DECISION_HZ;

describe("given a city on an afternoon the ice cream truck is out", () => {
  // mutation: sed -i 's/^  return fair < most ? fair - LOOK_MINUTES : most;/  return fair;/' src/game/ai/civilians/ice-cream.ts
  it("when the weather turns while it is out, then it has left its round before people go in from the rain", () => {
    const state = createCityState(5, map, 150);
    state.transit = buildCityTransit(map, 150);
    let wet = 0;
    let out = 0;
    for (let second = 0; second < 60 * 24 * 60; second++) {
      if (!readIceCream(state, second, clock)) continue;
      out++;
      if (rainsAt(state, second * DECISION_HZ)) wet++;
    }
    expect(out, "control: seconds it is out in sixty days").toBeGreaterThan(2000);
    expect(wet, "of them in the rain").toBe(0);
  });

  let city: { state: CityState; goers: number[] };
  beforeAll(() => {
    city = cityAtJingle(5);
  });

  // mutation: sed -i 's/^    if (served > 0) turn = served + SERVE_SECONDS \* DECISION_HZ;/    if (served > 0) turn = served;/' src/game/ai/civilians/society-ice-cream.ts
  it("when its jingle is heard, then people come out for it, a party is served every 8 s or more while the truck stands there, and each is at the hatch when it is her turn", () => {
    const { state, goers } = city;
    expect(goers.length, "how many come").toBeGreaterThanOrEqual(4);
    const turns = [...new Set(goers.map((resident) => secondOf(state, resident, RESIDENT_INT.driveParkTick)))].sort((a, b) => a - b);
    for (let next = 1; next < turns.length; next++) expect(turns[next]! - turns[next - 1]!, `turn ${next}`).toBeGreaterThanOrEqual(8);
    const hatches = turns.map((turn) => {
      const lead = goers.find((resident) => secondOf(state, resident, RESIDENT_INT.driveParkTick) === turn && intAt(state, resident, RESIDENT_INT.guardian) === NO_PLACE)!;
      const spot = spotAt(state, lead, turn - 0.5)!;
      expect(reading.code, "buys").toBe(ACTIVITY.buy);
      return spot;
    });
    for (const hatch of hatches) expect(hypot2(hatch.x - hatches[0]!.x, hatch.z - hatches[0]!.z), "the same hatch for all (m)").toBeLessThan(0.05);
  });

  // mutation: sed -i 's/^  const stepping = Math.max(0, .*$/  const stepping = 0;/' src/game/ai/civilians/ice-cream-line.ts
  it("when each is followed from her door to the line and home again, then she never moves faster than a run, and in line stands behind the one before her", () => {
    const { state, goers } = city;
    for (const resident of goers) {
      let was: { x: number; z: number } | null = null;
      for (let at = secondOf(state, resident, RESIDENT_INT.departTick) + 1; at < secondOf(state, resident, RESIDENT_INT.arriveTick) - 3; at += 0.125) {
        const is = spotAt(state, resident, at);
        if (was !== null && is !== null) expect(hypot2(is.x - was.x, is.z - was.z), `resident ${resident} at ${at} (m in an eighth of a second)`).toBeLessThan(0.45);
        expect(is, `resident ${resident} is seen at ${at}`).not.toBeNull();
        was = is;
      }
    }
    const inLine = goers.filter((resident) => intAt(state, resident, RESIDENT_INT.guardian) === NO_PLACE).sort((a, b) => intAt(state, a, RESIDENT_INT.driveParkTick) - intAt(state, b, RESIDENT_INT.driveParkTick));
    const [first, second] = [inLine[0]!, inLine.find((resident) => secondOf(state, resident, RESIDENT_INT.driveLeaveTick) + 4 < secondOf(state, inLine[0]!, RESIDENT_INT.driveParkTick) && resident !== inLine[0])];
    if (second === undefined) return;
    const at = secondOf(state, first, RESIDENT_INT.driveParkTick) - 0.5;
    const [a, b] = [spotAt(state, first, at)!, spotAt(state, second, at)!];
    expect(hypot2(a.x - b.x, a.z - b.z), "between the two (m)").toBeGreaterThan(0.6);
  });

  // mutation: sed -i 's/^    walkBeside(state, small, leads, at);//' src/game/ai/civilians/society-ice-cream.ts
  it("when a child under ten comes, then somebody older has brought her, and she is at that one's side in the line and never on the same spot", () => {
    const { state, goers } = cityAtJingle(5, true, (at, all) => all.filter((resident) => isSmall(at, resident)).length > new Set(all.map((resident) => intAt(at, resident, RESIDENT_INT.guardian))).size - 1);
    const small = goers.filter((resident) => isSmall(state, resident));
    expect(small.length, "control: small ones come").toBeGreaterThan(0);
    for (const child of small) {
      const minder = intAt(state, child, RESIDENT_INT.guardian);
      expect(goers, `who brought ${child}`).toContain(minder);
      const turn = secondOf(state, child, RESIDENT_INT.driveParkTick);
      const [a, b] = [spotAt(state, child, turn - 1)!, spotAt(state, minder, turn - 1)!];
      const apart = hypot2(a.x - b.x, a.z - b.z);
      expect(apart, `child ${child} beside ${minder} (m), at ${[child, minder].map((one) => state.floats[one * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral])}, family ${small.filter((one) => intAt(state, one, RESIDENT_INT.guardian) === minder)}`).toBeGreaterThan(0.4);
      expect(apart, "beside her (m)").toBeLessThan(1.4);
    }
    const parties = [...new Set(small.map((child) => intAt(state, child, RESIDENT_INT.guardian)))].map((minder) => small.filter((child) => intAt(state, child, RESIDENT_INT.guardian) === minder));
    expect(Math.max(...parties.map((children) => children.length)), "control: two of one family").toBeGreaterThan(1);
    for (const children of parties) for (const [at, one] of children.entries()) for (const other of children.slice(at + 1)) {
      const turn = secondOf(state, one, RESIDENT_INT.driveParkTick);
      const [a, b] = [spotAt(state, one, turn - 1)!, spotAt(state, other, turn - 1)!];
      expect(hypot2(a.x - b.x, a.z - b.z), "two of a family (m)").toBeGreaterThan(0.3);
    }
  });

  // mutation: sed -i 's/^  const leavesAt = sellsBySchool(state, tick);/  const leavesAt = 0;/' src/game/ai/civilians/society-ice-cream.ts
  it("when school is out and the truck stands by its door, then a small pupil goes there by the hand of whoever fetches her, older ones by themselves, and each comes home from there", () => {
    const { state, goers } = cityAtJingle(5, true, (at, all) => all.some((resident) => isSmall(at, resident) && comesFromSchool(at, resident)) && all.some((resident) => !isSmall(at, resident) && comesFromSchool(at, resident) && intAt(at, resident, RESIDENT_INT.charge) === NO_PLACE));
    const pupils = goers.filter((resident) => comesFromSchool(state, resident));
    const small = pupils.filter((resident) => isSmall(state, resident));
    expect(small.length, "small pupils").toBeGreaterThan(0);
    expect(pupils.length, "with older ones").toBeGreaterThan(small.length);
    for (const child of small) {
      const minder = intAt(state, child, RESIDENT_INT.guardian);
      expect(pupils, `who leads ${child}`).toContain(minder);
      expect(secondOf(state, child, RESIDENT_INT.driveParkTick), "served with her").toBe(secondOf(state, minder, RESIDENT_INT.driveParkTick));
    }
    const homes = pupils.map((resident) => ({ resident, arrives: intAt(state, resident, RESIDENT_INT.arriveTick) })).sort((a, b) => a.arrives - b.arrives);
    for (const { resident, arrives } of homes) {
      runTicks(state, Math.max(0, arrives - state.nextTick));
      expect(intAt(state, resident, RESIDENT_INT.place), `${resident} is home`).toBe(intAt(state, resident, RESIDENT_INT.home));
    }
  });

  // mutation: sed -i 's/^const EATEN_SECONDS = 45;/const EATEN_SECONDS = 4500;/' src/game/ai/civilians/ice-cream-line.ts
  it("when she has been served, then she has a cone in her hand, smaller and smaller, and none before it or a minute later; and none where the truck was not there to serve her", () => {
    const { state, goers } = city;
    const buyer = goers[0]!;
    const served = intAt(state, buyer, RESIDENT_INT.driveParkTick);
    expect([-10, 2, 80, 120].map((ticks) => heldOf(state, buyer, served + ticks) === HELD.cone), "before, just after, 40 s after, a minute after").toEqual([false, true, true, false]);
    try {
      state.iceSeen = new Float64Array(6).fill(-Infinity);
      expect(heldOf(state, buyer, served + 2), "no truck, no cone").not.toBe(HELD.cone);
      state.iceSeen.fill(served / DECISION_HZ);
      expect(heldOf(state, buyer, served + 2), "it was there").toBe(HELD.cone);
    } finally {
      state.iceSeen = null;
    }
  });

  // mutation: sed -i 's/^  leaveUnserved(state, tick);//' src/game/ai/civilians/civilian-tick.ts
  it("when the host has it rain while they wait, then all who have not been served go home; whatever the day's own weather, nobody is sent home with the truck still to come", () => {
    const { state, goers } = cityAtJingle(5);
    const last = Math.max(...goers.map((resident) => intAt(state, resident, RESIDENT_INT.driveLeaveTick)));
    while (state.nextTick < last) runTicks(state, 1);
    const waiting = goers.filter((resident) => goesForIceCream(state, resident) && intAt(state, resident, RESIDENT_INT.driveParkTick) > state.nextTick + 4);
    expect(waiting.length, "control: some still wait").toBeGreaterThan(0);
    for (const resident of goers) expect(intAt(state, resident, RESIDENT_INT.driveParkTick) - intAt(state, resident, RESIDENT_INT.driveLeaveTick), `resident ${resident} has a turn (ticks)`).toBeGreaterThanOrEqual(8 * DECISION_HZ);
    state.weather = WEATHER_CHOICES.indexOf("rain");
    runTicks(state, 4);
    for (const resident of waiting) expect(goesForIceCream(state, resident), `resident ${resident} still waits`).toBe(false);
  });

  // mutation: sed -i 's/^    if (subject % SERVICE_COUNT === SERVICE.iceCream) breakUpLine(state, tick, isDrivenOff(state, subject));//' src/game/ai/civilians/civilian-events.ts
  it("when the truck comes to grief while they wait, then whoever stands in line or is on the way goes home without one, from where she is", () => {
    const { state, goers } = cityAtJingle(5);
    while (state.nextTick < Math.max(...goers.map((resident) => intAt(state, resident, RESIDENT_INT.driveLeaveTick))) - 20) runTicks(state, 1);
    const waiting = goers.filter((resident) => goesForIceCream(state, resident) && intAt(state, resident, RESIDENT_INT.driveParkTick) > state.nextTick + EVENT_LEAD_TICKS);
    expect(waiting.length, "control: some still wait").toBeGreaterThan(0);
    const seconds = state.nextTick / DECISION_HZ;
    queueEvents(state, state.nextTick - 1, [EVENT_KIND.serviceOut, SERVICE.iceCream, seconds]);
    const before = new Map(waiting.map((resident) => [resident, spotAt(state, resident, seconds)]));
    let steps = 0;
    for (; steps < EVENT_LEAD_TICKS + 2; steps++) {
      runTicks(state, 1);
      for (const resident of waiting) {
        const is = spotAt(state, resident, state.nextTick / DECISION_HZ);
        const was = before.get(resident);
        if (is && was) expect(hypot2(is.x - was.x, is.z - was.z), `resident ${resident}, step ${steps} (m in half a second)`).toBeLessThan(1.8);
        before.set(resident, is);
      }
    }
    for (const resident of waiting) {
      expect(!goesForIceCream(state, resident) || intAt(state, resident, RESIDENT_INT.driveParkTick) === intAt(state, resident, RESIDENT_INT.driveLeaveTick), `resident ${resident} waits no more`).toBe(true);
      expect(heldOf(state, resident, state.nextTick), "no cone").not.toBe(HELD.cone);
    }
  });

  // mutation: sed -i 's/subject >= SERVICE_COUNT \* index.nodeCount;/false;/' src/game/ai/civilians/society-outage.ts
  it("when somebody drives the truck off while they stand in line, then the big children run after it to the next corner, stand there and go home, grown-ups and small ones go home at once, and nobody has a cone", () => {
    const runs = (state: CityState, resident: number): boolean => {
      const age = ageOf(state, resident, dayOf(state.nextTick, state.startHour));
      return age >= ALONE_AGE && age < ADULT_AGE && intAt(state, resident, RESIDENT_INT.charge) === NO_PLACE;
    };
    const { state, goers } = cityAtJingle(5, true, (at, all) => all.filter((resident) => runs(at, resident)).length >= 2);
    const inLineAt = (tick: number) => goers.filter((resident) => goesForIceCream(state, resident) && intAt(state, resident, RESIDENT_INT.driveLeaveTick) <= tick && intAt(state, resident, RESIDENT_INT.driveParkTick) > tick);
    const heard = (): number => state.nextTick + EVENT_LEAD_TICKS;
    for (let step = 0; step < 400 && !inLineAt(heard()).some((resident) => runs(state, resident)); step++) runTicks(state, 1);
    const line = inLineAt(heard());
    const runners = line.filter((resident) => runs(state, resident));
    expect(runners.length, "control: a big child in line").toBeGreaterThan(0);
    queueEvents(state, state.nextTick - 1, [EVENT_KIND.serviceOut, outageOf(SERVICE.iceCream, 0, state.index.nodeCount, true), state.nextTick / DECISION_HZ]);
    const from = new Map(line.map((resident) => [resident, spotAt(state, resident, heard() / DECISION_HZ - 1)!]));
    runTicks(state, EVENT_LEAD_TICKS + 2);
    const stop = state.transit!.iceCream.flatMap(({ stops }) => stops).sort((a, b) => hypot2(a.x - from.get(runners[0]!)!.x, a.z - from.get(runners[0]!)!.z) - hypot2(b.x - from.get(runners[0]!)!.x, b.z - from.get(runners[0]!)!.z))[0]!;
    for (const resident of line) {
      if (!runners.includes(resident)) {
        expect(intAt(state, resident, RESIDENT_INT.driveLeaveTick), `resident ${resident} is on the way home`).toBe(NEVER_TICK);
        continue;
      }
      const [reaches, turns] = [secondOf(state, resident, RESIDENT_INT.driveLeaveTick), secondOf(state, resident, RESIDENT_INT.driveParkTick)];
      const corner = spotAt(state, resident, (reaches + turns) / 2)!;
      expect(reading.code, "stands there").toBe(ACTIVITY.idle);
      const start = from.get(resident)!;
      expect((corner.x - start.x) * stop.dirX + (corner.z - start.z) * stop.dirZ, `resident ${resident}: how far the truck's way (m)`).toBeGreaterThan(8);
      let was = spotAt(state, resident, state.nextTick / DECISION_HZ)!;
      for (let at = state.nextTick / DECISION_HZ; at < secondOf(state, resident, RESIDENT_INT.arriveTick) - 3; at += 0.125) {
        const is = spotAt(state, resident, at)!;
        expect(hypot2(is.x - was.x, is.z - was.z), `resident ${resident} at ${at} (m in an eighth of a second)`).toBeLessThan(0.45);
        was = is;
      }
      expect(heldOf(state, resident, Math.ceil(turns * DECISION_HZ) + 4), "no cone").not.toBe(HELD.cone);
    }
  });
});

describe("given the same afternoons with nobody to drive the truck", () => {
  // mutation: sed -i 's/ || !isDrivenOut(state, tick)) return;/) return;/' src/game/ai/civilians/society-ice-cream.ts
  it("when the truck would be due, then nobody comes out for it", () => {
    const { goers, stops } = cityAtJingle(5, false);
    expect(stops, "control: rounds it would have gone").toBeGreaterThan(2);
    expect(goers).toHaveLength(0);
  });
});
