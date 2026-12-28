import { describe, expect, it } from "vitest";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT } from "./civilian-constants.ts";
import { stateDigest } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { createCityState, setWork } from "./society.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { societyMap } from "./society-scenes.test-util.ts";
import { intAt, stageResident } from "./society.test-util.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { SEAT_STRIDE } from "../../world/openworld/walk-graph.ts";
import { claimSeat } from "./society-seats.ts";

const SEED = 5;
/** A game day and a half in ticks, looked at every thirty. */
const TICKS = 3600;
const SAMPLE_EVERY = 30;

/** Everything wrong with how seats and standing spots are held at this moment, and how many are held: one holder per seat or spot, only by the living (a row that never lived reads seat 0 and holds nothing: only a seat the owner table still gives a dead resident is a leak), each in the seat's place, and the owner table says the same. */
function auditSeats(state: CityState, tick: number, problems: string[]): number {
  const held = new Set<number>();
  for (let resident = 0; resident < state.capacity; resident++) {
    const seat = intAt(state, resident, RESIDENT_INT.seat);
    if (seat === NO_SEAT) continue;
    const place = intAt(state, resident, RESIDENT_INT.place);
    const slot = state.venues.seatBase[place]! + seat;
    if (intAt(state, resident, RESIDENT_INT.alive) === 0) {
      if (state.seatOwner[slot] === resident) problems.push(`dead resident ${resident} is still the owner of a seat at tick ${tick}`);
      continue;
    }
    const slots = state.venues.seatCount[place]! + state.venues.standCount[place]! + state.venues.clerkCount[place]!;
    if (seat >= slots) problems.push(`resident ${resident} holds spot ${seat} of ${societyMap.places[place]!.name}, which has ${slots} seats and standing spots`);
    if (held.has(slot)) problems.push(`two residents hold seat ${seat} of ${societyMap.places[place]!.name} at tick ${tick}`);
    if (state.seatOwner[slot] !== resident) problems.push(`the owner table names ${state.seatOwner[slot]} for resident ${resident}'s seat at tick ${tick}`);
    held.add(slot);
  }
  for (let slot = 0; slot < state.seatOwner.length; slot++) {
    if (state.seatOwner[slot] !== NO_PLACE && !held.has(slot)) problems.push(`slot ${slot} is owned by ${state.seatOwner[slot]}, whose row holds no such seat, at tick ${tick}`);
  }
  return held.size;
}

function ownersDigest(state: CityState): number {
  let hash = 2166136261;
  for (let slot = 0; slot < state.seatOwner.length; slot++) hash = Math.imul(hash ^ state.seatOwner[slot]!, 16777619);
  return hash >>> 0;
}

describe("given the neighbourhood living a game day and a half, with seats at the coffee shop, the bar and every stoop", () => {
  const state = createCityState(SEED, societyMap, 60);
  const mirror = createCityState(SEED, societyMap, 60);
  const problems: string[] = [];
  let mostHeld = 0;
  for (let tick = 0; tick < TICKS; tick++) {
    applyAnswer(mirror, computeTick(state, tick));
    if (tick % SAMPLE_EVERY === 0) mostHeld = Math.max(mostHeld, auditSeats(state, tick, problems));
  }

  it("when it is sampled all along, then no seat ever has two holders and the owner table always agrees with the rows", () => {
    expect(problems.slice(0, 3), "problems found").toEqual([]);
    expect(mostHeld, "most seats held at one sample").toBeGreaterThan(0);
  });

  it("when a city that only hears the answers has lived the same time, then it holds the same seats", () => {
    expect(ownersDigest(mirror), "digest of who owns which seat").toBe(ownersDigest(state));
    expect(stateDigest(mirror), "digest of the whole state").toBe(stateDigest(state));
  });
});

describe("given Kelly's Tap Room on the city's map, whose building has flats over the bar with a sofa each", () => {
  const map = buildOpenWorldMap(layOutLots());
  const bar = map.places.findIndex((place) => place.name === "Kelly's Tap Room");
  const { seats, counter } = map.places[bar]!;
  const top = counter![3]!;
  const heights = Array.from({ length: seats!.length / SEAT_STRIDE }, (_, seat) => seats![seat * SEAT_STRIDE + 3]!);

  it("when forty customers take seats one after another, then every seat in the bar's own room is taken, none in a flat over it, and the rest find none", () => {
    const state = createCityState(SEED, map, 60);
    const taken = Array.from({ length: 40 }, (_, resident) => (claimSeat(state, resident, bar, false) ? intAt(state, resident, RESIDENT_INT.seat) : NO_SEAT));
    const room = heights.filter((height) => height <= top).length;
    expect(heights.length - room, "control: seats in the flats over the bar").toBeGreaterThan(0);
    expect(taken.filter((seat) => seat !== NO_SEAT).length, "customers seated").toBe(room);
    for (const seat of taken) if (seat !== NO_SEAT) expect(heights[seat], `height of seat ${seat} against the counter's top ${top}`).toBeLessThanOrEqual(top);
  });

  it("when the bar hires a customer who sits on her stool, as the jobs go round at midnight, then she sits on where she was until she leaves (she was drawn at no place at all: she vanished, whoever passed her vanished too, and a look at her broke the ragdolls' world)", () => {
    const TICK = 1200;
    const STAY_TICKS = 400;
    const GUEST = 7;
    const state = createCityState(SEED, map, 60);
    stageResident(state, GUEST, { place: bar, home: 0, tick: TICK, dwell: STAY_TICKS / 2, nextDecision: TICK + STAY_TICKS / 2, purpose: PURPOSE.drink });
    expect(claimSeat(state, GUEST, bar, false), "control: she has a stool").toBe(true);
    const reading = new ActivityReading();
    const spot = (): string => {
      readActivity(state, GUEST, TICK / DECISION_HZ, reading);
      return `${reading.x}, ${reading.z}, turned ${reading.yaw}, doing ${reading.code}`;
    };
    const guest = spot();
    expect(reading.code, "control: she sits").toBe(ACTIVITY.sit);
    setWork(state, GUEST, bar, 0);
    expect(spot(), "where she is and what she does, once hired").toBe(guest);
  });
});
