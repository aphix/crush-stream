import { placeName, residentFirstName, residentNameText } from "./civilian-mood.ts";
import type { CityState } from "./civilian-state.ts";
import { NOBODY } from "./dog-table.ts";
import { NEWS_KINDS } from "./resident-spine.ts";
import { MEMORIES, memoryAt, worthOf, type Memory } from "./rumor-memory.ts";
import { RUMOR, RUMOR_SLOTS } from "./rumor-table.ts";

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

/** The story of the rumor in `slot` as somebody tells it who has it `grown` times over: what follows the name of who did it; `short`: "near" where it was is left out. */
function storyText(state: CityState, slot: number, grown: number, short: boolean): string {
  const { words, tone } = ROWS[state.rumors.get(slot, RUMOR.news)]!;
  return (short ? words.replace(" near {place}", "") : words).replace("{place}", placeName(state, state.rumors.get(slot, RUMOR.place))) + GROWN_WORDS[tone][grown];
}

const memory: Memory = { slot: -1, grown: 0, about: NOBODY, from: NOBODY };

/** What `resident` has heard or seen of others that is still worth telling at `tick`, for the look-at panel. */
export function rumorLines(state: CityState, resident: number, tick: number): string[] {
  const lines: string[] = [];
  for (let at = 0; at < MEMORIES; at++) {
    const { slot, grown, about, from } = memoryAt(state, resident, at, memory);
    if (about === resident || worthOf(state, slot, grown, tick) === 0) continue;
    const told = `${whoText(state, about)} ${storyText(state, slot, grown, false)}`;
    lines.push(from === NOBODY ? `${state.rumors.get(slot, RUMOR.isTrue) === 1 ? "saw" : "made up"} that ${told}` : from === about ? `heard that ${told}` : `heard from ${residentFirstName(state, from)} that ${told}`);
  }
  return lines;
}

const best: Memory = { slot: -1, grown: 0, about: NOBODY, from: NOBODY };

/** The slot of the story most worth telling that `resident` knows of `about` (null: of anybody but herself), and the whole memory in `best`; -1 for none. */
function bestStory(state: CityState, resident: number, tick: number, about: number | null): number {
  let most = 0;
  best.slot = -1;
  for (let at = 0; at < MEMORIES; at++) {
    memoryAt(state, resident, at, memory);
    const worth = worthOf(state, memory.slot, memory.grown, tick);
    if (worth <= most || (about === null ? memory.about === resident : memory.about !== about)) continue;
    most = worth;
    best.slot = memory.slot;
    best.grown = memory.grown;
    best.about = memory.about;
  }
  return best.slot;
}

/** What `resident` has to tell `player` at `tick`: what she knows of him before anything else; null for nothing. */
export function tellPlayer(state: CityState, resident: number, player: number, tick: number): string | null {
  if (bestStory(state, resident, tick, player) >= 0) return `You're the one who ${storyText(state, best.slot, best.grown, true)}.`;
  if (bestStory(state, resident, tick, null) < 0) return null;
  return `Did you hear? ${capital(whoText(state, best.about))} ${storyText(state, best.slot, best.grown, true)}.`;
}

/** What a cop says to `player` over what somebody called the police about. */
export function copLine(state: CityState, player: number): string {
  const { rumors } = state;
  let slot = 0;
  while (slot < RUMOR_SLOTS && (rumors.get(slot, RUMOR.about) !== player || rumors.get(slot, RUMOR.called) !== 1)) slot++;
  return `${slot === RUMOR_SLOTS ? "People talk about you." : `People tell me you ${storyText(state, slot, 0, true)}.`} I'll be watching you.`;
}

/** A story told on the pirate radio: by whom, the rumor's slot, how much it has grown and when she told it (tick). */
export type AirStory = { host: number; slot: number; grown: number; tick: number };

/** `story` as the caption of who tells it on the air. */
export function radioLine(state: CityState, { host, slot, grown }: AirStory): { name: string; line: string } {
  return { name: `${residentFirstName(state, host)} on the air`, line: `Word is, ${whoText(state, state.rumors.get(slot, RUMOR.about))} ${storyText(state, slot, grown, false)}.` };
}

function capital(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}
