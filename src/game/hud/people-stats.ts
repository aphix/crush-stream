import { FLAG, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { moodOf, residentNameText } from "../ai/civilians/civilian-mood.ts";
import { MOOD } from "../ai/civilians/civilian-names.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { isWanted } from "../ai/civilians/society-crime.ts";
import { hasMind, LEVELS, subjectOf, type LevelReader } from "./mind-readers.ts";

/** What the city's people can be lined up by, most first: every bar of the panel, and what somebody is or is not (1 or 0). A new one is one more line. */
export const PEOPLE_STATS: readonly LevelReader[] = [
  ...LEVELS,
  { label: "Angry", read: ({ state, resident, tick }) => (moodOf(state, resident, tick) === MOOD.angry ? 1 : 0) },
  { label: "Afraid", read: ({ state, resident, tick }) => (moodOf(state, resident, tick) === MOOD.afraid ? 1 : 0) },
  { label: "Sad", read: ({ state, resident, tick }) => (moodOf(state, resident, tick) === MOOD.sad ? 1 : 0) },
  { label: "Wanted", read: ({ state, resident, tick }) => (isWanted(state, resident, tick) ? 1 : 0) },
  { label: "Broke", read: ({ state, resident }) => ((state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.broke) !== 0 ? 1 : 0) },
];

/** Stat `stat` of `PEOPLE_STATS` as the address names it, "" for none (-1). */
export const statId = (stat: number): string => (stat < 0 ? "" : PEOPLE_STATS[stat]!.label.toLowerCase().replaceAll(" ", "-"));
/** The stat the address names `id`, -1 for none and for one there is not. */
export const statOfId = (id: string): number => PEOPLE_STATS.findIndex((_, stat) => statId(stat) === id);

/** The people lined up by stat `stat` (of `PEOPLE_STATS`), as the panel lists them. */
export type RankingHud = { people: { resident: number; name: string; level: number }[] };

/** The `most` people with the most of stat `stat`, most first; nobody who has none of it. */
export function rankPeople(state: CityState, poses: CrowdPoses, tick: number, stat: number, most: number): RankingHud {
  const { read } = PEOPLE_STATS[stat]!;
  const people: RankingHud["people"] = [];
  for (let resident = 0; resident < state.capacity; resident++) {
    if (!hasMind(state, resident)) continue;
    const level = Math.round(read(subjectOf(state, poses, resident, tick)) * 100) / 100;
    if (level > 0) people.push({ resident, name: residentNameText(state, resident), level });
  }
  return { people: people.sort((first, second) => second.level - first.level).slice(0, most) };
}
