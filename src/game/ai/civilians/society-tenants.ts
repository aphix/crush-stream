import { hypot2 } from "../../kernel/physics-core.js";
import { ADULT_AGE } from "./civilian-ages.ts";
import { drunkOf, noteEvent, noteMoment } from "./civilian-body.ts";
import { dayOf, hourOfDay, isHourTick } from "./civilian-clock.ts";
import { CRIME_KIND, NEED, NEVER_TICK, NO_PLACE, PURPOSE, PURSE_MOST, REPORT_MINUTES, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_MINUTE, WITNESS_RADIUS } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { cutDwellForDuty, cutDwellForShift, standOutside, stayPut, STAY_SPOT } from "./civilian-plan.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { longestWalkOutTicks } from "./society-aisle.ts";
import { decksHolder, hasEmptyDecks, isDecksSpot, lateDj, wantsPlayer } from "./society-decks.ts";
import { SIGN } from "./feed-shown.ts";
import { raiseSign } from "./feed-signs.ts";
import { staffTicksLeft, stayOnArrival } from "./society-hours.ts";
import { cueStay } from "./society-nightlife.ts";
import { fleeHome, isDwelling, isFreePerson, openCrime } from "./society-reactions.ts";
import { VENUE } from "./society-venues.ts";

/** What waiting at a door is for, and how long that then takes (game minutes). */
const INSIDE: Readonly<Record<number, { readonly purpose: number; readonly minutes: readonly [number, number] } | undefined>> = {
  [PURPOSE.clubQueue]: { purpose: PURPOSE.clubNight, minutes: [80, 200] },
  [PURPOSE.knock]: { purpose: PURPOSE.cards, minutes: [70, 180] },
};
/** Nobody this drunk is let in, nor anybody who owes this many evenings' stakes, nor a few whose face does not fit. */
const TOO_DRUNK = 0.5;
const DEBT_MOST = 6;
const REFUSED = 0.08;
/** The share of the club's guests who go straight to the dance floor; the rest take a stool or a booth. */
const DANCERS = 0.75;
/** The house wins the more often; the reckless play for double. */
const WINS = 0.44;
const RECKLESS = 0.6;
/** The most coins anybody owes at cards: nobody plays with him for more. */
export const CARD_DEBT_MOST = 9;

/** The doors and windows of the night places are seen to this often. */
const TEND_TICKS = 10 * TICKS_PER_GAME_MINUTE;
/** The police come to a card game on this share of nights, at this hour, when this many are in the room. */
const RAID_SHARE = 0.2;
const RAID_HOUR = 23;
const RAID_LEAST = 3;
/** The studio is open to all on one evening in this many; its board is out from this hour. */
const SHOW_EVERY_DAYS = 3;
const BOARD_OUT_HOUR = 17;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function isLetIn(state: CityState, resident: number, tick: number, unit: number): boolean {
  return unit >= REFUSED && drunkOf(state, resident, tick) < TOO_DRUNK && intAt(state, resident, RESIDENT_INT.purse) > -DEBT_MOST;
}

/** `resident`, who has waited at a night place's door till `tick`, goes in, or is turned away; false when she decides for herself. */
function goInside(state: CityState, resident: number, tick: number): boolean {
  const inside = INSIDE[intAt(state, resident, RESIDENT_INT.legPurpose)];
  const place = intAt(state, resident, RESIDENT_INT.place);
  if (inside === undefined || state.closedUntilTick[place]! > tick) return false;
  const draw = residentDraws(state.seed, resident, STREAM.tenants, tick);
  const minutes = inside.minutes[0] + (inside.minutes[1] - inside.minutes[0]) * draw();
  const stay = stayOnArrival(state, resident, place, tick, Math.round(minutes * TICKS_PER_GAME_MINUTE), true);
  if (stay === 0) return false;
  if (!isLetIn(state, resident, tick, draw())) {
    noteMoment(state, resident, EVENT_CODE.turnedAway, place, tick);
    return false;
  }
  stayPut(state, resident, tick, place, stay, inside.purpose, inside.purpose === PURPOSE.clubNight && draw() < DANCERS ? STAY_SPOT.floor : STAY_SPOT.keep);
  cutDwellForShift(state, resident, tick);
  cutDwellForDuty(state, resident, tick);
  if (inside.purpose === PURPOSE.clubNight) cueStay(state, resident);
  return true;
}

/** `resident` gets up from the card table at `tick`, richer or poorer. */
function settleCards(state: CityState, resident: number, tick: number): void {
  const won = residentDraws(state.seed, resident, STREAM.tenants, tick)() < WINS;
  const stake = traitOf(state, resident, TRAIT.thrill) >= RECKLESS ? 2 : 1;
  const row = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.purse;
  const purse = state.ints[row]!;
  state.ints[row] = won ? Math.min(PURSE_MOST, purse + stake) : Math.max(-CARD_DEBT_MOST, purse - stake);
  noteEvent(state, resident, won ? EVENT_CODE.wonCards : EVENT_CODE.lostCards, intAt(state, resident, RESIDENT_INT.place), tick);
}

/** What a night place still has to do with `resident`'s decision at `tick`: true when she goes in at the door she waited at. */
export function keepNight(state: CityState, resident: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.arriveTick) >= tick) return false;
  if (intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.cards) return goInside(state, resident, tick);
  settleCards(state, resident, tick);
  return false;
}

/** Whether the studio is open to all on the evening of `tick`. */
function isShowDay(state: CityState, tick: number): boolean {
  return (dayOf(tick, state.startHour) + state.startWeekday) % SHOW_EVERY_DAYS === 0;
}

/** Of the staff of `place` who have come to their spots inside by `tick`, the one with the last of them, -1 for none: so whoever plays or receives and the bar keep theirs. */
function lastInside(state: CityState, place: number, tick: number): number {
  let inside = -1;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.work) !== place || intAt(state, resident, RESIDENT_INT.place) !== place || !isDwelling(state, resident, tick) || !isFreePerson(state, resident)) continue;
    if (intAt(state, resident, RESIDENT_INT.legPurpose) !== NEED.work || tick < intAt(state, resident, RESIDENT_INT.arriveTick) + longestWalkOutTicks(state, resident, place)) continue;
    const spot = intAt(state, resident, RESIDENT_INT.seat);
    if (!isDecksSpot(state, place, spot) && (inside === -1 || spot > intAt(state, inside, RESIDENT_INT.seat))) inside = resident;
  }
  return inside;
}

function isDoorKept(state: CityState, place: number, tick: number): boolean {
  for (let resident = 0; resident < state.capacity; resident++) {
    if (intAt(state, resident, RESIDENT_INT.place) === place && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.keepDoor && isDwelling(state, resident, tick) && isFreePerson(state, resident)) return true;
  }
  return false;
}

/** One of the staff of `place` goes over to the clerks' spot that is his now (`firstClerkSpot`), to the end of his shift. */
function changeSpot(state: CityState, resident: number, place: number, tick: number): void {
  stayPut(state, resident, tick, place, intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick, NEED.work);
}

/** While the club is open and its DJ does not come, one of its staff goes over to the decks; a DJ who comes after that takes over from him. */
function keepDecks(state: CityState, place: number, tick: number): void {
  if (staffTicksLeft(state, place, tick, 1) === 0) return;
  const dj = lateDj(state, place, tick);
  if (dj !== NO_PLACE) {
    const standIn = decksHolder(state, place);
    if (standIn !== NO_PLACE) changeSpot(state, standIn, place, tick);
    changeSpot(state, dj, place, tick);
    return;
  }
  const inside = wantsPlayer(state, place, tick) ? lastInside(state, place, tick) : -1;
  if (inside >= 0) changeSpot(state, inside, place, tick);
}

/** While `place` is open one of its staff stands at its door, to the end of his shift; at the club not before somebody plays. */
function keepDoor(state: CityState, place: number, tick: number): void {
  if (staffTicksLeft(state, place, tick, 1) === 0 || hasEmptyDecks(state, place) || isDoorKept(state, place, tick)) return;
  const inside = lastInside(state, place, tick);
  if (inside < 0) return;
  const until = intAt(state, inside, RESIDENT_INT.nextDecisionTick);
  standOutside(state, inside, tick, PURPOSE.keepDoor, until - tick);
  // The walk out to the door is part of the shift, not added to it.
  const row = inside * RESIDENT_INT_STRIDE;
  state.ints[row + RESIDENT_INT.nextDecisionTick] = Math.max(state.ints[row + RESIDENT_INT.arriveTick]! + 1, until);
}

/** The studio's big window is lit while somebody is in. */
function lightStudio(state: CityState, place: number, tick: number): void {
  let somebody = false;
  for (let resident = 0; resident < state.capacity && !somebody; resident++) somebody = intAt(state, resident, RESIDENT_INT.place) === place && isDwelling(state, resident, tick);
  raiseSign(state, place, somebody ? SIGN.studioLit : SIGN.studioDark, tick);
}

/** The nearest free grown-up indoors within earshot of `place`, who phones the police about it at `tick`. */
function tipOff(state: CityState, place: number, tick: number): void {
  const { placeX, placeZ } = state.index;
  const day = dayOf(tick, state.startHour);
  let caller = -1;
  let nearest = WITNESS_RADIUS;
  for (let resident = 0; resident < state.capacity; resident++) {
    const at = intAt(state, resident, RESIDENT_INT.place);
    if (at === place || at === NO_PLACE || intAt(state, resident, RESIDENT_INT.legPurpose) !== NEED.rest || !isDwelling(state, resident, tick) || !isFreePerson(state, resident) || ageOf(state, resident, day) < ADULT_AGE) continue;
    const away = hypot2(placeX[at]! - placeX[place]!, placeZ[at]! - placeZ[place]!);
    if (away >= nearest) continue;
    nearest = away;
    caller = resident;
  }
  if (caller === -1) return;
  standOutside(state, caller, tick, PURPOSE.report, REPORT_MINUTES * TICKS_PER_GAME_MINUTE);
  noteEvent(state, caller, EVENT_CODE.reportedCrime, place, tick);
}

function isAtCards(state: CityState, resident: number, place: number, tick: number): boolean {
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  const plays = purpose === PURPOSE.cards || purpose === PURPOSE.keepDoor || purpose === NEED.work;
  return plays && intAt(state, resident, RESIDENT_INT.place) === place && isDwelling(state, resident, tick) && isFreePerson(state, resident);
}

/** The police come to `place`: a neighbour has told them, and everybody in the room runs for it, wanted. */
function raid(state: CityState, place: number, tick: number): void {
  let there = 0;
  for (let resident = 0; resident < state.capacity; resident++) if (isAtCards(state, resident, place, tick)) there++;
  if (there < RAID_LEAST) return;
  tipOff(state, place, tick);
  for (let resident = 0; resident < state.capacity; resident++) {
    if (!isAtCards(state, resident, place, tick)) continue;
    // Whoever is wanted for something already stays wanted for that.
    if (intAt(state, resident, RESIDENT_INT.crimeTick) === NEVER_TICK) openCrime(state, resident, CRIME_KIND.gambling, place, tick);
    noteEvent(state, resident, EVENT_CODE.raided, place, tick);
    fleeHome(state, resident, tick);
  }
}

/** Sees to the doors, windows and boards of the night places every `TEND_TICKS`, and at its hour to the police's visit. */
export function tendDoors(state: CityState, tick: number): void {
  if (tick % TEND_TICKS !== 0) return;
  const { byVenue } = state.venues;
  for (const place of byVenue[VENUE.club]!) {
    keepDecks(state, place, tick);
    keepDoor(state, place, tick);
  }
  for (const place of byVenue[VENUE.cardRoom]!) keepDoor(state, place, tick);
  for (const place of byVenue[VENUE.studio]!) lightStudio(state, place, tick);
  if (!isHourTick(tick)) return;
  const hour = hourOfDay(tick, state.startHour);
  if (hour === BOARD_OUT_HOUR && isShowDay(state, tick)) for (const place of byVenue[VENUE.studio]!) raiseSign(state, place, SIGN.openStudio, tick);
  if (hour !== RAID_HOUR) return;
  for (const place of byVenue[VENUE.cardRoom]!) if (residentDraws(state.seed, place, STREAM.tenants, dayOf(tick, state.startHour))() < RAID_SHARE) raid(state, place, tick);
}
