import { ADULT_AGE, ALONE_AGE, WALK_AGE } from "./civilian-ages.ts";
import { clearAside } from "./civilian-aside.ts";
import { workOutNeeds } from "./civilian-body.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { CRIME_KIND, FLAG, MAX_PATH_NODES, NEED, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { placeNow } from "./civilian-leg.ts";
import { VISIT_BASE } from "./civilian-names.ts";
import { cutDwellForDuty, cutDwellForShift, leftSpotOf, planLeg, sendResidentTo, stayPut, takeSeat, withChild, type Duties } from "./civilian-plan.ts";
import { ageOf, logHistory, markDirty, type CityState } from "./civilian-state.ts";
import { isAsleep } from "./society-awake.ts";
import { clearDriveLeg } from "./society-cars.ts";
import { crimeKindOf } from "./society-crime.ts";
import { areChildrenAlone, hasTimeBeforeShift, isInAt, isOlderPupil, minderAtHome, mindsChildren, NOT_FREE, olderPupilAtHome, smallPupilAtHome, takeHand } from "./society-children.ts";
import { clearCues } from "./society-cues.ts";
import { funeralLeaveTick, funeralOverTick, isFuneralDay } from "./society-funerals.ts";
import { DROP_OFF_TICKS, FETCH_STAY_TICKS, fetchLeaveTick, SCHOOL_RUN_HOURS, schoolLeaveTick, schoolMorningTicks, schoolOutTick } from "./society-school.ts";
import { releaseSeat } from "./society-seats.ts";
import { isOutdoorPurpose, VENUE } from "./society-venues.ts";

/** A small child at home is asked again this often what comes next. */
const HOME_TICKS = 2 * TICKS_PER_GAME_HOUR;
/** Small children go along on errands and meals between these hours, by this chance when somebody else grown-up is at home (always when nobody is), and only with someone whose shift, and before a school day only if it, is at least this many hours off. */
const OUTING_FROM_HOUR = 8;
const OUTING_TO_HOUR = 19;
const OUTING_CHANCE = 0.4;
const OUTING_SPARE_HOURS = 6;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The small child `grownUp`, setting out from home for `place`, takes along; none when there is none to take, she goes alone, she is up to no good, or another small one would stay behind with nobody. */
function childToTake(state: CityState, grownUp: number, place: number, purpose: number, tick: number): number {
  const hour = hourOfDay(tick, state.startHour);
  const day = dayOf(tick, state.startHour);
  if (hour < OUTING_FROM_HOUR || hour >= OUTING_TO_HOUR || purpose === PURPOSE.busAway || crimeKindOf(purpose) !== CRIME_KIND.none || state.venues.venueOf[place] === VENUE.bar || isFuneralDay(state, grownUp, tick)) return NO_PLACE;
  if (ageOf(state, grownUp, day) < ADULT_AGE || !hasTimeBeforeShift(state, grownUp, tick, OUTING_SPARE_HOURS)) return NO_PLACE;
  const home = intAt(state, grownUp, RESIDENT_INT.home);
  let child = NO_PLACE;
  let smallIn = 0;
  let othersIn = 0;
  for (let other = state.cast.length; other < state.capacity; other++) {
    if (other === grownUp || !isInAt(state, other, home, tick)) continue;
    const age = ageOf(state, other, day);
    if (age >= ADULT_AGE) othersIn++;
    if (age >= ALONE_AGE) continue;
    smallIn++;
    if (child === NO_PLACE && !isAsleep(state, other, tick)) child = other;
  }
  if (child === NO_PLACE || (othersIn === 0 && smallIn > 1) || schoolLeaveTick(state, child, home, tick) - tick < OUTING_SPARE_HOURS * TICKS_PER_GAME_HOUR) return NO_PLACE;
  return othersIn === 0 || residentDraws(state.seed, grownUp, STREAM.outing, intAt(state, grownUp, RESIDENT_INT.decisionCount))() < OUTING_CHANCE ? child : NO_PLACE;
}

/** Whether small children would be alone at home if `resident` set out for `place`: hers to mind, and she takes none along. */
function leavesChildren(state: CityState, resident: number, place: number, purpose: number, tick: number): boolean {
  return mindsChildren(state, resident, tick) && (isOutdoorPurpose(purpose) || childToTake(state, resident, place, purpose, tick) === NO_PLACE);
}

/** `child` comes along on the leg `grownUp` has just been given at `tick` (planned with her along): the same way at the same moments, by her side, for a stay of her own until tick `until`. */
function bringAlong(state: CityState, grownUp: number, child: number, tick: number, purpose: number, until: number): void {
  const { ints, floats } = state;
  const base = child * RESIDENT_INT_STRIDE;
  const lead = grownUp * RESIDENT_INT_STRIDE;
  const left = leftSpotOf(state, child, placeNow(state, child, tick), tick);
  releaseSeat(state, child);
  clearDriveLeg(state, child);
  clearAside(state, child);
  clearCues(state, child);
  for (const field of [RESIDENT_INT.fromPlace, RESIDENT_INT.place, RESIDENT_INT.departTick, RESIDENT_INT.arriveTick, RESIDENT_INT.pathCount]) ints[base + field] = ints[lead + field]!;
  for (let field: number = RESIDENT_INT.waitCount; field < RESIDENT_INT.leftSpot; field++) ints[base + field] = ints[lead + field]!;
  ints[base + RESIDENT_INT.leftSpot] = left;
  ints[base + RESIDENT_INT.legPurpose] = purpose;
  ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(ints[base + RESIDENT_INT.arriveTick]! + 1, until);
  ints[base + RESIDENT_INT.companion] = NO_PLACE;
  ints[base + RESIDENT_INT.decisionCount]!++;
  ints[base + RESIDENT_INT.flags] = (ints[base + RESIDENT_INT.flags]! & ~FLAG.fromOutside) | (ints[lead + RESIDENT_INT.flags]! & FLAG.fromOutside);
  takeHand(state, grownUp, child);
  const nodes = grownUp * MAX_PATH_NODES;
  state.pathNodes.copyWithin(child * MAX_PATH_NODES, nodes, nodes + ints[lead + RESIDENT_INT.pathCount]!);
  state.pathDistance.copyWithin(child * MAX_PATH_NODES, nodes, nodes + ints[lead + RESIDENT_INT.pathCount]!);
  floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed] = floats[grownUp * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  logHistory(state, child, VISIT_BASE + purpose, ints[base + RESIDENT_INT.place]!, tick);
  takeSeat(state, child, ints[base + RESIDENT_INT.place]!, purpose);
}

/** Whether `grownUp` still has `child` along at `tick`, out somewhere at the same place; one at school is there without her until it is out. */
function isAlong(state: CityState, grownUp: number, child: number, tick: number): boolean {
  if (intAt(state, child, RESIDENT_INT.guardian) !== grownUp || intAt(state, grownUp, RESIDENT_INT.charge) !== child) return false;
  if (intAt(state, grownUp, RESIDENT_INT.alive) === 0 || intAt(state, child, RESIDENT_INT.alive) === 0) return false;
  if (((intAt(state, grownUp, RESIDENT_INT.flags) | intAt(state, child, RESIDENT_INT.flags)) & (FLAG.hurt | FLAG.custody)) !== 0) return false;
  return intAt(state, grownUp, RESIDENT_INT.place) === intAt(state, child, RESIDENT_INT.place) && (intAt(state, child, RESIDENT_INT.legPurpose) !== PURPOSE.school || intAt(state, child, RESIDENT_INT.nextDecisionTick) <= tick);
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

/** `grownUp`, done where she is, takes the child she has along home, a pupil whose school is out a small one of the household; false when she has none (left at school, or lost sight of): what she does then is her own. */
function takeChargeHome(state: CityState, grownUp: number, tick: number, current: number): boolean {
  const base = grownUp * RESIDENT_INT_STRIDE;
  if (state.ints[base + RESIDENT_INT.charge] === NO_PLACE && state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.school) {
    const small = smallOneOut(state, grownUp, current, tick);
    state.ints[base + RESIDENT_INT.charge] = small;
    if (small !== NO_PLACE) state.ints[small * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] = grownUp;
  }
  const child = state.ints[base + RESIDENT_INT.charge]!;
  if (child === NO_PLACE) return false;
  const home = state.ints[base + RESIDENT_INT.home]!;
  if (current !== home && isAlong(state, grownUp, child, tick) && planLeg(state, grownUp, tick, home, NEED.rest, HOME_TICKS, false, withChild(state, grownUp, child, tick))) {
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
function minorDay(state: CityState, child: number, tick: number, current: number): void {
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
    if (fetcher !== NO_PLACE && sendResidentTo(state, fetcher, tick, home, NEED.rest, HOME_TICKS, withChild(state, fetcher, child, tick))) {
      bringAlong(state, fetcher, child, tick, NEED.rest, intAt(state, fetcher, RESIDENT_INT.arriveTick) + HOME_TICKS);
      return;
    }
    // The fetcher's needs were worked out for that: the child's again.
    if (fetcher !== NO_PLACE) workOutNeeds(state, child, tick);
    // A baby whose grown-up was run down or taken in is carried home by a neighbour nobody sees.
    const walks = ageOf(state, child, dayOf(tick, state.startHour)) >= WALK_AGE;
    if (!walks || !planLeg(state, child, tick, home, NEED.rest, HOME_TICKS)) stayPut(state, child, tick, home, HOME_TICKS, NEED.rest);
  } else if (!goToSchool(state, child, tick, current)) stayPut(state, child, tick, home, HOME_TICKS, NEED.rest);
}

/** `grownUp` sets out from where she is to fetch a small child from school, or waits at its door if she is there, if it is time; the child's own decision as she comes out takes the two of them home (`minorDay`). */
function fetchFromSchool(state: CityState, grownUp: number, tick: number, current: number): boolean {
  if (tick < fetchLeaveTick(state, grownUp, current, tick)) return false;
  const school = state.venues.byVenue[VENUE.school]![0]!;
  if (current !== school) return sendResidentTo(state, grownUp, tick, school, PURPOSE.schoolRun, FETCH_STAY_TICKS);
  stayPut(state, grownUp, tick, school, FETCH_STAY_TICKS, PURPOSE.schoolRun);
  return true;
}

/** School is due for `pupil`, at `current`: she goes and stays until it is out, a small child by the hand of a grown-up who is free at home or of an older pupil of the household, else on her own. False when it is not due. */
function goToSchool(state: CityState, pupil: number, tick: number, current: number): boolean {
  if (tick < schoolLeaveTick(state, pupil, current, tick)) return false;
  const school = state.venues.byVenue[VENUE.school]![0]!;
  const out = schoolOutTick(state, pupil, school, tick);
  if (ageOf(state, pupil, dayOf(tick, state.startHour)) < ALONE_AGE) {
    const minder = minderAtHome(state, pupil, tick, SCHOOL_RUN_HOURS);
    if (minder !== NO_PLACE && sendResidentTo(state, minder, tick, school, PURPOSE.schoolRun, DROP_OFF_TICKS, withChild(state, minder, pupil, tick))) {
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
  if (!sendResidentTo(state, pupil, tick, school, PURPOSE.school, out - tick, withChild(state, pupil, along, tick))) return false;
  staysUntil(state, pupil, out);
  return true;
}

/** `resident`'s stay at the end of the leg just planned ends at tick `until`, however long the walk is. */
function staysUntil(state: CityState, resident: number, until: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(state.ints[base + RESIDENT_INT.arriveTick]! + 1, until);
}

/** A funeral `resident` is asked to and has to set out for now: she walks to the grave, stands there until it is over and is back at the gate as her stay ends. */
function attendFuneral(state: CityState, resident: number, tick: number, current: number): boolean {
  if (tick < funeralLeaveTick(state, resident, current, tick)) return false;
  const graveyard = state.index.placeByName.get(PLACE_NAMES.graveyard)!;
  const over = funeralOverTick(state, resident, graveyard, tick);
  if (!sendResidentTo(state, resident, tick, graveyard, PURPOSE.funeral, over - tick)) return false;
  staysUntil(state, resident, over);
  return true;
}

/** What a person does now whatever they would rather: stands at a grave, brings the child they are out with home, spends a small child's day, goes to school or fetches a child from it. True: their next leg or stay is planned. */
function keepDuty(state: CityState, resident: number, tick: number, current: number): boolean {
  if (attendFuneral(state, resident, tick, current)) return true;
  if (ageOf(state, resident, dayOf(tick, state.startHour)) < ALONE_AGE) minorDay(state, resident, tick, current);
  else if (!takeChargeHome(state, resident, tick, current) && !goToSchool(state, resident, tick, current) && !fetchFromSchool(state, resident, tick, current)) {
    const morning = schoolMorningTicks(state, resident, tick, current);
    if (morning <= 0) return false;
    stayPut(state, resident, tick, current, morning, NEED.rest);
  }
  cutDwellForShift(state, resident, tick);
  cutDwellForDuty(state, resident, tick);
  return true;
}

/** A grown-up who is out goes home if small children are alone there. */
function goHomeToChildren(state: CityState, resident: number, tick: number, current: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (current === home || home === NO_PLACE || ageOf(state, resident, dayOf(tick, state.startHour)) < ADULT_AGE || !areChildrenAlone(state, home, tick)) return false;
  if (!planLeg(state, resident, tick, home, NEED.rest, HOME_TICKS)) return false;
  cutDwellForShift(state, resident, tick);
  cutDwellForDuty(state, resident, tick);
  return true;
}

export const DUTIES: Duties = { keep: keepDuty, goHomeToChildren, leavesChildren, childToTake, bringAlong };
