import { HELD } from "../../world/openworld/held-items.ts";
import { TABLE, TABLE_STRIDE } from "../../world/openworld/walk-graph.ts";
import { TEEN_AGE, WALK_AGE } from "./civilian-ages.ts";
import { dayOf, gameTickOf } from "./civilian-clock.ts";
import { NEED, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { isAsleep } from "./society-awake.ts";
import { isDrawnUnder } from "./society-idle.ts";
import { readRoofStay } from "./society-roof.ts";
import { DRINKING_AGE } from "./society-table.ts";
import { isOutdoorPurpose, VENUE } from "./society-venues.ts";

/** Each thing (`HELD`) and the draw it is had under: the first row his own draw falls under, the last for the rest. Tuned by feel. */
type Menu = readonly (readonly [thing: number, under: number])[];

/** What a guest drinks where drink is poured. */
const POURED: Readonly<Record<number, Menu>> = {
  [VENUE.bar]: [[HELD.glass, 0.45], [HELD.bottle, 0.7], [HELD.cocktail, 0.82], [HELD.tumbler, 0.94], [HELD.shot, 1]],
  [VENUE.club]: [[HELD.glass, 0.1], [HELD.bottle, 0.4], [HELD.cocktail, 0.75], [HELD.tumbler, 0.87], [HELD.shot, 1]],
  [VENUE.redLamp]: [[HELD.tumbler, 0.45], [HELD.cocktail, 0.8], [HELD.bottle, 1]],
};
/** What a guest eats, by the venue that serves it: a fork is a plate of food, which needs a table. */
const SERVED: Readonly<Record<number, Menu | undefined>> = {
  [VENUE.bar]: [[HELD.fork, 0.4], [HELD.burger, 0.75], [HELD.sandwich, 0.9], [HELD.fries, 1]],
  [VENUE.diner]: [[HELD.fork, 0.25], [HELD.slice, 0.55], [HELD.burger, 0.75], [HELD.hotDog, 0.9], [HELD.fries, 1]],
  [VENUE.coffee]: [[HELD.bagel, 0.65], [HELD.sandwich, 1]],
};
/** What is eaten out of the paper on the way from there. */
const TO_GO: Readonly<Record<number, Menu | undefined>> = {
  [VENUE.diner]: [[HELD.slice, 0.55], [HELD.hotDog, 0.8], [HELD.fries, 1]],
  [VENUE.coffee]: [[HELD.bagel, 1]],
};
const FROM_A_SHOP: Menu = [[HELD.sandwich, 1]];
/** Out on the stoop or a bench: most have nothing. */
const ON_THE_STOOP: Menu = [[HELD.can, 0.16], [HELD.sandwich, 0.26], [HELD.slice, 0.36], [HELD.none, 1]];

/** A guest is served this many ticks after he comes in: he has bought it at the counter and sat down. */
export const SERVED_AFTER = 24;
/** The draws of what he has are apart from those of what he does with his time. */
const FOOD_ROUND = 1 << 27;
const DRINK_ROUND = 1 << 28;
/** A household sits down at these minutes of the day, or up to `MEAL_SPREAD` later by its number, for `HOME_MEAL_TICKS`. Tuned by feel. */
const BREAKFAST = 6 * 60 + 50;
const HOME_MEALS = [BREAKFAST, 12 * 60 + 15, 18 * 60 + 15] as const;
const MEAL_SPREAD = 25;
const HOME_MEAL_TICKS = 40 * TICKS_PER_GAME_MINUTE;

/** The meal `readMeal` found: what is eaten and drunk (`HELD`), from which tick until which, and the seat it is had in. */
export const MEAL = { food: HELD.none, drink: HELD.none, from: 0, until: 0, seat: NO_SEAT };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function pick(state: CityState, resident: number, menu: Menu, round: number): number {
  for (let at = 0; at < menu.length - 1; at++) if (isDrawnUnder(state, resident, round, menu[at]![1])) return menu[at]![0];
  return menu[menu.length - 1]![0];
}

/** Resident `resident`'s own drink for this stay at a place of `venue`; nobody under age is poured one. */
export function drinkOf(state: CityState, resident: number, venue: number, tick: number): number {
  if (venue === VENUE.coffee) return HELD.cup;
  const poured = POURED[venue];
  if (poured === undefined || ageOf(state, resident, dayOf(tick, state.startHour)) < DRINKING_AGE) return HELD.soda;
  return pick(state, resident, poured, DRINK_ROUND + intAt(state, resident, RESIDENT_INT.arriveTick));
}

/** What `resident` has with him out on the stoop or a bench. */
export function stoopTreatOf(state: CityState, resident: number): number {
  return pick(state, resident, ON_THE_STOOP, FOOD_ROUND + intAt(state, resident, RESIDENT_INT.arriveTick));
}

/** What `resident` eats out of the paper on this leg from a place of `venue`. */
export function toGoOf(state: CityState, resident: number, venue: number): number {
  return pick(state, resident, TO_GO[venue] ?? FROM_A_SHOP, FOOD_ROUND + intAt(state, resident, RESIDENT_INT.departTick));
}

/** What a guest of the block party has off its tables: something from the grill, and once that is eaten something to drink. Tuned by feel. */
const FROM_THE_GRILL: Menu = [[HELD.hotDog, 0.45], [HELD.burger, 1]];
const FROM_THE_COOLER: Menu = [[HELD.bottle, 0.35], [HELD.can, 0.7], [HELD.soda, 1]];
/** So long after she is served she has eaten, and so long after that her drink is gone. */
export const PARTY_FOOD_TICKS = 32 * TICKS_PER_GAME_MINUTE;
const PARTY_DRINK_TICKS = 70 * TICKS_PER_GAME_MINUTE;

/** What `resident` has in her hand at the block party, `since` ticks after she took it off a table. */
export function partyTreatOf(state: CityState, resident: number, since: number): number {
  const came = intAt(state, resident, RESIDENT_INT.arriveTick);
  if (since < PARTY_FOOD_TICKS) return pick(state, resident, FROM_THE_GRILL, FOOD_ROUND + came);
  if (since >= PARTY_FOOD_TICKS + PARTY_DRINK_TICKS) return HELD.none;
  return ageOf(state, resident, dayOf(came, state.startHour)) < DRINKING_AGE ? HELD.soda : pick(state, resident, FROM_THE_COOLER, DRINK_ROUND + came);
}

/** Whether seat `seat` of `place` has a table, desk or counter before it. */
function hasTable(state: CityState, place: number, seat: number): boolean {
  const tables = state.map.places[place]!.tables;
  return tables !== undefined && seat >= 0 && seat * TABLE_STRIDE < tables.length && tables[seat * TABLE_STRIDE + TABLE.ahead]! > 0;
}

/** The chair at a table of his home that is `resident`'s: they have them in the order of their beds. */
function chairAtHome(state: CityState, resident: number, home: number): number {
  let nth = intAt(state, resident, RESIDENT_INT.bed);
  if (nth === NO_SEAT) return NO_SEAT;
  for (let seat = 0; seat < state.venues.seatCount[home]!; seat++) if (hasTable(state, home, seat) && nth-- === 0) return seat;
  return NO_SEAT;
}

/** How far (ticks) household `home` is into a meal of the day, `today` ticks into it; -1 between meals. */
function intoMeal(home: number, today: number): number {
  const late = (home * 7) % MEAL_SPREAD;
  for (let at = 0; at < HOME_MEALS.length; at++) {
    const into = today - (HOME_MEALS[at]! + late) * TICKS_PER_GAME_MINUTE;
    if (into >= 0 && into < HOME_MEAL_TICKS) return into;
  }
  return -1;
}

/** `resident`, awake at home at `tick`, is at table with the household, or by himself when he came home hungry. */
function readHomeMeal(state: CityState, resident: number, home: number, tick: number): boolean {
  const came = intAt(state, resident, RESIDENT_INT.arriveTick);
  const today = gameTickOf(tick, state.startHour) % TICKS_PER_GAME_DAY;
  MEAL.from = came + SERVED_AFTER;
  if (intAt(state, resident, RESIDENT_INT.legPurpose) !== NEED.food) {
    const into = intoMeal(home, today);
    if (into < 0) return false;
    MEAL.from = tick - into;
  }
  MEAL.until = MEAL.from + HOME_MEAL_TICKS;
  if (tick < MEAL.from || tick >= MEAL.until || isAsleep(state, resident, tick) || readRoofStay(state, resident, home, tick)) return false;
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  MEAL.seat = age < WALK_AGE ? NO_SEAT : chairAtHome(state, resident, home);
  if (MEAL.seat === NO_SEAT) return false;
  const isBreakfast = today < HOME_MEALS[1] * TICKS_PER_GAME_MINUTE;
  MEAL.food = isBreakfast ? HELD.bagel : HELD.fork;
  MEAL.drink = isBreakfast && age >= TEEN_AGE ? HELD.cup : HELD.none;
  return true;
}

/** Whether `resident` is at a meal where he is at `tick`, at home or out, and which, into `MEAL`: from his rows and the clock alone. */
export function readMeal(state: CityState, resident: number, tick: number): boolean {
  const place = intAt(state, resident, RESIDENT_INT.place);
  const came = intAt(state, resident, RESIDENT_INT.arriveTick);
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (place < 0 || tick < came || tick >= intAt(state, resident, RESIDENT_INT.nextDecisionTick) || isOutdoorPurpose(purpose)) return false;
  const venue = state.venues.venueOf[place]!;
  if (venue === VENUE.home) return place === intAt(state, resident, RESIDENT_INT.home) && readHomeMeal(state, resident, place, tick);
  const served = SERVED[venue];
  MEAL.seat = intAt(state, resident, RESIDENT_INT.seat);
  if (served === undefined || (purpose !== NEED.food && purpose !== PURPOSE.mealOut) || MEAL.seat === NO_SEAT || tick < came + SERVED_AFTER) return false;
  MEAL.from = came + SERVED_AFTER;
  MEAL.until = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
  MEAL.food = pick(state, resident, served, FOOD_ROUND + came);
  MEAL.drink = drinkOf(state, resident, venue, tick);
  if (hasTable(state, place, MEAL.seat)) return true;
  if (MEAL.food === HELD.fork) MEAL.food = HELD.sandwich;
  MEAL.drink = HELD.none;
  return true;
}
