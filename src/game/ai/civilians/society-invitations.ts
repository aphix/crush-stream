import { hypot2 } from "../../kernel/physics-core.js";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { FLAG, HOURS_PER_GAME_DAY, JOB_AGE, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { moodOf } from "./civilian-mood.ts";
import { EVENT_CODE, MOOD } from "./civilian-names.ts";
import { stayPut, walkTicks } from "./civilian-plan.ts";
import { markDirty, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { ageOf, noteEvent } from "./society-day.ts";
import { bondAt, FRIEND_BOND, FRIEND_SLOTS, friendAt } from "./society-friends.ts";
import { GROUP, GROUP_MOST, isKeptAway, joinGroup, type Group } from "./society-groups.ts";
import { shiftStartOf } from "./society-hours.ts";
import { moneyOf, payerOf } from "./society-meals.ts";
import { eatOut, pickPlace } from "./society-outings.ts";
import { isFreePerson } from "./society-reactions.ts";
import { DRINKING_AGE } from "./society-table.ts";

/** Friends ask each other out between these hours (their walks take game hours), on this share of evenings for someone average: more the sociable, twice as many before a day off, half as many the evening after, and three times as many to cheer up a friend who is low. */
const ASK = { from: 14, to: 20, evenings: 0.2, weekend: 2, dayAfter: 0.5, cheerUp: 3 } as const;
/** Fridays and Saturdays, as days from Monday. */
const BEFORE_A_DAY_OFF = [4, 5] as const;
const DAYS_A_WEEK = 7;
/** Whoever has to be at work within this many hours stays in; for a meal, within `MEAL_CLEAR_HOURS`. */
const CLEAR_HOURS = 8;
const MEAL_CLEAR_HOURS = 4;
/** Nobody calls people out whose own need of rest is this pressing. */
const TOO_TIRED = 0.85;
/** They set out this long (game minutes) after the last could be there; the undisciplined come up to `LATE_MOST` after the others. */
const GET_READY = 12;
const LATE_MOST = 70;
/** Whoever follows is to be there this many ticks before they set out. */
const EARLY_TICKS = 4;
/** The share of days a household eats out, the share of those that are dinners, and the hours it sets out for either. */
const MEAL_SHARE = 0.28;
const DINNER_SHARE = 0.6;
const LUNCH = [10, 14] as const;
const DINNER = [15, 19] as const;
/** Whoever could be at the table only this long (ticks) after the others is not asked along. */
const LATEST_TO_TABLE = 120;
/** A household's draws are numbered from here on, a resident's own from 1. */
const HOUSEHOLD_DRAWS = 1 << 16;

/** Those who come along, whoever asked them first. */
const party = new Int32Array(GROUP_MOST);
const group: Group = { lead: NO_PLACE, kind: GROUP.none, meet: NO_PLACE, place: NO_PLACE, tick: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function setInt(state: CityState, resident: number, field: number, value: number): void {
  state.ints[resident * RESIDENT_INT_STRIDE + field] = value;
}

/** Whether `resident`, staying somewhere at `tick`, is free to come out: nothing on her hands and no shift within `hours`. */
function canComeOut(state: CityState, resident: number, tick: number, hours: number): boolean {
  if (!isFreePerson(state, resident) || isKeptAway(state, resident) || intAt(state, resident, RESIDENT_INT.groupLead) !== NO_PLACE) return false;
  if (intAt(state, resident, RESIDENT_INT.arriveTick) > tick || intAt(state, resident, RESIDENT_INT.nextDecisionTick) < tick || intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.work) return false;
  const flags = intAt(state, resident, RESIDENT_INT.flags);
  if ((flags & FLAG.wanted) !== 0) return false;
  if (intAt(state, resident, RESIDENT_INT.work) === NO_PLACE || (flags & FLAG.laidOff) !== 0) return true;
  return (shiftStartOf(state, resident) - hourOfDay(tick, state.startHour) + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY >= hours;
}

/** Whether a friend of `resident`'s is sad or angry. */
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
  const weekday = (state.startWeekday + day) % DAYS_A_WEEK;
  const weekend = weekday === BEFORE_A_DAY_OFF[0] || weekday === BEFORE_A_DAY_OFF[1] ? ASK.weekend : 1;
  const again = day - dayOf(intAt(state, resident, RESIDENT_INT.groupTick), state.startHour) === 1 ? ASK.dayAfter : 1;
  return ASK.evenings * (0.4 + 1.2 * traitOf(state, resident, TRAIT.sociability)) * weekend * again * (hasLowFriend(state, resident, tick) ? ASK.cheerUp : 1);
}

/** The home of one of the first `count` of `party` that the farthest of them has least far to. */
function meetingPlace(state: CityState, count: number): number {
  const { placeX, placeZ } = state.index;
  let best = NO_PLACE;
  let bestFarthest = Infinity;
  for (let at = 0; at < count; at++) {
    const home = intAt(state, party[at]!, RESIDENT_INT.home);
    let farthest = 0;
    for (let other = 0; other < count; other++) {
      const from = intAt(state, party[other]!, RESIDENT_INT.place);
      farthest = Math.max(farthest, hypot2(placeX[from]! - placeX[home]!, placeZ[from]! - placeZ[home]!));
    }
    if (farthest >= bestFarthest) continue;
    bestFarthest = farthest;
    best = home;
  }
  return best;
}

/** The friends of `resident` who have the time and feel like coming, after her in `party`: how many people that makes. Whoever is ill or in trouble is missed. */
function askFriends(state: CityState, resident: number, tick: number, draw: () => number): number {
  const day = dayOf(tick, state.startHour);
  let count = 1;
  let missed = -1;
  party[0] = resident;
  for (let slot = 0; slot < FRIEND_SLOTS && count < GROUP_MOST; slot++) {
    const friend = friendAt(state, resident, slot);
    if (friend < 0 || bondAt(state, resident, slot) < FRIEND_BOND || intAt(state, friend, RESIDENT_INT.alive) === 0) continue;
    if (isKeptAway(state, friend)) missed = friend;
    const feelsLikeIt = draw() < 0.35 + 0.4 * traitOf(state, friend, TRAIT.sociability) + bondAt(state, resident, slot) / 250;
    if (feelsLikeIt && canComeOut(state, friend, tick, CLEAR_HOURS) && ageOf(state, friend, day) >= DRINKING_AGE) party[count++] = friend;
  }
  if (count > 1 && missed >= 0) noteEvent(state, resident, EVENT_CODE.missedFriend, residentName(state, missed), tick);
  return count;
}

/** The first `count` of `party` agree to meet: each leaves in time to be there when they set out, the undisciplined later. */
function agreeToMeet(state: CityState, count: number, tick: number, place: number, draw: () => number): void {
  const lead = party[0]!;
  let sets = tick;
  for (let at = 0; at < count; at++) sets = Math.max(sets, tick + walkTicks(state, party[at]!, intAt(state, party[at]!, RESIDENT_INT.place), group.meet, tick));
  group.lead = lead;
  group.kind = GROUP.friends;
  group.place = place;
  group.tick = sets + GET_READY * TICKS_PER_GAME_MINUTE;
  for (let at = 0; at < count; at++) {
    const friend = party[at]!;
    const from = intAt(state, friend, RESIDENT_INT.place);
    const slack = 1 - traitOf(state, friend, TRAIT.discipline);
    const late = Math.floor(LATE_MOST * draw() * slack * slack * TICKS_PER_GAME_MINUTE);
    const leaves = Math.max(tick + 1, group.tick - walkTicks(state, friend, from, group.meet, tick) - EARLY_TICKS + late);
    joinGroup(state, friend, group);
    if (friend === lead) stayPut(state, friend, tick, from, leaves - tick, NEED.rest);
    // Out somewhere, she leaves no later than she would have: she does not sit on in a place that shuts.
    else setInt(state, friend, RESIDENT_INT.nextDecisionTick, from === intAt(state, friend, RESIDENT_INT.home) ? leaves : Math.max(tick + 1, Math.min(leaves, intAt(state, friend, RESIDENT_INT.nextDecisionTick))));
    markDirty(state, friend);
  }
}

/** `resident`, at home in the evening, may call friends out, once a day. False: she stays with what she would do. Her needs and body are worked out. */
export function callFriendsOut(state: CityState, resident: number, current: number, tick: number): boolean {
  const hour = hourOfDay(tick, state.startHour);
  const day = dayOf(tick, state.startHour);
  if (hour < ASK.from || hour >= ASK.to || current !== intAt(state, resident, RESIDENT_INT.home) || dayOf(intAt(state, resident, RESIDENT_INT.groupTick), state.startHour) === day) return false;
  if (!canComeOut(state, resident, tick, CLEAR_HOURS) || moneyOf(state, resident) === 0 || ageOf(state, resident, day) < DRINKING_AGE || state.scratchNeeds[NEED.rest]! >= TOO_TIRED) return false;
  const draw = residentDraws(state.seed, resident, STREAM.group, 1 + day);
  // Her mood asks for other people's needs in the same scratch.
  const chance = askChance(state, resident, tick);
  setInt(state, resident, RESIDENT_INT.groupTick, tick);
  const count = draw() < chance ? askFriends(state, resident, tick, draw) : 1;
  if (count < 2) return false;
  group.meet = meetingPlace(state, count);
  const place = pickPlace(state, resident, group.meet, count, tick, false, draw);
  if (place === NO_PLACE) return false;
  agreeToMeet(state, count, tick, place, draw);
  return true;
}

/** The household of `home` into `party` after `resident`, those at home first, the ones elsewhere from the end: how many of either are free to come. Who is ill or in trouble is `missed`. */
const gathered = { atHome: 0, elsewhere: 0, missed: -1 };

function gatherHousehold(state: CityState, resident: number, home: number, tick: number): void {
  gathered.atHome = 1;
  gathered.elsewhere = 0;
  gathered.missed = -1;
  party[0] = resident;
  for (let other = 0; other < state.capacity && gathered.atHome + gathered.elsewhere < GROUP_MOST; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.home) !== home || intAt(state, other, RESIDENT_INT.alive) === 0) continue;
    if (isKeptAway(state, other)) gathered.missed = other;
    else if (!canComeOut(state, other, tick, MEAL_CLEAR_HOURS)) continue;
    else if (intAt(state, other, RESIDENT_INT.place) === home) party[gathered.atHome++] = other;
    else party[GROUP_MOST - ++gathered.elsewhere] = other;
  }
}

/** Those of the household who are elsewhere join `group` and set out for its table, if they can be there soon enough after the others, who walk `walk` ticks: how long (ticks) the last of them is waited for, -1 when none comes. */
function callToTable(state: CityState, walk: number, tick: number): number {
  let latest = -1;
  for (let at = 1; at <= gathered.elsewhere; at++) {
    const other = party[GROUP_MOST - at]!;
    const way = walkTicks(state, other, intAt(state, other, RESIDENT_INT.place), group.place, tick);
    if (way < 0 || way - walk > LATEST_TO_TABLE) continue;
    latest = Math.max(latest, way - walk, 0);
    joinGroup(state, other, group);
    setInt(state, other, RESIDENT_INT.nextDecisionTick, tick + at);
  }
  return latest;
}

/** `resident`, a grown-up at home at a mealtime, takes the household out to eat on the days they do: whoever is in comes along, who is elsewhere with time to spare meets them there, who is ill is missed. False: not today, nobody to take, nobody to pay, or no table. */
export function takeHouseholdOut(state: CityState, resident: number, current: number, tick: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  const hour = hourOfDay(tick, state.startHour);
  const day = dayOf(tick, state.startHour);
  const dinner = hour >= DINNER[0] && hour < DINNER[1];
  if (current !== home || (!dinner && (hour < LUNCH[0] || hour >= LUNCH[1])) || ageOf(state, resident, day) < JOB_AGE) return false;
  const draw = residentDraws(state.seed, home, STREAM.group, HOUSEHOLD_DRAWS + day);
  if (draw() >= MEAL_SHARE || draw() < DINNER_SHARE !== dinner) return false;
  if (!canComeOut(state, resident, tick, MEAL_CLEAR_HOURS) || dayOf(intAt(state, resident, RESIDENT_INT.groupTick), state.startHour) === day) return false;
  gatherHousehold(state, resident, home, tick);
  const { atHome, elsewhere, missed } = gathered;
  if (atHome + elsewhere < 2 || payerOf(state, party, atHome, tick) < 0) return false;
  const place = pickPlace(state, resident, home, atHome + elsewhere, tick, true, draw);
  if (place === NO_PLACE) return false;
  group.lead = resident;
  group.kind = GROUP.family;
  group.meet = home;
  group.place = place;
  group.tick = tick;
  const wait = callToTable(state, walkTicks(state, resident, home, place, tick), tick);
  if (atHome < 2 && wait < 0) return false;
  if (missed >= 0) noteEvent(state, resident, EVENT_CODE.missedFriend, residentName(state, missed), tick);
  for (let at = 0; at < atHome; at++) joinGroup(state, party[at]!, group);
  eatOut(state, party, atHome, tick, place, draw(), Math.max(0, wait));
  return true;
}
