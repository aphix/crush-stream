import { PLACE_NAMES } from "./civilian-cast.ts";
import { hourOfDay } from "./civilian-clock.ts";
import {
  HOURS_PER_GAME_DAY,
  NO_PLACE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SHIFT_CLOSE_LAG_MINUTES,
  SHIFT_FIT_HOURS,
  SHIFT_OPEN_LEAD_MINUTES,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { longestWalkOutTicks } from "./society-aisle.ts";

/** What `fillClosedPlaces` reads of the city: the clock's start, when each place re-opens after a wreck, and its weight in each hour (1 and over open). */
type HoursState = Pick<CityState, "startHour" | "closedUntilTick"> & { venues: Pick<CityState["venues"], "hourWeight"> };

/** 1 in `out`, a place a map-index long, for every place shut at `tick` (wrecked and closed for days, or outside its hours), else 0: what the signage and the interiors read, the same answer the society plans by. */
export function fillClosedPlaces(state: HoursState, tick: number, out: Uint8Array): void {
  const hour = hourOfDay(tick, state.startHour);
  for (let place = 0; place < out.length; place++) out[place] = state.closedUntilTick[place]! > tick || state.venues.hourWeight[place * HOURS_PER_GAME_DAY + hour]! < 1 ? 1 : 0;
}

/** The hour resident `resident`'s shift starts: their drawn hour, moved into their workplace's hours (by its offset from opening) where it would run past the close. */
export function shiftStartOf(state: CityState, resident: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  const drawn = state.ints[base + RESIDENT_INT.shiftStart]!;
  const work = state.ints[base + RESIDENT_INT.work]!;
  const opens = work === NO_PLACE ? -1 : state.venues.opensAt[work]!;
  if (opens < 0) return drawn;
  const latest = Math.max(0, state.venues.openHours[work]! - SHIFT_FIT_HOURS);
  const offset = (drawn - opens + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY;
  return (opens + (offset <= latest ? offset : offset % (latest + 1))) % HOURS_PER_GAME_DAY;
}

/** Ticks since `place`, which has opening hours, last opened its door at `tick`: up to a day. */
export function ticksSinceOpening(state: CityState, place: number, tick: number): number {
  return (((tick + (state.startHour - state.venues.opensAt[place]!) * TICKS_PER_GAME_HOUR) % TICKS_PER_GAME_DAY) + TICKS_PER_GAME_DAY) % TICKS_PER_GAME_DAY;
}

/** Ticks staff may still be at `place` from `tick`, at most `limit`: until `SHIFT_CLOSE_LAG_MINUTES` after it shuts; before it opens only within `SHIFT_OPEN_LEAD_MINUTES` of the opening, else 0. */
export function staffTicksLeft(state: CityState, place: number, tick: number, limit: number): number {
  if (state.venues.opensAt[place]! < 0) return limit;
  const open = state.venues.openHours[place]! * TICKS_PER_GAME_HOUR + SHIFT_CLOSE_LAG_MINUTES * TICKS_PER_GAME_MINUTE;
  const sinceOpening = ticksSinceOpening(state, place, tick);
  if (sinceOpening < open) return Math.min(limit, open - sinceOpening);
  const toOpening = TICKS_PER_GAME_DAY - sinceOpening;
  return toOpening <= SHIFT_OPEN_LEAD_MINUTES * TICKS_PER_GAME_MINUTE ? Math.min(limit, toOpening + open) : 0;
}

/** Whether `place` is within its opening hours at `tick`: the reading its sign shows (`fillClosedPlaces`). */
export function withinHours(state: CityState, place: number, tick: number): boolean {
  return state.venues.hourWeight[place * HOURS_PER_GAME_DAY + hourOfDay(tick, state.startHour)]! >= 1;
}

/** Customers leave a place over its last this many ticks open, each by her number, so they do not all come out of its door at once. */
export const CLOSING_STAGGER_TICKS = 30;

/** Ticks from `tick` until `place` is outside its hours, at most `limit`: how long customer `resident` may stay in it (she leaves a little early, by her number). 0: it is shut now. */
function ticksOpen(state: CityState, place: number, resident: number, tick: number, limit: number): number {
  let at = tick;
  while (at - tick < limit) {
    if (!withinHours(state, place, at)) return at === tick ? 0 : Math.max(1, at - tick - (resident % CLOSING_STAGGER_TICKS));
    at += TICKS_PER_GAME_HOUR - ((at + state.startHour * TICKS_PER_GAME_HOUR) % TICKS_PER_GAME_HOUR);
  }
  return limit;
}

/** The ticks the block party goes on in its street `place` from `tick` on: none when it is over, or more than an hour before it; anywhere else, no end. */
export function partyTicksLeft(state: CityState, place: number, tick: number): number {
  if (state.map.places[place]!.name !== PLACE_NAMES.party) return Infinity;
  const party = state.parties.ofWeek(tick);
  return party === null || tick < party.from - TICKS_PER_GAME_HOUR ? 0 : Math.max(0, party.until - tick);
}

/**
 * What she gets of a stay of `ticks` at `place`, reached at tick `arrive`: cut to end when it shuts for a `customer`, and when its staff close up for one who works there. 0, the door closed to her, where less is left than the walk to its farthest
 * seat takes: with a tick left of it she was drawn through the room and out again in half a second.
 */
export function stayOnArrival(state: CityState, resident: number, place: number, arrive: number, ticks: number, customer: boolean): number {
  const works = place === state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.work];
  const left = Math.min(partyTicksLeft(state, place, arrive), customer ? ticksOpen(state, place, resident, arrive, ticks) : works ? staffTicksLeft(state, place, arrive, ticks) : ticks);
  return left < ticks && left < longestWalkOutTicks(state, resident, place) ? 0 : left;
}
