import { FURNISHING } from "../../world/openworld/interior-kinds.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf, hourOfDay, ticksIntoHour } from "./civilian-clock.ts";
import { DECISION_HZ, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { residentPick } from "./civilian-draws.ts";
import { tells } from "./civilian-roles.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { radioRole } from "./feed-signs.ts";
import { isAsleep } from "./society-awake.ts";
import { rainsInHour } from "./society-rain.ts";

/** Out of a hundred game hours at a house with its hatch open: those in which its first two sit out in the chairs, and those in which one of them stands at the parapet alone (after them). By day one takes a chair in the sun. */
const EVENING = { from: 18, to: 23, chairs: 55, alone: 75 } as const;
const SUNNY = { from: 11, to: 17, chairs: 30, alone: 45 } as const;
const OTHERWISE = { chairs: 0, alone: 10 } as const;
const HUNDRED = 100;
/** Nobody under this age goes up. */
const GROWN = 18;

/** The rows of `Place.roofSpots`: two chairs, then the spot at the parapet. */
const FIRST_CHAIR = 0;
/** The spot at the parapet, after the two chairs. */
const LOOKOUT = 2;

/** `RESIDENT_INT.leftSpot` of someone who was up on the roof, and of an artist who was at the easel in the top room of her house. */
export const LEFT_EASEL = -5;
export const LEFT_ROOF = -6;
/** The most spots a roof has: the least `leftSpot` is `LEFT_ROOF` less one under this. */
export const ROOF_SPOTS_MOST = 8;
/** Ticks she takes over the roof from its hatch to her spot, and back: getting up from a chair is in them. */
export const ROOF_WALK_TICKS = 14;
/** Where a row of `Place.roofSpots` has the roof's height. */
const ROOF_HEIGHT = 4;
/** The inner stairs take a second for each metre of the house. */
const STAIR_TICKS_A_METRE = DECISION_HZ;

/** Ticks of the inner stairs between `place`'s door and its roof, which nobody sees her climb. */
export function roofStairTicks(state: CityState, place: number): number {
  const { roofSpots } = state.map.places[place]!;
  // Not `?? 0`: V8 boxes a number that might have been none.
  return roofSpots === undefined ? 0 : Math.ceil(roofSpots[ROOF_HEIGHT]! * STAIR_TICKS_A_METRE);
}

/** Ticks of the inner stairs between `place`'s door and the easel in its top room, which nobody sees her climb either; 0 in a house without one. */
export function easelStairTicks(state: CityState, place: number): number {
  const { studio, posts } = state.map.places[place]!;
  return studio !== true || posts === undefined ? 0 : Math.ceil((posts[3]! - FURNISHING.easel.height) * STAIR_TICKS_A_METRE);
}

/** `RESIDENT_INT.leftSpot` of `resident`, who is in at `place` and up on its roof at `tick`. */
export function roofSpotLeft(state: CityState, resident: number, place: number, tick: number): number {
  return LEFT_ROOF - roofSpotOf(state, resident, place, tick);
}

/** A stay on a roof as `readRoofStay` found it: her spot, the tick she comes out up there and the tick she goes in again. */
export const ROOF_STAY = { spot: -1, upTick: 0, downTick: 0 };

/** Whether `resident`, in at `place` at `tick`, has gone up to its roof, or is on the stairs to it: her stay into `ROOF_STAY`. One that goes on over the hour is one stay. */
export function readRoofStay(state: CityState, resident: number, place: number, tick: number): boolean {
  const entry = state.map.places[place]!;
  if (entry.roofSpots === undefined) return false;
  const spot = roofSpotOf(state, resident, place, tick);
  if (spot < 0) return false;
  const base = resident * RESIDENT_INT_STRIDE;
  const stairs = roofStairTicks(state, place);
  const staysOn = state.ints[base + RESIDENT_INT.leftSpot]! <= LEFT_ROOF && state.ints[base + RESIDENT_INT.pathCount] === 0 && state.ints[base + RESIDENT_INT.fromPlace] === place;
  let from = state.ints[base + RESIDENT_INT.arriveTick]! - (staysOn ? TICKS_PER_GAME_HOUR : 0);
  let until = state.ints[base + RESIDENT_INT.nextDecisionTick]!;
  if (entry.onRowhomeRoof !== true) {
    const hour = tick - ticksIntoHour(tick, state.startHour);
    const next = hour + TICKS_PER_GAME_HOUR;
    if (hour > from && !isUpOn(state, resident, place, hour - 1, spot)) from = hour;
    if (next < until && !isUpOn(state, resident, place, next, spot)) until = next - stairs;
  }
  ROOF_STAY.spot = spot;
  ROOF_STAY.upTick = from + stairs;
  ROOF_STAY.downTick = until;
  return true;
}

function isUpOn(state: CityState, resident: number, place: number, tick: number, spot: number): boolean {
  return roofSpotOf(state, resident, place, tick) === spot && !isAsleep(state, resident, tick);
}

/** Whether `resident`, awake and in at `place`, was up on its roof at `tick`, or on the stairs. */
export function isOnRoof(state: CityState, resident: number, place: number, tick: number): boolean {
  return state.map.places[place]!.roofSpots !== undefined && roofSpotOf(state, resident, place, tick) >= 0 && !isAsleep(state, resident, tick);
}

/** Which of the roof's spots (`Place.roofSpots`) `resident`, awake and in at `place` at `tick`, is on: -1 for none. Two never share one: a household's first two have beds of their own, a guest claims his chair, and by the mast the host has the first one and whoever learns it from her the other. */
function roofSpotOf(state: CityState, resident: number, place: number, tick: number): number {
  const entry = state.map.places[place]!;
  const base = resident * RESIDENT_INT_STRIDE;
  if (entry.onRowhomeRoof === true) return state.ints[base + RESIDENT_INT.seat]!;
  const purpose = state.ints[base + RESIDENT_INT.legPurpose];
  if (purpose === PURPOSE.midnightShow) return tells(state, resident, radioRole(state)) ? FIRST_CHAIR : FIRST_CHAIR + 1;
  if (purpose === PURPOSE.pullPlug) return LOOKOUT;
  const bed = state.ints[base + RESIDENT_INT.bed]!;
  if (state.ints[base + RESIDENT_INT.home] !== place || bed < 0 || bed > 1 || ageOf(state, resident, dayOf(tick, state.startHour)) < GROWN) return -1;
  const hour = hourOfDay(tick, state.startHour);
  const evening = hour >= EVENING.from && hour < EVENING.to;
  // By the mast the roof is the show's until the morning.
  if (rainsInHour(state, tick) || (hour < SUNNY.from && entry.name === PLACE_NAMES.deeHome)) return -1;
  const sunny = hour >= SUNNY.from && hour < SUNNY.to;
  const share = evening ? EVENING : sunny ? SUNNY : OTHERWISE;
  const pick = residentPick(state.seed, place, STREAM.roof, tick - ticksIntoHour(tick, state.startHour) + TICKS_PER_GAME_HOUR, HUNDRED);
  if (pick < share.chairs) return sunny && bed > 0 ? -1 : FIRST_CHAIR + bed;
  return pick < share.alone && bed === pick % 2 ? LOOKOUT : -1;
}
