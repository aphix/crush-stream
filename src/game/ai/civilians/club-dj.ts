import { NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { DJ_TITLE, jobTitlesOf } from "./civilian-names.ts";
import type { CityState } from "./civilian-state.ts";

/** Whether music is played at `place` by somebody at its decks: the club. */
export function hasDecks(state: CityState, place: number): boolean {
  return state.map.places[place]!.interior === "club";
}

export function isDj(state: CityState, resident: number, place: number): boolean {
  const row = resident * RESIDENT_INT_STRIDE;
  return state.ints[row + RESIDENT_INT.alive] === 1 && state.ints[row + RESIDENT_INT.work] === place && state.ints[row + RESIDENT_INT.jobTitle] === DJ_TITLE;
}

/** The DJ of `place`, the club; -1 while it has none. */
export function djOf(state: CityState, place: number): number {
  for (let resident = 0; resident < state.capacity; resident++) if (isDj(state, resident, place)) return resident;
  return NO_PLACE;
}

/** The title somebody taken on at `place` as `title` gets: the club has one DJ, and whoever comes while it has none is it. */
export function titleOnHire(state: CityState, place: number, title: number): number {
  if (!hasDecks(state, place)) return title;
  if (djOf(state, place) === NO_PLACE) return DJ_TITLE;
  return title === DJ_TITLE ? DJ_TITLE - 1 : title;
}

/** The title over `title` at `place`, or `title` itself at the top: nobody is promoted to be the DJ, and the DJ stays it. */
export function titleAbove(state: CityState, place: number, title: number): number {
  const { kind, sector } = state.map.places[place]!;
  const isClub = hasDecks(state, place);
  if ((isClub && title === DJ_TITLE) || title + 1 >= jobTitlesOf(kind, sector).length) return title;
  return isClub && title + 1 === DJ_TITLE ? title + 2 : title + 1;
}
