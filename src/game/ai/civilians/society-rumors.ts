import { hypot2 } from "../../kernel/physics-core.js";
import { drawnAt } from "./civilian-aside.ts";
import { dayOf } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_WORD, FLAG, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { NOBODY } from "./dog-table.ts";
import { NEWS_KINDS } from "./resident-spine.ts";
import { FIRST_WHO, forgetRumor, learn, worthOf, type Memory } from "./rumor-memory.ts";
import { RUMOR, RUMOR_SLOTS } from "./rumor-table.ts";
import { isDwelling } from "./society-reactions.ts";
import { isOutOfDoors } from "./society-venues.ts";

/** From this age on somebody understands what she sees and tells it. */
export const TELLING_AGE = 6;
/** Who is out of doors within this many metres of a place sees what happens there. */
const SEEN_WITHIN = 30;
/** A `news` event's subject is the `NEWS` and, over this, whether it is true. */
const TRUE_UNIT = 256;
const FAMES = Object.values(NEWS_KINDS).map((row) => row.fame);

/** The subjects of the three events that carry a piece of news (`news`, `newsWho`, `newsAt`), or null for one that names no news, nobody or no place there is. */
export function newsSubjects(state: CityState, news: number, about: number, place: number, isTrue: boolean): readonly [news: number, who: number, at: number] | null {
  const subjects = [news + (isTrue ? TRUE_UNIT : 0), about + FIRST_WHO, place - NO_PLACE] as const;
  return isNewsSubject(state, packedNews(...subjects)) ? subjects : null;
}

/** The three as one number, as the event waits in the queue. */
export function packedNews(news: number, who: number, at: number): number {
  return news + EVENT_WORD * (who + EVENT_WORD * at);
}

/** Whether `subject` (`packedNews`) names a `NEWS`, somebody (or nobody) and a place (or none) of this city. */
export function isNewsSubject(state: CityState, subject: number): boolean {
  const news = subject % EVENT_WORD;
  return Number.isInteger(subject) && subject >= 0 && news % TRUE_UNIT < FAMES.length && news < 2 * TRUE_UNIT && Math.floor(subject / EVENT_WORD) % EVENT_WORD < FIRST_WHO + state.capacity && Math.floor(subject / (EVENT_WORD * EVENT_WORD)) <= state.index.placeCount;
}

/** The host's news (`subject`: `packedNews`) comes into the city's talk. */
export function hearNews(state: CityState, subject: number, tick: number): void {
  const news = subject % EVENT_WORD;
  putNews(state, news % TRUE_UNIT, (Math.floor(subject / EVENT_WORD) % EVENT_WORD) - FIRST_WHO, Math.floor(subject / (EVENT_WORD * EVENT_WORD)) + NO_PLACE, tick, NOBODY, news >= TRUE_UNIT);
}

/** The slot of the same thing done by the same person before (by nobody known: at the same place), -1 for none. */
function sameBefore(state: CityState, news: number, about: number, place: number): number {
  const { rumors } = state;
  for (let slot = 0; slot < RUMOR_SLOTS; slot++) {
    if (rumors.get(slot, RUMOR.news) === news && rumors.get(slot, RUMOR.about) === about && (about !== NOBODY || rumors.get(slot, RUMOR.place) === place)) return slot;
  }
  return -1;
}

/** The slot for something worth `fame`: a free one, else the one least worth telling, whose rumor is forgotten; -1 when all of them are worth as much. */
function slotFor(state: CityState, fame: number, tick: number): number {
  let into = -1;
  let least = fame;
  for (let slot = 0; slot < RUMOR_SLOTS; slot++) {
    const worth = worthOf(state, slot, 0, tick);
    if (worth >= least) continue;
    least = worth;
    into = slot;
  }
  if (into >= 0 && state.rumors.isTold(into)) forgetRumor(state, into);
  return into;
}

const spot = { x: 0, z: 0 };
const seen: Memory = { slot: -1, grown: 0, about: NOBODY, from: NOBODY };
/** Who knows of the news in hand first. */
const seers: number[] = [];

/** Whether `resident` sees what happens at `place`: she is in it, or out of doors near it. */
function canSee(state: CityState, resident: number, place: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  if (state.ints[base + RESIDENT_INT.alive] === 0 || state.ints[base + RESIDENT_INT.species] !== SPECIES.person || (state.ints[base + RESIDENT_INT.flags]! & (FLAG.hurt | FLAG.custody)) !== 0) return false;
  if (ageOf(state, resident, dayOf(tick, state.startHour)) < TELLING_AGE) return false;
  if (isDwelling(state, resident, tick) && !isOutOfDoors(state, resident)) return state.ints[base + RESIDENT_INT.place] === place;
  return drawnAt(state, resident, tick / DECISION_HZ, spot) && hypot2(spot.x - state.index.placeX[place]!, spot.z - state.index.placeZ[place]!) < SEEN_WITHIN;
}

/**
 * Something happened that people will talk about (`news`: a `NEWS`), done by `about` (a resident, `playerOwner(actor)` for a player, `NOBODY` when nobody knows who) at `place` (or `NO_PLACE`). `teller` knows of it first; `NOBODY`:
 * whoever sees the place, but not the one it is about. `isTrue` false: a lie. The same thing done again by the same person is one story, the newest. It is dropped when the city has better things to talk about, or nobody saw it.
 * Once a deed, in the society's own step: from the engine it is `CivilianCrowd.raiseNews`.
 */
export function putNews(state: CityState, news: number, about: number, place: number, tick: number, teller = NOBODY, isTrue = true): void {
  seers.length = 0;
  if (teller !== NOBODY) seers.push(teller);
  else if (place !== NO_PLACE) for (let resident = 0; resident < state.capacity; resident++) if (resident !== about && canSee(state, resident, place, tick)) seers.push(resident);
  if (seers.length === 0) return;
  const before = sameBefore(state, news, about, place);
  const slot = before >= 0 ? before : slotFor(state, FAMES[news]!, tick);
  if (slot < 0) return;
  const { rumors } = state;
  rumors.set(slot, RUMOR.news, news);
  rumors.set(slot, RUMOR.about, about);
  rumors.set(slot, RUMOR.place, place);
  rumors.set(slot, RUMOR.tick, tick);
  rumors.set(slot, RUMOR.isTrue, isTrue ? 1 : 0);
  rumors.set(slot, RUMOR.suspect, NOBODY);
  rumors.set(slot, RUMOR.called, 0);
  rumors.set(slot, RUMOR.aired, 0);
  seen.slot = slot;
  seen.about = about;
  for (const seer of seers) learn(state, seer, seen, tick);
}
