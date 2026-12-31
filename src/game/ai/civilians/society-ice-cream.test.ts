import { beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { HELD } from "../../world/openworld/held-items.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { buildCityTransit, TruckClock } from "./city-transit.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { ADULT_AGE, ALONE_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import { CROSS_DART_MOST, DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, MAX_PATH_NODES, MAX_WAITS, NEVER_TICK, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { queueEvents } from "./civilian-events.ts";
import { heldOf } from "./civilian-held.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import { runTicks } from "./civilian-run.test-util.ts";
import { openWorldSignals } from "./civilian-signals.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { readIceCream } from "./ice-cream.ts";
import { goesForIceCream } from "./ice-cream-line.ts";
import { SERVICE } from "./litter-table.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { isCrossingBetween } from "./society-crossing.ts";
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
function cityAtJingle(seed: number | CityState, drives = true, isMeant: (state: CityState, goers: readonly number[]) => boolean = (state, goers) => goers.length >= 4 && goers.some((resident) => isSmall(state, resident))): { state: CityState; goers: number[]; stops: number } {
  const state = typeof seed === "number" ? createCityState(seed, map, 150) : seed;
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

  it("when school is out and the truck stands by its door, then a small pupil goes there by the hand of whoever fetches her, older ones by themselves, and each comes home from there", () => {
    const hasBoth = (at: CityState, all: readonly number[]): boolean => all.some((resident) => isSmall(at, resident) && comesFromSchool(at, resident)) && all.some((resident) => !isSmall(at, resident) && comesFromSchool(at, resident) && intAt(at, resident, RESIDENT_INT.charge) === NO_PLACE);
    // Not every city has both in its first days.
    let seed = 5;
    let found = cityAtJingle(seed, true, hasBoth);
    while (found.goers.length === 0 && seed < 9) found = cityAtJingle(++seed, true, hasBoth);
    const { state, goers } = found;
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

  it("when the host has it rain while they wait, then all who have not been served go home; whatever the day's own weather, nobody is sent home with the truck still to come", () => {
    const { state, goers } = cityAtJingle(5);
    const last = Math.max(...goers.map((resident) => intAt(state, resident, RESIDENT_INT.driveLeaveTick)));
    const turns = new Map(goers.map((resident) => [resident, intAt(state, resident, RESIDENT_INT.driveParkTick)]));
    while (state.nextTick < last) runTicks(state, 1);
    const waiting = goers.filter((resident) => goesForIceCream(state, resident) && intAt(state, resident, RESIDENT_INT.driveParkTick) > state.nextTick + 4);
    expect(waiting.length, "control: some still wait").toBeGreaterThan(0);
    for (const resident of goers) {
      // Home with hers already, she may be off on another walk.
      if (!goesForIceCream(state, resident)) expect(turns.get(resident), `resident ${resident} was served before she went on (tick)`).toBeLessThan(state.nextTick);
      else expect(intAt(state, resident, RESIDENT_INT.driveParkTick) - intAt(state, resident, RESIDENT_INT.driveLeaveTick), `resident ${resident} has a turn (ticks)`).toBeGreaterThanOrEqual(8 * DECISION_HZ);
    }
    state.weather = WEATHER_CHOICES.indexOf("rain");
    runTicks(state, 4);
    for (const resident of waiting) expect(goesForIceCream(state, resident), `resident ${resident} still waits`).toBe(false);
  });

  it("when the truck comes to grief while they wait, then whoever stands in line or is on the way goes home without one, from where she is", () => {
    const { state, goers } = cityAtJingle(5);
    // Read once: whoever is home again has no turn any more.
    const lastComes = Math.max(...goers.map((resident) => intAt(state, resident, RESIDENT_INT.driveLeaveTick)));
    while (state.nextTick < lastComes - 20) runTicks(state, 1);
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

  it("when the truck comes to grief before some have left home, then those stay at home, and whoever is on the way is seen on it", () => {
    /** Of `goers`, those still at home when the brain hears of it, and those on the way. */
    const homeAndGone = (city: CityState, goers: readonly number[]): [number[], number[]] => {
      const nodeAt = (resident: number, step: number): number => city.pathNodes[resident * MAX_PATH_NODES + step]!;
      const isAtHome = (resident: number): boolean => nodeAt(resident, 0) === nodeAt(resident, intAt(city, resident, RESIDENT_INT.pathCount) - 1);
      const isLate = (resident: number): boolean => intAt(city, resident, RESIDENT_INT.departTick) > city.nextTick + EVENT_LEAD_TICKS;
      return [goers.filter((resident) => isLate(resident) && isAtHome(resident)), goers.filter((resident) => !isLate(resident))];
    };
    const { state, goers } = cityAtJingle(5, true, (city, all) => homeAndGone(city, all).every((some) => some.length > 0));
    const [late, gone] = homeAndGone(state, goers);
    expect(Math.min(late.length, gone.length), "control: some at home, some on the way").toBeGreaterThan(0);
    queueEvents(state, state.nextTick - 1, [EVENT_KIND.serviceOut, SERVICE.iceCream, state.nextTick / DECISION_HZ]);
    const until = Math.max(...late.map((resident) => intAt(state, resident, RESIDENT_INT.departTick))) + 10 * DECISION_HZ;
    runTicks(state, EVENT_LEAD_TICKS + 1);
    const decides = new Map(late.map((resident) => [resident, intAt(state, resident, RESIDENT_INT.nextDecisionTick)]));
    const seen = new Set<number>();
    for (; state.nextTick < until; runTicks(state, 1)) {
      for (const resident of late) if (state.nextTick < decides.get(resident)!) {
        expect(legPose(state, resident, state.nextTick / DECISION_HZ, walking), `resident ${resident} is out at tick ${state.nextTick}`).toBe(false);
        expect(intAt(state, resident, RESIDENT_INT.place), "at home").toBe(intAt(state, resident, RESIDENT_INT.home));
      }
      for (const resident of gone) if (legPose(state, resident, state.nextTick / DECISION_HZ, walking)) seen.add(resident);
    }
    expect(seen.size, "on the way").toBe(gone.length);
  });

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

/** The road crossings on `resident`'s way: the steps of her path they begin at. */
function crossingsOf(state: CityState, resident: number): number[] {
  const first = resident * MAX_PATH_NODES;
  return Array.from({ length: intAt(state, resident, RESIDENT_INT.pathCount) - 1 }, (_, step) => step).filter((step) => isCrossingBetween(state, state.pathNodes[first + step]!, state.pathNodes[first + step + 1]!));
}

/** The first moment `resident` is `share` of the way over the crossing at step `step` of her path. */
function secondOver(state: CityState, resident: number, step: number, share: number): number {
  const [from, to] = [0, 1].map((next) => state.pathNodes[resident * MAX_PATH_NODES + step + next]!);
  for (let at = secondOf(state, resident, RESIDENT_INT.departTick); at < secondOf(state, resident, RESIDENT_INT.arriveTick); at += 0.0625) if (legPose(state, resident, at, walking) && walking.from === from && walking.to === to && walking.along >= share) return at;
  throw new Error(`resident ${resident} never crosses at step ${step}`);
}

describe("given a city with its traffic lights", () => {
  const signals = openWorldSignals();
  const { state, goers } = cityAtJingle(createCityState(11, map, 150, signals), true, (at, all) => all.some((resident) => isSmall(at, resident) && crossingsOf(at, resident).length > 0) && all.length >= 3);
  const leaderOf = (resident: number): number => (isSmall(state, resident) && goers.includes(intAt(state, resident, RESIDENT_INT.guardian)) ? intAt(state, resident, RESIDENT_INT.guardian) : resident);
  /** The steps at which `resident`, or who leads her, goes against the light if she has to: a draw a crossing, as on every walk. */
  const dares = (resident: number): number[] => {
    const walker = leaderOf(resident);
    const recklessness = (traitOf(state, walker, TRAIT.thrill) + 1 - traitOf(state, walker, TRAIT.discipline)) / 2;
    const draw = residentDraws(state.seed, walker, STREAM.cross, intAt(state, walker, RESIDENT_INT.decisionCount) - 1);
    return crossingsOf(state, resident).filter(() => draw() < CROSS_DART_MOST * recklessness ** 4);
  };

  it("when they go for an ice cream and home again, small ones by the hand, then each road is crossed while its cars have red, but for the few who always dare it, and whoever is led waits and goes with who leads her", () => {
    const crossed = { there: 0, back: 0 };
    let asked = 0;
    for (const resident of goers) {
      const daring = dares(resident);
      for (const step of crossingsOf(state, resident).filter((one) => !daring.includes(one)).slice(0, MAX_WAITS)) {
        const at = secondOver(state, resident, step, 0.001);
        const { nodeX, nodeZ } = map.graph;
        const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
        const [from, to] = [walking.from, walking.to];
        const begins = at - (walking.along * hypot2(nodeX[to]! - nodeX[from]!, nodeZ[to]! - nodeZ[from]!)) / pace;
        const isBack = step >= intAt(state, resident, RESIDENT_INT.driveLast);
        expect(signals.waitSeconds(nodeX[from]!, nodeZ[from]!, nodeX[to]!, nodeZ[to]!, begins + 0.01, hypot2(nodeX[to]! - nodeX[from]!, nodeZ[to]! - nodeZ[from]!) / pace - 0.02), `resident ${resident}, step ${step}${isBack ? " on the way home" : ""}: steps off at ${begins}, the light says wait (s)`).toBe(0);
        crossed[isBack ? "back" : "there"]++;
      }
      asked += intAt(state, resident, RESIDENT_INT.waitCount);
      const guardian = leaderOf(resident);
      if (guardian === resident) continue;
      const spots = [resident, guardian].map((one) => crossingsOf(state, one).map((step) => secondOver(state, one, step, 0.5)).join());
      expect(spots[0], `child ${resident} crosses with ${guardian}`).toBe(spots[1]);
    }
    expect(asked, "control: waits at a light").toBeGreaterThan(0);
    expect(Math.min(crossed.there, crossed.back), `control: roads crossed there ${crossed.there}, back ${crossed.back}`).toBeGreaterThan(0);
  });

  it("when a car crashes beside somebody on a road on such a way, there or home, then she runs clear to a kerb and still has her turn, or is home, when she would have", () => {
    const base = (resident: number, field: number): number => resident * RESIDENT_INT_STRIDE + field;
    const halves = new Set<boolean>();
    for (const resident of goers) {
      for (const step of crossingsOf(state, resident)) {
        const isBack = step >= intAt(state, resident, RESIDENT_INT.driveLast);
        const heard = Math.ceil(secondOver(state, resident, step, 0.3) * DECISION_HZ);
        legPose(state, resident, heard / DECISION_HZ, walking);
        for (const [field, value] of [[RESIDENT_INT.alarmTick, heard], [RESIDENT_INT.alarmDelay, 0], [RESIDENT_INT.alarmX, Math.round(walking.x * 100)], [RESIDENT_INT.alarmZ, Math.round(walking.z * 100)]] as const) state.ints[base(resident, field)] = value;
        try {
          const ends = secondOf(state, resident, isBack ? RESIDENT_INT.arriveTick : RESIDENT_INT.driveLeaveTick);
          let evades = 0;
          let was = { x: walking.x, z: walking.z };
          for (let at = heard / DECISION_HZ + 0.125; at < ends; at += 0.125) {
            expect(legPose(state, resident, at, walking), "on her way").toBe(true);
            if (walking.evading) evades++;
            expect(hypot2(walking.x - was.x, walking.z - was.z), `resident ${resident}, step ${step}, at ${at} (m in an eighth of a second)`).toBeLessThan(1);
            was = { x: walking.x, z: walking.z };
          }
          expect(evades, `resident ${resident}, step ${step}: runs clear`).toBeGreaterThan(0);
          const end = state.pathNodes[resident * MAX_PATH_NODES + (isBack ? intAt(state, resident, RESIDENT_INT.pathCount) - 1 : intAt(state, resident, RESIDENT_INT.driveFirst))]!;
          expect(hypot2(was.x - map.graph.nodeX[end]!, was.z - map.graph.nodeZ[end]!), "there as her turn comes, or home (m off)").toBeLessThan(2);
          halves.add(isBack);
        } finally {
          state.ints[base(resident, RESIDENT_INT.alarmTick)] = NEVER_TICK;
        }
      }
    }
    expect(halves.size, "control: on the way there and on the way home").toBe(2);
  });
});

describe("given the same afternoons with nobody to drive the truck", () => {
  it("when the truck would be due, then nobody comes out for it", () => {
    const { goers, stops } = cityAtJingle(5, false);
    expect(stops, "control: rounds it would have gone").toBeGreaterThan(2);
    expect(goers).toHaveLength(0);
  });
});
