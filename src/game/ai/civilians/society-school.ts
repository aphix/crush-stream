import { ADULT_AGE, ALONE_AGE, SCHOOL_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import {
  DAYS_PER_WEEK,
  DECISION_HZ,
  FLAG,
  FRIDAY,
  NEVER_TICK,
  NO_PLACE,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { sendResidentTo } from "./civilian-plan.ts";
import type { CityState } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import { bringAlong, minderAtHome } from "./society-children.ts";
import { longestWalkOutTicks } from "./society-aisle.ts";
import { walkMetres } from "./society-cars.ts";
import { ageOf } from "./society-day.ts";
import { VENUE } from "./society-venues.ts";

/** Pupils are at the door this long before school starts, and a household up to this much earlier by its number, so they do not all come at once. Whoever would miss all but this many hours of the day stays at home. */
const SCHOOL_LEAD_TICKS = 5 * TICKS_PER_GAME_MINUTE;
const HOUSEHOLD_SPREAD_TICKS = 15 * TICKS_PER_GAME_MINUTE;
const LEAST_LESSON_HOURS = 1.5;
/** They leave over this long once it is out, and a grown-up who brought one stands at the door this long. */
const LEAVING_SPREAD_TICKS = 10 * TICKS_PER_GAME_MINUTE;
const DROP_OFF_TICKS = 4 * TICKS_PER_GAME_MINUTE;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The tick the school's day begins on game day `day`; the city's one school is the first of its venue. */
function schoolStart(state: CityState, school: number, day: number): number {
  return day * TICKS_PER_GAME_DAY + (state.venues.opensAt[school]! - state.startHour) * TICKS_PER_GAME_HOUR;
}

/** The tick `pupil` has to leave `from` at for the next school day (Monday to Friday) she can still get to from `tick` on; `NEVER_TICK` for someone who is not of school age, is ill, or is there already. */
export function schoolLeaveTick(state: CityState, pupil: number, from: number, tick: number): number {
  const day = dayOf(tick, state.startHour);
  const age = ageOf(state, pupil, day);
  const school = state.venues.byVenue[VENUE.school]![0];
  if (age < SCHOOL_AGE || age >= ADULT_AGE || school === undefined || from === school) return NEVER_TICK;
  if ((intAt(state, pupil, RESIDENT_INT.flags) & (FLAG.cast | FLAG.injured)) !== 0 || state.closedUntilTick[school]! > tick) return NEVER_TICK;
  const metres = walkMetres(state, from, school);
  if (metres < 0) return NEVER_TICK;
  const walk = Math.ceil((metres / state.floats[pupil * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ) + longestWalkOutTicks(state, pupil, from);
  const lessons = (state.venues.openHours[school]! - LEAST_LESSON_HOURS) * TICKS_PER_GAME_HOUR;
  for (let ahead = 0; ahead < DAYS_PER_WEEK; ahead++) {
    const start = schoolStart(state, school, day + ahead);
    if (weekdayOf(state, day + ahead) > FRIDAY || tick + walk > start + lessons) continue;
    return start - walk - SCHOOL_LEAD_TICKS - (intAt(state, pupil, RESIDENT_INT.home) % HOUSEHOLD_SPREAD_TICKS);
  }
  return NEVER_TICK;
}

/** School is due for `pupil`, at `current`: she goes and stays until it is out, a small child by the hand of a grown-up who is free at home, else on her own. False when it is not due. */
export function goToSchool(state: CityState, pupil: number, tick: number, current: number): boolean {
  if (tick < schoolLeaveTick(state, pupil, current, tick)) return false;
  const school = state.venues.byVenue[VENUE.school]![0]!;
  const day = dayOf(tick, state.startHour);
  const out = schoolStart(state, school, day) + state.venues.openHours[school]! * TICKS_PER_GAME_HOUR + (pupil % LEAVING_SPREAD_TICKS);
  const minder = ageOf(state, pupil, day) < ALONE_AGE ? minderAtHome(state, pupil, tick) : NO_PLACE;
  if (minder !== NO_PLACE && sendResidentTo(state, minder, tick, school, PURPOSE.schoolRun, DROP_OFF_TICKS, pupil)) {
    bringAlong(state, minder, pupil, tick, PURPOSE.school, out);
    return true;
  }
  if (!sendResidentTo(state, pupil, tick, school, PURPOSE.school, out - tick)) return false;
  const base = pupil * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(state.ints[base + RESIDENT_INT.arriveTick]! + 1, out);
  return true;
}
