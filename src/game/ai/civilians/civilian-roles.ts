import { ALONE_AGE } from "./civilian-ages.ts";
import { NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { ANIMAL_LOVE, FRAME, TRAIT } from "./civilian-traits.ts";

/** Traits and their weights in somebody who would do a story well: under 0, the less of it the better. */
type Suits = readonly (readonly [trait: number, weight: number])[];

/** `what` is handed on and `alone` is a first time without the holder, in words; nobody begins it under `from` years, and it is given up at about `until`. */
export type Succession = { readonly what: string; readonly alone: string; readonly from: number; readonly until: number; readonly suits: Suits };

/** The stories that are handed on, by the key of who has each when a city begins; anybody else's of the cast ends with them. */
export const SUCCESSIONS: Readonly<Record<string, Succession | undefined>> = {
  sal: { what: "the pigeons", alone: "fed the pigeons", from: ALONE_AGE, until: 76, suits: [[ANIMAL_LOVE, 2], [TRAIT.discipline, 1]] },
  halina: { what: "the yard and the broom", alone: "guarded the yard", from: 30, until: 84, suits: [[TRAIT.aggression, 1], [TRAIT.neuroticism, 1]] },
  jamal: { what: "the flyers for Pepper", alone: "put up the flyers", from: ALONE_AGE, until: 17, suits: [[ANIMAL_LOVE, 1], [TRAIT.generosity, 1]] },
  dee: { what: "the pirate radio", alone: "did the midnight show", from: 18, until: 62, suits: [[TRAIT.thrill, 2], [TRAIT.sociability, 1], [TRAIT.neuroticism, -1]] },
  emeka: { what: "the Friday party", alone: "gave the Friday party", from: 21, until: 72, suits: [[TRAIT.sociability, 2], [TRAIT.generosity, 1]] },
  vince: { what: "the van that never runs", alone: "worked on the van", from: 18, until: 74, suits: [[TRAIT.discipline, -1], [FRAME.strength, 1]] },
  hector: { what: "the bench at the garage", alone: "ran the garage", from: 18, until: 65, suits: [[TRAIT.discipline, 2], [FRAME.strength, 1]] },
};

/** How far somebody who learns a story is: with its holder; once alone; ready; and the two meet to hand it over. */
export const STAGE = { learning: 0, alone: 1, ready: 2, handOver: 3 } as const;

/** The story `resident` has, and the one she learns: a place in `state.cast`, `NO_PLACE` for none. */
export function roleOf(state: CityState, resident: number): number {
  return Math.max(NO_PLACE, state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.role]! - 1);
}

export function learnsOf(state: CityState, resident: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.learns]! - 1;
}

export function holderOf(state: CityState, role: number): number {
  for (let resident = 0; resident < state.capacity; resident++) if (roleOf(state, resident) === role) return resident;
  return NO_PLACE;
}

export function learnerOf(state: CityState, role: number): number {
  for (let resident = 0; resident < state.capacity; resident++) if (learnsOf(state, resident) === role) return resident;
  return NO_PLACE;
}

function isOnHerOwn(state: CityState, learner: number): boolean {
  return learner !== NO_PLACE && state.ints[learner * RESIDENT_INT_STRIDE + RESIDENT_INT.stage] === STAGE.alone;
}

/** Whether `resident` is the one who tells story `role` these days: its holder, or in the holder's place whoever learns it, her one time alone. */
export function tells(state: CityState, resident: number, role: number): boolean {
  if (learnsOf(state, resident) === role) return isOnHerOwn(state, resident);
  return roleOf(state, resident) === role && !isOnHerOwn(state, learnerOf(state, role));
}

/** `resident` keeps an appointment for `purpose`: a lesson, if it is what the story she learns is mostly about (its first of the day). */
export function noteLesson(state: CityState, resident: number, purpose: number): void {
  if (state.cast[learnsOf(state, resident)]?.appointments[0]?.purpose === purpose) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.lessons]!++;
}

/** A number that no first or family name's code reaches: a life log line has room for a story and a person in one. */
const NAME_STEP = 2048;
/** As `packName` lays a name out; it is not imported, since the names are built on the cast. */
const NAME_BITS = 15;
const NAME_MASK = (1 << NAME_BITS) - 1;

/** The subject of a line about story `role` and somebody (`packName`; 0: nobody). */
export function roleSubject(role: number, name: number): number {
  const gender = name >> (2 * NAME_BITS);
  return ((role * 2 + gender) * NAME_STEP + ((name >> NAME_BITS) & NAME_MASK)) * NAME_STEP + (name & NAME_MASK);
}

export function roleOfSubject(subject: number): number {
  return Math.floor(subject / (2 * NAME_STEP * NAME_STEP));
}

export function nameOfSubject(subject: number): number {
  const gender = Math.floor(subject / (NAME_STEP * NAME_STEP)) % 2;
  return (gender << (2 * NAME_BITS)) | (Math.floor(subject / NAME_STEP) % NAME_STEP << NAME_BITS) | subject % NAME_STEP;
}
