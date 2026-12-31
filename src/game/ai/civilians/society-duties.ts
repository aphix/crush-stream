import { MAX_SEATS } from "../../vehicle/car-seats.ts";
import { ADULT_AGE, ALONE_AGE, WALK_AGE } from "./civilian-ages.ts";
import { clearAside } from "./civilian-aside.ts";
import { workOutNeeds } from "./civilian-body.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { CRIME_KIND, DECISION_HZ, FLAG, NEED, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { placeNow } from "./civilian-leg.ts";
import { VISIT_BASE } from "./civilian-names.ts";
import { CHILD_SEAT, cutDwellForDuty, cutDwellForShift, doorTick, leftSpotOf, planLeg, sendResidentTo, sitDownToEat, STAY_SPOT, stayPut, takeSeat, withChild, type Duties } from "./civilian-plan.ts";
import { isStorySoon } from "./society-appointments.ts";
import { ageOf, isNamed, logHistory, markDirty, type CityState } from "./civilian-state.ts";
import { isAsleep } from "./society-awake.ts";
import { partyTicksLeft } from "./society-hours.ts";
import { isDwelling, isFreePerson } from "./society-reactions.ts";
import { COOK_SPOT } from "../../world/openworld/party-street.ts";
import { rideAlong } from "./society-cars.ts";
import { crimeKindOf } from "./society-crime.ts";
import { areChildrenAlone, hasTimeBeforeShift, isInAt, isOlderPupil, letGoOfChild, minderAtHome, mindsChildren, NOT_FREE, olderPupilAtHome, smallPupilAtHome, takeHand } from "./society-children.ts";
import { clearCues } from "./society-cues.ts";
import { goHomeByTruck } from "./society-ice-cream.ts";
import { keepDogWalk } from "./society-dog-walks.ts";
import { partyLeaveTick, partyVisit } from "./society-block-party.ts";
import { funeralChurch, funeralLeaveTick, funeralOverTick, graveLeaveTick, isFuneralDay, serviceLeaveTick } from "./society-funerals.ts";
import { DROP_OFF_TICKS, FETCH_STAY_TICKS, fetchLeaveTick, SCHOOL_RUN_HOURS, schoolLeaveTick, schoolMorningTicks, schoolDrive, schoolOutTick } from "./society-school.ts";
import { keepLamps } from "./society-lamps.ts";
import { eatsFirst } from "./society-meals.ts";
import { fetchTowedCar } from "./society-repo.ts";
import { isFull, releaseSeat, wouldCook } from "./society-seats.ts";
import { isForAdults, isHourIn, isOutdoorPurpose, VENUE } from "./society-venues.ts";

/** A small child at home is asked again this often what comes next. */
const HOME_TICKS = 2 * TICKS_PER_GAME_HOUR;
/** Nobody gets a small child up to eat between these hours. */
const CHILDREN_SLEEP = [22, 5] as const;
/** Beside the driver, and beside the child on the bench (`CHILD_SEAT`). */
const SEAT_FRONT = 1;
const SEAT_BESIDE_CHILD = 2;
/** Small children go along on errands and meals between these hours, by this chance when somebody else grown-up is at home (always when nobody is), and only with someone whose shift, and before a school day only if it, is at least this many hours off. */
const OUTING_FROM_HOUR = 8;
const OUTING_TO_HOUR = 19;
const OUTING_CHANCE = 0.4;
const OUTING_SPARE_HOURS = 6;
/** An outing lasts about this long (hours) once there, and a small child is home from it by this hour. */
const OUTING_STAY_HOURS = 2.5;
const OUTING_HOME_HOUR = 21;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The hours `child`'s walk from `home` to `place` takes, along streets that run square to each other. */
function walkHours(state: CityState, child: number, home: number, place: number): number {
  const { placeX, placeZ } = state.index;
  const metres = Math.abs(placeX[place]! - placeX[home]!) + Math.abs(placeZ[place]! - placeZ[home]!);
  return ((metres / state.floats[child * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ) / TICKS_PER_GAME_HOUR;
}

/** The small child `grownUp`, setting out from home for `place`, takes along; none when there is none to take, it is too far to be home by bedtime, her story waits soon, she goes alone, she is up to no good, or another small one would stay behind with nobody. */
function childToTake(state: CityState, grownUp: number, place: number, purpose: number, tick: number): number {
  const hour = hourOfDay(tick, state.startHour);
  const day = dayOf(tick, state.startHour);
  if (hour < OUTING_FROM_HOUR || hour >= OUTING_TO_HOUR || purpose === PURPOSE.busAway || crimeKindOf(purpose) !== CRIME_KIND.none || state.venues.venueOf[place] === VENUE.bar || isForAdults(state.venues.venueOf[place]!) || isFuneralDay(state, grownUp, tick)) return NO_PLACE;
  if (ageOf(state, grownUp, day) < ADULT_AGE || !hasTimeBeforeShift(state, grownUp, tick, OUTING_SPARE_HOURS) || isStorySoon(state, grownUp, tick)) return NO_PLACE;
  const home = intAt(state, grownUp, RESIDENT_INT.home);
  let child = NO_PLACE;
  let smallIn = 0;
  let othersIn = 0;
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (other === grownUp || !isInAt(state, other, home, tick)) continue;
    const age = ageOf(state, other, day);
    if (age >= ADULT_AGE) othersIn++;
    if (age >= ALONE_AGE) continue;
    smallIn++;
    if (child === NO_PLACE && !isAsleep(state, other, tick)) child = other;
  }
  if (child === NO_PLACE || (othersIn === 0 && smallIn > 1) || schoolLeaveTick(state, child, home, tick) - tick < OUTING_SPARE_HOURS * TICKS_PER_GAME_HOUR) return NO_PLACE;
  if (hour + 2 * walkHours(state, child, home, place) + OUTING_STAY_HOURS > OUTING_HOME_HOUR) return NO_PLACE;
  return othersIn === 0 || residentDraws(state.seed, grownUp, STREAM.outing, intAt(state, grownUp, RESIDENT_INT.decisionCount))() < OUTING_CHANCE ? child : NO_PLACE;
}

/** Whether small children would be alone at home if `resident` set out for `place`: hers to mind, and she takes none along. */
function leavesChildren(state: CityState, resident: number, place: number, purpose: number, tick: number): boolean {
  return mindsChildren(state, resident, tick) && (isOutdoorPurpose(purpose) || childToTake(state, resident, place, purpose, tick) === NO_PLACE);
}

/** `child` comes along on the leg `grownUp` has just been given at `tick` (planned with her along): the same way at the same moments, by her side, for a stay of her own until tick `until`. */
function bringAlong(state: CityState, grownUp: number, child: number, tick: number, purpose: number, until: number): void {
  takeHand(state, grownUp, child);
  goWith(state, grownUp, child, tick, purpose, until, CHILD_SEAT);
}

/** `child` goes the leg `grownUp` has just been given at `tick`, in seat `seat` if it is by car, for a stay of her own until tick `until`. */
function goWith(state: CityState, grownUp: number, child: number, tick: number, purpose: number, until: number, seat: number): void {
  const { ints } = state;
  const base = child * RESIDENT_INT_STRIDE;
  const lead = grownUp * RESIDENT_INT_STRIDE;
  const left = leftSpotOf(state, child, placeNow(state, child, tick), tick);
  releaseSeat(state, child);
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
  rideAlong(state, child, grownUp, seat);
  logHistory(state, child, VISIT_BASE + purpose, ints[base + RESIDENT_INT.place]!, tick);
  takeSeat(state, child, ints[base + RESIDENT_INT.place]!, purpose);
  markDirty(state, child);
}

/** The household's children due at school this soon after the first (ticks) go in the same car, and all who come out of it with her. */
const SAME_MORNING_TICKS = 30 * TICKS_PER_GAME_MINUTE;
const SAME_BELL_TICKS = 4;
/** By seat: who else of the household goes in the car that takes one of its children to school or home (`gatherSiblings`). */
const siblings = new Int32Array(MAX_SEATS);

/** Whether `other`, a child of the household whose home is `home`, is at `place` (its home, or the school) and has the same way to go from there now. */
function goesToo(state: CityState, other: number, home: number, place: number, tick: number): boolean {
  if (place === home) return isInAt(state, other, home, tick) && schoolLeaveTick(state, other, home, tick) <= tick + SAME_MORNING_TICKS;
  const base = other * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (ints[base + RESIDENT_INT.home] !== home || ints[base + RESIDENT_INT.alive] === 0 || (ints[base + RESIDENT_INT.flags]! & NOT_FREE) !== 0) return false;
  return ints[base + RESIDENT_INT.place] === place && ints[base + RESIDENT_INT.legPurpose] === PURPOSE.school && ints[base + RESIDENT_INT.arriveTick]! <= tick && ints[base + RESIDENT_INT.nextDecisionTick]! <= tick + SAME_BELL_TICKS;
}

/** Seats the other children of the household who go the way `child` goes from `place` in a car she has a seat on the bench of: small ones beside her, a bigger one in front. Whether there are any. */
function gatherSiblings(state: CityState, child: number, place: number, tick: number): boolean {
  const day = dayOf(tick, state.startHour);
  const home = intAt(state, child, RESIDENT_INT.home);
  siblings.fill(NO_PLACE);
  for (let pass = 0; pass < 2; pass++) {
    for (let other = 0; other < state.capacity; other++) {
      if (isNamed(state, other)) continue;
      const age = other === child || intAt(state, other, RESIDENT_INT.home) !== home ? ADULT_AGE : ageOf(state, other, day);
      if (age >= ADULT_AGE || age < ALONE_AGE !== (pass === 0) || !goesToo(state, other, home, place, tick)) continue;
      const seat = pass === 1 && siblings[SEAT_FRONT] === NO_PLACE ? SEAT_FRONT : SEAT_BESIDE_CHILD;
      if (siblings[seat] === NO_PLACE) siblings[seat] = other;
    }
  }
  return siblings[SEAT_FRONT] !== NO_PLACE || siblings[SEAT_BESIDE_CHILD] !== NO_PLACE;
}

/** A trip of a grown-up with a child: where to, what for and for how long (ticks) she is there, what for and until which tick the child is (0: `HOME_TICKS` from when she is there), and whether they may take a car. */
type Escort = { from: number; to: number; purpose: number; dwell: number; childPurpose: number; until: number; byCar: boolean };

/** `grownUp` takes small `child` along on `trip`; by car, the household's other children who go that way too. False when there is no way. */
function takeChildren(state: CityState, grownUp: number, child: number, tick: number, trip: Escort): boolean {
  const { until, childPurpose } = trip;
  const company = withChild(state, grownUp, child, tick)!;
  company.child = trip.byCar;
  company.turns = trip.byCar && gatherSiblings(state, child, trip.from, tick);
  if (company.turns) for (const other of siblings) if (other !== NO_PLACE) company.start = Math.max(company.start, doorTick(state, other, tick));
  if (!sendResidentTo(state, grownUp, tick, trip.to, trip.purpose, trip.dwell, company)) return false;
  const stays = until === 0 ? intAt(state, grownUp, RESIDENT_INT.arriveTick) + HOME_TICKS : until;
  bringAlong(state, grownUp, child, tick, childPurpose, stays);
  if (intAt(state, grownUp, RESIDENT_INT.carOwner) === NO_PLACE) return true;
  for (let seat = 0; seat < siblings.length; seat++) if (siblings[seat] !== NO_PLACE) goWith(state, grownUp, siblings[seat]!, tick, childPurpose, stays, seat);
  return true;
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
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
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
  if (current !== home && isAlong(state, grownUp, child, tick) && goHomeByTruck(state, grownUp, child, tick, bringAlong)) return true;
  if (current !== home && isAlong(state, grownUp, child, tick) && planLeg(state, grownUp, tick, home, NEED.rest, HOME_TICKS, false, withChild(state, grownUp, child, tick))) {
    bringAlong(state, grownUp, child, tick, NEED.rest, state.ints[base + RESIDENT_INT.arriveTick]! + HOME_TICKS);
    return true;
  }
  letGoOfChild(state, grownUp);
  return false;
}

/** Someone of `child`'s household who waits at the door of `place` to take her home, or whose own school day there is over with hers; none when nobody came. */
function fetcherAt(state: CityState, child: number, place: number, tick: number): number {
  const home = intAt(state, child, RESIDENT_INT.home);
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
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
    if (fetcher !== NO_PLACE && goHomeByTruck(state, fetcher, child, tick, bringAlong)) return;
    if (fetcher !== NO_PLACE && takeChildren(state, fetcher, child, tick, { from: current, to: home, purpose: NEED.rest, dwell: HOME_TICKS, childPurpose: NEED.rest, until: 0, byCar: true })) return;
    // The fetcher's needs were worked out for that: the child's again.
    if (fetcher !== NO_PLACE) workOutNeeds(state, child, tick);
    // A baby whose grown-up was run down or taken in is carried home by a neighbour nobody sees.
    const walks = ageOf(state, child, dayOf(tick, state.startHour)) >= WALK_AGE;
    if (!walks || !planLeg(state, child, tick, home, NEED.rest, HOME_TICKS)) stayPut(state, child, tick, home, HOME_TICKS, NEED.rest);
  } else if (!goToSchool(state, child, tick, current)) {
    if (eatsFirst(state, child) && !isHourIn(hourOfDay(tick, state.startHour), CHILDREN_SLEEP[0], CHILDREN_SLEEP[1])) sitDownToEat(state, child, tick, home);
    else stayPut(state, child, tick, home, HOME_TICKS, NEED.rest);
  }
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
    const { by, at } = schoolDrive(state, pupil, current, school, tick);
    if (by !== NO_PLACE && at > tick) {
      stayPut(state, pupil, tick, current, at - tick, NEED.rest);
      return true;
    }
    const minder = by !== NO_PLACE ? by : minderAtHome(state, pupil, tick, SCHOOL_RUN_HOURS);
    if (minder !== NO_PLACE && takeChildren(state, minder, pupil, tick, { from: current, to: school, purpose: PURPOSE.schoolRun, dwell: DROP_OFF_TICKS, childPurpose: PURPOSE.school, until: out, byCar: by !== NO_PLACE })) return true;
    const older = olderPupilAtHome(state, pupil, tick);
    if (older !== NO_PLACE && leadToSchool(state, older, pupil, tick, school, out)) return true;
  } else {
    const small = smallPupilAtHome(state, pupil, tick);
    if (small !== NO_PLACE) {
      const { by, at } = schoolDrive(state, small, current, school, tick);
      if (by !== NO_PLACE && (at > tick || intAt(state, small, RESIDENT_INT.nextDecisionTick) <= tick + 1)) {
        // A tick over: the small one's own decision takes her along.
        stayPut(state, pupil, tick, current, Math.max(0, at - tick) + 1, NEED.rest);
        return true;
      }
    }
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

/** `resident`'s stay at the end of the leg just planned ends at tick `until`, however long the walk is; one who will find the place shut has none (`stayOnArrival`), and no spot to stand on. */
function staysUntil(state: CityState, resident: number, until: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  if (state.ints[base + RESIDENT_INT.nextDecisionTick] === state.ints[base + RESIDENT_INT.arriveTick]) return;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = Math.max(state.ints[base + RESIDENT_INT.arriveTick]! + 1, until);
}

/** A funeral `resident` is asked to and has to set out for now: she sits through its service in church until they walk out to the grave, stands there until it is over and is back at the gate as her stay ends. */
function attendFuneral(state: CityState, resident: number, tick: number, current: number): boolean {
  if (tick < funeralLeaveTick(state, resident, current, tick)) return false;
  if (serviceLeaveTick(state, resident, current, tick) !== NEVER_TICK) {
    const church = funeralChurch(state, tick);
    const walksOut = graveLeaveTick(state, resident, church, tick);
    if (!sendResidentTo(state, resident, tick, church, PURPOSE.service, walksOut - tick)) return false;
    staysUntil(state, resident, walksOut);
    return true;
  }
  const graveyard = state.index.placeByName.get(PLACE_NAMES.graveyard)!;
  const over = funeralOverTick(state, resident, graveyard, tick);
  if (!sendResidentTo(state, resident, tick, graveyard, PURPOSE.funeral, over - tick)) return false;
  staysUntil(state, resident, over);
  return true;
}

/** The block party `resident` means to go to and has to set out for now, with the small child she would leave alone at home; she stays as long as she meant to. */
/** The block party's grill with nobody at it is taken over by the guest who stays longest of those who have come and would cook: she walks over from the others. */
export function handOverGrill(state: CityState, tick: number): void {
  const place = state.index.placeByName.get(PLACE_NAMES.party) ?? NO_PLACE;
  if (place === NO_PLACE || partyTicksLeft(state, place, tick) === 0) return;
  const first = state.venues.seatBase[place]!;
  if (state.seatOwner[first + COOK_SPOT] !== NO_PLACE) return;
  let cook = NO_PLACE;
  for (let spot = 0; spot < COOK_SPOT; spot++) {
    const guest = state.seatOwner[first + spot]!;
    if (guest === NO_PLACE || !isDwelling(state, guest, tick) || !isFreePerson(state, guest) || intAt(state, guest, RESIDENT_INT.legPurpose) !== PURPOSE.blockParty || !wouldCook(state, guest, tick)) continue;
    if (cook === NO_PLACE || intAt(state, guest, RESIDENT_INT.nextDecisionTick) > intAt(state, cook, RESIDENT_INT.nextDecisionTick)) cook = guest;
  }
  if (cook !== NO_PLACE) stayPut(state, cook, tick, place, intAt(state, cook, RESIDENT_INT.nextDecisionTick) - tick, PURPOSE.blockParty, STAY_SPOT.table);
}

function attendParty(state: CityState, resident: number, tick: number, current: number): boolean {
  if (tick < partyLeaveTick(state, resident, current, tick)) return false;
  const { place, until } = partyVisit(state, resident, tick)!;
  const child = childToTake(state, resident, place, PURPOSE.blockParty, tick);
  if (child === NO_PLACE ? mindsChildren(state, resident, tick) : isFull(state, place, 2)) return false;
  if (!sendResidentTo(state, resident, tick, place, PURPOSE.blockParty, until - tick, withChild(state, resident, child, tick))) return false;
  staysUntil(state, resident, until);
  if (child !== NO_PLACE) bringAlong(state, resident, child, tick, PURPOSE.blockParty, intAt(state, resident, RESIDENT_INT.nextDecisionTick));
  return true;
}

/** An older pupil at `current`, her school day over, whom a small one of the household has yet to come out to and somebody waits there for: she waits a tick, for the car that may take them all. */
function waitForSmallOne(state: CityState, pupil: number, tick: number, current: number): boolean {
  const base = pupil * RESIDENT_INT_STRIDE;
  if (state.ints[base + RESIDENT_INT.legPurpose] !== PURPOSE.school || intAt(state, pupil, RESIDENT_INT.charge) !== NO_PLACE) return false;
  const home = state.ints[base + RESIDENT_INT.home]!;
  const day = dayOf(tick, state.startHour);
  for (let other = pupil + 1; other < state.capacity; other++) {
    if (!goesToo(state, other, home, current, tick) || ageOf(state, other, day) >= ALONE_AGE) continue;
    const fetcher = fetcherAt(state, other, current, tick);
    if (fetcher === NO_PLACE || fetcher === pupil) continue;
    state.ints[base + RESIDENT_INT.nextDecisionTick] = tick + 1;
    markDirty(state, pupil);
    return true;
  }
  return false;
}

/** What a person does now whatever they would rather: stands at a grave, brings the child they are out with home, spends a small child's day, goes to school or fetches a child from it. True: their next leg or stay is planned. */
function keepDuty(state: CityState, resident: number, tick: number, current: number): boolean {
  if (keepLamps(state, resident, tick, current) || attendFuneral(state, resident, tick, current) || waitForSmallOne(state, resident, tick, current)) return true;
  if (ageOf(state, resident, dayOf(tick, state.startHour)) < ALONE_AGE) minorDay(state, resident, tick, current);
  else if (!takeChargeHome(state, resident, tick, current) && !(intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.school && goHomeByTruck(state, resident, NO_PLACE, tick, bringAlong)) && !goToSchool(state, resident, tick, current) && !fetchFromSchool(state, resident, tick, current) && !keepDogWalk(state, resident, tick, current)) {
    if (fetchTowedCar(state, resident, tick, current) || attendParty(state, resident, tick, current)) {
      cutDwellForShift(state, resident, tick);
      cutDwellForDuty(state, resident, tick);
      return true;
    }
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
