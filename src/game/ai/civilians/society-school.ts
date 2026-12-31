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
  SHARED_DRIVE_METRES,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { ageOf, isNamed, markDirty, type CityState } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import { hasTimeBeforeShift, minderAtHome } from "./society-children.ts";
import { longestWalkOutTicks } from "./society-aisle.ts";
import { ticksSavedByCar, walkMetres } from "./society-cars.ts";
import { isFuneralDay } from "./society-funerals.ts";
import { isSweeping } from "./society-litter.ts";
import { VENUE } from "./society-venues.ts";

/** Pupils are at the door this long before school starts, and a household up to this much earlier by its number, so they do not all come at once. Whoever would miss all but this many hours of the day stays at home. */
const SCHOOL_LEAD_TICKS = 5 * TICKS_PER_GAME_MINUTE;
const HOUSEHOLD_SPREAD_TICKS = 15 * TICKS_PER_GAME_MINUTE;
const LEAST_LESSON_HOURS = 1.5;
/** They leave over this long once it is out, and a grown-up who brought one stands at the door this long. */
const LEAVING_SPREAD_TICKS = 10 * TICKS_PER_GAME_MINUTE;
export const DROP_OFF_TICKS = 4 * TICKS_PER_GAME_MINUTE;
/** Nobody whose shift starts within this many hours brings a child to school or fetches one. */
export const SCHOOL_RUN_HOURS = 4;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The tick the school's day begins on game day `day`; the city's one school is the first of its venue. */
function schoolStart(state: CityState, school: number, day: number): number {
  return day * TICKS_PER_GAME_DAY + (state.venues.opensAt[school]! - state.startHour) * TICKS_PER_GAME_HOUR;
}

/** The tick `pupil` comes out of `school` on the day of `tick`: a household's pupils together. */
export function schoolOutTick(state: CityState, pupil: number, school: number, tick: number): number {
  return schoolStart(state, school, dayOf(tick, state.startHour)) + state.venues.openHours[school]! * TICKS_PER_GAME_HOUR + (intAt(state, pupil, RESIDENT_INT.home) % LEAVING_SPREAD_TICKS);
}

/** The tick `pupil` has to leave `from` at for the next school day (Monday to Friday) she can still get to from `tick` on; `NEVER_TICK` for someone who is not of school age, is ill, or is there already. */
export function schoolLeaveTick(state: CityState, pupil: number, from: number, tick: number, byFoot = false): number {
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
    const leaves = start - walk - SCHOOL_LEAD_TICKS - (intAt(state, pupil, RESIDENT_INT.home) % HOUSEHOLD_SPREAD_TICKS);
    if (byFoot || age >= ALONE_AGE) return leaves;
    // Later by car, but only once whoever drives has promised to be there then (`schoolDrive`).
    planDrive(state, pupil, from, school, metres, leaves, tick);
    return drive.by !== NO_PLACE && intAt(state, drive.by, RESIDENT_INT.nextDecisionTick) > drive.at ? drive.at : leaves;
  }
  return NEVER_TICK;
}

/** Who drives a small pupil to school, `NO_PLACE` when she walks, and the tick they set out at (`schoolDrive`). */
const drive = { by: NO_PLACE, at: NEVER_TICK };

/** Small `pupil` would have to walk the `metres` from `from` to `school` from tick `leaves` on: `drive` is the first grown-up at home with a car for it and no shift too soon after, a parent of hers before the others. */
function planDrive(state: CityState, pupil: number, from: number, school: number, metres: number, leaves: number, tick: number): void {
  drive.by = NO_PLACE;
  drive.at = NEVER_TICK;
  if (metres < SHARED_DRIVE_METRES || leaves === NEVER_TICK) return;
  const walk = Math.ceil((metres / state.floats[pupil * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ);
  drive.by = minderAtHome(state, pupil, tick, SCHOOL_RUN_HOURS, (minder) => {
    const saved = ticksSavedByCar(state, minder, from, school, PURPOSE.schoolRun, walk, tick);
    if (saved === 0 || !hasTimeBeforeShift(state, minder, leaves + saved, SCHOOL_RUN_HOURS)) return false;
    drive.at = leaves + saved;
    return true;
  });
}

/** Who drives small `pupil`, at `home`, to `school`, and when: she and the driver stay in until then. */
export function schoolDrive(state: CityState, pupil: number, home: number, school: number, tick: number): Readonly<typeof drive> {
  // From when she would have to walk: `schoolLeaveTick` has the drive's saving in it already once the driver has promised.
  planDrive(state, pupil, home, school, walkMetres(state, home, school), schoolLeaveTick(state, pupil, home, tick, true), tick);
  const next = drive.by * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick;
  if (drive.by !== NO_PLACE && drive.at > tick && state.ints[next]! <= drive.at) {
    state.ints[next] = drive.at + 1;
    markDirty(state, drive.by);
  }
  return drive;
}

/** A pupil at home this close to the time she has to leave does not go out for anything else first. */
const SCHOOL_MORNING_TICKS = 4 * TICKS_PER_GAME_HOUR;

/** Ticks `pupil` has left at home before school, or 0 when it is not so near that she waits for it there. */
export function schoolMorningTicks(state: CityState, pupil: number, tick: number, current: number): number {
  if (current !== intAt(state, pupil, RESIDENT_INT.home)) return 0;
  const left = schoolLeaveTick(state, pupil, current, tick) - tick;
  return left <= SCHOOL_MORNING_TICKS ? left : 0;
}

/** Whoever fetches a child is at the school this long before she comes out; one who has stayed there goes to the door this long before, ahead of its last quarter of an hour, when it lets no guest stay. If the child does not come they go on after this long. */
const FETCH_LEAD_TICKS = 5 * TICKS_PER_GAME_MINUTE;
const DOOR_WAIT_TICKS = 30 * TICKS_PER_GAME_MINUTE;
export const FETCH_STAY_TICKS = DOOR_WAIT_TICKS + FETCH_LEAD_TICKS + DROP_OFF_TICKS;

/** The small child at school whom someone of household `home` has yet to be sent for; none when there is none, or somebody is on the way. */
function childToFetch(state: CityState, home: number, school: number, tick: number): number {
  const day = dayOf(tick, state.startHour);
  let child = NO_PLACE;
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (intAt(state, other, RESIDENT_INT.home) !== home || intAt(state, other, RESIDENT_INT.place) !== school || intAt(state, other, RESIDENT_INT.alive) === 0) continue;
    const purpose = intAt(state, other, RESIDENT_INT.legPurpose);
    if (purpose === PURPOSE.schoolRun) return NO_PLACE;
    if (child === NO_PLACE && purpose === PURPOSE.school && intAt(state, other, RESIDENT_INT.nextDecisionTick) > tick && ageOf(state, other, day) < ALONE_AGE) child = other;
  }
  return child;
}

/** Whether a funeral, a school day or a child to fetch from school keeps `resident` from anything that takes `hours` from `tick` on. `letOut`: pupils are free from when the first of them come out. */
export function isSpokenFor(state: CityState, resident: number, tick: number, hours: number, letOut = false): boolean {
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (letOut && purpose === PURPOSE.school && intAt(state, resident, RESIDENT_INT.nextDecisionTick) <= tick + LEAVING_SPREAD_TICKS) return isFuneralDay(state, resident, tick);
  if (purpose === PURPOSE.school || purpose === PURPOSE.schoolRun || isFuneralDay(state, resident, tick)) return true;
  const from = intAt(state, resident, RESIDENT_INT.place);
  return Math.min(schoolLeaveTick(state, resident, from, tick), fetchLeaveTick(state, resident, from, tick)) < tick + hours * TICKS_PER_GAME_HOUR;
}

/** The tick `grownUp` has to leave `from` at (or, there already, go to the door) to be at the school's door as a small child of the household comes out; `NEVER_TICK` when she is at work or has a shift or a funeral to go to, or nobody is to be fetched. */
export function fetchLeaveTick(state: CityState, grownUp: number, from: number, tick: number): number {
  const school = state.venues.byVenue[VENUE.school]![0];
  if (school === undefined || from === intAt(state, grownUp, RESIDENT_INT.work) || isSweeping(state, grownUp, tick) || isFuneralDay(state, grownUp, tick)) return NEVER_TICK;
  const day = dayOf(tick, state.startHour);
  // Nobody is at school then: the household is not looked through.
  const allOut = schoolStart(state, school, day) + state.venues.openHours[school]! * TICKS_PER_GAME_HOUR + LEAVING_SPREAD_TICKS;
  if (tick >= allOut || weekdayOf(state, day) > FRIDAY || ageOf(state, grownUp, day) < ADULT_AGE || !hasTimeBeforeShift(state, grownUp, tick, SCHOOL_RUN_HOURS)) return NEVER_TICK;
  const child = childToFetch(state, intAt(state, grownUp, RESIDENT_INT.home), school, tick);
  if (child === NO_PLACE) return NEVER_TICK;
  const out = intAt(state, child, RESIDENT_INT.nextDecisionTick);
  if (from === school) return tick > out ? NEVER_TICK : out - DOOR_WAIT_TICKS;
  const metres = walkMetres(state, from, school);
  const walk = Math.ceil((metres / state.floats[grownUp * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ) + longestWalkOutTicks(state, grownUp, from);
  if (metres < 0) return NEVER_TICK;
  const trip = walk - ticksSavedByCar(state, grownUp, from, school, PURPOSE.schoolRun, walk, tick);
  return tick + trip > out ? NEVER_TICK : out - trip - FETCH_LEAD_TICKS;
}
