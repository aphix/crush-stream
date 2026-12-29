import { PLACE_KIND, type OpenWorldMap, type Place } from "../../world/openworld/walk-graph.ts";
import { WEATHER_CHOICES } from "../../world/openworld/weather.ts";
import { counterStandSpots } from "../../world/openworld/interior-aisle.ts";
import { birthDayFor } from "./civilian-ages.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { giveBody } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import {
  EVENT_LEAD_TICKS,
  FLAG,
  HOURS_PER_GAME_DAY,
  NEED_COUNT,
  NEVER_TICK,
  NO_BEARING,
  NO_INDEX,
  NO_CELL,
  NO_PLACE,
  NO_SEAT,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  SPECIES_SPEED,
  TICKS_PER_GAME_DAY,
} from "./civilian-constants.ts";
import { buildFixtureMap, type PlaceSpec } from "./civilian-graph.test-util.ts";
import { decideResident } from "./civilian-plan.ts";
import type { CityState } from "./civilian-state.ts";
import { traitOf } from "./civilian-traits.ts";
import { walkMetres } from "./society-cars.ts";
import { isFighter } from "./society-reactions.ts";
import { releaseSeat } from "./society-seats.ts";

export const COFFEE_SHOP = "Perk Up Coffee";
export const SUPERMARKET = "Moore Market";
export const PIZZA = "Moore Street Pizza";
const COUNTER_TOP = 1;
const SEAT_TOP = 0.45;
const STOOP_TOP = 0.54;

/** A row of `count` seats beside a door: x, z, yaw, height each. */
function seatsBeside(place: Place, count: number, height: number): number[] {
  return Array.from({ length: count }, (_, seat) => [place.doorX + 1 + seat, place.doorZ + 1, 0, height]).flat();
}

/** A fixture counter runs this far (m) either side of its serving point: room for the five buying lanes. */
const COUNTER_HALF = 2;

/** Where a customer stands, then where a clerk stands, one metre in from the door (the clerk clear of the customers' second standing row, 1.6 m back from theirs), and the standing spots by them in an empty room. */
function counterBeside(place: Place): Pick<Place, "counter" | "standSpots"> {
  const x = place.doorX + 1;
  const customer = { x, z: place.doorZ - 1, outX: 0, outZ: -1, alongMin: -COUNTER_HALF, alongMax: COUNTER_HALF };
  const clerk = { x, z: place.doorZ - 3.4, outX: 0, outZ: 1, alongMin: -COUNTER_HALF, alongMax: COUNTER_HALF };
  return { counter: Float32Array.from([customer.x, customer.z, 0, COUNTER_TOP, clerk.x, clerk.z, Math.PI, COUNTER_TOP]), standSpots: counterStandSpots(customer, clerk) };
}

/**
 * The fixture neighbourhood with the venues the table sends people to: a coffee shop (three seats, a counter) beside the pizza place, a supermarket and the bodega (counters), the bar with two seats and a counter, and two stoop seats at the head of every home's seats.
 */
export function buildSocietyMap(extraSpecs: readonly PlaceSpec[] = []): OpenWorldMap {
  const base = buildFixtureMap(2, [
    { name: COFFEE_SHOP, kind: PLACE_KIND.food, block: "B1", sector: "Food" },
    { name: SUPERMARKET, kind: PLACE_KIND.shop, block: "B3", sector: "Commercial" },
    ...extraSpecs,
  ]);
  const places = base.places.map((place): Place => {
    if (place.name === COFFEE_SHOP) return { ...place, interior: "coffee", seats: Float32Array.from(seatsBeside(place, 3, SEAT_TOP)), ...counterBeside(place) };
    if (place.name === PLACE_NAMES.bar) return { ...place, interior: "bar", seats: Float32Array.from(seatsBeside(place, 2, SEAT_TOP)), ...counterBeside(place) };
    if (place.name === SUPERMARKET) return { ...place, style: "supermarket", ...counterBeside(place) };
    if (place.name === PLACE_NAMES.bodega) return { ...place, interior: "store", ...counterBeside(place) };
    if (place.kind === PLACE_KIND.home && place.doorNode >= 0) return { ...place, seats: Float32Array.from(seatsBeside(place, 2, STOOP_TOP)), stoopSeats: 2 };
    return place;
  });
  return { ...base, places };
}

export function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

export function placeIn(map: OpenWorldMap, name: string): number {
  const place = map.places.findIndex((candidate) => candidate.name === name);
  if (place === -1) throw new Error(`no place called ${name}`);
  return place;
}

/** `state` with its sky held clear, for rows about anything but the weather. */
export function heldClear(state: CityState): CityState {
  state.weather = WEATHER_CHOICES.indexOf("clear");
  return state;
}

/** Needs that press nothing: a decision with only these stays put. */
export const CALM = 0.1;

export function needsWith(levels: Readonly<Record<number, number>>): number[] {
  return Array.from({ length: NEED_COUNT }, (_, need) => levels[need] ?? CALM);
}

/** How a resident is set down for a scene: dwelling at `place` for `dwell` ticks as a decision comes due at `tick`. */
export type Stage = {
  place: number;
  tick: number;
  dwell?: number;
  nextDecision?: number;
  age?: number;
  home?: number;
  work?: number;
  shiftStart?: number;
  flags?: number;
  needs?: readonly number[];
  risePerHour?: readonly number[];
  moodEvent?: number;
  purpose?: number;
  carPlace?: number;
  joblessDays?: number;
};

/** Writes a living, free resident's whole row for a scene (no leg, no seat, no crime, no fight, needs that stay put unless told otherwise). */
export function stageResident(state: CityState, resident: number, stage: Stage): void {
  releaseSeat(state, resident);
  const base = resident * RESIDENT_INT_STRIDE;
  const floatBase = resident * RESIDENT_FLOAT_STRIDE;
  const { ints, floats } = state;
  const arrived = stage.tick - (stage.dwell ?? 0);
  const fields: Record<number, number> = {
    [RESIDENT_INT.alive]: 1,
    [RESIDENT_INT.species]: SPECIES.person,
    [RESIDENT_INT.birthDay]: birthDayFor(stage.age ?? 30, dayOf(stage.tick, state.startHour)),
    [RESIDENT_INT.home]: stage.home ?? stage.place,
    [RESIDENT_INT.work]: stage.work ?? NO_PLACE,
    [RESIDENT_INT.shiftStart]: stage.shiftStart ?? 9,
    [RESIDENT_INT.flags]: stage.flags ?? 0,
    [RESIDENT_INT.place]: stage.place,
    [RESIDENT_INT.fromPlace]: stage.place,
    [RESIDENT_INT.departTick]: arrived,
    [RESIDENT_INT.arriveTick]: arrived,
    [RESIDENT_INT.nextDecisionTick]: stage.nextDecision ?? stage.tick,
    [RESIDENT_INT.pathCount]: 0,
    [RESIDENT_INT.legPurpose]: stage.purpose ?? 0,
    [RESIDENT_INT.companion]: NO_PLACE,
    [RESIDENT_INT.seat]: NO_SEAT,
    [RESIDENT_INT.leftSpot]: NO_SEAT,
    [RESIDENT_INT.carPlace]: stage.carPlace ?? NO_PLACE,
    [RESIDENT_INT.carTo]: NO_PLACE,
    [RESIDENT_INT.carLeaveTick]: NEVER_TICK,
    [RESIDENT_INT.carParkTick]: NEVER_TICK,
    [RESIDENT_INT.carOwner]: NO_PLACE,
    [RESIDENT_INT.driveFirst]: NO_INDEX,
    [RESIDENT_INT.driveLast]: NO_INDEX,
    [RESIDENT_INT.driveLeaveTick]: NEVER_TICK,
    [RESIDENT_INT.driveParkTick]: NEVER_TICK,
    [RESIDENT_INT.alarmTick]: NEVER_TICK,
    [RESIDENT_INT.alarmVictim]: NO_PLACE,
    [RESIDENT_INT.joblessDays]: stage.joblessDays ?? 0,
    [RESIDENT_INT.wantedUntilTick]: 0,
    [RESIDENT_INT.crimeTick]: NEVER_TICK,
    [RESIDENT_INT.crimeKind]: 0,
    [RESIDENT_INT.crimePlace]: NO_PLACE,
    [RESIDENT_INT.crimeVictim]: NO_PLACE,
    [RESIDENT_INT.crimeNotBefore]: 0,
    [RESIDENT_INT.fightTick]: NEVER_TICK,
    [RESIDENT_INT.fightPartner]: NO_PLACE,
    [RESIDENT_INT.fightBearing]: NO_BEARING,
    [RESIDENT_INT.fightPartedTick]: NEVER_TICK,
    [RESIDENT_INT.groupLead]: NO_PLACE,
    [RESIDENT_INT.groupTick]: stage.tick - 2 * TICKS_PER_GAME_DAY,
    [RESIDENT_INT.cueTick]: NEVER_TICK,
    [RESIDENT_INT.act]: 0,
    [RESIDENT_INT.asideX]: 0,
    [RESIDENT_INT.asideZ]: 0,
    [RESIDENT_INT.asideTick]: 0,
    [RESIDENT_INT.moodEvent]: stage.moodEvent ?? 0,
    [RESIDENT_INT.moodTick]: stage.tick - 1,
    [RESIDENT_INT.decisionCount]: 0,
    [RESIDENT_INT.bed]: NO_SEAT,
    [RESIDENT_INT.expecting]: NO_PLACE,
    [RESIDENT_INT.guardian]: NO_PLACE,
    [RESIDENT_INT.charge]: NO_PLACE,
    [RESIDENT_INT.funeral]: NO_PLACE,
    [RESIDENT_INT.mournUntil]: 0,
    [RESIDENT_INT.purse]: 0,
    [RESIDENT_INT.cell]: NO_CELL,
    [RESIDENT_INT.holds]: 0,
    [RESIDENT_INT.rentMissed]: 0,
  };
  for (const [field, value] of Object.entries(fields)) ints[base + Number(field)] = value;
  const needs = stage.needs ?? needsWith({});
  for (let need = 0; need < NEED_COUNT; need++) {
    floats[floatBase + RESIDENT_FLOAT.needs + need] = needs[need]!;
    floats[floatBase + RESIDENT_FLOAT.rates + need] = stage.risePerHour?.[need] ?? 0;
  }
  floats[floatBase + RESIDENT_FLOAT.drunk] = floats[floatBase + RESIDENT_FLOAT.sleepLoss] = 0;
  giveBody(state, resident, stage.tick);
  // A spare slot never had a row: its person walks at a person's pace.
  if (floats[floatBase + RESIDENT_FLOAT.pace] === 0) floats[floatBase + RESIDENT_FLOAT.pace] = floats[floatBase + RESIDENT_FLOAT.speed] = SPECIES_SPEED[SPECIES.person];
  state.hiddenFromTick[resident] = NEVER_TICK;
  state.hiddenUntilTick[resident] = NEVER_TICK;
}

/** Everybody of `state` but the named, set down at `place` thirty years old at `tick` (a trait goes with the birthday, which `stageResident` writes), from the least to the most of `trait`. */
export function stageByTrait(state: CityState, tick: number, place: number, trait: number): number[] {
  const people: number[] = [];
  for (let resident = state.cast.length; resident < state.capacity; resident++) {
    if (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 0) continue;
    stageResident(state, resident, { place, tick, nextDecision: tick + TICKS_PER_GAME_DAY });
    people.push(resident);
  }
  return people.sort((first, second) => traitOf(state, first, trait) - traitOf(state, second, trait));
}

/** Whether `resident` is one who comes to blows and is out on foot from `tick` until well after a fight raised now begins. */
export function walksToFight(state: CityState, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  if (!isFighter(state, resident, tick) || state.ints[base + RESIDENT_INT.driveLeaveTick] !== NEVER_TICK || state.ints[base + RESIDENT_INT.pathCount] === 0) return false;
  return state.ints[base + RESIDENT_INT.departTick]! <= tick && state.ints[base + RESIDENT_INT.arriveTick]! > tick + 2 * EVENT_LEAD_TICKS;
}

/** Resident's decision at `tick` as the `count`th they have made (it draws from the stream of that count). */
export function decideAs(state: CityState, resident: number, tick: number, count: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.decisionCount] = count;
  decideResident(state, resident, tick);
}

/** The workplaces (a place that employs) open at `hour`. */
function openWorkplaces(state: CityState, hour: number): number[] {
  return Array.from(state.index.workplaces).filter((place) => state.venues.hourWeight[place * HOURS_PER_GAME_DAY + hour]! >= 1);
}

/** The workplace open at `hour` whose door is the longest walk from `from`'s door in `state`'s city, and that walk's metres. */
export function farthestWorkplace(state: CityState, from: number, hour: number): { place: number; metres: number } {
  let best = { place: NO_PLACE, metres: -1 };
  for (const place of openWorkplaces(state, hour)) {
    const metres = walkMetres(state, from, place);
    if (metres > best.metres) best = { place, metres };
  }
  return best;
}

/** The workplace open at `hour` (not `from`) whose door is the shortest walk from `from`'s, and that walk's metres. */
export function nearestWorkplace(state: CityState, from: number, hour: number): { place: number; metres: number } {
  let best = { place: NO_PLACE, metres: Infinity };
  for (const place of openWorkplaces(state, hour)) {
    const metres = place === from ? -1 : walkMetres(state, from, place);
    if (metres > 0 && metres < best.metres) best = { place, metres };
  }
  return best;
}

/** The place (not `from`, with a door) whose door is the shortest walk from `from`'s, and that walk's metres. */
export function nearestPlace(state: CityState, from: number): { place: number; metres: number } {
  let best = { place: NO_PLACE, metres: Infinity };
  for (let place = 0; place < state.index.placeCount; place++) {
    const metres = place === from || state.index.doorNode[place]! < 0 ? -1 : walkMetres(state, from, place);
    if (metres > 0 && metres < best.metres) best = { place, metres };
  }
  return best;
}

/** Takes the car away from every resident of `home` but `keep`: a scene then has the cars it stages and no household's else. */
export function withoutOtherCars(state: CityState, home: number, keep: readonly number[]): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    if (keep.includes(resident) || state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.home] !== home) continue;
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! &= ~FLAG.hasCar;
  }
}
