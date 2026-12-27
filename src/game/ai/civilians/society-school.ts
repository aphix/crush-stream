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
import { bringAlong, hasTimeBeforeShift, minderAtHome, olderPupilAtHome, smallPupilAtHome } from "./society-children.ts";
import { longestWalkOutTicks } from "./society-aisle.ts";
import { walkMetres } from "./society-cars.ts";
import { ageOf } from "./society-day.ts";
import { isFuneralDay } from "./society-funerals.ts";
import { VENUE } from "./society-venues.ts";

/** Pupils are at the door this long before school starts, and a household up to this much earlier by its number, so they do not all come at once. Whoever would miss all but this many hours of the day stays at home. */
const SCHOOL_LEAD_TICKS = 5 * TICKS_PER_GAME_MINUTE;
const HOUSEHOLD_SPREAD_TICKS = 15 * TICKS_PER_GAME_MINUTE;
const LEAST_LESSON_HOURS = 1.5;
/** They leave over this long once it is out, and a grown-up who brought one stands at the door this long. */
const LEAVING_SPREAD_TICKS = 10 * TICKS_PER_GAME_MINUTE;
const DROP_OFF_TICKS = 4 * TICKS_PER_GAME_MINUTE;
/** Nobody whose shift starts within this many hours brings a child to school or fetches one. */
const SCHOOL_RUN_HOURS = 4;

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
  if ((intAt(state, pupil, RESIDENT_INT.flags) & (FLAG.cast | FLAG.injured)) !== 0 || state.closedUntilTick[school]! > tick || isFuneralDay(state, pupil, tick)) return NEVER_TICK;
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

/** A pupil at home this close to the time she has to leave does not go out for anything else first. */
const SCHOOL_MORNING_TICKS = 4 * TICKS_PER_GAME_HOUR;

/** Ticks `pupil` has left at home before school, or 0 when it is not so near that she waits for it there. */
export function schoolMorningTicks(state: CityState, pupil: number, tick: number, current: number): number {
  if (current !== intAt(state, pupil, RESIDENT_INT.home)) return 0;
  const left = schoolLeaveTick(state, pupil, current, tick) - tick;
  return left <= SCHOOL_MORNING_TICKS ? left : 0;
}

/** Whoever fetches a child is at the school this long before she comes out, and goes on after this long if she does not. */
const FETCH_LEAD_TICKS = 5 * TICKS_PER_GAME_MINUTE;

/** The small child at school whom someone of household `home` has yet to be sent for; none when there is none, or somebody is on the way. */
function childToFetch(state: CityState, home: number, school: number, tick: number): number {
  const day = dayOf(tick, state.startHour);
  let child = NO_PLACE;
  for (let other = state.cast.length; other < state.capacity; other++) {
    if (intAt(state, other, RESIDENT_INT.home) !== home || intAt(state, other, RESIDENT_INT.place) !== school || intAt(state, other, RESIDENT_INT.alive) === 0) continue;
    const purpose = intAt(state, other, RESIDENT_INT.legPurpose);
    if (purpose === PURPOSE.schoolRun) return NO_PLACE;
    if (child === NO_PLACE && purpose === PURPOSE.school && intAt(state, other, RESIDENT_INT.nextDecisionTick) > tick && ageOf(state, other, day) < ALONE_AGE) child = other;
  }
  return child;
}

/** The tick `grownUp` has to leave home at to be at the school's door as a small child of the household comes out; `NEVER_TICK` when she is not at home, has work to go to, or nobody is to be fetched. */
export function fetchLeaveTick(state: CityState, grownUp: number, from: number, tick: number): number {
  const school = state.venues.byVenue[VENUE.school]![0];
  if (school === undefined || from !== intAt(state, grownUp, RESIDENT_INT.home) || ageOf(state, grownUp, dayOf(tick, state.startHour)) < ADULT_AGE) return NEVER_TICK;
  const child = childToFetch(state, from, school, tick);
  if (child === NO_PLACE || !hasTimeBeforeShift(state, grownUp, tick, SCHOOL_RUN_HOURS)) return NEVER_TICK;
  const metres = walkMetres(state, from, school);
  const walk = Math.ceil((metres / state.floats[grownUp * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ);
  const out = intAt(state, child, RESIDENT_INT.nextDecisionTick);
  return metres < 0 || tick + walk > out ? NEVER_TICK : out - walk - FETCH_LEAD_TICKS;
}

/** `grownUp` sets out from home to fetch a small child from school, if it is time; the child's own decision as she comes out takes the two of them home (`minorDay`). */
export function fetchFromSchool(state: CityState, grownUp: number, tick: number, current: number): boolean {
  if (tick < fetchLeaveTick(state, grownUp, current, tick)) return false;
  return sendResidentTo(state, grownUp, tick, state.venues.byVenue[VENUE.school]![0]!, PURPOSE.schoolRun, 2 * FETCH_LEAD_TICKS + DROP_OFF_TICKS);
}

/** School is due for `pupil`, at `current`: she goes and stays until it is out, a small child by the hand of a grown-up who is free at home or of an older pupil of the household, else on her own. False when it is not due. */
export function goToSchool(state: CityState, pupil: number, tick: number, current: number): boolean {
  if (tick < schoolLeaveTick(state, pupil, current, tick)) return false;
  const school = state.venues.byVenue[VENUE.school]![0]!;
  // A household's pupils come out together.
  const out = schoolStart(state, school, dayOf(tick, state.startHour)) + state.venues.openHours[school]! * TICKS_PER_GAME_HOUR + (intAt(state, pupil, RESIDENT_INT.home) % LEAVING_SPREAD_TICKS);
  if (ageOf(state, pupil, dayOf(tick, state.startHour)) < ALONE_AGE) {
    const minder = minderAtHome(state, pupil, tick, SCHOOL_RUN_HOURS);
    if (minder !== NO_PLACE && sendResidentTo(state, minder, tick, school, PURPOSE.schoolRun, DROP_OFF_TICKS, pupil)) {
      bringAlong(state, minder, pupil, tick, PURPOSE.school, out);
      return true;
    }
    const older = olderPupilAtHome(state, pupil, tick);
    if (older !== NO_PLACE && leadToSchool(state, older, pupil, tick, school, out)) return true;
  } else {
    const small = smallPupilAtHome(state, pupil, tick);
    if (small !== NO_PLACE && minderAtHome(state, small, tick, SCHOOL_RUN_HOURS) === NO_PLACE && leadToSchool(state, pupil, small, tick, school, out)) return true;
  }
  return startSchoolDay(state, pupil, tick, school, out, NO_PLACE);
}

/** The two set off for school together, `small` by the hand of `older`. */
function leadToSchool(state: CityState, older: number, small: number, tick: number, school: number, out: number): boolean {
  if (!startSchoolDay(state, older, tick, school, out, small)) return false;
  bringAlong(state, older, small, tick, PURPOSE.school, out);
  return true;
}

/** `pupil` sets off for school and stays until it is `out`, with a small child `along` or none. */
function startSchoolDay(state: CityState, pupil: number, tick: number, school: number, out: number, along: number): boolean {
  if (!sendResidentTo(state, pupil, tick, school, PURPOSE.school, out - tick, along)) return false;
  const base = pupil * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(state.ints[base + RESIDENT_INT.arriveTick]! + 1, out);
  return true;
}
