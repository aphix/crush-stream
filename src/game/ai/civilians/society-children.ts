import { ADULT_AGE, ALONE_AGE, SCHOOL_AGE, WALK_AGE } from "./civilian-ages.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { FLAG, HOURS_PER_GAME_DAY, NEED, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { isFuneralDay } from "./society-funerals.ts";
import { shiftStartOf } from "./society-hours.ts";

/** Not to be taken anywhere, nor to take anyone: in hospital, in custody, ill, a named resident with a story of their own. */
export const NOT_FREE = FLAG.hurt | FLAG.custody | FLAG.injured | FLAG.cast;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `person` is in at home `home` at `tick`, theirs, and could go out from it. */
export function isInAt(state: CityState, person: number, home: number, tick: number): boolean {
  const base = person * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (ints[base + RESIDENT_INT.home] !== home || ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.species] !== SPECIES.person) return false;
  return (ints[base + RESIDENT_INT.flags]! & NOT_FREE) === 0 && ints[base + RESIDENT_INT.place] === home && tick >= ints[base + RESIDENT_INT.arriveTick]! && ints[base + RESIDENT_INT.legPurpose] === NEED.rest;
}

/** Whether `person` has no shift that starts within `hours`. */
export function hasTimeBeforeShift(state: CityState, person: number, tick: number, hours: number): boolean {
  return intAt(state, person, RESIDENT_INT.work) === NO_PLACE || (shiftStartOf(state, person) - hourOfDay(tick, state.startHour) + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY >= hours;
}

/** The grown-up who can bring small `child` somewhere from their home now, with `hours` to spare before a shift: the parent if free, else the first of the household who is; none when nobody is. */
export function minderAtHome(state: CityState, child: number, tick: number, hours: number): number {
  const home = intAt(state, child, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  let first = NO_PLACE;
  for (let other = state.cast.length; other < state.capacity; other++) {
    if (!isInAt(state, other, home, tick) || ageOf(state, other, day) < ADULT_AGE || !hasTimeBeforeShift(state, other, tick, hours) || isFuneralDay(state, other, tick)) continue;
    if (other === intAt(state, child, RESIDENT_INT.parent)) return other;
    if (first === NO_PLACE) first = other;
  }
  return first;
}

/** A brother or sister of `child`, or another pupil of the household, who is at home and old enough to lead her to school; none when there is none, or each leads one already. */
export function olderPupilAtHome(state: CityState, child: number, tick: number): number {
  const home = intAt(state, child, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  for (let other = state.cast.length; other < state.capacity; other++) {
    if (other !== child && isInAt(state, other, home, tick) && intAt(state, other, RESIDENT_INT.charge) === NO_PLACE && isOlderPupil(state, other, day)) return other;
  }
  return NO_PLACE;
}

/** A child of `older`'s household who is at home and too small to walk to school alone; none when there is none. */
export function smallPupilAtHome(state: CityState, older: number, tick: number): number {
  const home = intAt(state, older, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  for (let other = state.cast.length; other < state.capacity; other++) {
    const age = other === older || !isInAt(state, other, home, tick) ? ADULT_AGE : ageOf(state, other, day);
    if (age >= SCHOOL_AGE && age < ALONE_AGE) return other;
  }
  return NO_PLACE;
}

/** Whether `person` is of school age and old enough to go alone, and to lead a small one. */
export function isOlderPupil(state: CityState, person: number, day: number): boolean {
  const age = ageOf(state, person, day);
  return age >= ALONE_AGE && age < ADULT_AGE;
}

/** The pace `child` holds the grown-up she is with to: a baby is pushed at any pace. */
export function paceWith(state: CityState, child: number, tick: number, pace: number): number {
  return ageOf(state, child, dayOf(tick, state.startHour)) < WALK_AGE ? pace : Math.min(pace, state.floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!);
}
