import { ADULT_AGE, ALONE_AGE, SCHOOL_AGE, WALK_AGE } from "./civilian-ages.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { FLAG, HOURS_PER_GAME_DAY, LATERAL_MAX, NEED, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { BODY_GAP } from "./civilian-crowd-constants.ts";
import { ageOf, isNamed, isOffStreet, markDirty, type CityState } from "./civilian-state.ts";
import { isFuneralDay } from "./society-funerals.ts";
import { shiftStartOf } from "./society-hours.ts";

/** A child walks this far (m) to the side of the grown-up's line: a body's width and a little, hand in hand. */
export const HAND_GAP = BODY_GAP + 0.02;
/** Not to be taken anywhere, nor to take anyone: in hospital, in custody, ill, a named resident with a story of their own. */
export const NOT_FREE = FLAG.hurt | FLAG.custody | FLAG.injured | FLAG.cast;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `person` is in at home `home` at `tick`, theirs, at a meal or with nothing on, and could go out from it. */
export function isInAt(state: CityState, person: number, home: number, tick: number): boolean {
  const base = person * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (ints[base + RESIDENT_INT.home] !== home || ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.species] !== SPECIES.person) return false;
  return (ints[base + RESIDENT_INT.flags]! & NOT_FREE) === 0 && ints[base + RESIDENT_INT.place] === home && tick >= ints[base + RESIDENT_INT.arriveTick]! && (ints[base + RESIDENT_INT.legPurpose] === NEED.rest || ints[base + RESIDENT_INT.legPurpose] === NEED.food);
}

/** Whether `person` has no shift that starts within `hours`. */
export function hasTimeBeforeShift(state: CityState, person: number, tick: number, hours: number): boolean {
  return intAt(state, person, RESIDENT_INT.work) === NO_PLACE || (shiftStartOf(state, person) - hourOfDay(tick, state.startHour) + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY >= hours;
}

/** The grown-up who can bring small `child` somewhere from their home now, with `hours` to spare before a shift: the parent if free, else the first of the household who is; none when nobody is. */
export function minderAtHome(state: CityState, child: number, tick: number, hours: number, suits: (minder: number) => boolean = () => true): number {
  const home = intAt(state, child, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  let first = NO_PLACE;
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (!isInAt(state, other, home, tick) || ageOf(state, other, day) < ADULT_AGE || !hasTimeBeforeShift(state, other, tick, hours) || isFuneralDay(state, other, tick)) continue;
    const parent = other === intAt(state, child, RESIDENT_INT.parent);
    if ((!parent && first !== NO_PLACE) || !suits(other)) continue;
    if (parent) return other;
    first = other;
  }
  return first;
}

/** A brother or sister of `child`, or another pupil of the household, who is at home and old enough to lead her to school; none when there is none, or each leads one already. */
export function olderPupilAtHome(state: CityState, child: number, tick: number): number {
  const home = intAt(state, child, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (other !== child && isInAt(state, other, home, tick) && intAt(state, other, RESIDENT_INT.charge) === NO_PLACE && isOlderPupil(state, other, day)) return other;
  }
  return NO_PLACE;
}

/** A child of `older`'s household who is at home and too small to walk to school alone; none when there is none. */
export function smallPupilAtHome(state: CityState, older: number, tick: number): number {
  const home = intAt(state, older, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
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

/** Whether small children are at home `home` at `tick` with no grown-up in, or on the way there, `but` left out of account. */
export function areChildrenAlone(state: CityState, home: number, tick: number, but: number = NO_PLACE): boolean {
  const day = dayOf(tick, state.startHour);
  let small = false;
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (other === but || intAt(state, other, RESIDENT_INT.home) !== home || intAt(state, other, RESIDENT_INT.place) !== home || !isAbout(state, other, tick)) continue;
    const age = ageOf(state, other, day);
    if (age >= ADULT_AGE) return false;
    if (age < ALONE_AGE && intAt(state, other, RESIDENT_INT.arriveTick) <= tick) small = true;
  }
  return small;
}

/** `grownUp` has no child by the hand any more. */
export function letGoOfChild(state: CityState, grownUp: number): void {
  const row = grownUp * RESIDENT_INT_STRIDE + RESIDENT_INT.charge;
  const child = state.ints[row]!;
  if (child === NO_PLACE) return;
  if (intAt(state, child, RESIDENT_INT.guardian) === grownUp) state.ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] = NO_PLACE;
  state.ints[row] = NO_PLACE;
  markDirty(state, child);
  markDirty(state, grownUp);
}

/** A living person, neither in hospital nor in custody, nor off in a car with the police behind her. */
function isAbout(state: CityState, person: number, tick: number): boolean {
  if (isOffStreet(state, person, tick)) return false;
  return intAt(state, person, RESIDENT_INT.alive) === 1 && intAt(state, person, RESIDENT_INT.species) === SPECIES.person && (intAt(state, person, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) === 0;
}

/**
 * Whether the small children of `person`'s home need her at `tick`: they are alone there, or she is in with them and it is hers to stay: of the grown-ups there who are not off out with others already,
 * one a day in turn; whoever is older than they are when there is no grown-up.
 */
export function mindsChildren(state: CityState, person: number, tick: number): boolean {
  const home = intAt(state, person, RESIDENT_INT.home);
  if (intAt(state, person, RESIDENT_INT.place) !== home) return areChildrenAlone(state, home, tick);
  const day = dayOf(tick, state.startHour);
  let small = false;
  let grown = 0;
  let before = 0;
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (intAt(state, other, RESIDENT_INT.home) !== home || intAt(state, other, RESIDENT_INT.place) !== home || intAt(state, other, RESIDENT_INT.arriveTick) > tick || !isAbout(state, other, tick)) continue;
    const age = ageOf(state, other, day);
    if (age < ALONE_AGE) small = true;
    if (age < ADULT_AGE || intAt(state, other, RESIDENT_INT.groupLead) !== NO_PLACE) continue;
    grown++;
    if (other < person) before++;
  }
  return small && (grown === 0 || (ageOf(state, person, day) >= ADULT_AGE && day % grown === before));
}

/** `child` walks by `grownUp`'s hand, a body's width and a little to the side of her line. */
export function takeHand(state: CityState, grownUp: number, child: number): void {
  state.ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] = grownUp;
  state.ints[grownUp * RESIDENT_INT_STRIDE + RESIDENT_INT.charge] = child;
  const side = state.floats[grownUp * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral]!;
  state.floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = side > 0 ? side - HAND_GAP : Math.min(LATERAL_MAX, side + HAND_GAP);
  markDirty(state, child);
  markDirty(state, grownUp);
}

/** The small children among the first `count` of `party`, who have just set out together, each by the hand of someone old enough who leads nobody else. */
export function joinHands(state: CityState, party: Int32Array, count: number, tick: number): void {
  const day = dayOf(tick, state.startHour);
  for (let at = 0; at < count; at++) {
    const child = party[at]!;
    if (ageOf(state, child, day) >= ALONE_AGE) continue;
    for (let by = 0; by < count; by++) {
      const hand = party[by]!;
      const led = intAt(state, hand, RESIDENT_INT.charge);
      if (ageOf(state, hand, day) < ALONE_AGE || (led !== NO_PLACE && led !== child && intAt(state, led, RESIDENT_INT.guardian) === hand)) continue;
      takeHand(state, hand, child);
      break;
    }
  }
}

/** The pace `child` holds the grown-up she is with to: a baby is pushed at any pace. */
export function paceWith(state: CityState, child: number, tick: number, pace: number): number {
  return ageOf(state, child, dayOf(tick, state.startHour)) < WALK_AGE ? pace : Math.min(pace, state.floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!);
}
