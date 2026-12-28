import { describe, expect, it } from "vitest";
import { EVENT_KIND, HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, RESIDENT_INT } from "./civilian-constants.ts";
import { tickAt } from "./civilian-clock.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { historyLines } from "./civilian-mood.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { stateDigest } from "./civilian-run.test-util.ts";
import type { CityState, WeighedOption } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { IDEA_PEOPLE, IDEA_SECONDS, IDEA_SEED, SPAN_SECONDS, livedThrough, nextWhim, takeIdeas } from "./society-ideas.test-util.ts";
import { IDEA_ANSWER, answerIdea, ideaSubject } from "./society-ideas.ts";
import { societyMap } from "./society-scenes.test-util.ts";
import { createCityState } from "./society.ts";
import { intAt } from "./society.test-util.ts";

/** Three things to do: the best, one a little behind it and one far behind. */
const [BEST, CLOSE, FAR] = [0.5, 0.45, 0.1].map((score, need): WeighedOption => ({ purpose: need, place: 0, need, row: -1, score })) as [WeighedOption, WeighedOption, WeighedOption];

/** The person with the most and the one with the least of thrill over discipline. */
function recklessAndCareful(state: CityState): { reckless: number; careful: number } {
  const daring = (resident: number): number => traitOf(state, resident, TRAIT.thrill) - traitOf(state, resident, TRAIT.discipline);
  const people = Array.from({ length: IDEA_PEOPLE }, (_, resident) => resident).sort((first, second) => daring(second) - daring(first));
  return { reckless: people[0]!, careful: people.at(-1)! };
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
  const state = createCityState(IDEA_SEED, societyMap, IDEA_PEOPLE);
  const { reckless, careful } = recklessAndCareful(state);

  // mutation: sed -i 's/drunk: 0.3, discipline: 0.2 } as const;/drunk: 0.3, discipline: 0 } as const;/' src/game/ai/civilians/society-ideas.ts
  it("when an idea lies a little behind the best, then the reckless one takes it and the careful one does not", () => {
    expect(answerIdea(state, reckless, 0, BEST, CLOSE), "the reckless one").toBe(IDEA_ANSWER.took);
    expect(answerIdea(state, careful, 0, BEST, CLOSE), "the careful one").toBe(IDEA_ANSWER.refused);
  });

  // mutation: in society-ideas.ts, `ear: 0`
  it("when many people get an idea a little behind the best, then most take it, and not all", () => {
    const answers = Array.from({ length: IDEA_PEOPLE }, (_, resident) => answerIdea(state, resident, 0, BEST, CLOSE));
    const took = answers.filter((answer) => answer === IDEA_ANSWER.took).length / IDEA_PEOPLE;
    expect(took, "the share who take it").toBeGreaterThan(0.75);
    expect(took, "the share who take it").toBeLessThan(1);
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

  // mutation: sed -i 's/^  const idea = ideaOf(state, resident, tick);/  const idea = NO_IDEA;/' src/game/ai/civilians/civilian-plan.ts
  it("when ten game hours have gone, then people did things on a whim, their log says what, and the city went another way than one without ideas", () => {
    // One city has one, another ten: four of them, 59 people in twelve.
    let whims = 0;
    for (const { state } of [host, ...[1, 3, 4].map((seed) => livedThrough(takeIdeas, seed))]) {
      for (const resident of whimsical(state)) {
        whims++;
        expect(historyLines(state, resident).join("\n"), `resident ${resident}'s log`).toMatch(/on a whim, (went|ran|sat|stopped|hung|took|came)/);
      }
    }
    expect(whims, "people with a whim in their log").toBeGreaterThan(8);
    expect(stateDigest(host.state)).not.toBe(stateDigest(livedThrough(() => {}).state));
  });

  // mutation: sed -i 's/this.log.logHostEvent(EVENT_KIND.idea,/this.log.queueForBrain(EVENT_KIND.idea,/' src/game/ai/civilians/civilian-crowd.ts
  it("when somebody joins late and lives the city through again from the host's log, then her society is the host's, row for row", () => {
    const joiner = newCrowd(societyMap, IDEA_PEOPLE, IDEA_SEED);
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
