import { tickAt } from "./civilian-clock.ts";
import { NEED, RESIDENT_INT, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import type { CityState, WeighedOption } from "./civilian-state.ts";
import { weighNextDecision } from "./civilian-weighed.ts";
import { isFighter } from "./society-reactions.ts";
import { societyMap } from "./society-scenes.test-util.ts";
import { intAt } from "./society.test-util.ts";

export const IDEA_SEED = 2;
export const IDEA_PEOPLE = 60;
/** Ten game hours, with an idea every twenty game minutes. */
export const SPAN_SECONDS = 600;
export const IDEA_SECONDS = 20;
/** An idea comes this long (ticks) before the decision it is for, at the least and at the most. */
const SOONEST = 24;
const LATEST = 30 * TICKS_PER_GAME_MINUTE;

/** Somebody free whose next decision is near, another one from tick to tick, and the best thing but one that she weighs for it (never work), when that takes her elsewhere. */
export function nextWhim(state: CityState, tick: number): { resident: number; idea: WeighedOption } | null {
  for (let step = 0; step < state.capacity; step++) {
    const resident = (tick + step) % state.capacity;
    const ahead = intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick;
    if (ahead < SOONEST || ahead > LATEST || !isFighter(state, resident, tick) || intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.work) continue;
    const idea = weighNextDecision(state, resident).slice(1).find(({ purpose }) => purpose !== NEED.work);
    if (idea !== undefined && idea.place !== intAt(state, resident, RESIDENT_INT.place)) return { resident, idea };
  }
  return null;
}

/** A host's city (`seed`) lived through `SPAN_SECONDS`, in which `each` may do something after every second. */
export function livedThrough(each: (host: CivilianCrowd, seconds: number) => void, seed = IDEA_SEED): CivilianCrowd {
  const host = newCrowd(societyMap, IDEA_PEOPLE, seed);
  for (let seconds = 1; seconds <= SPAN_SECONDS; seconds++) {
    host.step(seconds, [], true);
    each(host, seconds);
  }
  return host;
}

/** Somebody takes an idea every `IDEA_SECONDS`. */
export function takeIdeas(host: CivilianCrowd, seconds: number): void {
  const whim = seconds % IDEA_SECONDS === 0 ? nextWhim(host.state, tickAt(seconds)) : null;
  if (whim !== null) host.raiseIdea(whim.resident, whim.idea);
}
