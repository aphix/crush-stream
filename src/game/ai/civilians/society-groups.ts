import { hypot2 } from "../../kernel/physics-core.js";
import { drunkOf } from "./civilian-body.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  DECISION_HZ,
  DISTANCE_SCALE,
  FLAG,
  HOURS_PER_GAME_DAY,
  JOB_AGE,
  NEED,
  NO_PLACE,
  NO_SEAT,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  STREAM,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { MOOD } from "./civilian-names.ts";
import { moodOf } from "./civilian-mood.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { sendResidentTo, stayOn, stayOnArrival, STAY_SPOT, walkTicks, walkTogether } from "./civilian-plan.ts";
import { markDirty, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { cueRaceWon, cueWayHome } from "./society-nightlife.ts";
import { isAngry } from "./society-crime.ts";
import { ageOf, noteEvent } from "./society-day.ts";
import { bondAt, FRIEND_BOND, FRIEND_SLOTS, friendAt, warmTo } from "./society-friends.ts";
import { shiftStartOf } from "./society-hours.ts";
import { isFreePerson } from "./society-reactions.ts";
import { freeSeats, freeStands } from "./society-seats.ts";
import { DRINKING_AGE } from "./society-table.ts";
import { cooksAt, VENUE } from "./society-venues.ts";

/** What people are out together for, in `RESIDENT_INT.groupKind`; `sentHome`: nobody any more, on the way home by order of the police. */
const GROUP = { none: 0, friends: 1, family: 2, sentHome: 3 } as const;

/** Friends out together, or a family at a meal: who leads, the place they meet at, the one they are off to or at, and the tick they set out together. */
type Group = { lead: number; kind: number; meet: number; place: number; tick: number };

/** The most of them: a table's worth. */
const GROUP_MOST = 6;
/** Friends ask each other out between these hours, on this share of evenings for someone average: more the sociable, twice as many before a day off, half as many the evening after, and three times as many to cheer up a friend who is low. */
const ASK = { from: 16, to: 21, share: 0.16, weekend: 2, dayAfter: 0.5, cheerUp: 3 } as const;
/** Whoever has to be at work within this many hours stays in (a meal: `MEAL_CLEAR_HOURS`). */
const CLEAR_HOURS = 8;
const MEAL_CLEAR_HOURS = 4;
/** Nobody is called out with less rest in them than this need of it. */
const TOO_TIRED = 0.85;
/** They set out this long (game minutes) after the last could be there; the undisciplined come up to `LATE_MOST` after the others. */
const GET_READY = 12;
const LATE_MOST = 70;
/** Somebody late is waited for this long (game minutes), asked about every `WAIT_STEP` ticks. */
const WAIT_TICKS = 35 * TICKS_PER_GAME_MINUTE;
const WAIT_STEP = 12;
/** Those who follow decide this many ticks after the one who leads, and one after the other: he has moved them by then. */
const FOLLOW_TICKS = 4;
/** However it went, an evening is over this long after they set out. */
const EVENING_HOURS = 8;
const LONGEST_TICKS = (EVENING_HOURS + 6) * TICKS_PER_GAME_HOUR;
/** A round at the bar, and a meal (game minutes); less than half of it left before closing is not worth going in for. */
const ROUND = [45, 90] as const;
const MEAL = [50, 85] as const;
/** What they do at a round's end by a unit draw: another here, on to another bar (up to midnight), or home. */
const ANOTHER_ROUND = 0.5;
const ON_TO_THE_NEXT = 0.8;
/** The hours a night is called: nobody orders another round between them. */
const LATE_HOUR = 1;
const MORNING_HOUR = 11;
/** The way to the next bar is a race when those two are this wild between them (thrill and drink), by this share. */
const RACE_WILD = 1.35;
const RACE_SHARE = 0.5;
/** The share of days a household eats out, the share of those that are dinners, and the hours they set out for either. */
const MEAL_SHARE = 0.28;
const DINNER_SHARE = 0.6;
const LUNCH = [11, 13] as const;
const DINNER = [16, 19] as const;
/** The household's draws are numbered from here on, a resident's own from 1. */
const HOUSEHOLD_DRAWS = 1 << 16;
/** What an evening together, and being treated, does for a friendship. */
const EVENING_BOND = 9;
const TREAT_BOND = 6;
/** Somebody this generous or more pays for the table; the others split it. */
const TREATS_FROM = 0.5;
/** A place nobody can be seen in counts this many times as far. */
const UNSEEN_DISTANCE = 2.5;

/** The people `gatherMembers` found, whoever leads first; those of them who are there; and those who live together. */
const members = new Int32Array(GROUP_MOST);
const present = new Int32Array(GROUP_MOST);
const household = new Int32Array(GROUP_MOST);
const reading: Group = { lead: NO_PLACE, kind: GROUP.none, meet: NO_PLACE, place: NO_PLACE, tick: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function setInt(state: CityState, resident: number, field: number, value: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + field] = value;
}

/** The group `resident` is out with, null for none: one object, filled anew by each call. */
function groupOf(state: CityState, resident: number): Group | null {
  const kind = intAt(state, resident, RESIDENT_INT.groupKind);
  if (intAt(state, resident, RESIDENT_INT.groupLead) === NO_PLACE || kind === GROUP.sentHome) return null;
  reading.lead = intAt(state, resident, RESIDENT_INT.groupLead);
  reading.kind = kind;
  reading.meet = intAt(state, resident, RESIDENT_INT.groupMeet);
  reading.place = intAt(state, resident, RESIDENT_INT.groupPlace);
  reading.tick = intAt(state, resident, RESIDENT_INT.groupTick);
  return reading;
}

/** `resident` is out with nobody any more; when she was is kept. */
function leaveGroup(state: CityState, resident: number): void {
  setInt(state, resident, RESIDENT_INT.groupLead, NO_PLACE);
  setInt(state, resident, RESIDENT_INT.groupKind, GROUP.none);
  markDirty(state, resident);
}

/** `resident` goes home from wherever her walk takes her, whatever she was out for. */
function orderHome(state: CityState, resident: number): void {
  setInt(state, resident, RESIDENT_INT.groupLead, resident);
  setInt(state, resident, RESIDENT_INT.groupKind, GROUP.sentHome);
  markDirty(state, resident);
}

function join(state: CityState, resident: number, lead: number, kind: number, meet: number, place: number, tick: number): void {
  setInt(state, resident, RESIDENT_INT.groupLead, lead);
  setInt(state, resident, RESIDENT_INT.groupKind, kind);
  setInt(state, resident, RESIDENT_INT.groupMeet, meet);
  setInt(state, resident, RESIDENT_INT.groupPlace, place);
  setInt(state, resident, RESIDENT_INT.groupTick, tick);
  markDirty(state, resident);
}

/** Whoever is in `lead`'s group into `members`, `lead` first: how many. */
function gatherMembers(state: CityState, lead: number): number {
  let count = 1;
  members[0] = lead;
  for (let resident = 0; resident < state.capacity && count < GROUP_MOST; resident++) {
    if (resident !== lead && intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.groupLead) === lead) members[count++] = resident;
  }
  return count;
}

/** A purpose that has them out together somewhere. */
function isOutTogether(purpose: number): boolean {
  return purpose === PURPOSE.nightOut || purpose === PURPOSE.mealOut || purpose === PURPOSE.race;
}

const STATUS = { gone: 0, coming: 1, here: 2 } as const;

/** Where `resident` is for those of `lead`'s group who are at `place` at `tick`: with them, still coming (on the way, or not away from home yet, until nobody waits any more), or not coming. */
function statusAt(state: CityState, resident: number, lead: number, place: number, tick: number): number {
  if (!isFreePerson(state, resident) || intAt(state, resident, RESIDENT_INT.groupLead) !== lead) return STATUS.gone;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (intAt(state, resident, RESIDENT_INT.place) === place && (purpose === PURPOSE.meetUp || isOutTogether(purpose))) return intAt(state, resident, RESIDENT_INT.arriveTick) <= tick ? STATUS.here : STATUS.coming;
  return tick < intAt(state, resident, RESIDENT_INT.groupTick) + WAIT_TICKS ? STATUS.coming : STATUS.gone;
}

/** Those of `members` (the first `count`) who are at `place` into `present`, `lead` first: how many. */
function gatherPresent(state: CityState, count: number, lead: number, place: number, tick: number): number {
  let there = 0;
  for (let at = 0; at < count; at++) if (statusAt(state, members[at]!, lead, place, tick) === STATUS.here) present[there++] = members[at]!;
  return there;
}

/** Whether `resident` is ill or in trouble: friends go without her, and miss her. */
function isKeptAway(state: CityState, resident: number): boolean {
  return (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.injured | FLAG.custody)) !== 0;
}

/** Whether `resident`, staying somewhere at `tick`, is free to come out: nothing on her hands and no shift within `hours`. */
function canComeOut(state: CityState, resident: number, tick: number, hours: number): boolean {
  if (!isFreePerson(state, resident) || isKeptAway(state, resident) || intAt(state, resident, RESIDENT_INT.groupLead) !== NO_PLACE) return false;
  if (intAt(state, resident, RESIDENT_INT.arriveTick) > tick || intAt(state, resident, RESIDENT_INT.nextDecisionTick) < tick || intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.work) return false;
  if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.wanted) !== 0) return false;
  if (intAt(state, resident, RESIDENT_INT.work) === NO_PLACE || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.laidOff) !== 0) return true;
  return (shiftStartOf(state, resident) - hourOfDay(tick, state.startHour) + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY >= hours;
}

/** What `resident` has to spend: nothing when broke, little without a job, more the better the job. */
function moneyOf(state: CityState, resident: number): number {
  if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.broke) !== 0) return 0;
  return intAt(state, resident, RESIDENT_INT.work) === NO_PLACE ? 0.4 : 0.7 + 0.1 * Math.min(4, intAt(state, resident, RESIDENT_INT.jobTitle));
}

/** The one of the first `count` of `party` who pays when somebody does: the best off of the generous; -1 when none of them has money. */
function payerOf(state: CityState, party: Int32Array, count: number, tick: number): number {
  let payer = -1;
  let most = 0;
  for (let at = 0; at < count; at++) {
    const resident = party[at]!;
    if (ageOf(state, resident, dayOf(tick, state.startHour)) < JOB_AGE) continue;
    const share = moneyOf(state, resident) * (0.4 + traitOf(state, resident, TRAIT.generosity));
    if (share <= most) continue;
    most = share;
    payer = resident;
  }
  return payer;
}

/** The bill of the first `count` of `present` at `place`: a family's is paid by whoever can; friends are treated by the generous, or split it. */
function settleBill(state: CityState, count: number, place: number, family: boolean, tick: number): void {
  const payer = payerOf(state, present, count, tick);
  if (payer < 0 || (!family && traitOf(state, payer, TRAIT.generosity) < TREATS_FROM)) return;
  noteEvent(state, payer, EVENT_CODE.treated, place, tick);
  if (family) return;
  const name = residentName(state, payer);
  for (let at = 0; at < count; at++) {
    if (present[at] === payer) continue;
    noteEvent(state, present[at]!, EVENT_CODE.wasTreated, name, tick);
    warmTo(state, present[at]!, payer, TREAT_BOND, tick);
  }
}

/** The place for `count` people to go to from `from` at `tick`: one that has room for them and stays open long enough after they get there, the nearest but for a seeded draw; for a meal (`meal`) one whose kitchen cooks and that has a seat for each. None: nowhere. */
function pickPlace(state: CityState, lead: number, from: number, count: number, tick: number, meal: boolean, draw: () => number): number {
  const { placeX, placeZ } = state.index;
  const { venueOf, seatCount } = state.venues;
  const ticks = (meal ? MEAL[0] : ROUND[0]) * TICKS_PER_GAME_MINUTE;
  const pace = state.floats[lead * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  let best = NO_PLACE;
  let bestScore = 0;
  for (const venue of meal ? [VENUE.bar!, VENUE.coffee!, VENUE.diner!] : [VENUE.bar!]) {
    const list = state.venues.byVenue[venue]!;
    for (let at = 0; at < list.length; at++) {
      const place = list[at]!;
      const score = (0.6 + 0.8 * draw()) / (1 + ((seatCount[place] === 0 ? UNSEEN_DISTANCE : 1) * hypot2(placeX[place]! - placeX[from]!, placeZ[place]! - placeZ[from]!)) / DISTANCE_SCALE);
      if (place === from || score <= bestScore || state.closedUntilTick[place]! > tick) continue;
      const arrive = tick + Math.ceil((hypot2(placeX[place]! - placeX[from]!, placeZ[place]! - placeZ[from]!) / pace) * DECISION_HZ);
      if (stayOnArrival(state, lead, place, arrive, ticks, true) < ticks / 2) continue;
      if (meal && !cooksAt(venueOf[place]!, hourOfDay(arrive, state.startHour))) continue;
      if (seatCount[place]! > 0 && freeSeats(state, place) + (meal ? 0 : freeStands(state, place)) < count) continue;
      best = place;
      bestScore = score;
    }
  }
  return best;
}

function spanTicks(span: readonly [number, number], unit: number): number {
  return Math.round((span[0] + (span[1] - span[0]) * unit) * TICKS_PER_GAME_MINUTE);
}

/** The first `count` of `present` (whoever leads first) walk to `place` together for `purpose` and stay `dwell` ticks: they sit together, talk to whoever is next to them, and everyone in the group knows where they went. */
function goTogether(state: CityState, count: number, tick: number, place: number, purpose: number, dwell: number): void {
  const lead = present[0]!;
  walkTogether(state, present, count, tick, place, purpose, dwell, purpose === PURPOSE.race);
  const known = gatherMembers(state, lead);
  for (let at = 0; at < known; at++) setInt(state, members[at]!, RESIDENT_INT.groupPlace, place);
  settleIn(state, count);
}

/** Those who follow decide after whoever leads (who holds no spot has been cut short, and leaves on her own); each talks with the next. */
function settleIn(state: CityState, count: number): void {
  const until = intAt(state, present[0]!, RESIDENT_INT.nextDecisionTick);
  for (let at = 0; at < count; at++) {
    const resident = present[at]!;
    const place = intAt(state, resident, RESIDENT_INT.place);
    if (count > 1) setInt(state, resident, RESIDENT_INT.companion, present[at % 2 === 0 ? (at + 1 < count ? at + 1 : at - 1) : at - 1]!);
    if (at > 0 && (state.venues.standCount[place] === 0 || intAt(state, resident, RESIDENT_INT.seat) !== NO_SEAT)) setInt(state, resident, RESIDENT_INT.nextDecisionTick, Math.max(until, intAt(state, resident, RESIDENT_INT.arriveTick)) + FOLLOW_TICKS + at);
    markDirty(state, resident);
  }
}

/** `resident` leaves for the place they meet at, or steps out to its door when she is there; she waits there till they set out. */
function goToMeeting(state: CityState, resident: number, tick: number): boolean {
  const meet = intAt(state, resident, RESIDENT_INT.groupMeet);
  const sets = intAt(state, resident, RESIDENT_INT.groupTick);
  if (intAt(state, resident, RESIDENT_INT.place) === meet) stayOn(state, resident, tick, meet, PURPOSE.meetUp, Math.max(1, sets - tick));
  else if (!sendResidentTo(state, resident, tick, meet, PURPOSE.meetUp, 1)) {
    leaveGroup(state, resident);
    return false;
  }
  const follows = intAt(state, resident, RESIDENT_INT.groupLead) === resident ? 0 : FOLLOW_TICKS;
  setInt(state, resident, RESIDENT_INT.nextDecisionTick, Math.max(intAt(state, resident, RESIDENT_INT.arriveTick) + 1, sets + follows));
  return true;
}

/** Who leads those at `place` at `tick`: whoever did while he is with them or may still come, else the lowest numbered of those there, whom the rest follow from now on. */
function leadAt(state: CityState, resident: number, place: number, tick: number): number {
  const lead = intAt(state, resident, RESIDENT_INT.groupLead);
  const status = lead === resident ? STATUS.here : statusAt(state, lead, lead, place, tick);
  if (status === STATUS.here || (status === STATUS.coming && tick < intAt(state, resident, RESIDENT_INT.groupTick) + WAIT_TICKS)) return lead;
  const count = gatherMembers(state, lead);
  let next = resident;
  for (let at = 1; at < count; at++) if (members[at]! < next && statusAt(state, members[at]!, lead, place, tick) === STATUS.here) next = members[at]!;
  for (let at = 0; at < count; at++) if (intAt(state, members[at]!, RESIDENT_INT.groupLead) === lead) setInt(state, members[at]!, RESIDENT_INT.groupLead, members[at] === lead ? NO_PLACE : next);
  for (let at = 0; at < count; at++) markDirty(state, members[at]!);
  return next;
}

/** Those who are not coming to `place` are out of `lead`'s group: who is ill or in trouble is missed. How many are still on the way. */
function dropTheGone(state: CityState, count: number, lead: number, place: number, tick: number): number {
  let coming = 0;
  for (let at = 1; at < count; at++) {
    const resident = members[at]!;
    const status = statusAt(state, resident, lead, place, tick);
    if (status === STATUS.coming) coming++;
    if (status !== STATUS.gone) continue;
    if (isKeptAway(state, resident)) noteEvent(state, lead, EVENT_CODE.missedFriend, residentName(state, resident), tick);
    leaveGroup(state, resident);
  }
  return coming;
}

/** `lead` at the meeting place, when they were to set out: somebody late is waited for, a while; then they go, and whoever is still on the way follows. False: nobody came. */
function setOut(state: CityState, lead: number, tick: number): boolean {
  const meet = intAt(state, lead, RESIDENT_INT.groupMeet);
  const count = gatherMembers(state, lead);
  const coming = dropTheGone(state, count, lead, meet, tick);
  const there = gatherPresent(state, count, lead, meet, tick);
  const giveUp = intAt(state, lead, RESIDENT_INT.groupTick) + WAIT_TICKS;
  if (coming > 0 && tick < giveUp) {
    for (let at = 0; at < there; at++) stayOn(state, present[at]!, tick, meet, PURPOSE.meetUp, Math.min(WAIT_STEP, giveUp - tick) + (at === 0 ? 0 : FOLLOW_TICKS));
    settleIn(state, there);
    return true;
  }
  const draw = residentDraws(state.seed, lead, STREAM.group, tick);
  const place = there < 2 ? NO_PLACE : pickPlace(state, lead, meet, there, tick, false, draw);
  if (place === NO_PLACE) {
    if (there < 2) noteEvent(state, lead, EVENT_CODE.stoodUp, meet, tick);
    for (let at = 0; at < count; at++) if (intAt(state, members[at]!, RESIDENT_INT.groupLead) === lead) leaveGroup(state, members[at]!);
    return false;
  }
  for (let at = 1; coming > 0 && at < count; at++) {
    if (statusAt(state, members[at]!, lead, meet, tick) !== STATUS.coming) continue;
    noteEvent(state, lead, EVENT_CODE.wentWithout, residentName(state, members[at]!), tick);
    break;
  }
  goTogether(state, there, tick, place, PURPOSE.nightOut, spanTicks(ROUND, draw()));
  return true;
}

/** `resident`, who is not with them, goes after those who set out without her, or back in to them; not when they are about to leave, nor in a temper. */
function follow(state: CityState, resident: number, lead: number, tick: number): boolean {
  const place = intAt(state, lead, RESIDENT_INT.place);
  const current = intAt(state, resident, RESIDENT_INT.place);
  const walk = place === current ? 0 : walkTicks(state, resident, current, place, tick);
  const left = intAt(state, lead, RESIDENT_INT.nextDecisionTick) - tick - walk;
  const purpose = intAt(state, lead, RESIDENT_INT.legPurpose);
  if (walk < 0 || left < ROUND[0] || isAngry(state, resident, tick) || stayOnArrival(state, resident, place, tick + walk, left, true) < left) {
    leaveGroup(state, resident);
    return false;
  }
  if (place === current) stayOn(state, resident, tick, place, purpose, left + FOLLOW_TICKS, STAY_SPOT.table);
  else if (!sendResidentTo(state, resident, tick, place, purpose, left + FOLLOW_TICKS)) {
    leaveGroup(state, resident);
    return false;
  }
  setInt(state, resident, RESIDENT_INT.groupPlace, place);
  setInt(state, resident, RESIDENT_INT.companion, lead);
  return true;
}

/** Whether `resident` gets up and dances for the next round: the wild and the merry, from the evening on. */
function dances(state: CityState, resident: number, tick: number, unit: number): boolean {
  const hour = hourOfDay(tick, state.startHour);
  if (hour >= MORNING_HOUR && hour < 20) return false;
  return unit < 0.25 * traitOf(state, resident, TRAIT.thrill) + 0.8 * drunkOf(state, resident, tick);
}

/** Two of the first `count` of `present` feel like a race: how wild the wildest two are between them. */
function wildest(state: CityState, count: number, tick: number): number {
  let first = 0;
  let second = 0;
  for (let at = 0; at < count; at++) {
    const wild = traitOf(state, present[at]!, TRAIT.thrill) + drunkOf(state, present[at]!, tick);
    if (wild > first) {
      second = first;
      first = wild;
    } else if (wild > second) second = wild;
  }
  return first + second;
}

/** They part at `place`: the evening made them better friends, and each household walks home together. `RESIDENT_INT.groupLead` stays till they are home, so whoever is near sees what one of them gets up to on the way. */
function breakUp(state: CityState, count: number, tick: number, place: number, family: boolean): void {
  settleBill(state, count, place, family, tick);
  for (let one = 0; one < count && !family; one++) for (let two = 0; two < count; two++) if (one !== two) warmTo(state, present[one]!, present[two]!, EVENING_BOND, tick);
  for (let at = 0; at < count; at++) {
    const home = intAt(state, present[at]!, RESIDENT_INT.home);
    let together = 0;
    for (let other = 0; other < count; other++) if (intAt(state, present[other]!, RESIDENT_INT.home) === home && (other >= at || together > 0)) household[together++] = present[other]!;
    let first = at;
    for (let earlier = 0; earlier < at; earlier++) if (intAt(state, present[earlier]!, RESIDENT_INT.home) === home) first = earlier;
    if (first !== at) continue;
    walkTogether(state, household, together, tick, home, PURPOSE.homeward, 6 * TICKS_PER_GAME_HOUR, false);
  }
  if (!family) cueWayHome(state, present, count, tick);
}

/** `lead` where they are out at the end of a round or a meal: another one, on to the next bar (a race, when they are wild), or home. */
function leadOn(state: CityState, lead: number, tick: number): boolean {
  const place = intAt(state, lead, RESIDENT_INT.groupPlace);
  const family = intAt(state, lead, RESIDENT_INT.groupKind) === GROUP.family;
  const known = gatherMembers(state, lead);
  dropTheGone(state, known, lead, place, tick);
  const count = gatherPresent(state, known, lead, place, tick);
  if (count < 2 && !family) {
    leaveGroup(state, lead);
    return false;
  }
  if (family) {
    breakUp(state, count, tick, place, true);
    return true;
  }
  const draw = residentDraws(state.seed, lead, STREAM.group, tick);
  const hour = hourOfDay(tick, state.startHour);
  const round = spanTicks(ROUND, draw());
  const late = (hour >= LATE_HOUR && hour < MORNING_HOUR) || tick - intAt(state, lead, RESIDENT_INT.groupTick) > EVENING_HOURS * TICKS_PER_GAME_HOUR;
  const choice = draw();
  // They ran here: this is their first round.
  const arrived = intAt(state, lead, RESIDENT_INT.legPurpose) === PURPOSE.race;
  if (!late && (arrived || choice < ANOTHER_ROUND) && state.closedUntilTick[place]! <= tick && stayOnArrival(state, lead, place, tick, round, true) >= round / 2) {
    for (let at = 0; at < count; at++) {
      const resident = present[at]!;
      const floor = !arrived && dances(state, resident, tick, draw());
      const standing = intAt(state, resident, RESIDENT_INT.seat) >= state.venues.seatCount[place]!;
      stayOn(state, resident, tick, place, PURPOSE.nightOut, round, floor ? STAY_SPOT.floor : standing || arrived ? STAY_SPOT.table : STAY_SPOT.keep);
    }
    settleIn(state, count);
    return true;
  }
  const next = !late && hour >= MORNING_HOUR && choice < ON_TO_THE_NEXT ? pickPlace(state, lead, place, count, tick, false, draw) : NO_PLACE;
  if (next === NO_PLACE) {
    breakUp(state, count, tick, place, false);
    return true;
  }
  const races = wildest(state, count, tick) >= RACE_WILD && draw() < RACE_SHARE;
  goTogether(state, count, tick, next, races ? PURPOSE.race : PURPOSE.nightOut, races ? 2 * WAIT_STEP : round);
  if (races) cueRaceWon(state, present, count);
  else cueWayHome(state, present, count, tick);
  return true;
}

/** `resident`, at the end of a stay at `tick`, does what the people she is out with do; false when she is out with nobody (any more) and decides for herself. */
function keepCompany(state: CityState, resident: number, tick: number): boolean {
  const lead = intAt(state, resident, RESIDENT_INT.groupLead);
  if (lead === NO_PLACE) return false;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  const place = intAt(state, resident, RESIDENT_INT.place);
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.sentHome && place !== home && isFreePerson(state, resident)) {
    if (sendResidentTo(state, resident, tick, home, PURPOSE.homeward, 6 * TICKS_PER_GAME_HOUR)) return true;
  }
  const sets = intAt(state, resident, RESIDENT_INT.groupTick);
  if (purpose === PURPOSE.homeward || intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.sentHome || tick > sets + LONGEST_TICKS || !isFreePerson(state, resident)) {
    leaveGroup(state, resident);
    return false;
  }
  const out = isOutTogether(purpose) && place === intAt(state, resident, RESIDENT_INT.groupPlace);
  if (!out) {
    const theyAreOut = lead !== resident && isFreePerson(state, lead) && intAt(state, lead, RESIDENT_INT.groupLead) === lead && isOutTogether(intAt(state, lead, RESIDENT_INT.legPurpose));
    if (theyAreOut) return follow(state, resident, lead, tick);
    if (purpose !== PURPOSE.meetUp || place !== intAt(state, resident, RESIDENT_INT.groupMeet)) {
      if (tick < sets + WAIT_TICKS) return goToMeeting(state, resident, tick);
      leaveGroup(state, resident);
      return false;
    }
  }
  if (leadAt(state, resident, place, tick) === resident) return out ? leadOn(state, resident, tick) : setOut(state, resident, tick);
  // No spot of her own in a room that has them, or its doors closing: she does not wait in it for the others.
  const crowdedOut = out && ((state.venues.standCount[place]! > 0 && intAt(state, resident, RESIDENT_INT.seat) === NO_SEAT) || state.closedUntilTick[place]! > tick || stayOnArrival(state, resident, place, tick, WAIT_STEP, true) === 0);
  if (crowdedOut) {
    leaveGroup(state, resident);
    return false;
  }
  stayOn(state, resident, tick, place, purpose, WAIT_STEP);
  return true;
}

/** Whether something went wrong for a friend of `resident`'s, who is still low about it. */
function hasLowFriend(state: CityState, resident: number, tick: number): boolean {
  for (let slot = 0; slot < FRIEND_SLOTS; slot++) {
    const friend = friendAt(state, resident, slot);
    if (friend < 0 || bondAt(state, resident, slot) < FRIEND_BOND || !isFreePerson(state, friend)) continue;
    const mood = moodOf(state, friend, tick);
    if (mood === MOOD.sad || mood === MOOD.angry) return true;
  }
  return false;
}

/** How likely `resident` is to call friends out on the evening of `tick`. */
function askChance(state: CityState, resident: number, tick: number): number {
  const day = dayOf(tick, state.startHour);
  const lastOut = dayOf(intAt(state, resident, RESIDENT_INT.groupTick), state.startHour);
  const dayOff = (state.startWeekday + day) % 7;
  const weekend = dayOff === 4 || dayOff === 5 ? ASK.weekend : 1;
  return ASK.share * (0.4 + 1.2 * traitOf(state, resident, TRAIT.sociability)) * weekend * (day - lastOut === 1 ? ASK.dayAfter : 1) * (hasLowFriend(state, resident, tick) ? ASK.cheerUp : 1);
}

/** The home of one of the first `count` of `members` that the farthest of them has least far to. */
function meetingPlace(state: CityState, count: number): number {
  const { placeX, placeZ } = state.index;
  let best = NO_PLACE;
  let bestFarthest = Infinity;
  for (let at = 0; at < count; at++) {
    const home = intAt(state, members[at]!, RESIDENT_INT.home);
    let farthest = 0;
    for (let other = 0; other < count; other++) {
      const from = intAt(state, members[other]!, RESIDENT_INT.place);
      farthest = Math.max(farthest, hypot2(placeX[from]! - placeX[home]!, placeZ[from]! - placeZ[home]!));
    }
    if (farthest >= bestFarthest) continue;
    bestFarthest = farthest;
    best = home;
  }
  return best;
}

/** `resident`, at home in the evening, may call friends out: whoever has the time and feels like it comes. Each leaves in time to be at the meeting place when they set out, the undisciplined later. Once a day. False: she stays with what she would do. */
function callFriendsOut(state: CityState, resident: number, current: number, tick: number): boolean {
  const hour = hourOfDay(tick, state.startHour);
  const day = dayOf(tick, state.startHour);
  if (hour < ASK.from || hour >= ASK.to || current !== intAt(state, resident, RESIDENT_INT.home) || dayOf(intAt(state, resident, RESIDENT_INT.groupTick), state.startHour) === day) return false;
  if (!canComeOut(state, resident, tick, CLEAR_HOURS) || moneyOf(state, resident) === 0 || ageOf(state, resident, day) < DRINKING_AGE || state.scratchNeeds[NEED.rest]! >= TOO_TIRED) return false;
  const draw = residentDraws(state.seed, resident, STREAM.group, 1 + day);
  if (draw() >= askChance(state, resident, tick)) return false;
  setInt(state, resident, RESIDENT_INT.groupTick, tick);
  let count = 1;
  members[0] = resident;
  let missed = -1;
  for (let slot = 0; slot < FRIEND_SLOTS && count < GROUP_MOST; slot++) {
    const friend = friendAt(state, resident, slot);
    if (friend < 0 || bondAt(state, resident, slot) < FRIEND_BOND || intAt(state, friend, RESIDENT_INT.alive) === 0) continue;
    if (isKeptAway(state, friend)) missed = friend;
    const feelsLikeIt = draw() < 0.35 + 0.4 * traitOf(state, friend, TRAIT.sociability) + bondAt(state, resident, slot) / 250;
    if (feelsLikeIt && canComeOut(state, friend, tick, CLEAR_HOURS) && ageOf(state, friend, day) >= DRINKING_AGE) members[count++] = friend;
  }
  if (count < 2) return false;
  const meet = meetingPlace(state, count);
  const place = pickPlace(state, resident, meet, count, tick, false, draw);
  if (place === NO_PLACE) return false;
  if (missed >= 0) noteEvent(state, resident, EVENT_CODE.missedFriend, residentName(state, missed), tick);
  let sets = tick;
  for (let at = 0; at < count; at++) sets = Math.max(sets, tick + walkTicks(state, members[at]!, intAt(state, members[at]!, RESIDENT_INT.place), meet, tick));
  sets += GET_READY * TICKS_PER_GAME_MINUTE;
  for (let at = 0; at < count; at++) {
    const friend = members[at]!;
    const from = intAt(state, friend, RESIDENT_INT.place);
    const slack = 1 - traitOf(state, friend, TRAIT.discipline);
    const late = Math.floor(LATE_MOST * draw() * slack * slack * TICKS_PER_GAME_MINUTE);
    const leaves = Math.max(tick + 1, sets - walkTicks(state, friend, from, meet, tick) - FOLLOW_TICKS + late);
    join(state, friend, resident, GROUP.friends, meet, place, sets);
    if (friend === resident) stayOn(state, friend, tick, current, NEED.rest, leaves - tick);
    // Out somewhere, she leaves no later than she would have: she does not sit on in a place that shuts.
    else setInt(state, friend, RESIDENT_INT.nextDecisionTick, from === intAt(state, friend, RESIDENT_INT.home) ? leaves : Math.max(tick + 1, Math.min(leaves, intAt(state, friend, RESIDENT_INT.nextDecisionTick))));
  }
  return true;
}

/** `resident`, a grown-up at home at a mealtime, takes the household out to eat on the days they do: whoever is in comes along, who is ill is missed. False: not today, nobody to take, nobody to pay, or no table. */
function takeHouseholdOut(state: CityState, resident: number, current: number, tick: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const hour = hourOfDay(tick, state.startHour);
  const day = dayOf(tick, state.startHour);
  if (current !== home || (hour < DINNER[0] && (hour < LUNCH[0] || hour >= LUNCH[1])) || hour >= DINNER[1] || ageOf(state, resident, day) < JOB_AGE) return false;
  const draw = residentDraws(state.seed, home, STREAM.group, HOUSEHOLD_DRAWS + day);
  if (draw() >= MEAL_SHARE || (draw() < DINNER_SHARE) !== hour >= DINNER[0]) return false;
  if (!canComeOut(state, resident, tick, MEAL_CLEAR_HOURS) || dayOf(intAt(state, resident, RESIDENT_INT.groupTick), state.startHour) === day) return false;
  let count = 1;
  present[0] = resident;
  let missed = -1;
  for (let other = 0; other < state.capacity && count < GROUP_MOST; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.home) !== home) continue;
    if (isKeptAway(state, other)) missed = other;
    else if (intAt(state, other, RESIDENT_INT.place) === home && canComeOut(state, other, tick, MEAL_CLEAR_HOURS)) present[count++] = other;
  }
  if (count < 2 || payerOf(state, present, count, tick) < 0) return false;
  const place = pickPlace(state, resident, home, count, tick, true, draw);
  if (place === NO_PLACE) return false;
  if (missed >= 0) noteEvent(state, resident, EVENT_CODE.missedFriend, residentName(state, missed), tick);
  for (let at = 0; at < count; at++) join(state, present[at]!, resident, GROUP.family, home, place, tick);
  goTogether(state, count, tick, place, PURPOSE.mealOut, spanTicks(MEAL, draw()));
  return true;
}

/** Whether `resident` was out with others in the game day before `tick`. */
function wasOut(state: CityState, resident: number, tick: number): boolean {
  return tick - intAt(state, resident, RESIDENT_INT.groupTick) < TICKS_PER_GAME_DAY;
}
