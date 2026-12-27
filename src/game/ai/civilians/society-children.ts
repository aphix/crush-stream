import { ADULT_AGE, ALONE_AGE, SCHOOL_AGE, WALK_AGE } from "./civilian-ages.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  FLAG,
  HOURS_PER_GAME_DAY,
  LATERAL_MAX,
  MAX_PATH_NODES,
  NEED,
  NO_PLACE,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  STREAM,
  TICKS_PER_GAME_HOUR,
} from "./civilian-constants.ts";
import { clearAside } from "./civilian-aside.ts";
import { BODY_GAP } from "./civilian-crowd-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { placeNow } from "./civilian-leg.ts";
import { VISIT_BASE } from "./civilian-names.ts";
import { leftSpotOf, planLeg, sendResidentTo, stayPut, takeSeat } from "./civilian-plan.ts";
import { logHistory, markDirty, type CityState } from "./civilian-state.ts";
import { evolveNeeds } from "./needs.ts";
import { isAsleep } from "./society-awake.ts";
import { clearDriveLeg } from "./society-cars.ts";
import { ageOf } from "./society-day.ts";
import { isFuneralDay } from "./society-funerals.ts";
import { shiftStartOf } from "./society-hours.ts";
import { goToSchool, schoolLeaveTick } from "./society-school.ts";
import { releaseSeat } from "./society-seats.ts";
import { VENUE } from "./society-venues.ts";

/** A small child at home is asked again this often what comes next. */
const HOME_TICKS = 2 * TICKS_PER_GAME_HOUR;
/** Small children go along on errands and meals between these hours, by this chance when somebody else grown-up is at home (always when nobody is), and only with someone whose shift, and before a school day only if it, is at least this many hours off. */
const OUTING_FROM_HOUR = 8;
const OUTING_TO_HOUR = 19;
const OUTING_CHANCE = 0.4;
const OUTING_SPARE_HOURS = 6;
/** A child walks this far (m) to the side of the grown-up's line: a body's width and a little, hand in hand. */
const HAND_GAP = BODY_GAP + 0.02;
/** Not to be taken anywhere, nor to take anyone: in hospital, in custody, ill, a named resident with a story of their own. */
const NOT_FREE = FLAG.hurt | FLAG.custody | FLAG.injured | FLAG.cast;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `person` is in at home `home` at `tick`, theirs, and could go out from it. */
function isInAt(state: CityState, person: number, home: number, tick: number): boolean {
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

function isOlderPupil(state: CityState, person: number, day: number): boolean {
  const age = ageOf(state, person, day);
  return age >= ALONE_AGE && age < ADULT_AGE;
}

/** The small child of `older`'s household whose school day at `school` is over at `tick` too, for `older` to lead home; none when there is none, or someone leads her already. */
function smallOneOut(state: CityState, older: number, school: number, tick: number): number {
  const home = intAt(state, older, RESIDENT_INT.home);
  const day = dayOf(tick, state.startHour);
  for (let other = state.cast.length; other < state.capacity; other++) {
    if (intAt(state, other, RESIDENT_INT.home) !== home || intAt(state, other, RESIDENT_INT.place) !== school || intAt(state, other, RESIDENT_INT.alive) === 0) continue;
    if (intAt(state, other, RESIDENT_INT.legPurpose) === PURPOSE.school && intAt(state, other, RESIDENT_INT.nextDecisionTick) <= tick && intAt(state, other, RESIDENT_INT.guardian) === NO_PLACE && ageOf(state, other, day) < ALONE_AGE) return other;
  }
  return NO_PLACE;
}

/** The small child `grownUp`, setting out from home for `place`, takes along; none when there is none to take, or she goes alone. */
export function childToTake(state: CityState, grownUp: number, place: number, purpose: number, tick: number): number {
  const hour = hourOfDay(tick, state.startHour);
  const day = dayOf(tick, state.startHour);
  if (hour < OUTING_FROM_HOUR || hour >= OUTING_TO_HOUR || purpose === PURPOSE.busAway || state.venues.venueOf[place] === VENUE.bar) return NO_PLACE;
  if (ageOf(state, grownUp, day) < ADULT_AGE || !hasTimeBeforeShift(state, grownUp, tick, OUTING_SPARE_HOURS)) return NO_PLACE;
  const home = intAt(state, grownUp, RESIDENT_INT.home);
  let child = NO_PLACE;
  let othersIn = 0;
  for (let other = state.cast.length; other < state.capacity; other++) {
    if (other === grownUp || !isInAt(state, other, home, tick)) continue;
    const age = ageOf(state, other, day);
    if (age >= ADULT_AGE) othersIn++;
    else if (child === NO_PLACE && age < ALONE_AGE && !isAsleep(state, other, tick)) child = other;
  }
  if (child === NO_PLACE || schoolLeaveTick(state, child, home, tick) - tick < OUTING_SPARE_HOURS * TICKS_PER_GAME_HOUR) return NO_PLACE;
  return othersIn === 0 || residentDraws(state.seed, grownUp, STREAM.outing, intAt(state, grownUp, RESIDENT_INT.decisionCount))() < OUTING_CHANCE ? child : NO_PLACE;
}

/** The pace `child` holds the grown-up she is with to: a baby is pushed at any pace. */
export function paceWith(state: CityState, child: number, tick: number, pace: number): number {
  return ageOf(state, child, dayOf(tick, state.startHour)) < WALK_AGE ? pace : Math.min(pace, state.floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!);
}

/** `child` comes along on the leg `grownUp` has just been given at `tick` (planned with her along): the same way at the same moments, by her side, for a stay of her own until tick `until`. */
export function bringAlong(state: CityState, grownUp: number, child: number, tick: number, purpose: number, until: number): void {
  const { ints, floats } = state;
  const base = child * RESIDENT_INT_STRIDE;
  const lead = grownUp * RESIDENT_INT_STRIDE;
  const left = leftSpotOf(state, child, placeNow(state, child, tick), tick);
  releaseSeat(state, child);
  clearDriveLeg(state, child);
  clearAside(state, child);
  for (const field of [RESIDENT_INT.fromPlace, RESIDENT_INT.place, RESIDENT_INT.departTick, RESIDENT_INT.arriveTick, RESIDENT_INT.pathCount]) ints[base + field] = ints[lead + field]!;
  for (let field: number = RESIDENT_INT.waitCount; field < RESIDENT_INT.leftSpot; field++) ints[base + field] = ints[lead + field]!;
  ints[base + RESIDENT_INT.leftSpot] = left;
  ints[base + RESIDENT_INT.legPurpose] = purpose;
  ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(ints[base + RESIDENT_INT.arriveTick]! + 1, until);
  ints[base + RESIDENT_INT.companion] = NO_PLACE;
  ints[base + RESIDENT_INT.decisionCount]!++;
  ints[base + RESIDENT_INT.flags] = (ints[base + RESIDENT_INT.flags]! & ~FLAG.fromOutside) | (ints[lead + RESIDENT_INT.flags]! & FLAG.fromOutside);
  ints[base + RESIDENT_INT.guardian] = grownUp;
  ints[lead + RESIDENT_INT.charge] = child;
  const nodes = grownUp * MAX_PATH_NODES;
  state.pathNodes.copyWithin(child * MAX_PATH_NODES, nodes, nodes + ints[lead + RESIDENT_INT.pathCount]!);
  state.pathDistance.copyWithin(child * MAX_PATH_NODES, nodes, nodes + ints[lead + RESIDENT_INT.pathCount]!);
  const side = floats[grownUp * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral]!;
  floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral] = side > 0 ? side - HAND_GAP : Math.min(LATERAL_MAX, side + HAND_GAP);
  floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed] = floats[grownUp * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  logHistory(state, child, VISIT_BASE + purpose, ints[base + RESIDENT_INT.place]!, tick);
  takeSeat(state, child, ints[base + RESIDENT_INT.place]!, purpose);
  markDirty(state, child);
  markDirty(state, grownUp);
}

/** Whether `grownUp` still has `child` along at `tick`, out somewhere at the same place; one at school is there without her until it is out. */
function isAlong(state: CityState, grownUp: number, child: number, tick: number): boolean {
  if (intAt(state, child, RESIDENT_INT.guardian) !== grownUp || intAt(state, grownUp, RESIDENT_INT.charge) !== child) return false;
  if (intAt(state, grownUp, RESIDENT_INT.alive) === 0 || intAt(state, child, RESIDENT_INT.alive) === 0) return false;
  if (((intAt(state, grownUp, RESIDENT_INT.flags) | intAt(state, child, RESIDENT_INT.flags)) & (FLAG.hurt | FLAG.custody)) !== 0) return false;
  return intAt(state, grownUp, RESIDENT_INT.place) === intAt(state, child, RESIDENT_INT.place) && (intAt(state, child, RESIDENT_INT.legPurpose) !== PURPOSE.school || intAt(state, child, RESIDENT_INT.nextDecisionTick) <= tick);
}

/** `grownUp`, done where she is, takes the child she has along home, a pupil whose school is out a small one of the household; false when she has none (left at school, or lost sight of): what she does then is her own. */
export function takeChargeHome(state: CityState, grownUp: number, tick: number, current: number): boolean {
  const base = grownUp * RESIDENT_INT_STRIDE;
  if (state.ints[base + RESIDENT_INT.charge] === NO_PLACE && state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.school) {
    const small = smallOneOut(state, grownUp, current, tick);
    state.ints[base + RESIDENT_INT.charge] = small;
    if (small !== NO_PLACE) state.ints[small * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] = grownUp;
  }
  const child = state.ints[base + RESIDENT_INT.charge]!;
  if (child === NO_PLACE) return false;
  const home = state.ints[base + RESIDENT_INT.home]!;
  if (current !== home && isAlong(state, grownUp, child, tick) && planLeg(state, grownUp, tick, home, NEED.rest, HOME_TICKS, false, child)) {
    bringAlong(state, grownUp, child, tick, NEED.rest, state.ints[base + RESIDENT_INT.arriveTick]! + HOME_TICKS);
    return true;
  }
  if (intAt(state, child, RESIDENT_INT.guardian) === grownUp) state.ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] = NO_PLACE;
  state.ints[base + RESIDENT_INT.charge] = NO_PLACE;
  markDirty(state, child);
  markDirty(state, grownUp);
  return false;
}

/** Someone of `child`'s household who waits at the door of `place` to take her home, or whose own school day there is over with hers; none when nobody came. */
function fetcherAt(state: CityState, child: number, place: number, tick: number): number {
  const home = intAt(state, child, RESIDENT_INT.home);
  for (let other = state.cast.length; other < state.capacity; other++) {
    if (intAt(state, other, RESIDENT_INT.home) !== home || intAt(state, other, RESIDENT_INT.place) !== place || intAt(state, other, RESIDENT_INT.alive) === 0) continue;
    const purpose = intAt(state, other, RESIDENT_INT.legPurpose);
    const free = purpose === PURPOSE.schoolRun || (purpose === PURPOSE.school && intAt(state, other, RESIDENT_INT.nextDecisionTick) <= tick && isOlderPupil(state, other, dayOf(tick, state.startHour)));
    const charge = intAt(state, other, RESIDENT_INT.charge);
    if (free && intAt(state, other, RESIDENT_INT.arriveTick) <= tick && (charge === NO_PLACE || charge === child) && (intAt(state, other, RESIDENT_INT.flags) & NOT_FREE) === 0) return other;
  }
  return NO_PLACE;
}

/** A child too small to go about alone (`ALONE_AGE`) decides nothing herself: she stays by the grown-up she is out with, goes to school when it is time, and is at home otherwise. Her needs are in `state.scratchNeeds`. */
export function minorDay(state: CityState, child: number, tick: number, current: number): void {
  const base = child * RESIDENT_INT_STRIDE;
  const home = state.ints[base + RESIDENT_INT.home]!;
  const grownUp = state.ints[base + RESIDENT_INT.guardian]!;
  if (grownUp !== NO_PLACE && current !== home && state.ints[base + RESIDENT_INT.legPurpose] !== PURPOSE.school && isAlong(state, grownUp, child, tick)) {
    // The grown-up's own decision, this tick or later, takes her along.
    state.ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(tick + 1, intAt(state, grownUp, RESIDENT_INT.nextDecisionTick));
    markDirty(state, child);
    return;
  }
  state.ints[base + RESIDENT_INT.guardian] = NO_PLACE;
  if (current !== home) {
    const fetcher = fetcherAt(state, child, current, tick);
    if (fetcher !== NO_PLACE && sendResidentTo(state, fetcher, tick, home, NEED.rest, HOME_TICKS, child)) {
      bringAlong(state, fetcher, child, tick, NEED.rest, intAt(state, fetcher, RESIDENT_INT.arriveTick) + HOME_TICKS);
      return;
    }
    // The fetcher's needs were worked out for that: the child's again.
    if (fetcher !== NO_PLACE) evolveNeeds(state.floats, child * RESIDENT_FLOAT_STRIDE, state.ints[base + RESIDENT_INT.departTick]!, state.ints[base + RESIDENT_INT.arriveTick]!, tick, state.index.kindOf[current]!, state.scratchNeeds);
    // A baby whose grown-up was run down or taken in is carried home by a neighbour nobody sees.
    const walks = ageOf(state, child, dayOf(tick, state.startHour)) >= WALK_AGE;
    if (!walks || !planLeg(state, child, tick, home, NEED.rest, HOME_TICKS)) stayPut(state, child, tick, home, HOME_TICKS, NEED.rest);
  } else if (!goToSchool(state, child, tick, current)) stayPut(state, child, tick, home, HOME_TICKS, NEED.rest);
}
