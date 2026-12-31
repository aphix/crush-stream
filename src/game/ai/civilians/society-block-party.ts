import { PLACE_NAMES } from "./civilian-cast.ts";
import { ALONE_AGE } from "./civilian-ages.ts";
import { DECISION_HZ, FLAG, NEVER_TICK, NO_PLACE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { dayOf } from "./civilian-clock.ts";
import { residentDraws } from "./civilian-draws.ts";
import { walkMetres } from "./society-cars.ts";
import { hasTimeBeforeShift } from "./society-children.ts";
import { LIGHTS_ON_THE_WAY } from "./society-funerals.ts";
import { rainsAt } from "./society-rain.ts";

/** So large a share of the city means to go, each party anew: many of them are at work, asleep late or cannot get away. */
const GUEST_SHARE = 0.7;
/** They come one after another over this long from its beginning, and nobody sets out who would come this much later than she meant to or for less than the least stay. */
const COMING_TICKS = TICKS_PER_GAME_HOUR;
const LATE_TICKS = TICKS_PER_GAME_HOUR;
const LEAST_TICKS = 50 * TICKS_PER_GAME_MINUTE;
/** An outing begun earlier than this before it is over in time. */
const NEAR_TICKS = 6 * TICKS_PER_GAME_HOUR;
/** She allows this long at most for red lights: with all of them green she would stand in an empty street for as long. */
const SPARE_TICKS = 20 * TICKS_PER_GAME_MINUTE;
/** Whoever has a shift within these hours does not go. */
const SPARE_HOURS = 2;
/** The last ones linger up to this long before the end; nobody stays longer than so many hours. */
const LEAVING_TICKS = 20 * TICKS_PER_GAME_MINUTE;
const STAY_HOURS = { least: 2.5, most: 5 } as const;

/** What `resident` means to do about the party of the week `tick` is in: where it is, from when until when she is there. */
type PartyVisit = { place: number; from: number; until: number };
const visit: PartyVisit = { place: NO_PLACE, from: 0, until: 0 };

/** Her visit to this week's party, the one object there is, or null: there is none, she does not go, or it is too late. Everything of it is drawn from the seed, her number and the week. */
export function partyVisit(state: CityState, resident: number, tick: number): PartyVisit | null {
  const party = state.parties.ofWeek(tick);
  if (party === null || tick > party.from + COMING_TICKS + LATE_TICKS) return null;
  const draw = residentDraws(state.seed, resident, STREAM.blockParty, dayOf(party.from, state.startHour));
  if (draw() >= GUEST_SHARE) return null;
  visit.place = state.index.placeByName.get(PLACE_NAMES.party) ?? NO_PLACE;
  visit.from = party.from + Math.floor(draw() * COMING_TICKS);
  const stays = (STAY_HOURS.least + draw() * (STAY_HOURS.most - STAY_HOURS.least)) * TICKS_PER_GAME_HOUR;
  visit.until = Math.min(visit.from + Math.floor(stays), party.until - Math.floor(draw() * LEAVING_TICKS));
  return visit.place === NO_PLACE || tick > visit.from + LATE_TICKS ? null : visit;
}

/** The tick `resident` has to leave `from` at for the party she means to go to, `NEVER_TICK` when she does not or no longer can: a shift is due, she is wanted by nobody but the law, it rains. */
export function partyLeaveTick(state: CityState, resident: number, from: number, tick: number): number {
  const plan = partyVisit(state, resident, tick);
  if (plan === null || plan.place === from) return NEVER_TICK;
  const base = resident * RESIDENT_INT_STRIDE;
  if ((state.ints[base + RESIDENT_INT.flags]! & FLAG.wanted) !== 0 || ageOf(state, resident, dayOf(plan.from, state.startHour)) < ALONE_AGE || !hasTimeBeforeShift(state, resident, plan.from, SPARE_HOURS)) return NEVER_TICK;
  // Whoever is at work stays there: she comes after her shift if that is soon enough.
  if (from === state.ints[base + RESIDENT_INT.work] || rainsAt(state, Math.max(tick, plan.from))) return NEVER_TICK;
  const metres = walkMetres(state, from, plan.place);
  if (metres < 0) return NEVER_TICK;
  const straight = (metres / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ;
  const walk = Math.ceil(straight + Math.min((LIGHTS_ON_THE_WAY - 1) * straight, SPARE_TICKS));
  const leaves = Math.max(tick, plan.from - walk);
  return leaves + walk > Math.min(plan.from + LATE_TICKS, plan.until - LEAST_TICKS) ? NEVER_TICK : leaves;
}

/** Whether `resident` means to go to a party that begins so soon that an outing now could cost her it. */
export function partyIsNear(state: CityState, resident: number, tick: number): boolean {
  const plan = partyVisit(state, resident, tick);
  return plan !== null && tick > plan.from - NEAR_TICKS;
}

/** Whether an outing `resident`, now at `current`, would begin at `place` at tick `there` would cost her the party she can still get to: it has to leave her `least` ticks there. */
export function missesParty(state: CityState, resident: number, tick: number, current: number, place: number, there: number, least: number): boolean {
  if (partyLeaveTick(state, resident, current, tick) === NEVER_TICK) return false;
  if (place === visit.place) return false;
  // Never: from there she would come too late.
  const leaves = partyLeaveTick(state, resident, place, there);
  return leaves === NEVER_TICK || leaves < there + least;
}

/** When `resident`, who is at `place` from tick `there` on, is called away to the party: not for one she has just now, at `tick`, not been able to set out for. */
export function partyCallTick(state: CityState, resident: number, place: number, there: number, tick: number): number {
  const leaves = partyLeaveTick(state, resident, place, there);
  return leaves <= tick ? NEVER_TICK : leaves;
}
