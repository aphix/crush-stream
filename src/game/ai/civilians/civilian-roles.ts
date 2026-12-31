import { ALONE_AGE } from "./civilian-ages.ts";
import { PARKING_STORY, REPO_STORY } from "./civilian-cast.ts";
import { FLAG, GENDER, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { ANIMAL_LOVE, FRAME, TRAIT } from "./civilian-traits.ts";

/** Traits and their weights in somebody who would do a story well: under 0, the less of it the better. */
type Suits = readonly (readonly [trait: number, weight: number])[];

/**
 * `what` is handed on and `alone` is a first time without the holder, in words; nobody begins it under `from` years, and it is given up at about `until`. `stageName`: what whoever has it is known as.
 * `gender`: the only one who can have it, where its name says so. `parks`: only somebody with a car and a house at the street can. `fullTime`: it is a living, so whoever has it needs no job and is offered none.
 */
export type Succession = { readonly what: string; readonly alone: string; readonly from: number; readonly until: number; readonly suits: Suits; readonly stageName?: string; readonly gender?: number; readonly parks?: true; readonly fullTime?: true };

/** The stories that are handed on, by their key (`CAST`, `STORIES`); anybody else's of the cast ends with them. */
export const SUCCESSIONS: Readonly<Record<string, Succession | undefined>> = {
  sal: { what: "the pigeons", alone: "fed the pigeons", from: ALONE_AGE, until: 76, suits: [[ANIMAL_LOVE, 2], [TRAIT.discipline, 1]] },
  halina: { what: "the yard and the broom", alone: "guarded the yard", from: 30, until: 84, suits: [[TRAIT.aggression, 1], [TRAIT.neuroticism, 1]] },
  jamal: { what: "the flyers for Pepper", alone: "put up the flyers", from: ALONE_AGE, until: 17, suits: [[ANIMAL_LOVE, 1], [TRAIT.generosity, 1]] },
  dee: { what: "the pirate radio", alone: "did the midnight show", from: 18, until: 62, suits: [[TRAIT.thrill, 2], [TRAIT.sociability, 1], [TRAIT.neuroticism, -1]] },
  emeka: { what: "the Friday party", alone: "gave the Friday party", from: 21, until: 72, suits: [[TRAIT.sociability, 2], [TRAIT.generosity, 1]] },
  vince: { what: "the van that never runs", alone: "worked on the van", from: 18, until: 74, suits: [[TRAIT.discipline, -1], [FRAME.strength, 1]] },
  hector: { what: "the bench at the garage", alone: "ran the garage", from: 18, until: 65, suits: [[TRAIT.discipline, 2], [FRAME.strength, 1]] },
  [REPO_STORY]: { stageName: "Rita Repo", gender: GENDER.female, what: "the private tow truck", alone: "towed a car alone", from: 25, until: 68, fullTime: true, suits: [[TRAIT.thrill, 2], [TRAIT.aggression, 1], [TRAIT.sociability, 1], [TRAIT.discipline, -1]] },
  gus: { stageName: "Gus", gender: GENDER.male, what: "the driving range on the roof", alone: "ran the driving range", from: 35, until: 78, fullTime: true, suits: [[TRAIT.sociability, 2], [TRAIT.discipline, -1], [TRAIT.neuroticism, 1]] },
  [PARKING_STORY]: { stageName: "Frank Savesies", gender: GENDER.male, parks: true, what: "the parking spot and its chair", alone: "guarded the parking spot", from: 40, until: 84, suits: [[TRAIT.aggression, 2], [TRAIT.neuroticism, 1], [TRAIT.generosity, -1]] },
};

/** How far somebody who learns a story is: with its holder; once alone; ready; and the two meet to hand it over. */
export const STAGE = { learning: 0, alone: 1, ready: 2, handOver: 3 } as const;

/** The story `resident` has, and the one she learns: a place in `state.stories`, `NO_PLACE` for none. */
export function roleOf(state: CityState, resident: number): number {
  return Math.max(NO_PLACE, state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.role]! - 1);
}

export function learnsOf(state: CityState, resident: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.learns]! - 1;
}

/** How story `role` goes from one to the next; null for none, and for one that ends with whoever has it. */
export function successionOf(state: CityState, role: number): Succession | null {
  return SUCCESSIONS[state.stories[role]?.member.key ?? ""] ?? null;
}

/** Whether the story `resident` has is her living. */
export function livesOffStory(state: CityState, resident: number): boolean {
  return successionOf(state, roleOf(state, resident))?.fullTime === true;
}

/** Whether `resident` earns her keep: by a job she is not laid off from, or by her story. */
export function hasLiving(state: CityState, resident: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return (state.ints[base + RESIDENT_INT.work] !== NO_PLACE && (state.ints[base + RESIDENT_INT.flags]! & FLAG.laidOff) === 0) || livesOffStory(state, resident);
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

/** The one who tells story `role` these days (`tells`), `NO_PLACE` while nobody has it. */
export function tellerOf(state: CityState, role: number): number {
  const learner = learnerOf(state, role);
  return isOnHerOwn(state, learner) ? learner : holderOf(state, role);
}

/** Whether `resident` tells the story she has a part in, rather than looks on. */
export function tellsHers(state: CityState, resident: number): boolean {
  const learned = learnsOf(state, resident);
  return tells(state, resident, learned === NO_PLACE ? roleOf(state, resident) : learned);
}

/** `resident` keeps an appointment for `purpose`: a lesson, if it is what the story she learns is mostly about (its first of the day). */
export function noteLesson(state: CityState, resident: number, purpose: number): void {
  if (state.stories[learnsOf(state, resident)]?.appointments[0]?.purpose === purpose) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.lessons]!++;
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
