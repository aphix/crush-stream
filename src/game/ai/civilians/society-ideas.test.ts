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

/** Three things to do: the best, one a little behind it and one far behind. */
const [BEST, CLOSE, FAR] = [0.5, 0.45, 0.1].map((score, need): WeighedOption => ({ purpose: need, place: 0, need, row: -1, score })) as [WeighedOption, WeighedOption, WeighedOption];

/** The person with the most and the one with the least of thrill over discipline. */
function recklessAndCareful(state: CityState): { reckless: number; careful: number } {
  const daring = (resident: number): number => traitOf(state, resident, TRAIT.thrill) - traitOf(state, resident, TRAIT.discipline);
  const people = Array.from({ length: PEOPLE }, (_, resident) => resident).sort((first, second) => daring(second) - daring(first));
  return { reckless: people[0]!, careful: people.at(-1)! };
}

/** Somebody free whose next decision is near, another one from tick to tick, and the best thing but one that she weighs for it (never work), when that takes her elsewhere. */
function nextWhim(state: CityState, tick: number): { resident: number; idea: WeighedOption } | null {
  for (let step = 0; step < state.capacity; step++) {
    const resident = (tick + step) % state.capacity;
    const ahead = intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick;
    if (ahead < SOONEST || ahead > LATEST || !isFighter(state, resident, tick) || intAt(state, resident, RESIDENT_INT.legPurpose) === NEED.work) continue;
    const idea = weighNextDecision(state, resident).slice(1).find(({ purpose }) => purpose !== NEED.work);
    if (idea !== undefined && idea.place !== intAt(state, resident, RESIDENT_INT.place)) return { resident, idea };
  }
  return null;
}

/** A host's city lived through `SPAN_SECONDS`, in which `each` may do something after every second. */
function livedThrough(each: (host: CivilianCrowd, seconds: number) => void): CivilianCrowd {
  const host = newCrowd(societyMap, PEOPLE, SEED);
  for (let seconds = 1; seconds <= SPAN_SECONDS; seconds++) {
    host.step(seconds, [], true);
    each(host, seconds);
  }
  return host;
}

/** Somebody takes an idea every `IDEA_SECONDS`. */
function takeIdeas(host: CivilianCrowd, seconds: number): void {
  const whim = seconds % IDEA_SECONDS === 0 ? nextWhim(host.state, tickAt(seconds)) : null;
  if (whim !== null) host.raiseIdea(whim.resident, whim.idea);
}

/** The people whose life log says they did something on a whim. */
function whimsical(state: CityState): number[] {
  const lines = Array.from({ length: LOG_LINES }, (_, line) => RESIDENT_INT.history + line * HISTORY_FIELDS + HISTORY_FIELD.code);
  return Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => lines.some((field) => intAt(state, resident, field) === EVENT_CODE.onWhim));
}

/** The ideas of `takeIdeas`, each told only once she has made the decision it was for; how many were told. */
function tellLate(): { tell: (host: CivilianCrowd, seconds: number) => void; told: () => number } {
  const waiting = new Map<number, { subject: number; decision: number }>();
  let told = 0;
  const tell = (host: CivilianCrowd, seconds: number): void => {
    const whim = seconds % IDEA_SECONDS === 0 ? nextWhim(host.state, tickAt(seconds)) : null;
    if (whim !== null) waiting.set(whim.resident, { subject: ideaSubject(host.state, whim.resident, whim.idea), decision: intAt(host.state, whim.resident, RESIDENT_INT.decisionCount) });
    for (const [resident, { subject, decision }] of waiting) {
      if (intAt(host.state, resident, RESIDENT_INT.decisionCount) === decision) continue;
      waiting.delete(resident);
      host.raisePair(EVENT_KIND.idea, subject, -1);
      told++;
    }
  };
  return { tell, told: () => told };
}

describe("given a reckless and a careful person with the same three things to do", () => {
  const state = createCityState(SEED, societyMap, PEOPLE);
  const { reckless, careful } = recklessAndCareful(state);

  // mutation: sed -i 's/const GIVE = { thrill: 0.3,/const GIVE = { thrill: 0,/' src/game/ai/civilians/society-ideas.ts
  it("when an idea lies a little behind the best, then the reckless one takes it and the careful one does not", () => {
    expect(answerIdea(state, reckless, 0, BEST, CLOSE), "the reckless one").toBe(IDEA_ANSWER.took);
    expect(answerIdea(state, careful, 0, BEST, CLOSE), "the careful one").toBe(IDEA_ANSWER.refused);
  });

  // mutation: sed -i 's/return idea.score >= best.score - Math.max(0, give)/return idea.score >= 0/' src/game/ai/civilians/society-ideas.ts
  it("when an idea lies far behind the best, then neither takes it; when it is the best, then both agree", () => {
    for (const person of [reckless, careful]) {
      expect(answerIdea(state, person, 0, BEST, FAR), "far behind").toBe(IDEA_ANSWER.refused);
      expect(answerIdea(state, person, 0, BEST, BEST), "the best").toBe(IDEA_ANSWER.agreed);
    }
  });
});

describe("given a host's city where somebody takes an idea every twenty game minutes", () => {
  const host = livedThrough(takeIdeas);

  // mutation: sed -i 's/draw, ideaOf(state, resident, tick)) ? state.chosenPlace/draw) ? state.chosenPlace/' src/game/ai/civilians/civilian-plan.ts
  it("when ten game hours have gone, then people did things on a whim, their log says what, and the city went another way than one without ideas", () => {
    const whims = whimsical(host.state);
    expect(whims.length, "people with a whim in their log").toBeGreaterThan(3);
    for (const resident of whims) expect(historyLines(host.state, resident).join("\n"), `resident ${resident}'s log`).toMatch(/on a whim, (went|ran|sat|stopped|hung|took|came)/);
    expect(stateDigest(host.state)).not.toBe(stateDigest(livedThrough(() => {}).state));
  });

  // mutation: sed -i 's/this.log.logHostEvent(EVENT_KIND.idea,/this.log.queueForBrain(EVENT_KIND.idea,/' src/game/ai/civilians/civilian-crowd.ts
  it("when somebody joins late and lives the city through again from the host's log, then her society is the host's, row for row", () => {
    const joiner = newCrowd(societyMap, PEOPLE, SEED);
    joiner.hear(host.eventLog());
    joiner.step(SPAN_SECONDS, [], false);
    expect(host.eventLog().length, "the log is not empty").toBeGreaterThan(0);
    expect(whimsical(joiner.state).length, "whims lived through again").toBe(whimsical(host.state).length);
    expect(stateDigest(joiner.state)).toBe(stateDigest(host.state));
  });
});

describe("given a host's city where every idea arrives after she has made the decision it was for", () => {
  // mutation: sed -i 's/^    if (Math.floor(told \/ IDEA_COUNT) === decision) return/    if (decision >= 0) return/' src/game/ai/civilians/society-ideas.ts
  it("when ten game hours have gone, then nobody did anything on a whim and the city is the one that never heard of an idea", () => {
    const { tell, told } = tellLate();
    const host = livedThrough(tell);
    expect(told(), "ideas told too late").toBeGreaterThan(10);
    expect(whimsical(host.state).length, "people with a whim in their log").toBe(0);
    expect(stateDigest(host.state)).toBe(stateDigest(livedThrough(() => {}).state));
  });
});
