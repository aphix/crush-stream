import { placeName, residentFirstName, residentNameText } from "./civilian-mood.ts";
import type { CityState } from "./civilian-state.ts";
import { NOBODY } from "./dog-table.ts";
import { NEWS_KINDS } from "./resident-spine.ts";
import { MEMORIES, memoryAt, worthOf, type Memory } from "./rumor-memory.ts";
import { RUMOR } from "./rumor-table.ts";

const ROWS = Object.values(NEWS_KINDS);
/** What is added to a story that has grown once, twice and three times. */
const GROWN_WORDS = {
  good: ["", ", and not for the first time", ", and it cost a fortune", ", and they say it was on TV"],
  funny: ["", ", and not for the first time", ", with half the block watching", ", and somebody has it on video"],
  bad: ["", ", and not for the first time", ", and there was blood", ", and the whole block had to run for it"],
} as const;

/** Who a rumor is about, as people say it: a player is a stranger to them. */
function whoText(state: CityState, about: number): string {
  if (about === NOBODY) return "somebody";
  return about < 0 ? "a stranger" : residentNameText(state, about);
}

const memory: Memory = { slot: -1, grown: 0, about: NOBODY, from: NOBODY };

/** What `resident` has heard or seen of others that is still worth telling at `tick`, for the look-at panel. */
export function rumorLines(state: CityState, resident: number, tick: number): string[] {
  const lines: string[] = [];
  for (let at = 0; at < MEMORIES; at++) {
    const { slot, grown, about, from } = memoryAt(state, resident, at, memory);
    if (about === resident || worthOf(state, slot, grown, tick) === 0) continue;
    const { words, tone } = ROWS[state.rumors.get(slot, RUMOR.news)]!;
    const told = `${whoText(state, about)} ${words.replace("{place}", placeName(state, state.rumors.get(slot, RUMOR.place)))}${GROWN_WORDS[tone][grown]}`;
    lines.push(from === NOBODY ? `${state.rumors.get(slot, RUMOR.isTrue) === 1 ? "saw" : "made up"} that ${told}` : from === about ? `heard that ${told}` : `heard from ${residentFirstName(state, from)} that ${told}`);
  }
  return lines;
}
