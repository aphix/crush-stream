import { DECISION_HZ, FLAG, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { djOf, hasDecks, isDj } from "./club-dj.ts";
import { walkInTicks } from "./society-aisle.ts";
import { ticksSinceOpening } from "./society-hours.ts";
import { staysAway } from "./society-work.ts";

/** Somebody the law or the hospital has, or whose workplace is shut, plays nowhere tonight. */
const NOT_COMING = FLAG.custody | FLAG.hurt | FLAG.laidOff;
/** The decks are kept for the DJ from this long before the club opens until this long after. */
const KEPT_BEFORE_TICKS = 60 * TICKS_PER_GAME_MINUTE;
const KEPT_AFTER_TICKS = 30 * TICKS_PER_GAME_MINUTE;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `spot` of the owner table of `place` is at its decks: the first clerk's of the club. */
export function isDecksSpot(state: CityState, place: number, spot: number): boolean {
  return hasDecks(state, place) && spot === state.venues.seatCount[place]! + state.venues.standCount[place]!;
}

/** Whether `resident`, who works at `place`, is at work inside it at `tick`. */
function isInside(state: CityState, resident: number, place: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.place) === place && intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.work && tick >= intAt(state, resident, RESIDENT_INT.arriveTick);
}

/** Whether the decks of `place` are the DJ's alone at `tick`: he is in, or he may still come. */
function areKept(state: CityState, place: number, tick: number): boolean {
  const dj = djOf(state, place);
  if (dj === NO_PLACE) return false;
  if (isInside(state, dj, place, tick)) return true;
  const since = ticksSinceOpening(state, place, tick);
  if (since >= KEPT_AFTER_TICKS && since < TICKS_PER_GAME_DAY - KEPT_BEFORE_TICKS) return false;
  return (intAt(state, dj, RESIDENT_INT.flags) & NOT_COMING) === 0 && !staysAway(state, dj, tick);
}

/** The first of the clerks' spots `resident` may take as she comes to work at `place`: the club's decks are the DJ's, and another's once he does not come. */
export function firstClerkSpot(state: CityState, resident: number, place: number): number {
  if (!hasDecks(state, place) || isDj(state, resident, place)) return 0;
  return areKept(state, place, intAt(state, resident, RESIDENT_INT.arriveTick)) ? 1 : 0;
}

export function decksHolder(state: CityState, place: number): number {
  const { seatBase, seatCount, standCount } = state.venues;
  return state.seatOwner[seatBase[place]! + seatCount[place]! + standCount[place]!]!;
}

/** The DJ of `place` while he is in at `tick` and stands somewhere else than at its decks, where a stand-in was before him; else -1. */
export function lateDj(state: CityState, place: number, tick: number): number {
  const dj = djOf(state, place);
  return dj !== NO_PLACE && isInside(state, dj, place, tick) && decksHolder(state, place) !== dj ? dj : NO_PLACE;
}

/** Whether `place` has decks and nobody at them. */
export function hasEmptyDecks(state: CityState, place: number): boolean {
  return hasDecks(state, place) && decksHolder(state, place) === NO_PLACE;
}

/** Whether one of the staff of `place` should go over to its decks at `tick`: nobody has them, and they are kept for nobody. */
export function wantsPlayer(state: CityState, place: number, tick: number): boolean {
  return hasEmptyDecks(state, place) && !areKept(state, place, tick);
}

/** Who stands at the decks of `place` at the city's second `clock`, -1 for nobody: without one there is no music. */
export function playerAt(state: CityState, place: number, clock: number): number {
  const holder = decksHolder(state, place);
  if (holder < 0) return NO_PLACE;
  // A shift that goes on has no way in.
  const walksIn = intAt(state, holder, RESIDENT_INT.pathCount) > 0 ? walkInTicks(state, holder, place) : 0;
  return clock * DECISION_HZ >= intAt(state, holder, RESIDENT_INT.arriveTick) + walksIn ? holder : NO_PLACE;
}
