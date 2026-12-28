import { describe, expect, it } from "vitest";
import { EVENT_KIND, HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, NEED, RESIDENT_INT, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { tickAt } from "./civilian-clock.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { historyLines } from "./civilian-mood.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { stateDigest } from "./civilian-run.test-util.ts";
import type { CityState, WeighedOption } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { weighNextDecision } from "./civilian-weighed.ts";
import { IDEA_ANSWER, answerIdea, ideaSubject } from "./society-ideas.ts";
import { isFighter } from "./society-reactions.ts";
import { societyMap } from "./society-scenes.test-util.ts";
import { createCityState } from "./society.ts";
import { intAt } from "./society.test-util.ts";

const SEED = 5;
const PEOPLE = 60;
/** Ten game hours, with an idea every twenty game minutes. */
const SPAN_SECONDS = 600;
const IDEA_SECONDS = 20;
/** An idea comes this long (ticks) before the decision it is for, at the least and at the most. */
const SOONEST = 24;
const LATEST = 30 * TICKS_PER_GAME_MINUTE;

/** Three things to do, `behind` apart in worth at the most: the best, one a little behind it and one far behind. */
const OPTIONS: readonly WeighedOption[] = [0.5, 0.45, 0.1].map((score, need) => ({ purpose: need, place: 0, need, row: -1, score }));

/** The person with the most and the one with the least of thrill over discipline. */
function recklessAndCareful(state: CityState): { reckless: number; careful: number } {
  const daring = (resident: number): number => traitOf(state, resident, TRAIT.thrill) - traitOf(state, resident, TRAIT.discipline);
  const people = Array.from({ length: PEOPLE }, (_, resident) => resident).sort((first, second) => daring(second) - daring(first));
  return { reckless: people[0]!, careful: people.at(-1)! };
}

/** Somebody free whose next decision is near, and the second best of the things she weighs for it, when that takes her elsewhere. */
function nextWhim(state: CityState, tick: number): { resident: number; idea: WeighedOption } | null {
  for (let resident = 0; resident < state.capacity; resident++) {
    const ahead = intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick;
    if (ahead < SOONEST || ahead > LATEST || !isFighter(state, resident, tick) || intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.work) continue;
    const idea = weighNextDecision(state, resident)[1];
    if (idea !== undefined && idea.place !== intAt(state, resident, RESIDENT_INT.place)) return { resident, idea };
  }
  return null;
}

/** A host's city lived through `SPAN_SECONDS`; `withIdeas`: somebody takes one every `IDEA_SECONDS`. */
function livedThrough(withIdeas: boolean): CivilianCrowd {
  const host = newCrowd(societyMap, PEOPLE, SEED);
  for (let seconds = 1; seconds <= SPAN_SECONDS; seconds++) {
    host.step(seconds, [], true);
    const whim = withIdeas && seconds % IDEA_SECONDS === 0 ? nextWhim(host.state, tickAt(seconds)) : null;
    if (whim !== null) host.raiseIdea(whim.resident, whim.idea);
  }
  return host;
}

/** The people whose life log says they did something on a whim. */
function whimsical(state: CityState): number[] {
  const lines = Array.from({ length: LOG_LINES }, (_, line) => RESIDENT_INT.history + line * HISTORY_FIELDS + HISTORY_FIELD.code);
  return Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => lines.some((field) => intAt(state, resident, field) === EVENT_CODE.onWhim));
}

/** A city in which `resident` has made the decision that `subject` was an idea for, and lives on for a game hour; `tellLate`: only then does the idea arrive. */
function afterDeciding(tellLate: boolean): { digest: string; whims: number } {
  const host = newCrowd(societyMap, PEOPLE, SEED);
  let seconds = 0;
  let whim: ReturnType<typeof nextWhim> = null;
  while (whim === null) host.step(++seconds, [], true), (whim = nextWhim(host.state, tickAt(seconds)));
  const subject = ideaSubject(host.state, whim.resident, whim.idea);
  const decided = intAt(host.state, whim.resident, RESIDENT_INT.decisionCount);
  while (intAt(host.state, whim.resident, RESIDENT_INT.decisionCount) === decided) host.step(++seconds, [], true);
  if (tellLate) host.raisePair(EVENT_KIND.idea, subject, -1);
  for (const end = seconds + 60; seconds < end; ) host.step(++seconds, [], true);
  return { digest: stateDigest(host.state), whims: whimsical(host.state).length };
}

describe("given a reckless and a careful person with the same three things to do", () => {
  const state = createCityState(SEED, societyMap, PEOPLE);
  const { reckless, careful } = recklessAndCareful(state);

  // mutation: sed -i 's/const GIVE = { thrill: 0.3,/const GIVE = { thrill: 0,/' src/game/ai/civilians/society-ideas.ts
  it("when an idea lies a little behind the best, then the reckless one takes it and the careful one does not", () => {
    expect(answerIdea(state, reckless, 0, OPTIONS, OPTIONS[1]!), "the reckless one").toBe(IDEA_ANSWER.took);
    expect(answerIdea(state, careful, 0, OPTIONS, OPTIONS[1]!), "the careful one").toBe(IDEA_ANSWER.refused);
  });

  // mutation: sed -i 's/return idea.score >= best.score - Math.max(0, give)/return idea.score >= 0/' src/game/ai/civilians/society-ideas.ts
  it("when an idea lies far behind the best, then neither takes it; when it is the best, then both agree", () => {
    for (const person of [reckless, careful]) {
      expect(answerIdea(state, person, 0, OPTIONS, OPTIONS[2]!), "far behind").toBe(IDEA_ANSWER.refused);
      expect(answerIdea(state, person, 0, OPTIONS, OPTIONS[0]!), "the best").toBe(IDEA_ANSWER.agreed);
    }
  });
});

describe("given a host's city where somebody takes an idea every twenty game minutes", () => {
  const host = livedThrough(true);

  // mutation: sed -i 's/^    const worth = at === wanted ? Infinity : utility;/    const worth = utility;/; ' src/game/ai/civilians/society-table.ts
  it("when ten game hours have gone, then people did things on a whim, their log says what, and the city went another way than one without ideas", () => {
    const whims = whimsical(host.state);
    expect(whims.length, "people with a whim in their log").toBeGreaterThan(3);
    for (const resident of whims) expect(historyLines(host.state, resident).join("\n"), `resident ${resident}'s log`).toMatch(/on a whim, (went|ran|sat|stopped|hung|took|came)/);
    expect(stateDigest(host.state)).not.toBe(stateDigest(livedThrough(false).state));
  });

  // mutation: sed -i 's/if (kind !== EVENT_KIND.idea || reactionTick > tick/if (kind !== EVENT_KIND.idea || state.events.length > 1 || reactionTick > tick/' src/game/ai/civilians/society-ideas.ts
  it("when somebody joins late and lives the city through again from the host's log, then her society is the host's, row for row", () => {
    const joiner = newCrowd(societyMap, PEOPLE, SEED);
    joiner.hear(host.eventLog());
    joiner.step(SPAN_SECONDS, [], false);
    expect(host.eventLog().length, "the log is not empty").toBeGreaterThan(0);
    expect(whimsical(joiner.state).length, "whims lived through again").toBe(whimsical(host.state).length);
    expect(stateDigest(joiner.state)).toBe(stateDigest(host.state));
  });
});

describe("given an idea that arrives after she has made the decision it was for", () => {
  // mutation: sed -i 's/^    if (Math.floor(told \/ IDEA_COUNT) === decision) return/    if (decision >= 0) return/' src/game/ai/civilians/society-ideas.ts
  it("when a game hour has gone, then nobody did anything on a whim and the city is the one that never heard of it", () => {
    const told = afterDeciding(true);
    expect(told.whims, "whims").toBe(0);
    expect(told.digest).toBe(afterDeciding(false).digest);
  });
});
