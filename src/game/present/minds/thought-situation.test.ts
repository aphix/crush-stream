import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { NEED } from "../../ai/civilians/civilian-constants.ts";
import { STIMULUS } from "../civilian-gaze.ts";
import { readResident } from "./minds-read.ts";
import { mindsWorld, putStimulus } from "./minds.test-util.ts";
import { Situation, fitsSituation, pickFallback, situationQuery } from "./thought-situation.ts";
import { EVENT_IDS, THOUGHT, Thought, isArgOf } from "./thought-tools.ts";

/** What a thought can look at: the kinds the gaze table holds of the world. */
const LOOKABLE: readonly number[] = [STIMULUS.player, STIMULUS.car, STIMULUS.siren, STIMULUS.crash, STIMULUS.knock, STIMULUS.gunshot, STIMULUS.down, STIMULUS.person];

/** The fallback's thought for the staged resident with only a stimulus of `kind` (none: an empty table) where she stands. */
function fallbackWith(kind: number): { sit: Situation; thought: Thought } {
  const { world, resident, gaze } = mindsWorld();
  if (kind !== STIMULUS.none) putStimulus(gaze, 0, kind, 0, 0, 1, 1);
  const sit = new Situation();
  const thought = new Thought();
  readResident(sit, world, world.state!, world.poses!, resident);
  pickFallback(sit, thought);
  return { sit, thought };
}

describe("given a resident whose gaze table holds one stimulus where she stands, of each kind in turn, or none", () => {
  it("when the fallback picks her thought, then it is a thought tool with a valid argument that fits her moment", () => {
    for (const [name, kind] of Object.entries(STIMULUS)) {
      const { sit, thought } = fallbackWith(kind);
      expect(isArgOf(thought.tool, thought.arg), `${name}: tool ${thought.tool} arg ${thought.arg} is a valid pick`).toBe(true);
      expect(fitsSituation(sit, thought), `${name}: tool ${thought.tool} arg ${thought.arg} fits`).toBe(true);
    }
  });

  it("when the stimulus is one a thought can look at, then she looks at it", () => {
    for (const kind of LOOKABLE) {
      const { thought } = fallbackWith(kind);
      expect(firstMismatch([thought.tool, thought.arg], [THOUGHT.look_at, kind]), `kind ${kind}`).toBeUndefined();
    }
  });
});

describe("given somebody of 67 with a siren and two cars in sight, at various distances, and news some minutes old", () => {
  // mutation: sed -i 's/^  return `I.m /  return `${sit.who}. I am /' src/game/present/minds/thought-situation.ts
  it("when Needle is asked for her thought, then the question names what is there, each once, and holds no number for it to repeat", () => {
    const sit = new Situation();
    Object.assign(sit, { resident: 0, who: "Keisha Lopez, 67", feeling: "afraid", hour: 22, topNeed: NEED.food, topLevel: 0.9 });
    sit.see(STIMULUS.car, 1, 12, 0, 0, 0);
    sit.see(STIMULUS.siren, 1, 23, 0, 0, 0);
    sit.see(STIMULUS.car, 1, 4, 0, 0, 0);
    sit.hear(EVENT_IDS.indexOf("push"), 19);
    expect(situationQuery(sit)).toBe("I'm afraid. I need food. I see a car and a siren. I heard about the push.");
  });
});

describe("given a resident whose most pressing need is food", () => {
  it("when a worry is checked against her moment, then a worry about food fits and a worry about rest does not", () => {
    const sit = new Situation();
    sit.resident = 0;
    sit.topNeed = NEED.food;
    sit.topLevel = 0.9;
    const worry = (need: number): boolean => {
      const thought = new Thought();
      thought.tool = THOUGHT.worry_about;
      thought.arg = need;
      return fitsSituation(sit, thought);
    };
    expect(firstMismatch([worry(NEED.food), worry(NEED.rest)], [true, false]), "food, rest").toBeUndefined();
  });
});
