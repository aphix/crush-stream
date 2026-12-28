import { hypot2 } from "../../kernel/physics-core.js";
import { eat, noteEvent, noteMoment, workOutNeeds } from "./civilian-body.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { DECISION_HZ, HOURS_PER_GAME_DAY, NEED, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { residentName, type CityState, isHomeless } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { befriend } from "./society-day.ts";
import { bondOf } from "./society-friends.ts";
import { cooksAt } from "./society-venues.ts";

/** Soup is on at the shelter from this hour until that one. */
export const SOUP_HOURS = [17, 20] as const;
/** Coins for a meal somebody with no home pays for. */
const MEAL = 2;
/** What each way to eat takes off a hunger, and the sittings a plate of it is. */
const STOLEN = { ease: 0.5, sittings: 1 } as const;
const BIN = { ease: 0.5, sittings: 1 } as const;
const LEFTOVERS = { ease: 0.8, sittings: 2 } as const;
/** Whoever is at least this generous gives what the kitchen has left at the end of the day. */
const KIND = 0.55;
/** How much better the two know each other after each time; three evenings make friends of them. */
const WARMTH = 10;
/** The streets are so much longer than the straight line. */
const WAY_ROUND = 1.25;
/** A cook she knows is worth so much of the way there. */
const KNOWN_WAY = 0.3;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

export function canPayForMeal(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.purse) >= MEAL;
}

/** The kindest of those at work at `place` at `tick` who gives leftovers away; -1 for none. */
function kindCookAt(state: CityState, place: number, tick: number): number {
  let kindest = -1;
  let most = KIND;
  for (let other = 0; other < state.capacity; other++) {
    if (intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.work) !== place || intAt(state, other, RESIDENT_INT.place) !== place || intAt(state, other, RESIDENT_INT.legPurpose) !== NEED.work) continue;
    if (tick < intAt(state, other, RESIDENT_INT.arriveTick)) continue;
    const kind = traitOf(state, other, TRAIT.generosity);
    if (kind < most) continue;
    most = kind;
    kindest = other;
  }
  return kindest;
}

/** Whether `place` is a kitchen in its last hour of the day at `hour`: it shuts, or only pours from then on. */
function isClosingKitchen(state: CityState, place: number, hour: number): boolean {
  const { hourWeight, venueOf } = state.venues;
  const cooks = (at: number): boolean => hourWeight[place * HOURS_PER_GAME_DAY + at]! >= 1 && cooksAt(venueOf[place]!, at);
  return cooks(hour) && !cooks((hour + 1) % HOURS_PER_GAME_DAY);
}

/** The nearest kitchen that will be about to close when `resident` gets there and whose cook gives away what is left, one whose cook she knows before a stranger's; none when there is none. */
export function closingKitchen(state: CityState, resident: number, current: number, tick: number): number {
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  const { placeX, placeZ, workplaces } = state.index;
  let best = NO_PLACE;
  let least = Infinity;
  for (const place of workplaces) {
    const metres = hypot2(placeX[place]! - placeX[current]!, placeZ[place]! - placeZ[current]!);
    const there = tick + Math.ceil((WAY_ROUND * metres * DECISION_HZ) / pace);
    if (state.closedUntilTick[place]! > tick || !isClosingKitchen(state, place, hourOfDay(there, state.startHour))) continue;
    const cook = kindCookAt(state, place, tick);
    if (cook === -1 || intAt(state, cook, RESIDENT_INT.nextDecisionTick) <= there) continue;
    const way = metres * (bondOf(state, resident, cook) > 0 ? KNOWN_WAY : 1);
    if (way >= least) continue;
    least = way;
    best = place;
  }
  return best;
}

/** What `resident`, who has no home, has eaten by the end of her stay at `tick`, and who gave it to her; nothing where the door was shut when she came. */
export function endHungryStay(state: CityState, resident: number, tick: number): void {
  if (!isHomeless(state, resident) || intAt(state, resident, RESIDENT_INT.arriveTick) >= tick) return;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  const place = intAt(state, resident, RESIDENT_INT.place);
  if (purpose === NEED.food && place !== state.index.shelter) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.purse] = Math.max(0, intAt(state, resident, RESIDENT_INT.purse) - MEAL);
  else if (purpose === PURPOSE.shoplift) fill(state, resident, STOLEN, tick);
  else if (purpose === PURPOSE.binFood) {
    fill(state, resident, BIN, tick);
    noteEvent(state, resident, EVENT_CODE.ateFromBin, place, tick);
  } else if (purpose === PURPOSE.leftovers) {
    const cook = kindCookAt(state, place, intAt(state, resident, RESIDENT_INT.arriveTick));
    if (cook === -1) return;
    fill(state, resident, LEFTOVERS, tick);
    noteEvent(state, resident, EVENT_CODE.gotLeftovers, residentName(state, cook), tick);
    noteMoment(state, cook, EVENT_CODE.gaveLeftovers, residentName(state, resident), tick);
    befriend(state, resident, cook, WARMTH, tick);
    befriend(state, cook, resident, WARMTH, tick);
  }
}

function fill(state: CityState, resident: number, food: { readonly ease: number; readonly sittings: number }, tick: number): void {
  eat(state, resident, food.sittings, tick);
  state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.needs + NEED.food]! -= food.ease;
  workOutNeeds(state, resident, tick);
}

/** Of those with no home who have been in a cell before, this share do not mind another night there: it is warm, and there is food. */
const RATHER_IN = 0.7;

/** Whether `resident` would as soon be taken in as not, by the draw `unit`. */
export function wantsCell(state: CityState, resident: number, unit: number): boolean {
  return isHomeless(state, resident) && intAt(state, resident, RESIDENT_INT.holds) > 0 && unit < RATHER_IN;
}
