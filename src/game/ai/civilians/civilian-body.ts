import { clamp01 } from "../../kernel/scalar.ts";
import { RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { markDirty, type CityState } from "./civilian-state.ts";
import { FRAME, traitOf } from "./civilian-traits.ts";

/** Ten drinks within the hour and a person can hardly stand. */
const DRUNK_PER_DRINK = 0.1;
/** A body works off about a drink an hour. */
const DRUNK_WEAR_PER_HOUR = 0.1;
/** What a meal, and a drink, put on: the share of the way to the heaviest build. A few weeks of large meals show. */
const MEAL_WEIGHT = 0.012;
const DRINK_WEIGHT = 0.002;
/** What an hour of hard effort takes off and builds up, as shares of the way there. */
const EFFORT_WEIGHT = 0.02;
const EFFORT_STRENGTH = 0.02;
const EFFORT_FITNESS = 0.04;
/** Nobody starts out calm or at the end of their rope. */
const START_STRESS = 0.3;

function floatAt(state: CityState, resident: number, field: number): number {
  return state.floats[resident * RESIDENT_FLOAT_STRIDE + field]!;
}

/** Moves a body or state value `share` of the way to `level`: it can come near an end of 0..1 and never pass it. */
function pull(state: CityState, resident: number, field: number, level: number, share: number): void {
  const at = resident * RESIDENT_FLOAT_STRIDE + field;
  state.floats[at] = state.floats[at]! + (level - state.floats[at]!) * clamp01(share);
}

/** A new person's body: the frame they were born with, sober. */
export function giveBody(state: CityState, resident: number, tick: number): void {
  const at = resident * RESIDENT_FLOAT_STRIDE;
  state.floats[at + RESIDENT_FLOAT.weight] = traitOf(state, resident, FRAME.weight);
  state.floats[at + RESIDENT_FLOAT.strength] = traitOf(state, resident, FRAME.strength);
  state.floats[at + RESIDENT_FLOAT.fitness] = traitOf(state, resident, FRAME.fitness);
  state.floats[at + RESIDENT_FLOAT.stress] = START_STRESS;
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.bodyTick] = tick;
}

/** How drunk (0 sober, 1 can hardly stand) `resident` is at `tick`. */
export function drunkOf(state: CityState, resident: number, tick: number): number {
  const hours = Math.max(0, tick - state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.bodyTick]!) / TICKS_PER_GAME_HOUR;
  return Math.max(0, floatAt(state, resident, RESIDENT_FLOAT.drunk) - DRUNK_WEAR_PER_HOUR * hours);
}

/** How stressed (0 at ease, 1 at the end of their rope) `resident` is at `tick`. */
export function stressOf(state: CityState, resident: number, _tick: number): number {
  return floatAt(state, resident, RESIDENT_FLOAT.stress);
}

export function weightOf(state: CityState, resident: number): number {
  return floatAt(state, resident, RESIDENT_FLOAT.weight);
}

export function strengthOf(state: CityState, resident: number): number {
  return floatAt(state, resident, RESIDENT_FLOAT.strength);
}

export function fitnessOf(state: CityState, resident: number): number {
  return floatAt(state, resident, RESIDENT_FLOAT.fitness);
}

/** Works the row's body and state out to `tick`; a tick before the last one does nothing. */
export function settleBody(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  if (tick <= state.ints[base + RESIDENT_INT.bodyTick]!) return;
  state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk] = drunkOf(state, resident, tick);
  state.ints[base + RESIDENT_INT.bodyTick] = tick;
}

/** `resident` has `units` drinks at `tick`, beyond those her stay in a bar gives her. */
export function drink(state: CityState, resident: number, units: number, tick: number): void {
  settleBody(state, resident, tick);
  const at = resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk;
  state.floats[at] = clamp01(state.floats[at]! + DRUNK_PER_DRINK * units);
  pull(state, resident, RESIDENT_FLOAT.weight, 1, DRINK_WEIGHT * units);
  markDirty(state, resident);
}

/** `resident` eats `units` meals at `tick`, beyond the one her stay in an eatery gives her. */
export function eat(state: CityState, resident: number, units: number, tick: number): void {
  settleBody(state, resident, tick);
  pull(state, resident, RESIDENT_FLOAT.weight, 1, MEAL_WEIGHT * units);
  markDirty(state, resident);
}

/** `resident` has worked hard for `hours` game hours by `tick` (a run, a game of ball, carrying loads), beyond what her walks and her job give her. */
export function exert(state: CityState, resident: number, hours: number, tick: number): void {
  settleBody(state, resident, tick);
  pull(state, resident, RESIDENT_FLOAT.weight, 0, EFFORT_WEIGHT * hours);
  pull(state, resident, RESIDENT_FLOAT.strength, 1, EFFORT_STRENGTH * hours);
  pull(state, resident, RESIDENT_FLOAT.fitness, 1, EFFORT_FITNESS * hours);
  markDirty(state, resident);
}

/** `resident` is upset (`share` over 0) or relieved (under 0) at `tick` by that share of the way to the end. */
export function addStress(state: CityState, resident: number, share: number, tick: number): void {
  settleBody(state, resident, tick);
  pull(state, resident, RESIDENT_FLOAT.stress, share > 0 ? 1 : 0, Math.abs(share));
  markDirty(state, resident);
}
