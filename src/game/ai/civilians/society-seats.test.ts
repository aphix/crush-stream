import { describe, expect, it } from "vitest";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { takeSeat } from "./civilian-plan.ts";
import { stateDigest, tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { createCityState, setWork } from "./society.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { societyMap } from "./society-scenes.test-util.ts";
import { intAt, stageResident } from "./society.test-util.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { SEAT_STRIDE, TABLE, TABLE_STRIDE } from "../../world/openworld/walk-graph.ts";
import { pickPlace } from "./society-outings.ts";
import { claimFloor, claimSeat, isOneTable, isTogether, releaseSeat } from "./society-seats.ts";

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

describe("given the bars of the city's map and people who come into them", () => {
  const map = buildOpenWorldMap(layOutLots());
  const place = (name: string): number => map.places.findIndex((entry) => entry.name === name);
  const THE_PIT = place("The Pit");
  const KELLYS = place("Kelly's Tap Room");
  const TICK = 1200;
  const STAY_TICKS = 400;
  const [A, B, C, D, STRANGER] = [31, 32, 33, 34, 40] as const;

  /** `resident` comes to `bar` with whoever `lead` leads (`NO_PLACE`: on her own) and looks for a seat: the one she takes. */
  function comesIn(state: CityState, resident: number, bar: number, lead: number, work: number = NO_PLACE): number {
    const purpose = lead === NO_PLACE ? PURPOSE.drink : PURPOSE.nightOut;
    stageResident(state, resident, { place: bar, home: 0, work, tick: TICK, nextDecision: TICK + STAY_TICKS, purpose });
    setOut(state, resident, bar, lead);
    takeSeat(state, resident, bar, purpose);
    return intAt(state, resident, RESIDENT_INT.seat);
  }
  /** `resident` is one of those `lead` leads, who are off to `bar`. */
  function setOut(state: CityState, resident: number, bar: number, lead: number): void {
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.groupLead] = lead;
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.groupPlace] = lead === NO_PLACE ? NO_PLACE : bar;
  }
  const city = (): CityState => createCityState(SEED, map, 60);

  it("when three come into The Pit together, then they sit down in one booth, or side by side at the bar when there is a stranger in either booth", () => {
    for (let strangers = 0; strangers < 3; strangers++) {
      const state = city();
      for (let one = 0; one < strangers; one++) comesIn(state, STRANGER + one, THE_PIT, NO_PLACE);
      for (const friend of [A, B, C]) setOut(state, friend, THE_PIT, A);
      const seats = [A, B, C].map((friend) => comesIn(state, friend, THE_PIT, A));
      expect(seats, `${strangers} there before them: seats`).not.toContain(NO_SEAT);
      // At the bar the one in the middle has the other two beside her.
      const pairs: [number, number][] = strangers < 2 ? [[A, B], [A, C], [B, C]] : [[A, B], [A, C]];
      for (const [one, other] of pairs) expect(isTogether(state, THE_PIT, one, other), `${strangers} there before them: ${one} and ${other} at one table`).toBe(true);
    }
  });

  it("when three friends come off the dance floor of The Pit one after the other, then they sit down in one booth, though the others still dance", () => {
    const state = city();
    for (const friend of [A, B, C]) {
      stageResident(state, friend, { place: THE_PIT, home: 0, tick: TICK, nextDecision: TICK + STAY_TICKS, purpose: PURPOSE.nightOut });
      setOut(state, friend, THE_PIT, A);
      expect(claimFloor(state, friend, THE_PIT), "control: she dances").toBe(true);
    }
    const seats = [A, B, C].map((friend) => {
      releaseSeat(state, friend);
      return comesIn(state, friend, THE_PIT, A);
    });
    for (const [one, other] of [[0, 1], [0, 2], [1, 2]] as const) expect(isOneTable(state, THE_PIT, seats[one]!, seats[other]!), `seats ${seats.join(", ")}: ${one} and ${other} at one table`).toBe(true);
  });

  it("when three look for a bar and the one they would go to has only standing room, then they go to another with a table for them; with no table anywhere they stand in the first", () => {
    const state = city();
    const tick = tickOfHour(state, 0, 20);
    const choice = (): number => pickPlace(state, A, 0, 3, tick, false, () => 0.5);
    const fill = (bar: number): void => {
      state.seatOwner.fill(STRANGER, state.venues.seatBase[bar]!, state.venues.seatBase[bar]! + state.venues.seatCount[bar]!);
    };
    const first = choice();
    expect(first, "control: a bar is open").not.toBe(NO_PLACE);
    fill(first);
    const other = choice();
    expect([NO_PLACE, first], "where they go when the first is full").not.toContain(other);
    for (const venue of state.venues.byVenue) for (const bar of venue) fill(bar);
    expect(choice(), "where they go when all are full").toBe(first);
  });

  it("when two sit down while a friend of theirs is still to come and strangers look for seats, then she finds the seat they kept for her", () => {
    const state = city();
    for (const friend of [A, B, C]) setOut(state, friend, KELLYS, A);
    for (const friend of [A, B]) comesIn(state, friend, KELLYS, A);
    for (let one = 0; one < 6; one++) comesIn(state, STRANGER + one, KELLYS, NO_PLACE);
    comesIn(state, C, KELLYS, A);
    expect(isTogether(state, KELLYS, A, C) || isTogether(state, KELLYS, B, C), "the last to come sits with them").toBe(true);
  });

  it("when two friends sit at a table for four and the bar fills up, then their free seats go last of all, but as any others when the friend they waited for has died", () => {
    const { seats, counter } = map.places[KELLYS]!;
    for (const alive of [1, 0]) {
      const state = city();
      for (const friend of [A, B, C]) setOut(state, friend, KELLYS, A);
      state.ints[C * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 1;
      state.ints[C * RESIDENT_INT_STRIDE + RESIDENT_INT.place] = 0;
      for (const friend of [A, B]) comesIn(state, friend, KELLYS, A);
      state.ints[C * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = alive;
      const theirs = intAt(state, A, RESIDENT_INT.seat);
      const free = Array.from({ length: state.venues.seatCount[KELLYS]! }, (_, seat) => seat).filter((seat) => seats![seat * SEAT_STRIDE + 3]! <= counter![3]! && state.seatOwner[state.venues.seatBase[KELLYS]! + seat] === NO_PLACE);
      const atTheirs = free.filter((seat) => isOneTable(state, KELLYS, theirs, seat));
      expect(atTheirs.length, "control: free seats at their table").toBeGreaterThan(0);
      const taken = free.slice(atTheirs.length).map((_, one) => comesIn(state, one, KELLYS, NO_PLACE));
      expect(taken, "control: each has a seat").not.toContain(NO_SEAT);
      expect(taken.some((seat) => atTheirs.includes(seat)), alive === 1 ? "at the table kept for her" : "at the table of the two").toBe(alive === 0);
    }
  });

  it("when people come in one by one, then no two of them share a table while there is a seat elsewhere", () => {
    const state = city();
    const first = comesIn(state, STRANGER, KELLYS, NO_PLACE);
    for (let one = 1; one < 8; one++) {
      const seat = comesIn(state, STRANGER + one, KELLYS, NO_PLACE);
      expect(map.places[KELLYS]!.tables![seat * TABLE_STRIDE + TABLE.id] !== 0 && isOneTable(state, KELLYS, first, seat), `the ${one + 1}th at the first one's table`).toBe(false);
    }
  });

  it("when somebody is out with friends in the bar where she works, then she sits down with them; alone she is behind the counter", () => {
    const state = city();
    for (const friend of [A, B]) setOut(state, friend, KELLYS, A);
    comesIn(state, A, KELLYS, A);
    comesIn(state, B, KELLYS, A, KELLYS);
    expect(isTogether(state, KELLYS, A, B), "with her friend").toBe(true);
    comesIn(state, D, KELLYS, NO_PLACE, KELLYS);
    expect(intAt(state, D, RESIDENT_INT.seat), "at work").toBeGreaterThanOrEqual(state.venues.seatCount[KELLYS]! + state.venues.standCount[KELLYS]!);
  });
});
