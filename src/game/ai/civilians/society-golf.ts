import { isTee, RANGE_HOST } from "../../world/openworld/roof-range.ts";
import { ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { ticksIntoHour } from "./civilian-clock.ts";
import { NO_PLACE, PURPOSE, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { residentPick } from "./civilian-draws.ts";
import type { CityState } from "./civilian-state.ts";
import { rainsAt } from "./society-rain.ts";

/** A golfer hits one ball every so many crowd seconds, whoever is on the next mat this much later. */
const ROUND_SECONDS = 14;
const NEXT_MAT_SECONDS = 5;

/** Her club is through the ball this long (s) into a swing. */
export const STRIKE_SECONDS = 2.95;

/** Which swing on mat `tee` crowd second `clock` falls in, counted from the city's first second. */
export const swingNumber = (tee: number, clock: number): number => Math.floor((clock - tee * NEXT_MAT_SECONDS) / ROUND_SECONDS);

/** The crowd second at which swing `swing` on mat `tee` strikes its ball. */
export const struckAt = (tee: number, swing: number): number => swing * ROUND_SECONDS + tee * NEXT_MAT_SECONDS + STRIKE_SECONDS;

/** Out of a hundred grown-ups who want company, those who think of the driving range this hour while it is open. */
const THINK_OF_GOLF = 40;
const HUNDRED = 100;

/** Whether somebody at the range for `purpose` hits balls if there is a mat for her: whoever runs it does too. */
export const golfs = (purpose: number): boolean => purpose === PURPOSE.golfGuest || purpose === PURPOSE.roofGolf;

/** How far (s) whoever stands on spot `spot` of the range is into her swing at crowd second `clock`, -1 between two balls and for anybody not on a mat. Every swing is whole: none that began before she stood there (`stood` s ago) or that she would leave in (`left` s from now). */
export function swingAt(spot: number, clock: number, stood: number, left: number): number {
  if (!isTee(spot)) return -1;
  const into = (((clock - spot * NEXT_MAT_SECONDS) % ROUND_SECONDS) + ROUND_SECONDS) % ROUND_SECONDS;
  return into < ACTIVITY_SECONDS.teeOff && into <= stood && ACTIVITY_SECONDS.teeOff - into <= left ? into : -1;
}

/** The driving range if `resident`, a grown-up who wants company, thinks of it at `tick`: whoever runs it is up there, and it is dry. Else `NO_PLACE`. */
export function rangeFor(state: CityState, resident: number, tick: number): number {
  const range = state.index.placeByName.get(PLACE_NAMES.range);
  if (range === undefined || state.seatOwner[state.venues.seatBase[range]! + RANGE_HOST] === NO_PLACE || rainsAt(state, tick)) return NO_PLACE;
  const hour = tick - ticksIntoHour(tick, state.startHour) + TICKS_PER_GAME_HOUR;
  return residentPick(state.seed, resident, STREAM.golf, hour, HUNDRED) < THINK_OF_GOLF ? range : NO_PLACE;
}
