import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf, hourOfDay, ticksIntoHour } from "./civilian-clock.ts";
import { RADIO_HOUR, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { residentPick } from "./civilian-draws.ts";
import { ageOf, type CityState } from "./civilian-state.ts";

/** Out of a hundred game hours at a house with its hatch open: those in which its first two sit out in the chairs, and those in which one of them stands at the parapet alone (after them). By day one takes a chair in the sun. */
const EVENING = { from: 18, to: 23, chairs: 55, alone: 75 } as const;
const SUNNY = { from: 11, to: 17, chairs: 30, alone: 45 } as const;
const OTHERWISE = { chairs: 0, alone: 10 } as const;
/** The radio people sit by their mast for the first hours (game) they are on the air. */
const ON_AIR_HOURS = 3;
const HUNDRED = 100;
/** Nobody under this age goes up. */
const GROWN = 18;

const FIRST_CHAIR = 0;
const LOOKOUT = 2;

/** Which of the roof's spots (`Place.roofSpots`) `resident`, awake and in at `place` at `tick`, is on: -1 for none. Two never share one: a household's first two have beds of their own, and a guest claims his chair. */
export function roofSpotOf(state: CityState, resident: number, place: number, tick: number): number {
  const entry = state.map.places[place]!;
  const base = resident * RESIDENT_INT_STRIDE;
  if (entry.onRowhomeRoof === true) return state.ints[base + RESIDENT_INT.seat]!;
  const bed = state.ints[base + RESIDENT_INT.bed]!;
  if (state.ints[base + RESIDENT_INT.home] !== place || bed < 0 || bed > 1 || ageOf(state, resident, dayOf(tick, state.startHour)) < GROWN) return -1;
  const hour = hourOfDay(tick, state.startHour);
  const evening = hour >= EVENING.from && hour < EVENING.to;
  if (hour >= RADIO_HOUR && hour < RADIO_HOUR + ON_AIR_HOURS && entry.name === PLACE_NAMES.deeHome) return FIRST_CHAIR + bed;
  const sunny = hour >= SUNNY.from && hour < SUNNY.to;
  const share = evening ? EVENING : sunny ? SUNNY : OTHERWISE;
  const pick = residentPick(state.seed, place, STREAM.roof, tick - ticksIntoHour(tick, state.startHour) + TICKS_PER_GAME_HOUR, HUNDRED);
  if (pick < share.chairs) return sunny && bed > 0 ? -1 : FIRST_CHAIR + bed;
  return pick < share.alone && bed === pick % 2 ? LOOKOUT : -1;
}
