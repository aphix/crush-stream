import { once } from "../../kernel/scalar.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { legPose } from "./civilian-leg.ts";
import type { CityState } from "./civilian-state.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";

/** Made at the first call: `society-activity.ts` and this file reach each other, so its class may not be there yet as this one loads. */
const readingOnce = once(() => new ActivityReading());

/** Where her row has `resident` drawn at crowd time `seconds` into `out`, before the crowd keeps bodies apart; false when it does not. */
export function drawnAt(state: CityState, resident: number, seconds: number, out: { x: number; z: number }): boolean {
  // Read as if no knock or arrest hid her: a peer that hears the log late already knows of ones to come, and must write the same row.
  const reading = readingOnce();
  const hidden = state.hiddenUntilTick[resident]!;
  state.hiddenUntilTick[resident] = 0;
  readActivity(state, resident, seconds, reading);
  state.hiddenUntilTick[resident] = hidden;
  const spot = reading.placed ? reading : state.pose;
  if (!reading.placed && !legPose(state, resident, seconds, state.pose)) return false;
  out.x = spot.x;
  out.z = spot.z;
  return true;
}

const base = { x: 0, z: 0 };

/** `resident`, whose row was just written, is drawn from tick `tick` on at (x, z) and comes from there to where the row has her over `ASIDE_SECONDS`. */
export function setAside(state: CityState, resident: number, x: number, z: number, tick: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  clearAside(state, resident);
  state.ints[row + RESIDENT_INT.asideTick] = tick;
  if (!drawnAt(state, resident, tick / DECISION_HZ, base)) return;
  state.ints[row + RESIDENT_INT.asideX] = Math.round((x - base.x) * CENTIMETRES_PER_METRE);
  state.ints[row + RESIDENT_INT.asideZ] = Math.round((z - base.z) * CENTIMETRES_PER_METRE);
}

export function clearAside(state: CityState, resident: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  state.ints[row + RESIDENT_INT.asideX] = 0;
  state.ints[row + RESIDENT_INT.asideZ] = 0;
  state.ints[row + RESIDENT_INT.asideTick] = 0;
}
