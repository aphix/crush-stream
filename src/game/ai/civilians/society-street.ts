import { eat, noteEvent, noteMoment, workOutNeeds } from "./civilian-body.ts";
import { NEED, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { takeBottles } from "./society-litter.ts";
import { moneyOf } from "./society-meals.ts";
import { VENUE } from "./society-venues.ts";

/** A home's rent for a week, in coins. */
export const RENT = 12;
/** What a room asks of somebody without a job or an address: so many rents at once. */
export const DEPOSIT_RENTS = 3;
/** So many cans and bottles are worth one coin. */
const BOTTLES_A_COIN = 2;
/** The share of the kindest who give when they pass; at most this many do. */
const GIVES = 0.7;
const GIVERS_MOST = 3;
/** A coffee and a roll from somebody take this much off a hunger. */
const ROLL = 0.6;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` has no home but the shelter's roof. */
export function isHomeless(state: CityState, resident: number): boolean {
  return state.index.shelter !== NO_PLACE && intAt(state, resident, RESIDENT_INT.home) === state.index.shelter;
}

/** Whether somebody lies or sits by the door of `place` at `tick` already. */
export function isPitchTaken(state: CityState, resident: number, place: number, tick: number): boolean {
  for (let other = 0; other < state.capacity; other++) {
    const purpose = intAt(state, other, RESIDENT_INT.legPurpose);
    if ((purpose !== PURPOSE.sleepRough && purpose !== PURPOSE.askChange) || intAt(state, other, RESIDENT_INT.place) !== place || other === resident) continue;
    if (intAt(state, other, RESIDENT_INT.alive) === 1 && tick < intAt(state, other, RESIDENT_INT.nextDecisionTick)) return true;
  }
  return false;
}

function save(state: CityState, resident: number, coins: number): void {
  const at = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.purse;
  state.ints[at] = Math.min(DEPOSIT_RENTS * RENT, state.ints[at]! + coins);
}

/** Whether `other` came to the door of `place` or left by it from tick `from` to `to`. */
function passedBy(state: CityState, other: number, place: number, from: number, to: number): boolean {
  const came = intAt(state, other, RESIDENT_INT.place) === place ? intAt(state, other, RESIDENT_INT.arriveTick) : -1;
  const left = intAt(state, other, RESIDENT_INT.fromPlace) === place ? intAt(state, other, RESIDENT_INT.departTick) : -1;
  return (came >= from && came <= to) || (left >= from && left <= to);
}

/** `need` of `resident` is `by` less from `tick` on: taken off what is kept, since the needs worked out for others in the same decision go over the scratch. */
function ease(state: CityState, resident: number, need: number, by: number, tick: number): void {
  state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.needs + need]! -= by;
  workOutNeeds(state, resident, tick);
}

/** What the kind ones who passed `asker` while she sat by a door gave her: change, and at a coffee shop something hot. */
function countGifts(state: CityState, asker: number, tick: number): void {
  const place = intAt(state, asker, RESIDENT_INT.place);
  const from = intAt(state, asker, RESIDENT_INT.arriveTick);
  let given = 0;
  for (let other = 0; other < state.capacity && given < GIVERS_MOST; other++) {
    if (other === asker || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person || !passedBy(state, other, place, from, tick)) continue;
    const kind = traitOf(state, other, TRAIT.generosity);
    if (moneyOf(state, other) === 0 || residentDraws(state.seed, other, STREAM.street, tick)() >= GIVES * kind) continue;
    noteMoment(state, other, EVENT_CODE.gaveChange, residentName(state, asker), tick);
    given++;
  }
  if (given === 0) return;
  save(state, asker, given);
  noteEvent(state, asker, EVENT_CODE.gotChange, place, tick);
  if (state.venues.venueOf[place] !== VENUE.coffee) return;
  eat(state, asker, 1, tick);
  ease(state, asker, NEED.food, ROLL, tick);
}

/** Whoever sleeps out and is where she was going for no longer than this (ticks) has spent the night on a bench on the way (`cueBench`). */
const PASSING_TICKS = 2;
/** What such a night takes off a need for rest: more than it ever comes to. */
const NIGHT_REST = 2;

/** What `resident`'s stay in the street, over at `tick`, has brought her. */
export function endStreetStay(state: CityState, resident: number, tick: number): void {
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (purpose === PURPOSE.sleepRough && tick - intAt(state, resident, RESIDENT_INT.arriveTick) <= PASSING_TICKS) ease(state, resident, NEED.rest, NIGHT_REST, tick);
  else if (purpose === PURPOSE.askChange) countGifts(state, resident, tick);
  else if (purpose === PURPOSE.bottles) save(state, resident, Math.ceil(takeBottles(state, intAt(state, resident, RESIDENT_INT.place)) / BOTTLES_A_COIN));
}
