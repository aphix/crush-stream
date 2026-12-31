import { PLAYER_ACTORS, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { markDirty, type CityState } from "./civilian-state.ts";
import { NOBODY } from "./dog-table.ts";
import { NEWS_KINDS, type NewsRow } from "./resident-spine.ts";
import { NO_NEWS, RUMOR, RUMOR_SLOTS } from "./rumor-table.ts";

/** How many rumors somebody keeps in mind (`RESIDENT_INT.rumor0` on). */
export const MEMORIES = 3;
/** A rumor is worth as much as its deed, and a point more each time it has grown; it is worth nothing any more after three game days. Tuned by feel. */
export const GROWN_MOST = 3;
const FADE_TICKS = 3 * TICKS_PER_GAME_DAY;
/** People are counted from the last player on: `playerOwner(actor)`, `NOBODY`, then the residents. */
export const FIRST_WHO = PLAYER_ACTORS + 1;
const ROWS: readonly NewsRow[] = Object.values(NEWS_KINDS);

/** What somebody has heard: which rumor (-1: none), how much it has grown, about whom, and from whom (`NOBODY`: she saw it, or did it). */
export type Memory = { slot: number; grown: number; about: number; from: number };

/** How many numbers a memory may be: each below it is one that can be read. */
export function memoriesMost(state: CityState): number {
  return RUMOR_SLOTS * (GROWN_MOST + 1) * (state.capacity + FIRST_WHO) * (state.capacity + 1);
}

function packed({ slot, grown, about, from }: Memory, capacity: number): number {
  return 1 + slot + RUMOR_SLOTS * (grown + (GROWN_MOST + 1) * (about + FIRST_WHO + (capacity + FIRST_WHO) * (from + 1)));
}

/** What `resident` keeps in memory `at` (0 to `MEMORIES`), into `out`. */
export function memoryAt(state: CityState, resident: number, at: number, out: Memory): Memory {
  const kept = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.rumor0 + at]! - 1;
  const whoes = Math.floor(kept / (RUMOR_SLOTS * (GROWN_MOST + 1)));
  const people = state.capacity + FIRST_WHO;
  out.slot = kept < 0 ? -1 : kept % RUMOR_SLOTS;
  out.grown = kept < 0 ? 0 : Math.floor(kept / RUMOR_SLOTS) % (GROWN_MOST + 1);
  out.about = kept < 0 ? NOBODY : (whoes % people) - FIRST_WHO;
  out.from = kept < 0 ? NOBODY : Math.floor(whoes / people) - 1;
  return out;
}

function keep(state: CityState, resident: number, at: number, memory: Memory | null): void {
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.rumor0 + at] = memory === null ? 0 : packed(memory, state.capacity);
  markDirty(state, resident);
}

/** How much the rumor in `slot`, `grown` times over, is worth telling at `tick`; 0: nobody speaks of it any more. */
export function worthOf(state: CityState, slot: number, grown: number, tick: number): number {
  const news = slot < 0 ? NO_NEWS : state.rumors.get(slot, RUMOR.news);
  if (news === NO_NEWS) return 0;
  return (ROWS[news]!.fame + grown) * Math.max(0, 1 - (tick - state.rumors.get(slot, RUMOR.tick)) / FADE_TICKS);
}

const mine: Memory = { slot: -1, grown: 0, about: NOBODY, from: NOBODY };

/** `resident` hears `heard`: into a free memory, or over the one least worth telling. What she sees herself is what she knows from then on, whatever she had heard. False when she knows of it already, or everything she knows is better. */
export function learn(state: CityState, resident: number, heard: Memory, tick: number): boolean {
  let least = worthOf(state, heard.slot, heard.grown, tick);
  let into = -1;
  for (let at = 0; at < MEMORIES; at++) {
    const { slot, grown } = memoryAt(state, resident, at, mine);
    if (slot === heard.slot) {
      if (heard.from === NOBODY) keep(state, resident, at, heard);
      return heard.from === NOBODY;
    }
    const worth = worthOf(state, slot, grown, tick);
    if (worth >= least) continue;
    least = worth;
    into = at;
  }
  if (into < 0) return false;
  keep(state, resident, into, heard);
  return true;
}

/** Nobody has the rumor in `slot` in mind any more, but whoever has it of `culprit` (null: nobody at all, since another comes into it). */
export function forgetRumor(state: CityState, slot: number, culprit: number | null = null): void {
  for (let resident = 0; resident < state.capacity; resident++) {
    for (let at = 0; at < MEMORIES; at++) if (memoryAt(state, resident, at, mine).slot === slot && mine.about !== culprit) keep(state, resident, at, null);
  }
}

/** Somebody else is `resident` from now on: what is said of the one before is forgotten, and nobody has heard anything from her. */
export function forgetRumorsOf(state: CityState, resident: number): void {
  const { rumors } = state;
  for (let slot = 0; slot < RUMOR_SLOTS; slot++) {
    if (!rumors.isTold(slot) || rumors.get(slot, RUMOR.about) !== resident) continue;
    forgetRumor(state, slot);
    rumors.set(slot, RUMOR.news, NO_NEWS);
  }
  for (let slot = 0; slot < RUMOR_SLOTS; slot++) if (rumors.get(slot, RUMOR.suspect) === resident) rumors.set(slot, RUMOR.suspect, NOBODY);
  for (let knower = 0; knower < state.capacity; knower++) {
    for (let at = 0; at < MEMORIES; at++) {
      const memory = memoryAt(state, knower, at, mine);
      if (memory.slot < 0) continue;
      if (memory.about === resident) keep(state, knower, at, null);
      else if (memory.from === resident) {
        memory.from = NOBODY;
        keep(state, knower, at, memory);
      }
    }
  }
}

/** How many people have the rumor in `slot` in mind. */
export function knowersOf(state: CityState, slot: number): number {
  let count = 0;
  for (let resident = 0; resident < state.capacity; resident++) {
    for (let at = 0; at < MEMORIES; at++) if (memoryAt(state, resident, at, mine).slot === slot) count++;
  }
  return count;
}

/** What `resident` thinks of `other` (a resident, `playerOwner(actor)`) by the story most worth telling that she knows of them: its `tone`, null when she knows none. */
export function opinionOf(state: CityState, resident: number, other: number, tick: number): NewsRow["tone"] | null {
  let most = 0;
  let tone: NewsRow["tone"] | null = null;
  for (let at = 0; at < MEMORIES; at++) {
    const { slot, grown, about } = memoryAt(state, resident, at, mine);
    if (about !== other) continue;
    const worth = worthOf(state, slot, grown, tick);
    if (worth <= most) continue;
    most = worth;
    tone = ROWS[state.rumors.get(slot, RUMOR.news)]!.tone;
  }
  return tone;
}
