import { clamp01 } from "../../kernel/scalar.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import {
  DWELL_MINUTES,
  HOURS_PER_GAME_DAY,
  HOUR_WEIGHTS,
  LUNCH_HUNGER,
  MINUTES_PER_GAME_HOUR,
  NEED,
  NEED_COUNT,
  NEED_RATE_PER_HOUR,
  RATE_SPREAD,
  RELIEF_PER_MINUTE,
  RESIDENT_FLOAT,
  SHIFT_HOURS_AFTER,
  SHIFT_HOURS_BEFORE,
  START_NEED_MAX,
  STAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
  WORK_OFF_SHIFT,
} from "./civilian-constants.ts";

/** How much the hour of the day favours acting on a need; work is by the resident's own shift. */
export function needWeight(need: number, hour: number, shiftStart: number): number {
  if (need !== NEED.work) return HOUR_WEIGHTS[need]![hour]!;
  const sinceWindowOpened = (hour - shiftStart + SHIFT_HOURS_BEFORE + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY;
  return sinceWindowOpened < SHIFT_HOURS_BEFORE + SHIFT_HOURS_AFTER ? 1 : WORK_OFF_SHIFT;
}

/** The rung each need stands on for somebody with no home (`NEED`'s order): food and sleep first, then a quiet corner to be safe in, then company, then work and things of her own. */
const RUNGS = [0, 0, 3, 2, 3, 1] as const;
/** The rung of whatever is only for pleasure. */
export const PLEASURE_RUNG = 2;
/** A need under this is met. */
const MET = 0.45;
/** What stands on the lowest rung pulls so much harder on somebody with no home than on anybody else. */
const BASE_PULL = 1.7;

export const rungOf = (need: number): number => RUNGS[need]!;

/** How much anything on `rung` counts to somebody with no home whose needs are `needs`: food and sleep more than to others; what is higher in full once every need below it is met, and not at all while one of them is at its worst. */
export function ladderShare(needs: Float32Array, rung: number): number {
  let share = rung === 0 ? BASE_PULL : 1;
  for (let below = 0; below < NEED_COUNT; below++) if (RUNGS[below]! < rung) share *= 1 - Math.max(0, (needs[below]! - MET) / (1 - MET));
  return share;
}

/** Writes into `out` the needs at `tick` of a resident whose needs stood as stored in `floats` at `fromTick`, who walked to `arriveTick` and has dwelt since on a stay that eases them like row `stay` of `RELIEF_PER_MINUTE` (rest by the less the more drunk she went to bed). */
export function evolveNeeds(floats: Float32Array, floatBase: number, fromTick: number, arriveTick: number, tick: number, stay: number, out: Float32Array): void {
  const risingHours = Math.max(0, Math.min(tick, arriveTick) - fromTick) / TICKS_PER_GAME_HOUR;
  const dwellMinutes = Math.max(0, tick - arriveTick) / TICKS_PER_GAME_MINUTE;
  const relief = RELIEF_PER_MINUTE[stay]!;
  const hasLunch = dwellMinutes > 0 && (stay === PLACE_KIND.work || stay === STAY.school);
  for (let need = 0; need < NEED_COUNT; need++) {
    const rate = floats[floatBase + RESIDENT_FLOAT.rates + need]!;
    const eased = relief[need]! * dwellMinutes * (need === NEED.rest ? 1 - floats[floatBase + RESIDENT_FLOAT.sleepLoss]! : 1);
    // Full is full: what a long walk would add over it is no debt to work off.
    const onArrival = Math.min(1, floats[floatBase + RESIDENT_FLOAT.needs + need]! + rate * risingHours);
    const since = (rate * dwellMinutes) / MINUTES_PER_GAME_HOUR;
    out[need] = hasLunch && need === NEED.food ? hungerWithLunch(onArrival, since) : clamp01(onArrival + since - eased);
  }
}

/** The hunger of somebody who came in with `before` and has grown `since` hungrier: gone each time it reaches `LUNCH_HUNGER`, when she eats what she brought. */
function hungerWithLunch(before: number, since: number): number {
  const untilLunch = Math.max(0, LUNCH_HUNGER - before);
  return since < untilLunch ? before + since : (since - untilLunch) % LUNCH_HUNGER;
}

/** A resident's own rise rates (within `RATE_SPREAD` of the common ones) and a first set of needs, from the resident's draws. */
export function rollNeeds(floats: Float32Array, floatBase: number, draw: () => number): void {
  for (let need = 0; need < NEED_COUNT; need++) {
    floats[floatBase + RESIDENT_FLOAT.rates + need] = NEED_RATE_PER_HOUR[need]! * (1 + (draw() * 2 - 1) * RATE_SPREAD);
    floats[floatBase + RESIDENT_FLOAT.needs + need] = draw() * START_NEED_MAX;
  }
}

/** Ticks a dwell at a place of `kind` lasts for a draw `unit` in [0, 1). */
export function dwellTicksOf(kind: number, unit: number): number {
  const range = DWELL_MINUTES[kind]!;
  return Math.round((range[0] + (range[1] - range[0]) * unit) * TICKS_PER_GAME_MINUTE);
}

/** The need that reads highest now, or -1 when none is over `level`; `except` is left out. */
export function topNeed(needs: Float32Array, level: number, except = -1): number {
  let top = -1;
  let height = level;
  for (let need = 0; need < NEED_COUNT; need++) {
    if (need === except || needs[need]! < height) continue;
    height = needs[need]!;
    top = need;
  }
  return top;
}
