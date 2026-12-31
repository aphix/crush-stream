import { ACTIVITY } from "./civilian-activity.ts";
import { hypot2At } from "../../kernel/physics-core.js";
import { CENTIMETRES_PER_METRE, DECISION_HZ, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { legPoseAtClock } from "./civilian-leg.ts";
import { markDirty, type CityState } from "./civilian-state.ts";

/** What someone does part way through a leg or a stay, in `RESIDENT_INT.cue`. */
export const CUE = { none: 0, shots: 1, flirt: 2, quarrel: 3, blows: 4, raceWon: 5, antic: 6 } as const;

/** While she is at an act the cue is spent, and holds what is so of the act, as bits: it is done on a car, and somebody has called the police about it. */
export const ACT_FLAG = { onCar: 8, complainedOf: 16 } as const;

/** How fast (m/s) she goes from her walk to where she does something silly, and how long (ticks) stepping up on a car takes. */
export const ANTIC_PACE = 1.2;
export const CLIMB_TICKS = 4;

/** The way (x, z) from somebody's walk to where she does something silly, and its length (`hypot2At`). */
const aside = new Float64Array(3);

/** How many ticks `resident`, held in the street for an act, takes from her walk to where she does it. */
export function ticksToSpot(state: CityState, resident: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  if ((state.ints[base + RESIDENT_INT.cue]! & ACT_FLAG.onCar) !== 0) return CLIMB_TICKS;
  state.pose.clock = state.ints[base + RESIDENT_INT.actTick]! / DECISION_HZ;
  if (!legPoseAtClock(state, resident, state.pose)) return 0;
  aside[0] = state.ints[base + RESIDENT_INT.actX]! / CENTIMETRES_PER_METRE - state.pose.x;
  aside[1] = state.ints[base + RESIDENT_INT.actZ]! / CENTIMETRES_PER_METRE - state.pose.z;
  hypot2At(aside, 0);
  return Math.ceil((aside[2]! / ANTIC_PACE) * DECISION_HZ);
}

/** Nothing is on `resident`'s mind, and she does nothing beside her leg or stay. */
export function clearCues(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.cueTick] = NEVER_TICK;
  state.ints[base + RESIDENT_INT.cue] = CUE.none;
  state.ints[base + RESIDENT_INT.act] = ACTIVITY.none;
}

export function setCue(state: CityState, resident: number, cue: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.cueTick] = tick;
  state.ints[base + RESIDENT_INT.cue] = cue;
  markDirty(state, resident);
}

/** `resident` does `activity` from tick `from` until `until`, on top of the leg or stay she is on. */
export function startAct(state: CityState, resident: number, activity: number, from: number, until: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.act] = activity;
  state.ints[base + RESIDENT_INT.actTick] = from;
  state.ints[base + RESIDENT_INT.actUntilTick] = until;
  markDirty(state, resident);
}

/** Whether `resident` is at such an activity at `tick`. */
export function isActing(state: CityState, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.act] !== ACTIVITY.none && tick >= state.ints[base + RESIDENT_INT.actTick]! && tick < state.ints[base + RESIDENT_INT.actUntilTick]!;
}
