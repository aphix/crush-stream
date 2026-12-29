import { beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { buildCityTransit, type CityTransit } from "./city-transit.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, MAX_PATH_NODES, RESIDENT_INT, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { queueEvents } from "./civilian-events.ts";
import { legPose, LegPose } from "./civilian-leg.ts";
import { openWorldSignals } from "./civilian-signals.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { SERVICE, SERVICE_COUNT } from "./litter-table.ts";
import { createCityState } from "./society.ts";
import { ActivityReading } from "./society-activity.ts";
import { goesByBus, readBusStop } from "./society-bus.ts";
import { intAt } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
const PEOPLE = 300;
const SEED = 7;
const DAYS = 4;

/** One ride as the brain has it: who, when she gets on and off (ticks), at which stops, and the place she set out for. */
type Ride = { resident: number; leaves: number; parks: number; board: number; off: number; place: number; arrives: number };

function newCity(): CityState {
  return createCityState(SEED, map, PEOPLE, openWorldSignals(), buildCityTransit(map, PEOPLE));
}

function stopOf(state: CityState, resident: number, field: number): number {
  const node = state.pathNodes[resident * MAX_PATH_NODES + intAt(state, resident, field)]!;
  return state.transit!.stops.findIndex((stop) => stop.node === node);
}

/** Those who get on a bus at `tick`. */
function boarding(state: CityState, tick: number): Ride[] {
  const rides: Ride[] = [];
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.driveLeaveTick) !== tick || !goesByBus(state, resident)) continue;
    rides.push({
      resident,
      leaves: tick,
      parks: intAt(state, resident, RESIDENT_INT.driveParkTick),
      board: stopOf(state, resident, RESIDENT_INT.driveFirst),
      off: stopOf(state, resident, RESIDENT_INT.driveLast),
      place: intAt(state, resident, RESIDENT_INT.place),
      arrives: intAt(state, resident, RESIDENT_INT.arriveTick),
    });
  }
  return rides;
}

function runUntil(state: CityState, end: number, each: (tick: number) => boolean | void): void {
  while (state.nextTick < end) {
    const tick = state.nextTick;
    computeTick(state, tick);
    if (each(tick) === true) return;
  }
}

/** How far (s) crowd second `seconds` is from the bus's own times `at` the stops. */
function offTimetable({ bus }: CityTransit, at: Float64Array, stop: number, seconds: number): number {
  const since = (((seconds - bus.phase - at[stop]!) % bus.seconds) + bus.seconds) % bus.seconds;
  return Math.min(since, bus.seconds - since);
}

describe("given three hundred people and the bus for four days", () => {
  const rides: Ride[] = [];
  const landed = new Map<Ride, number>();
  /** How far (m) from the bus's middle at her stop each rider is drawn as she gets off. */
  const gotOff = new Map<Ride, number>();
  const reading = new ActivityReading();
  let transit: CityTransit;

  beforeAll(() => {
    const state = newCity();
    transit = state.transit!;
    runUntil(state, DAYS * TICKS_PER_GAME_DAY, (tick) => {
      rides.push(...boarding(state, tick));
      for (const ride of rides) {
        if (ride.parks !== tick || intAt(state, ride.resident, RESIDENT_INT.driveParkTick) !== tick) continue;
        expect(readBusStop(state, ride.resident, tick / DECISION_HZ, ride.leaves / DECISION_HZ, tick / DECISION_HZ, reading), `resident ${ride.resident} is seen getting off`).toBe(true);
        gotOff.set(ride, hypot2(reading.x - transit.stops[ride.off]!.x, reading.z - transit.stops[ride.off]!.z));
      }
      // One who finds it shut sets out again from there on the same tick.
      for (const ride of rides) if (ride.arrives === tick) landed.set(ride, intAt(state, ride.resident, intAt(state, ride.resident, RESIDENT_INT.arriveTick) > tick ? RESIDENT_INT.fromPlace : RESIDENT_INT.place));
    });
  });

  // mutation: sed -i 's/^const BUS_LEAST_METRES = 180;/const BUS_LEAST_METRES = 18000;/' src/game/ai/civilians/society-bus.ts
  it("when their trips are read, then some every day go by bus, each on and off at two of its stops", () => {
    expect(rides.length, "rides").toBeGreaterThanOrEqual(3 * DAYS);
    for (const { resident, board, off } of rides) expect(board >= 0 && off >= 0 && board !== off, `resident ${resident}: on at ${board}, off at ${off}`).toBe(true);
  });

  // mutation: sed -i 's/^  return first + Math.ceil((seconds - first) \/ bus.seconds) \* bus.seconds;/  return Math.ceil(seconds);/' src/game/ai/civilians/society-bus.ts
  it("when each ride is held against the timetable, then she gets on as the bus is to leave her stop and off as it is due at the other", () => {
    for (const { leaves, parks, board, off } of rides) {
      expect(offTimetable(transit, transit.bus.leaves, board, leaves / DECISION_HZ), `on at stop ${board}, tick ${leaves}`).toBe(0);
      expect(offTimetable(transit, transit.bus.due, off, parks / DECISION_HZ), `off at stop ${off}, tick ${parks}`).toBe(0);
    }
  });

  // mutation: sed -i 's/(boards ? RESIDENT_INT.driveFirst : RESIDENT_INT.driveLast)/RESIDENT_INT.driveFirst/' src/game/ai/civilians/society-bus.ts
  it("when each rider gets off, then she is drawn at the bus's door at the stop near the place she set out for, and her walk ends there", () => {
    expect(gotOff.size, "riders seen getting off").toBeGreaterThan(0);
    for (const [{ resident, off }, metres] of gotOff) expect(metres, `resident ${resident}: metres from the bus at stop ${off}`).toBeLessThan(4);
    expect(landed.size, "rides seen to their end").toBeGreaterThan(0);
    for (const [{ resident, place, off }, at] of landed) {
      expect(at, `resident ${resident}'s place`).toBe(place);
      const metres = transit.stops.map((stop) => Math.abs(map.places[place]!.x - stop.x) + Math.abs(map.places[place]!.z - stop.z));
      expect(metres[off]!, `metres from stop ${off} to her door`).toBeLessThanOrEqual(190);
      expect(metres.filter((other) => other < metres[off]! - 150).length, `stops much nearer her door than stop ${off}`).toBeLessThanOrEqual(1);
    }
  });
});

/** A city at the tick somebody is on board (`waiting`: at the stop) and her ride. */
function cityWithRider(waiting: boolean): { state: CityState; ride: Ride } {
  const state = newCity();
  let found: Ride | null = null;
  runUntil(state, DAYS * TICKS_PER_GAME_DAY, (tick) => {
    // She is told of it the event's lead after it: still on board, or still waiting, then.
    const [ride] = boarding(state, waiting ? tick + 2 * EVENT_LEAD_TICKS : tick);
    if (ride === undefined || ride.parks - ride.leaves < 4 * EVENT_LEAD_TICKS) return false;
    found = ride;
    return true;
  });
  if (found === null) throw new Error("nobody rode in four days");
  return { state, ride: found };
}

/** The bus comes to grief now at the stop she got on at, and the brain has heard of it. */
function wreckBus(state: CityState, { board }: Ride): void {
  const now = state.nextTick;
  queueEvents(state, now, [EVENT_KIND.serviceOut, state.transit!.stops[board]!.node * SERVICE_COUNT + SERVICE.bus, now / DECISION_HZ]);
  runUntil(state, now + EVENT_LEAD_TICKS + 2, () => {});
}

/** The ticks until she is where she was going, -1 when she is not within a quarter of a day. */
function ticksToGetThere(state: CityState, { resident, place }: Ride): number {
  const now = state.nextTick;
  let there = -1;
  runUntil(state, now + TICKS_PER_GAME_DAY / 4, (tick) => {
    if (intAt(state, resident, RESIDENT_INT.place) !== place || tick < intAt(state, resident, RESIDENT_INT.arriveTick) || goesByBus(state, resident)) return false;
    there = tick - now;
    return true;
  });
  return there;
}

describe("given somebody who counts on a bus that is wrecked", () => {
  // mutation: sed -i 's/^    if (state.ints\[base + RESIDENT_INT.driveParkTick\]! > tick \&\& /    if (false \&\& /' src/game/ai/civilians/society-outage.ts
  it("when she is on board, then she walks on from where it stands and gets there", () => {
    const { state, ride } = cityWithRider(false);
    wreckBus(state, ride);
    const pose = new LegPose();
    expect(legPose(state, ride.resident, state.nextTick / DECISION_HZ, pose), "she is on her feet").toBe(true);
    const { x, z } = state.transit!.stops[ride.board]!;
    expect(hypot2(pose.x - x, pose.z - z), "metres from the wreck").toBeLessThan(10);
    expect(ticksToGetThere(state, ride), "ticks to the place she set out for").toBeGreaterThan(0);
    expect(intAt(state, ride.resident, RESIDENT_INT.driveFirst), "her ride").toBe(-1);
  });

  // mutation: sed -i 's/^  if (tick < ints\[base + RESIDENT_INT.driveLeaveTick\]!) {/  if (false) {/' src/game/ai/civilians/society-outage.ts
  it("when she waits at the stop, then she walks the way she had, from the stop on, and gets there", () => {
    const { state, ride } = cityWithRider(true);
    const setOut = intAt(state, ride.resident, RESIDENT_INT.departTick);
    const nodes = intAt(state, ride.resident, RESIDENT_INT.pathCount);
    wreckBus(state, ride);
    expect(ticksToGetThere(state, ride)).toBeGreaterThan(0);
    expect(intAt(state, ride.resident, RESIDENT_INT.departTick), "her walk, begun again so she is at the stop now").toBeGreaterThanOrEqual(setOut);
    expect(intAt(state, ride.resident, RESIDENT_INT.pathCount), "the same way").toBe(nodes);
  });

  // mutation: sed -i 's/^  if (seconds \* DECISION_HZ < city.litter.ints\[SERVICE.bus\]!) return false;//' src/game/ai/civilians/city-transit.ts
  it("when it is out, for three game hours or longer, then nobody gets on one until it is back, and people ride again after", () => {
    const { state, ride } = cityWithRider(false);
    const wrecked = state.nextTick;
    wreckBus(state, ride);
    expect((state.litter.ints[SERVICE.bus]! - wrecked) / DECISION_HZ / 60, "game hours out").toBeCloseTo(3, 1);
    // Three hours may pass with nobody riding anyway: out for two days, in which somebody would.
    const until = wrecked + 2 * TICKS_PER_GAME_DAY;
    state.litter.ints[SERVICE.bus] = until;
    // Whoever had planned on it for once it was mended counted on the three hours.
    const planned = new Set(Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => goesByBus(state, resident)));
    let during = 0;
    let after = 0;
    runUntil(state, until + 2 * TICKS_PER_GAME_DAY, (tick) => {
      if (tick < until) during += boarding(state, tick).filter((ride) => !planned.delete(ride.resident)).length;
      else after += boarding(state, tick).length;
    });
    expect([during, after > 0], "rides while it was out, and any after").toEqual([0, true]);
  });
});
