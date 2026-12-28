import { residentNameText } from "../ai/civilians/civilian-mood.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { hasMind } from "./mind-readers.ts";

/** Everybody alive by full name; more than one may have the same. */
export type PeopleByName = ReadonlyMap<string, readonly number[]>;

export function peopleByName(state: CityState): PeopleByName {
  const people = new Map<string, number[]>();
  for (let resident = 0; resident < state.capacity; resident++) {
    if (!hasMind(state, resident)) continue;
    const name = residentNameText(state, resident);
    const namesakes = people.get(name);
    if (namesakes === undefined) people.set(name, [resident]);
    else namesakes.push(resident);
  }
  return people;
}

/** Up to `most` of `people` whose names have a word starting with each word of `wanted`, in whatever case: "be ju" finds June Bell. Nobody for nothing. */
export function searchPeople(people: PeopleByName, wanted: string, most: number): { name: string; resident: number }[] {
  const starts = wanted.toLowerCase().split(/\s+/).filter(Boolean);
  const found: { name: string; resident: number }[] = [];
  if (starts.length === 0) return found;
  for (const [name, residents] of people) {
    const words = name.toLowerCase().split(" ");
    if (!starts.every((start) => words.some((word) => word.startsWith(start)))) continue;
    for (const resident of residents) if (found.push({ name, resident }) === most) return found;
  }
  return found;
}

/** Every two words in a row, from every word on: "AM June Bell" holds "June Bell" too. */
const TWO_WORDS = /\b(?=(\p{L}+ \p{L}+))/gu;

/** `text` cut at the full names of `people` in it: the plain pieces, and each name with whose it is. `own` is the resident the line is about, who is meant where several share a name; else the first of them is. */
export function namesIn(text: string, people: PeopleByName, own = -1): (string | { name: string; resident: number })[] {
  const parts: (string | { name: string; resident: number })[] = [];
  let from = 0;
  for (const match of text.matchAll(TWO_WORDS)) {
    const name = match[1]!;
    const namesakes = people.get(name);
    if (namesakes === undefined || match.index < from) continue;
    if (match.index > from) parts.push(text.slice(from, match.index));
    parts.push({ name, resident: namesakes.includes(own) ? own : namesakes[0]! });
    from = match.index + name.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
