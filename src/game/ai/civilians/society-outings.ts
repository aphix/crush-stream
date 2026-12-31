import { hypot2 } from "../../kernel/physics-core.js";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { drunkOf, noteMoment, settleBody, workOutNeeds } from "./civilian-body.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { DECISION_HZ, DISTANCE_SCALE, HOURS_PER_GAME_DAY, NEED, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { eatsMeanwhile, planLeg, stayPut, STAY_SPOT, walkTicks } from "./civilian-plan.ts";
import { stayOnArrival } from "./society-hours.ts";
import { markDirty, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { SIGN } from "./feed-shown.ts";
import { raiseSign } from "./feed-signs.ts";
import { cueWayHome } from "./society-antics.ts";
import { walkMetres } from "./society-cars.ts";
import { isAngry } from "./society-crime.ts";
import { CUE, setCue, startAct } from "./society-cues.ts";
import { befriend } from "./society-day.ts";
import { gatherMembers, GROUP, GROUP_MOST, isKeptAway, leaveGroup, WAIT_TICKS } from "./society-groups.ts";
import { eatOnNightOut, eatThere, servesMeals, settleBill } from "./society-meals.ts";
import { driveOn, HOMEWARD, offerLift } from "./society-lifts.ts";
import { cueStay } from "./society-nightlife.ts";
import { walkOutTicks, walkOverTicks } from "./society-aisle.ts";
import { isDarkShut } from "./society-blackout.ts";
import { canPlayAt, isPlayTime, playTicks } from "./society-catch.ts";
import { isRainedShut, isTooWetToPlay } from "./society-rain.ts";
import { isFreePerson } from "./society-reactions.ts";
import { travelTogether } from "./society-rides.ts";
import { hasTableFor, isTogether } from "./society-seats.ts";
import { VENUE, isOutdoorPurpose } from "./society-venues.ts";

/** While somebody is late they ask about her every this many ticks. */
const WAIT_STEP = 12;
/** Those who follow decide this many ticks after the one who leads, and one after the other: he has moved them by then. */
const FOLLOW_TICKS = 4;
/** An evening is over this long after they set out, and so is whatever became of it `LONGEST_TICKS` after. */
const EVENING_HOURS = 8;
const LONGEST_TICKS = (EVENING_HOURS + 6) * TICKS_PER_GAME_HOUR;
/** A round at the bar and a meal, shortest and longest (game minutes); half of the shortest left before closing is not worth going in for. */
const ROUND = [45, 90] as const;
const MEAL = [50, 85] as const;
/** What they do at a round's end by a unit draw: another here, on to another bar, or home. */
const ANOTHER_ROUND = 0.5;
const ON_TO_THE_NEXT = 0.8;
/** The hours a night is called: nobody orders another round between them. */
const LATE_HOUR = 1;
const MORNING_HOUR = 11;
/** A family with small children sits down in no bar from this hour on. */
const NO_CHILDREN_HOUR = 18;
/** People dance from this hour on. */
const DANCE_HOUR = 20;
/** When the wildest two are this wild between them (thrill and drink), this share of evenings ends in a race down the street, to a door this near and far (m) on the way home, where they get their breath back (ticks). */
const RACE_WILD = 1.3;
const RACE_SHARE = 0.4;
const RACE_METRES = [45, 150] as const;
const BREATH_TICKS = 36;
/** What an evening together does for a friendship. */
const EVENING_BOND = 9;
/** Whoever would be with the others for less than this (ticks) does not go after them. */
const WORTH_FOLLOWING = 45;
/** A place nobody can be seen in counts this many times as far. */
const UNSEEN_DISTANCE = 2.5;
/** How likely two children play on when the street lamps come on, by what each lacks in discipline. */
const LATE_SHARE = 0.45;
/** A bar where a company would have to stand counts this share of one with a table for them: they would stand there all evening. */
const STANDING_SHARE = 0.3;
/** A night of games goes on until some time between these hours, past 24 those of the next morning. */
const GAMES_END = [24, 27] as const;

/** The people in a group, whoever leads first; those of them who are there; and those of these who live together. */
const members = new Int32Array(GROUP_MOST);
const present = new Int32Array(GROUP_MOST);
const household = new Int32Array(GROUP_MOST);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function setInt(state: CityState, resident: number, field: number, value: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + field] = value;
}

/** A purpose that has them out together somewhere. */
function isOutTogether(purpose: number): boolean {
  return purpose === PURPOSE.nightOut || purpose === PURPOSE.mealOut || purpose === PURPOSE.race || purpose === PURPOSE.gamerNight || purpose === PURPOSE.playCatch;
}

const STATUS = { gone: 0, coming: 1, here: 2 } as const;

/** Where `resident` is for those of `lead`'s group who are at `place` at `tick`: with them, still coming (on the way, or not away from home yet, until nobody waits any more), or not coming. */
function statusAt(state: CityState, resident: number, lead: number, place: number, tick: number): number {
  if (!isFreePerson(state, resident) || intAt(state, resident, RESIDENT_INT.groupLead) !== lead || intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.sentHome) return STATUS.gone;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (intAt(state, resident, RESIDENT_INT.place) === place && (purpose === PURPOSE.meetUp || isOutTogether(purpose))) return intAt(state, resident, RESIDENT_INT.arriveTick) <= tick ? STATUS.here : STATUS.coming;
  return tick < intAt(state, resident, RESIDENT_INT.groupTick) + WAIT_TICKS ? STATUS.coming : STATUS.gone;
}

export function paceOf(state: CityState, resident: number): number {
  return state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
}

/** `resident` is at `place` for `purpose` for `dwell` ticks more. */
function stayOn(state: CityState, resident: number, tick: number, place: number, purpose: number, dwell: number, spot: number = STAY_SPOT.keep): void {
  settleBody(state, resident, tick);
  workOutNeeds(state, resident, tick);
  stayPut(state, resident, tick, place, dwell, purpose, spot);
}

/** Those of the first `count` of `members` who are at `place` into `present`: how many. */
function gatherPresent(state: CityState, count: number, lead: number, place: number, tick: number): number {
  let there = 0;
  for (let at = 0; at < count; at++) if (statusAt(state, members[at]!, lead, place, tick) === STATUS.here) present[there++] = members[at]!;
  return there;
}

/** The earliest tick a party that walks at `pace` m/s is `home` again from a meal at `place`, if it sets out from `from` at `tick`. */
export function homeAgainTick(state: CityState, from: number, place: number, home: number, pace: number, tick: number): number {
  return tick + MEAL[0] * TICKS_PER_GAME_MINUTE + Math.ceil(((walkMetres(state, from, place) + walkMetres(state, place, home)) / pace) * DECISION_HZ);
}

/**
 * Where `count` people led by `lead` go from `from` at `tick`: a place with room for them together that stays open long enough once they are there, the nearest but for a seeded draw. For a `meal` one whose kitchen is open and that has a
 * table for them; with small children, who walk at `childPace` m/s (0: none), no bar they would reach after `NO_CHILDREN_HOUR`. None from which they would not be home by tick `homeBy` at `pace` m/s. `NO_PLACE`: nowhere.
 */
export function pickPlace(state: CityState, lead: number, from: number, count: number, tick: number, meal: boolean, draw: () => number, childPace = 0, homeBy = Infinity, pace = childPace): number {
  const { placeX, placeZ } = state.index;
  const { seatCount, byVenue } = state.venues;
  const ticks = (meal ? MEAL[0] : ROUND[0]) * TICKS_PER_GAME_MINUTE;
  const home = intAt(state, lead, RESIDENT_INT.home);
  let best = NO_PLACE;
  let bestScore = 0;
  for (const venue of meal ? [VENUE.bar!, VENUE.coffee!, VENUE.diner!] : [VENUE.bar!, VENUE.club!]) {
    const list = byVenue[venue]!;
    for (let at = 0; at < list.length; at++) {
      const place = list[at]!;
      const metres = hypot2(placeX[place]! - placeX[from]!, placeZ[place]! - placeZ[from]!);
      const near = (0.6 + 0.8 * draw()) / (1 + ((seatCount[place] === 0 ? UNSEEN_DISTANCE : 1) * metres) / DISTANCE_SCALE);
      if (place === from || near <= bestScore || state.closedUntilTick[place]! > tick || isRainedShut(state, place, tick) || isDarkShut(state, place, tick)) continue;
      const arrive = tick + Math.ceil((metres / paceOf(state, lead)) * DECISION_HZ);
      if (stayOnArrival(state, lead, place, arrive, ticks, true) < ticks / 2 || (meal && !servesMeals(state, place, arrive))) continue;
      const sits = seatCount[place] === 0 || hasTableFor(state, place, count, false);
      const score = sits ? near : STANDING_SHARE * near;
      if (score <= bestScore || (!sits && (meal || !hasTableFor(state, place, count, true)))) continue;
      if (childPace > 0 && venue === VENUE.bar && hourOfDay(tick + Math.ceil((walkMetres(state, from, place) / childPace) * DECISION_HZ), state.startHour) >= NO_CHILDREN_HOUR) continue;
      if (homeBy < Infinity && homeAgainTick(state, from, place, home, pace, tick) > homeBy) continue;
      best = place;
      bestScore = score;
    }
  }
  return best;
}

function spanTicks(span: readonly [number, number], unit: number): number {
  return Math.round((span[0] + (span[1] - span[0]) * unit) * TICKS_PER_GAME_MINUTE);
}

/** The first `count` of `party` (who leads first), one household, go out from home to eat at `place`, and stay a meal and the `wait` ticks for whoever comes there from elsewhere (`follow`). */
export function eatOut(state: CityState, party: Int32Array, count: number, tick: number, place: number, unit: number, wait: number): void {
  present.set(party);
  goTogether(state, count, tick, place, PURPOSE.mealOut, spanTicks(MEAL, unit) + wait);
}

/** The first `count` of `present` (who leads first) go to `place` together for `purpose` and stay `dwell` ticks: everyone in the group knows where they went. */
function goTogether(state: CityState, count: number, tick: number, place: number, purpose: number, dwell: number): void {
  travelTogether(state, present, count, tick, place, () => ({ purpose, dwell }));
  tellOthers(state, count, place);
}

/** The ticks from `tick`, an evening's, till a night of games is over by the unit draw `unit`. */
function gamesTicks(state: CityState, tick: number, unit: number): number {
  const hour = hourOfDay(tick, state.startHour);
  const until = GAMES_END[0] + (GAMES_END[1] - GAMES_END[0]) * unit - (hour < MORNING_HOUR ? hour + HOURS_PER_GAME_DAY : hour);
  return Math.max(TICKS_PER_GAME_HOUR, Math.round(until * TICKS_PER_GAME_HOUR));
}

/** The first `count` of `present` sit down to a night of games at `home`, where they have met. */
function playGames(state: CityState, count: number, tick: number, home: number, dwell: number): void {
  for (let at = 0; at < count; at++) stayOn(state, present[at]!, tick, home, PURPOSE.gamerNight, dwell);
  tellOthers(state, count, home);
  raiseSign(state, home, SIGN.blueFlicker, tick);
}

/** Whether one of the first `count` of `present` still walks from the way into `place` to her spot at `tick`: they begin when she is there. */
function waitTillStood(state: CityState, count: number, place: number, tick: number): boolean {
  let stood = tick;
  for (let at = 0; at < count; at++) {
    const resident = present[at]!;
    // With no path she waits there already, or walks on to her spot from where she was when her stay was renewed.
    const walks = intAt(state, resident, RESIDENT_INT.pathCount) > 0 ? walkOutTicks(state, resident, place, intAt(state, resident, RESIDENT_INT.seat)) : walkOverTicks(state, resident, place);
    stood = Math.max(stood, intAt(state, resident, RESIDENT_INT.arriveTick) + walks);
  }
  if (stood === tick) return false;
  for (let at = 0; at < count; at++) {
    setInt(state, present[at]!, RESIDENT_INT.nextDecisionTick, stood + (at === 0 ? 0 : FOLLOW_TICKS));
    markDirty(state, present[at]!);
  }
  return true;
}

/** Whether the first two of `present` hold the two spots of one pair. */
function areOnPair(state: CityState): boolean {
  const spot = intAt(state, present[0]!, RESIDENT_INT.seat);
  return spot !== NO_SEAT && intAt(state, present[1]!, RESIDENT_INT.seat) === (spot ^ 1);
}

/** The first `count` of `present` play catch at `court`, where they have met, till it is time to go home. Waiting they may have stood apart: one goes to the other, or, when his neighbor is somebody else, both to a pair that is free. */
function playCatch(state: CityState, count: number, tick: number, court: number, dwell: number): void {
  for (let at = 0; at < count; at++) stayOn(state, present[count - 1 - at]!, tick, court, PURPOSE.playCatch, dwell, areOnPair(state) ? STAY_SPOT.keep : STAY_SPOT.table);
  tellOthers(state, count, court);
  // They stop at the same moment: whoever is left standing for a tick would be out where she throws from again.
  for (let at = 1; at < count; at++) setInt(state, present[at]!, RESIDENT_INT.nextDecisionTick, intAt(state, present[0]!, RESIDENT_INT.nextDecisionTick));
}

/** The pizza is eaten, and it has got late. */
function endGames(state: CityState, count: number, tick: number, home: number): void {
  for (let at = 0; at < count; at++) {
    eatThere(state, present[at]!, tick);
    noteMoment(state, present[at]!, EVENT_CODE.upAllNight, home, tick);
  }
  breakUp(state, count, tick, false);
}

/** Everyone in the group knows the first `count` of `present` are at `place`, who settle in there. */
function tellOthers(state: CityState, count: number, place: number): void {
  const known = gatherMembers(state, present[0]!, members);
  for (let at = 0; at < known; at++) setInt(state, members[at]!, RESIDENT_INT.groupPlace, place);
  settleIn(state, count);
}

/** The first `count` of `present`, who are at one place, talk two and two with whoever they sit or stand with, and whoever is left over with one of a pair. */
function pairUp(state: CityState, count: number): void {
  const place = intAt(state, present[0]!, RESIDENT_INT.place);
  for (let at = 0; at < count; at++) setInt(state, present[at]!, RESIDENT_INT.companion, NO_PLACE);
  for (let at = 0; at < count; at++) {
    const one = present[at]!;
    if (intAt(state, one, RESIDENT_INT.companion) !== NO_PLACE) continue;
    let left = NO_PLACE;
    for (let next = count - 1; next >= 0; next--) if (next !== at && isTogether(state, place, one, present[next]!)) left = nextToTalk(state, present[next]!, left);
    if (left === NO_PLACE) continue;
    setInt(state, one, RESIDENT_INT.companion, left);
    if (intAt(state, left, RESIDENT_INT.companion) === NO_PLACE) setInt(state, left, RESIDENT_INT.companion, one);
  }
}

/** Of `one` and `other` (or nobody) the one to talk to: one with nobody yet before one of a pair. */
function nextToTalk(state: CityState, one: number, other: number): number {
  if (other === NO_PLACE) return one;
  return intAt(state, one, RESIDENT_INT.companion) !== NO_PLACE && intAt(state, other, RESIDENT_INT.companion) === NO_PLACE ? other : one;
}

/** Those who follow decide after whoever leads (who holds no spot has been cut short, and leaves on her own); each talks with one of the others (`pairUp`), and may have something in mind for the round. */
function settleIn(state: CityState, count: number): void {
  pairUp(state, count);
  const until = intAt(state, present[0]!, RESIDENT_INT.nextDecisionTick);
  for (let at = 0; at < count; at++) {
    const resident = present[at]!;
    const place = intAt(state, resident, RESIDENT_INT.place);
    if (at > 0 && (state.venues.standCount[place] === 0 || intAt(state, resident, RESIDENT_INT.seat) !== NO_SEAT)) setInt(state, resident, RESIDENT_INT.nextDecisionTick, Math.max(until, intAt(state, resident, RESIDENT_INT.arriveTick)) + FOLLOW_TICKS + at);
    if (intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.nightOut) cueStay(state, resident);
    markDirty(state, resident);
  }
}

/** Whether `resident`, who would be at the door of `meet` more than `WAIT_TICKS` before they set out at `sets`, stays where she is until it is time to go: in, at home, and elsewhere as she was, on a stoop too; not at work, or in a place that shuts or has no spot for her. */
function staysTillThen(state: CityState, resident: number, meet: number, sets: number, tick: number): boolean {
  const place = intAt(state, resident, RESIDENT_INT.place);
  const home = intAt(state, resident, RESIDENT_INT.home);
  const purpose = place === home ? NEED.rest : intAt(state, resident, RESIDENT_INT.legPurpose);
  const calm = !isOutdoorPurpose(purpose) || purpose === PURPOSE.stoopTalk || purpose === PURPOSE.stoopSit;
  const early = sets - tick - (place === meet ? 0 : walkTicks(state, resident, place, meet, tick)) - FOLLOW_TICKS;
  if (early <= WAIT_TICKS || purpose === NEED.work || !calm || (!isOutdoorPurpose(purpose) && isCrowdedOut(state, resident, place, tick))) return false;
  if (stayOnArrival(state, resident, place, tick, early, place !== home && !isOutdoorPurpose(purpose)) < early) return false;
  if (!eatsMeanwhile(state, resident, tick, early)) stayOn(state, resident, tick, place, purpose, early);
  return true;
}

/** `resident` leaves for the place they meet at, or steps out to its door when she is there, once it is time; she waits there till they set out. */
export function goToMeeting(state: CityState, resident: number, tick: number): boolean {
  const meet = intAt(state, resident, RESIDENT_INT.groupMeet);
  const sets = intAt(state, resident, RESIDENT_INT.groupTick);
  if (staysTillThen(state, resident, meet, sets, tick)) return true;
  if (intAt(state, resident, RESIDENT_INT.place) === meet) stayOn(state, resident, tick, meet, PURPOSE.meetUp, Math.max(1, sets - tick));
  else if (!planLeg(state, resident, tick, meet, PURPOSE.meetUp, 1)) {
    leaveGroup(state, resident);
    return false;
  }
  const follows = intAt(state, resident, RESIDENT_INT.groupLead) === resident ? 0 : FOLLOW_TICKS;
  setInt(state, resident, RESIDENT_INT.nextDecisionTick, Math.max(intAt(state, resident, RESIDENT_INT.arriveTick) + 1, sets + follows));
  return true;
}

/** Who leads those at `place`: whoever did while he is with them or may still come, else the lowest numbered of those there, whom the rest follow from now on. */
function leadAt(state: CityState, resident: number, place: number, tick: number): number {
  const lead = intAt(state, resident, RESIDENT_INT.groupLead);
  if (lead === resident || statusAt(state, lead, lead, place, tick) !== STATUS.gone) return lead;
  const count = gatherMembers(state, lead, members);
  let next = resident;
  for (let at = 1; at < count; at++) if (members[at]! < next && statusAt(state, members[at]!, lead, place, tick) === STATUS.here) next = members[at]!;
  for (let at = 0; at < count; at++) {
    if (intAt(state, members[at]!, RESIDENT_INT.groupLead) !== lead) continue;
    if (members[at] === lead) {
      if (intAt(state, lead, RESIDENT_INT.groupKind) !== GROUP.sentHome) leaveGroup(state, lead);
    } else setInt(state, members[at]!, RESIDENT_INT.groupLead, next);
    markDirty(state, members[at]!);
  }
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
    if (isKeptAway(state, resident)) noteMoment(state, lead, EVENT_CODE.missedFriend, residentName(state, resident), tick);
    leaveGroup(state, resident);
  }
  return coming;
}

/** Whether one of the first `count` of `members` after the first is at `place` at `tick`, whatever holds her there: she did come. */
function isAnybodyBy(state: CityState, count: number, place: number, tick: number): boolean {
  for (let at = 1; at < count; at++) if (intAt(state, members[at]!, RESIDENT_INT.place) === place && intAt(state, members[at]!, RESIDENT_INT.arriveTick) <= tick) return true;
  return false;
}

/** `lead` at the meeting place when they were to set out: somebody late is waited for, a while; then they go, and whoever is still on the way follows. False: nobody came. */
function setOut(state: CityState, lead: number, tick: number): boolean {
  const meet = intAt(state, lead, RESIDENT_INT.groupMeet);
  const count = gatherMembers(state, lead, members);
  const coming = dropTheGone(state, count, lead, meet, tick);
  const there = gatherPresent(state, count, lead, meet, tick);
  const giveUp = intAt(state, lead, RESIDENT_INT.groupTick) + WAIT_TICKS;
  if (coming > 0 && tick < giveUp) {
    for (let at = 0; at < there; at++) stayOn(state, present[at]!, tick, meet, PURPOSE.meetUp, Math.min(WAIT_STEP, giveUp - tick) + (at === 0 ? 0 : FOLLOW_TICKS));
    settleIn(state, there);
    return true;
  }
  const kind = intAt(state, lead, RESIDENT_INT.groupKind);
  if (kind === GROUP.catch && waitTillStood(state, there, meet, tick)) return true;
  const draw = residentDraws(state.seed, lead, STREAM.group, tick);
  const games = kind === GROUP.gamers;
  const catches = kind === GROUP.catch;
  const isOff = there < 2 || (catches && (!isPlayTime(state, tick) || (areOnPair(state) ? isTooWetToPlay(state, tick) : !canPlayAt(state, meet, tick))));
  const place = isOff ? NO_PLACE : games || catches ? meet : pickPlace(state, lead, meet, there, tick, false, draw);
  if (place === NO_PLACE) {
    if (there < 2 && !isAnybodyBy(state, count, meet, tick)) noteMoment(state, lead, EVENT_CODE.stoodUp, meet, tick);
    for (let at = 0; at < count; at++) if (intAt(state, members[at]!, RESIDENT_INT.groupLead) === lead) leaveGroup(state, members[at]!);
    return false;
  }
  for (let at = 1; coming > 0 && at < count; at++) {
    if (statusAt(state, members[at]!, lead, meet, tick) !== STATUS.coming) continue;
    noteMoment(state, lead, EVENT_CODE.wentWithout, residentName(state, members[at]!), tick);
    break;
  }
  if (catches) playCatch(state, there, tick, place, playTicks(state, tick, draw(), draw() < LATE_SHARE * (2 - traitOf(state, present[0]!, TRAIT.discipline) - traitOf(state, present[1]!, TRAIT.discipline))));
  else if (games) playGames(state, there, tick, place, gamesTicks(state, tick, draw()));
  else goTogether(state, there, tick, place, PURPOSE.nightOut, spanTicks(ROUND, draw()));
  return true;
}

/** Whoever of `lead`'s group sets out after them from where `resident` does, now, into `present` with her first: how many. */
function gatherFollowers(state: CityState, resident: number, lead: number, tick: number): number {
  const known = gatherMembers(state, lead, members);
  const place = intAt(state, resident, RESIDENT_INT.place);
  let count = 1;
  present[0] = resident;
  for (let at = 1; at < known; at++) {
    const other = members[at]!;
    if (other === resident || !isFreePerson(state, other) || intAt(state, other, RESIDENT_INT.groupKind) === GROUP.sentHome || isAngry(state, other, tick)) continue;
    const base = other * RESIDENT_INT_STRIDE;
    const goesNow = state.ints[base + RESIDENT_INT.arriveTick]! <= tick && state.ints[base + RESIDENT_INT.nextDecisionTick]! <= tick + 1;
    if (state.ints[base + RESIDENT_INT.place] === place && goesNow) present[count++] = other;
  }
  return count;
}

/** Whom `resident`, who has just joined those `lead` leads, talks to: him, or whoever of them she sits or stands with; nobody when she is alone at a table. */
function talksWith(state: CityState, resident: number, lead: number): number {
  const place = intAt(state, resident, RESIDENT_INT.place);
  const known = gatherMembers(state, lead, members);
  for (let at = 0; at < known; at++) {
    const other = members[at]!;
    if (other !== resident && intAt(state, other, RESIDENT_INT.place) === place && isTogether(state, place, resident, other)) return other;
  }
  return NO_PLACE;
}

/** `resident`, who is not with them, goes after those who set out without her, or back in to them, with whoever else goes from there now; not when they are about to leave, nor in a temper. */
function follow(state: CityState, resident: number, lead: number, tick: number): boolean {
  const place = intAt(state, lead, RESIDENT_INT.place);
  const current = intAt(state, resident, RESIDENT_INT.place);
  const walk = place === current ? 0 : walkTicks(state, resident, current, place, tick);
  const left = intAt(state, lead, RESIDENT_INT.nextDecisionTick) - tick - walk;
  const purpose = intAt(state, lead, RESIDENT_INT.legPurpose);
  const joins = walk >= 0 && left >= WORTH_FOLLOWING && !isAngry(state, resident, tick) && stayOnArrival(state, resident, place, tick + walk, left, true) >= left;
  if (!joins) {
    leaveGroup(state, resident);
    return false;
  }
  let count = 1;
  present[0] = resident;
  if (place === current) stayOn(state, resident, tick, place, purpose, left + FOLLOW_TICKS, STAY_SPOT.table);
  else {
    count = gatherFollowers(state, resident, lead, tick);
    travelTogether(state, present, count, tick, place, () => ({ purpose, dwell: left + FOLLOW_TICKS }));
  }
  for (let at = 0; at < count; at++) {
    if (intAt(state, present[at]!, RESIDENT_INT.groupLead) !== lead) continue;
    setInt(state, present[at]!, RESIDENT_INT.groupPlace, place);
    setInt(state, present[at]!, RESIDENT_INT.companion, talksWith(state, present[at]!, lead));
    markDirty(state, present[at]!);
  }
  return intAt(state, resident, RESIDENT_INT.groupLead) === lead;
}

/** Whether `resident` gets up and dances for the next round by the unit draw `unit`: the wild and the merry, from the evening on. */
function dances(state: CityState, resident: number, tick: number, unit: number): boolean {
  const hour = hourOfDay(tick, state.startHour);
  if (hour >= MORNING_HOUR && hour < DANCE_HOUR) return false;
  return unit < 0.25 * traitOf(state, resident, TRAIT.thrill) + 0.8 * drunkOf(state, resident, tick);
}

/** How wild (thrill and drink) the wildest two of the first `count` of `present` are between them. */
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

/** The first `count` of `household`, who have had the others in at `home`, are where they live: they sit down for a while. */
function stayHome(state: CityState, count: number, tick: number, home: number): void {
  for (let at = 0; at < count; at++) {
    stayOn(state, household[at]!, tick, home, NEED.rest, HOMEWARD.dwell);
    leaveGroup(state, household[at]!);
  }
}

/** They part: an evening made them better friends, whoever came by car takes home who has the farthest to go or can hardly stand (`offerLift`), and each household goes home together, or stays where it had them in. They stay a group till they are home, so whoever is near sees what one of them gets up to on the way. */
function breakUp(state: CityState, count: number, tick: number, family: boolean): void {
  const from = intAt(state, present[0]!, RESIDENT_INT.place);
  for (let one = 0; one < count && !family; one++) for (let two = 0; two < count; two++) if (one !== two) befriend(state, present[one]!, present[two]!, EVENING_BOND, tick);
  const parted = count;
  if (!family) count = offerLift(state, present, count, tick);
  for (let at = 0; at < count; at++) {
    const home = intAt(state, present[at]!, RESIDENT_INT.home);
    let first = at;
    for (let earlier = at - 1; earlier >= 0; earlier--) if (intAt(state, present[earlier]!, RESIDENT_INT.home) === home) first = earlier;
    if (first !== at) continue;
    let together = 0;
    for (let other = at; other < count; other++) if (intAt(state, present[other]!, RESIDENT_INT.home) === home) household[together++] = present[other]!;
    if (home === from) stayHome(state, together, tick, home);
    else travelTogether(state, household, together, tick, home, () => HOMEWARD);
  }
  if (!family) cueWayHome(state, present, parted, tick);
}

/** Another round for the first `count` of `present` at `place`: some get up and dance; who danced takes a seat at the table. */
function orderAgain(state: CityState, count: number, tick: number, place: number, round: number, draw: () => number): void {
  const { seatCount } = state.venues;
  for (let at = 0; at < count; at++) {
    const resident = present[at]!;
    const floor = dances(state, resident, tick, draw());
    const seat = intAt(state, resident, RESIDENT_INT.seat);
    stayOn(state, resident, tick, place, PURPOSE.nightOut, round, floor ? STAY_SPOT.floor : seat >= seatCount[place]! ? STAY_SPOT.table : STAY_SPOT.keep);
  }
  settleIn(state, count);
  for (let at = 0; at < count; at++) {
    const resident = present[at]!;
    if (intAt(state, resident, RESIDENT_INT.seat) !== NO_SEAT && intAt(state, resident, RESIDENT_INT.seat) >= seatCount[place]!) startAct(state, resident, ACTIVITY.dance, tick, intAt(state, resident, RESIDENT_INT.nextDecisionTick));
  }
}

/** The door the first `count` of `present` race to from `place`: a home's, near enough, nearest to where whoever leads lives. `NO_PLACE`: none. */
function finishLine(state: CityState, place: number): number {
  const { placeX, placeZ, kindOf, doorNode } = state.index;
  const home = intAt(state, present[0]!, RESIDENT_INT.home);
  let best = NO_PLACE;
  let bestGap = Infinity;
  for (let other = 0; other < state.map.places.length; other++) {
    // The houses past the last streets have no door anybody can walk to.
    if (kindOf[other] !== PLACE_KIND.home || doorNode[other]! < 0) continue;
    const metres = hypot2(placeX[other]! - placeX[place]!, placeZ[other]! - placeZ[place]!);
    const gap = hypot2(placeX[other]! - placeX[home]!, placeZ[other]! - placeZ[home]!);
    if (metres < RACE_METRES[0] || metres > RACE_METRES[1] || gap >= bestGap) continue;
    bestGap = gap;
    best = other;
  }
  return best;
}

/** The evening is over at `place`: the bill, then home, or first a race down the street when they are wild. */
function callItANight(state: CityState, count: number, tick: number, place: number, draw: () => number): void {
  settleBill(state, present, count, place, false, tick);
  const finish = wildest(state, count, tick) >= RACE_WILD && draw() < RACE_SHARE ? finishLine(state, place) : NO_PLACE;
  if (finish === NO_PLACE) {
    breakUp(state, count, tick, false);
    return;
  }
  goTogether(state, count, tick, finish, PURPOSE.race, BREATH_TICKS);
  cueRaceWon(state, count);
}

/** `lead` where they are out at the end of a round, a meal or a race: another round, on to the next bar, or home. */
function leadOn(state: CityState, lead: number, tick: number): boolean {
  const place = intAt(state, lead, RESIDENT_INT.groupPlace);
  const family = intAt(state, lead, RESIDENT_INT.groupKind) === GROUP.family;
  const known = gatherMembers(state, lead, members);
  dropTheGone(state, known, lead, place, tick);
  const count = gatherPresent(state, known, lead, place, tick);
  if (count < 2 && !family) {
    leaveGroup(state, lead);
    return false;
  }
  const isOver = intAt(state, lead, RESIDENT_INT.legPurpose) === PURPOSE.race || intAt(state, lead, RESIDENT_INT.groupKind) === GROUP.catch;
  if (family || isOver) {
    if (family) settleBill(state, present, count, place, true, tick);
    // Whoever plays has walked in when the first of them has: her stay is over with his, and she sets out from there.
    for (let at = 0; at < count && isOver; at++) setInt(state, present[at]!, RESIDENT_INT.nextDecisionTick, tick);
    breakUp(state, count, tick, family);
    return true;
  }
  if (intAt(state, lead, RESIDENT_INT.groupKind) === GROUP.gamers) {
    endGames(state, count, tick, place);
    return true;
  }
  for (let at = 0; at < count; at++) eatOnNightOut(state, present[at]!, place, tick);
  const draw = residentDraws(state.seed, lead, STREAM.group, tick);
  const hour = hourOfDay(tick, state.startHour);
  const round = spanTicks(ROUND, draw());
  const late = (hour >= LATE_HOUR && hour < MORNING_HOUR) || tick - intAt(state, lead, RESIDENT_INT.groupTick) > EVENING_HOURS * TICKS_PER_GAME_HOUR;
  const choice = draw();
  // Not past closing time: a round that has half its length left before it is a short one.
  const tillClosing = stayOnArrival(state, lead, place, tick, round, true);
  if (!late && choice < ANOTHER_ROUND && state.closedUntilTick[place]! <= tick && tillClosing >= round / 2) {
    orderAgain(state, count, tick, place, tillClosing, draw);
    return true;
  }
  const next = !late && choice < ON_TO_THE_NEXT ? pickPlace(state, lead, place, count, tick, false, draw) : NO_PLACE;
  if (next === NO_PLACE) {
    callItANight(state, count, tick, place, draw);
    return true;
  }
  settleBill(state, present, count, place, false, tick);
  goTogether(state, count, tick, next, PURPOSE.nightOut, round);
  cueWayHome(state, present, count, tick);
  return true;
}

/** Whoever of the first `count` of `present`, off on a race, gets there first has won it: she says so once she is there. */
function cueRaceWon(state: CityState, count: number): void {
  let winner = present[0]!;
  for (let at = 1; at < count; at++) if (intAt(state, present[at]!, RESIDENT_INT.arriveTick) < intAt(state, winner, RESIDENT_INT.arriveTick)) winner = present[at]!;
  setCue(state, winner, CUE.raceWon, intAt(state, winner, RESIDENT_INT.arriveTick) + 1);
}

/** Whether she has no spot of her own in a room that has them, or its doors are closing: she does not wait in it for the others. */
function isCrowdedOut(state: CityState, resident: number, place: number, tick: number): boolean {
  if (state.venues.standCount[place]! > 0 && intAt(state, resident, RESIDENT_INT.seat) === NO_SEAT) return true;
  return state.closedUntilTick[place]! > tick || stayOnArrival(state, resident, place, tick, WAIT_STEP, true) === 0;
}

/** `resident`, at the end of a stay at `tick`, does what the people she is out with do; false when she is out with nobody (any more) and decides for herself. Her needs and body are worked out. */
export function keepCompany(state: CityState, resident: number, tick: number): boolean {
  const lead = intAt(state, resident, RESIDENT_INT.groupLead);
  if (lead === NO_PLACE) return false;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  const place = intAt(state, resident, RESIDENT_INT.place);
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.lift) return driveOn(state, resident, tick);
  if (intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.fetched) return false;
  const sent = intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.sentHome;
  if (sent && place !== home && planLeg(state, resident, tick, home, PURPOSE.homeward, HOMEWARD.dwell)) return true;
  const sets = intAt(state, resident, RESIDENT_INT.groupTick);
  if (sent || purpose === PURPOSE.homeward || tick > sets + LONGEST_TICKS || !isFreePerson(state, resident)) {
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
  const leads = leadAt(state, resident, place, tick);
  if (leads === resident) return out ? leadOn(state, resident, tick) : setOut(state, resident, tick);
  // Two who play stop on the same tick, and the other, whose turn is yet to come in it, says what they do.
  if (purpose === PURPOSE.playCatch && leads > resident && intAt(state, leads, RESIDENT_INT.nextDecisionTick) <= tick) {
    setInt(state, resident, RESIDENT_INT.nextDecisionTick, tick + 1);
    markDirty(state, resident);
    return true;
  }
  // A small child stays by whoever has her along.
  if (out && intAt(state, resident, RESIDENT_INT.guardian) === NO_PLACE && isCrowdedOut(state, resident, place, tick)) {
    leaveGroup(state, resident);
    return false;
  }
  stayOn(state, resident, tick, place, purpose, WAIT_STEP);
  return true;
}
