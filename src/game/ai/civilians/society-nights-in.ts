import { ADULT_AGE } from "./civilian-ages.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { FLAG, LUNCH_HUNGER, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { cutDwellForDuty, cutDwellForShift, planLeg, stayPut } from "./civilian-plan.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { isNightIn } from "./society-awake.ts";

/** The hours in which either of a couple goes home for their evening in, or stays in: the walk there can take two, and what one is at has to end first. */
const FROM_HOUR = 15;
const UNTIL_HOUR = 23;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The partner `resident` shares a home with, free to come to it; `NO_PLACE` for none. */
function partnerAtHome(state: CityState, resident: number): number {
  const partner = intAt(state, resident, RESIDENT_INT.partner);
  if (partner === NO_PLACE || intAt(state, partner, RESIDENT_INT.partner) !== resident || intAt(state, partner, RESIDENT_INT.alive) === 0) return NO_PLACE;
  const isFree = ((intAt(state, partner, RESIDENT_INT.flags) | intAt(state, resident, RESIDENT_INT.flags)) & (FLAG.hurt | FLAG.custody | FLAG.criminal | FLAG.cast)) === 0;
  return isFree && intAt(state, partner, RESIDENT_INT.home) === intAt(state, resident, RESIDENT_INT.home) ? partner : NO_PLACE;
}

/** Whether `resident` and the partner she lives with have their evening in at `tick`. */
export function isEveningIn(state: CityState, resident: number, tick: number): boolean {
  const hour = hourOfDay(tick, state.startHour);
  if (hour < FROM_HOUR || hour >= UNTIL_HOUR) return false;
  const home = intAt(state, resident, RESIDENT_INT.home);
  const partner = home === NO_PLACE ? NO_PLACE : partnerAtHome(state, resident);
  const day = dayOf(tick, state.startHour);
  return partner !== NO_PLACE && state.closedUntilTick[home]! <= tick && ageOf(state, resident, day) >= ADULT_AGE && isNightIn(state, resident, partner, day);
}

/** On a couple's evening in, whichever of them is done with something goes home, or stays there: true when `resident` does. Whoever is hungry eats first. */
export function stayInTogether(state: CityState, resident: number, current: number, tick: number): boolean {
  if (state.scratchNeeds[NEED.food]! >= LUNCH_HUNGER || !isEveningIn(state, resident, tick)) return false;
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (current === home) stayPut(state, resident, tick, home, TICKS_PER_GAME_HOUR, NEED.rest);
  else if (!planLeg(state, resident, tick, home, NEED.rest, TICKS_PER_GAME_HOUR)) return false;
  cutDwellForShift(state, resident, tick);
  cutDwellForDuty(state, resident, tick);
  return true;
}
