import { hypot2 } from "../../kernel/physics-core.js";
import { once } from "../../kernel/scalar.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { legPose } from "./civilian-leg.ts";
import type { CityState } from "./civilian-state.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";

/** Made at the first look: this file and the activities read each other. */
const readingOf = once(() => new ActivityReading());

/** Where her row has `resident` drawn at crowd time `seconds` into `out`, before the crowd keeps bodies apart; false when it does not. */
export function drawnAt(state: CityState, resident: number, seconds: number, out: { x: number; z: number }): boolean {
  // Read as if no knock or arrest hid her, and by the bus's timetable: a peer that hears the log late already knows of ones to come, only the page sees where the bus is, and all must write the same row.
  const hidden = state.hiddenUntilTick[resident]!;
  const { busSeen } = state;
  state.hiddenUntilTick[resident] = 0;
  state.busSeen = null;
  const reading = readingOf();
  readActivity(state, resident, seconds, reading);
  state.hiddenUntilTick[resident] = hidden;
  state.busSeen = busSeen;
  const spot = reading.placed ? reading : state.pose;
  if (!reading.placed && !legPose(state, resident, seconds, state.pose)) return false;
  out.x = spot.x;
  out.z = spot.z;
  return true;
}

const base = { x: 0, z: 0 };
/** Nobody sees a step shorter than this (m). */
const MOVED = 0.3;

/** `resident`, whose row was just written, is drawn from tick `tick` on at (x, z) and comes from there to where the row has her over `ASIDE_SECONDS`. */
export function setAside(state: CityState, resident: number, x: number, z: number, tick: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  clearAside(state, resident);
  state.ints[row + RESIDENT_INT.asideTick] = tick;
  if (!drawnAt(state, resident, tick / DECISION_HZ, base)) return;
  state.ints[row + RESIDENT_INT.asideX] = Math.round((x - base.x) * CENTIMETRES_PER_METRE);
  state.ints[row + RESIDENT_INT.asideZ] = Math.round((z - base.z) * CENTIMETRES_PER_METRE);
}

/** As `setAside`, for somebody whose row may well have her where she was already: nothing to come from then. */
export function comeFrom(state: CityState, resident: number, x: number, z: number, tick: number): void {
  clearAside(state, resident);
  if (drawnAt(state, resident, tick / DECISION_HZ, base) && hypot2(x - base.x, z - base.z) > MOVED) setAside(state, resident, x, z, tick);
}

export function clearAside(state: CityState, resident: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  state.ints[row + RESIDENT_INT.asideX] = 0;
  state.ints[row + RESIDENT_INT.asideZ] = 0;
  state.ints[row + RESIDENT_INT.asideTick] = 0;
}
