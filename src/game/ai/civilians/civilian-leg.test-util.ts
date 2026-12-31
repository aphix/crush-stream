import { legPositionAtClock, type LegPose } from "./civilian-leg.ts";
import type { CityState } from "./civilian-state.ts";

/** `legPositionAtClock` at crowd second `seconds`. */
export function legPositionAt(state: CityState, resident: number, seconds: number, out: LegPose): boolean {
  out.clock = seconds;
  return legPositionAtClock(state, resident, out);
}
