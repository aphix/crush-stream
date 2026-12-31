import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { drink, drunkOf, noteMoment } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import { DECISION_HZ, HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_DAY, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { standOutside } from "./civilian-plan.ts";
import { ageOf, markDirty, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { CUE, setCue, startAct } from "./society-cues.ts";
import { befriend, startSeeing } from "./society-day.ts";
import { bondOf, coolTo, FRIEND_BOND } from "./society-friends.ts";
import { moneyOf } from "./society-meals.ts";
import { isDwelling, isFighter, isFreePerson, startFight, temperOf } from "./society-reactions.ts";
import { DRINKING_AGE } from "./society-table.ts";
import { opinionOf } from "./rumor-memory.ts";
import { VENUE } from "./society-venues.ts";

/** What somebody has to celebrate: news of the last day. */
const GOOD_NEWS: readonly number[] = [EVENT_CODE.gotJob, EVENT_CODE.promoted, EVENT_CODE.married, EVENT_CODE.baby, EVENT_CODE.wonFight];
/** How much of a mind someone average is, on one stay, to buy the bar a round for good news, to talk to somebody new, and to fall out with somebody. */
const ROUND_SHARE = 0.6;
const FLIRT_SHARE = 0.2;
const QUARREL_SHARE = 0.03;
/** It comes between these shares of the stay. */
const EARLIEST = 0.2;
const LATEST = 0.8;
/** What a round bought, a talk (from the least to the best, which makes friends at once) and a falling-out do to how much people like each other. */
const ROUND_BOND = 8;
const TALK_BOND = { least: 12, best: 32 } as const;
const QUARREL_BOND = 20;
/** Two who like each other this much and are both alone start seeing each other. */
const COURTING_BOND = 40;
/** People get talking to somebody at most this many years older or younger. */
const TALK_YEARS = 12;
/** The share of quarrels, for someone of average temper, that go outside, how long they shout there (game minutes) and the tick of it the first blow falls. */
const OUTSIDE_SHARE = 0.45;
const SHOUT_MINUTES = 6;
const BLOWS_AFTER = 8;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` has had good news within the last day that she has not bought anybody a drink for. */
function hasNews(state: CityState, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const head = state.ints[base + RESIDENT_INT.historyHead]!;
  for (let back = 1; back <= Math.min(head, LOG_LINES); back++) {
    const line = base + RESIDENT_INT.history + ((head - back) % LOG_LINES) * HISTORY_FIELDS;
    const code = state.ints[line + HISTORY_FIELD.code]!;
    if (code === EVENT_CODE.boughtRound || tick - state.ints[line + HISTORY_FIELD.tick]! > TICKS_PER_GAME_DAY) return false;
    if (GOOD_NEWS.includes(code)) return true;
  }
  return false;
}

/** `resident`'s stay in a bar, just written, may have something in it: a round for everybody, somebody new to talk to, or a quarrel. */
export function cueStay(state: CityState, resident: number): void {
  const arrive = intAt(state, resident, RESIDENT_INT.arriveTick);
  const stay = intAt(state, resident, RESIDENT_INT.nextDecisionTick) - arrive;
  if (stay <= 0) return;
  const draw = residentDraws(state.seed, resident, STREAM.nightlife, arrive);
  const at = arrive + Math.floor((EARLIEST + (LATEST - EARLIEST) * draw()) * stay);
  const unit = draw();
  if (moneyOf(state, resident) > 0 && hasNews(state, resident, arrive)) {
    if (unit < ROUND_SHARE * (0.5 + traitOf(state, resident, TRAIT.generosity))) setCue(state, resident, CUE.shots, at);
    return;
  }
  const quarrel = QUARREL_SHARE * temperOf(state, resident, arrive);
  if (unit < quarrel) setCue(state, resident, CUE.quarrel, at);
  else if (unit < quarrel + FLIRT_SHARE * 2 * traitOf(state, resident, TRAIT.sociability)) setCue(state, resident, CUE.flirt, at);
}

/** Whether `resident` is a guest in `place` at `tick`: there, free, and old enough to be served. */
function isGuest(state: CityState, resident: number, place: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.place) !== place || intAt(state, resident, RESIDENT_INT.work) === place) return false;
  if (!isDwelling(state, resident, tick) || !isFreePerson(state, resident)) return false;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  return purpose !== PURPOSE.argue && purpose !== PURPOSE.fight && ageOf(state, resident, dayOf(tick, state.startHour)) >= DRINKING_AGE;
}

/** `payer` buys everybody in the bar shots: each guest, and the one who pays, drinks one and raises it, and likes the payer more. */
function buyRound(state: CityState, payer: number, place: number, tick: number): void {
  const name = residentName(state, payer);
  let guests = 0;
  for (let guest = 0; guest < state.capacity; guest++) {
    if (!isGuest(state, guest, place, tick)) continue;
    drink(state, guest, 1, tick);
    startAct(state, guest, ACTIVITY.cheers, tick, tick + Math.ceil(ACTIVITY_SECONDS.cheers * DECISION_HZ));
    if (guest === payer) continue;
    guests++;
    befriend(state, guest, payer, ROUND_BOND, tick);
    noteMoment(state, guest, EVENT_CODE.toasted, name, tick);
  }
  if (guests > 0) noteMoment(state, payer, EVENT_CODE.boughtRound, place, tick);
}

/** The guest of `place` nearest in age to `resident` who suits: for a `quarrel` anybody she is no friend of, else a man for a woman and a woman for a man, both alone. -1: nobody. */
function findGuest(state: CityState, resident: number, place: number, quarrel: boolean, tick: number): number {
  let best = -1;
  let bestGap = quarrel ? Infinity : TALK_YEARS + 1;
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || !isGuest(state, other, place, tick) || intAt(state, other, RESIDENT_INT.home) === intAt(state, resident, RESIDENT_INT.home)) continue;
    if (quarrel ? bondOf(state, resident, other) >= FRIEND_BOND : intAt(state, other, RESIDENT_INT.gender) === intAt(state, resident, RESIDENT_INT.gender) || intAt(state, other, RESIDENT_INT.partner) !== NO_PLACE || opinionOf(state, resident, other, tick) === "bad") continue;
    const gap = Math.abs(intAt(state, other, RESIDENT_INT.birthDay) - intAt(state, resident, RESIDENT_INT.birthDay));
    if (gap >= bestGap) continue;
    bestGap = gap;
    best = other;
  }
  return best;
}

/** `resident` gets talking to somebody in the bar: they hit it off, now and then for good, or she is turned down. */
function getTalking(state: CityState, resident: number, place: number, tick: number, unit: number): void {
  if (intAt(state, resident, RESIDENT_INT.partner) !== NO_PLACE) return;
  const other = findGuest(state, resident, place, false, tick);
  if (other < 0) return;
  const mine = residentName(state, resident);
  const theirs = residentName(state, other);
  const spark = 0.3 + 0.2 * (traitOf(state, resident, TRAIT.sociability) + traitOf(state, other, TRAIT.sociability)) + bondOf(state, resident, other) / 200;
  if (unit >= spark) {
    noteMoment(state, resident, EVENT_CODE.turnedDown, theirs, tick);
    return;
  }
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.companion] = other;
  state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.companion] = resident;
  const bond = Math.round(TALK_BOND.best - (TALK_BOND.best - TALK_BOND.least) * (unit / spark));
  befriend(state, resident, other, bond, tick);
  befriend(state, other, resident, bond, tick);
  if (bondOf(state, resident, other) >= COURTING_BOND) {
    startSeeing(state, resident, other, tick);
    return;
  }
  noteMoment(state, resident, EVENT_CODE.gotTalking, theirs, tick);
  noteMoment(state, other, EVENT_CODE.gotTalking, mine, tick);
}

/** Whoever came in less than this long ago (ticks) may still be on her way to her seat, and is not called out of it. */
const SETTLED_TICKS = 60 * TICKS_PER_GAME_MINUTE;

/** `resident` falls out with somebody in the bar; by the temper of the two they take it outside, once both are settled in, where it comes to blows. */
function fallOut(state: CityState, resident: number, place: number, tick: number, unit: number): void {
  const other = findGuest(state, resident, place, true, tick);
  if (other < 0) return;
  coolTo(state, resident, other, QUARREL_BOND);
  coolTo(state, other, resident, QUARREL_BOND);
  noteMoment(state, resident, EVENT_CODE.quarrelled, residentName(state, other), tick);
  noteMoment(state, other, EVENT_CODE.quarrelled, residentName(state, resident), tick);
  const outside = unit < OUTSIDE_SHARE * Math.max(temperOf(state, resident, tick), temperOf(state, other, tick)) && isFighter(state, resident, tick) && isFighter(state, other, tick);
  if (!outside || [resident, other].some((guest) => tick - intAt(state, guest, RESIDENT_INT.arriveTick) < SETTLED_TICKS)) return;
  for (const [one, two] of [[resident, other], [other, resident]] as const) {
    standOutside(state, one, tick, PURPOSE.argue, SHOUT_MINUTES * TICKS_PER_GAME_MINUTE, place);
    state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.companion] = two;
    markDirty(state, one);
  }
  setCue(state, resident, CUE.blows, Math.max(intAt(state, resident, RESIDENT_INT.arriveTick), intAt(state, other, RESIDENT_INT.arriveTick)) + BLOWS_AFTER);
}

/** `resident` is still outside with the one she fell out with: one of them swings. */
function comeToBlows(state: CityState, resident: number, tick: number): void {
  const other = intAt(state, resident, RESIDENT_INT.companion);
  if (other < 0 || intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.argue || intAt(state, other, RESIDENT_INT.companion) !== resident || intAt(state, other, RESIDENT_INT.legPurpose) !== PURPOSE.argue) return;
  startFight(state, resident, other, tick / DECISION_HZ, tick);
}

/** What `resident` had in mind for tick `tick` of her stay (a `CUE`) happens, if she is still where she thought of it. */
export function runBarCue(state: CityState, resident: number, cue: number, tick: number): void {
  if (cue === CUE.raceWon) {
    noteMoment(state, resident, EVENT_CODE.wonRace, intAt(state, resident, RESIDENT_INT.place), tick);
    return;
  }
  if (cue === CUE.blows) {
    comeToBlows(state, resident, tick);
    return;
  }
  const place = intAt(state, resident, RESIDENT_INT.place);
  if (state.venues.venueOf[place] !== VENUE.bar || !isGuest(state, resident, place, tick)) return;
  const draw = residentDraws(state.seed, resident, STREAM.nightlife, tick);
  if (cue === CUE.shots) buyRound(state, resident, place, tick);
  else if (cue === CUE.flirt) getTalking(state, resident, place, tick, draw());
  else if (cue === CUE.quarrel) fallOut(state, resident, place, tick, draw() / Math.max(1, 1 + drunkOf(state, resident, tick)));
}
