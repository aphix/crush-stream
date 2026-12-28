import { NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { readMeal } from "./civilian-meal.ts";
import type { CityState } from "./civilian-state.ts";
import { isAsleep } from "./society-awake.ts";
import { easelStairTicks, isOnRoof, LEFT_EASEL } from "./society-roof.ts";
import { VENUE } from "./society-venues.ts";

/** Whether `resident`, in at home, is up at `tick` and neither at a meal nor on the roof. */
function hasTime(state: CityState, resident: number, place: number, tick: number): boolean {
  return !isAsleep(state, resident, tick) && !isOnRoof(state, resident, place, tick) && !readMeal(state, resident, tick);
}

/** Whether `resident`'s stay in `place` goes on from one that ended at its easel. */
function goesOnFromEasel(state: CityState, resident: number, place: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.leftSpot] === LEFT_EASEL && state.ints[base + RESIDENT_INT.pathCount] === 0 && state.ints[base + RESIDENT_INT.fromPlace] === place;
}

/** Whether `resident`, in at `place` at `tick`, is an artist at the easel of her own house: she has had the time to climb to it from the door, her bed or the table, and still has the time to go down before the next of them. */
export function isAtEasel(state: CityState, resident: number, place: number, tick: number): boolean {
  if (state.map.places[place]!.studio !== true) return false;
  const base = resident * RESIDENT_INT_STRIDE;
  const work = state.ints[base + RESIDENT_INT.work]!;
  if (work === NO_PLACE || state.venues.venueOf[work] !== VENUE.studio || state.ints[base + RESIDENT_INT.home] !== place) return false;
  const stairs = easelStairTicks(state, place);
  if (tick < state.ints[base + RESIDENT_INT.arriveTick]! + stairs && !goesOnFromEasel(state, resident, place)) return false;
  return hasTime(state, resident, place, tick - stairs) && hasTime(state, resident, place, tick) && hasTime(state, resident, place, tick + stairs);
}

/** Whether `resident`, in at `place` at `tick`, is on her way down from its easel to something else in the house. */
export function comesFromEasel(state: CityState, resident: number, place: number, tick: number): boolean {
  if (state.map.places[place]!.studio !== true || !goesOnFromEasel(state, resident, place)) return false;
  return tick < state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.arriveTick]! + easelStairTicks(state, place) && !isAtEasel(state, resident, place, tick);
}
