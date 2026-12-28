import { dayOf, hourOfDay, ticksIntoHour } from "./civilian-clock.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { residentPick } from "./civilian-draws.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { isOnAir } from "./society-awake.ts";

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

/** Which of the roof's spots (`Place.roofSpots`) `resident`, awake and in at `place` at `tick`, is on: -1 for none. Two never share one: a household's first two have beds of their own, and a guest claims his chair. */
export function roofSpotOf(state: CityState, resident: number, place: number, tick: number): number {
  const entry = state.map.places[place]!;
  const base = resident * RESIDENT_INT_STRIDE;
  if (entry.onRowhomeRoof === true) return state.ints[base + RESIDENT_INT.seat]!;
  const bed = state.ints[base + RESIDENT_INT.bed]!;
  if (state.ints[base + RESIDENT_INT.home] !== place || bed < 0 || bed > 1 || ageOf(state, resident, dayOf(tick, state.startHour)) < GROWN) return -1;
  const hour = hourOfDay(tick, state.startHour);
  const evening = hour >= EVENING.from && hour < EVENING.to;
  if (isOnAir(state, resident, tick)) return FIRST_CHAIR + bed;
  const sunny = hour >= SUNNY.from && hour < SUNNY.to;
  const share = evening ? EVENING : sunny ? SUNNY : OTHERWISE;
  const pick = residentPick(state.seed, place, STREAM.roof, tick - ticksIntoHour(tick, state.startHour) + TICKS_PER_GAME_HOUR, HUNDRED);
  if (pick < share.chairs) return sunny && bed > 0 ? -1 : FIRST_CHAIR + bed;
  return pick < share.alone && bed === pick % 2 ? LOOKOUT : -1;
}
