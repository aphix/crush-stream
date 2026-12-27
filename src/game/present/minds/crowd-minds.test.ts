import { afterEach, describe, expect, it, vi } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { TICKS_PER_GAME_HOUR } from "../../ai/civilians/civilian-constants.ts";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { STIMULUS } from "../civilian-gaze.ts";
import { KIND_LIFE } from "../civilian-gaze-constants.ts";
import { CrowdMinds } from "./crowd-minds.ts";
import { mindsWorld, putStimulus, StandInWorker } from "./minds.test-util.ts";
import { VERDICT } from "./thought-tools.ts";

const FRAME = 1 / FRAME_HZ;
/** Needle's words for a thought that always fits and that the rules, with nothing around her, never pick. */
const IGNORES = '<tool_call>[{"name":"ignore","arguments":{}}]';

/** Minds over the staged world, with a counter of the workers they make (each a stand-in). */
function minds() {
  const { world, resident, gaze } = mindsWorld();
  const workers: StandInWorker[] = [];
  const crowd = new CrowdMinds(world.state!.capacity, world, () => {
    const worker = new StandInWorker();
    workers.push(worker);
    return worker;
  });
  return { crowd, world, resident, gaze, workers };
}

/** Minds that are on, asked about `resident`, with their worker loaded and its ask in hand: the line the fallback gave, and the worker. */
function asked() {
  const made = minds();
  made.crowd.setOn(true);
  const fallback = made.crowd.lookAt(made.resident);
  const worker = made.workers[0]!;
  worker.reply({ kind: "ready" });
  return { ...made, fallback, worker };
}

afterEach(() => vi.restoreAllMocks());

describe("given the Minds setting off", () => {
  it("when a resident is looked at and a crash pulse lingers beside the crowd for 1000 frames, then the panel has her thought, and no worker is made and nothing is fetched", () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const { crowd, resident, gaze, workers } = minds();
    putStimulus(gaze, 0, STIMULUS.crash, 2, 0, 1, KIND_LIFE[STIMULUS.crash]!);
    expect(crowd.lookAt(resident), "her thought").toMatch(/^Thinks "/);
    for (let frame = 0; frame < 1000; frame++) crowd.frame(FRAME);
    expect(workers.length, "workers made").toBe(0);
    expect(fetched, "fetches").not.toHaveBeenCalled();
  });

  it("when it is turned on and she is looked at again in a new hour, then one worker is made and told to load (control)", () => {
    const { crowd, world, resident, workers } = minds();
    crowd.lookAt(resident);
    crowd.setOn(true);
    world.tick += TICKS_PER_GAME_HOUR;
    crowd.lookAt(resident);
    expect(workers.length, "workers made").toBe(1);
    expect(workers[0]!.sent[0]?.kind, "its first message").toBe("load");
  });

  it("when she is looked at with a car going by 5 m off, then her thought is a look at the car and she turns to it once", () => {
    const { crowd, resident, gaze } = minds();
    const attend = vi.spyOn(gaze, "attend");
    putStimulus(gaze, 0, STIMULUS.car, 3, 4, 1, 0);
    expect(crowd.lookAt(resident), "her thought").toBe('Thinks "What\'s going on with a car?"');
    expect(attend, "she turns").toHaveBeenCalledTimes(1);
    expect(firstMismatch(attend.mock.calls[0]!.slice(0, 4), [resident, 3, 0, 4]), "to the car").toBeUndefined();
  });
});

describe("given the Minds setting on and a resident looked at", () => {
  it("when the model answers with a tool that is not a thought, then her panel line stays the fallback's and the answer is counted as unknown", () => {
    const { crowd, resident, fallback, worker } = asked();
    worker.reply({ kind: "answer", id: worker.lastAsk(), text: '<tool_call>[{"name":"dance","arguments":{"style":"waltz"}}]' });
    expect(crowd.lookAt(resident), "her line").toBe(fallback);
    expect(crowd.verdicts[VERDICT.unknownTool], "unknown answers").toBe(1);
  });

  it("when the model answers with a look at a crash nobody saw, then her panel line stays the fallback's: the answer does not fit her moment", () => {
    const { crowd, resident, fallback, worker } = asked();
    worker.reply({ kind: "answer", id: worker.lastAsk(), text: '<tool_call>[{"name":"look_at","arguments":{"stimulus":"crash"}}]' });
    expect(crowd.lookAt(resident), "her line").toBe(fallback);
    expect(crowd.verdicts[VERDICT.absent], "answers that do not fit").toBe(1);
  });

  it("when the model answers with a thought that fits, then her panel line becomes it", () => {
    const { crowd, resident, fallback, worker } = asked();
    worker.reply({ kind: "answer", id: worker.lastAsk(), text: '<tool_call>[{"name":"ignore","arguments":{}}]' });
    expect(fallback, "control: the fallback had a thought").not.toBe('Thinks "Minding my own business."');
    expect(crowd.lookAt(resident), "her line").toBe('Thinks "Minding my own business."');
    expect(crowd.verdicts[VERDICT.taken], "answers taken").toBe(1);
  });

  it("when the model takes longer than 15 s, then the worker is ended, the answer is late and her line stays the fallback's", () => {
    const { crowd, resident, fallback, worker } = asked();
    for (let frame = 0; frame < 16 * FRAME_HZ; frame++) crowd.frame(FRAME);
    expect(worker.terminated, "the worker ended").toBe(true);
    worker.reply({ kind: "answer", id: worker.lastAsk(), text: '<tool_call>[{"name":"ignore","arguments":{}}]' });
    expect(crowd.verdicts[VERDICT.late], "late answers").toBeGreaterThanOrEqual(1);
    expect(crowd.lookAt(resident), "her line").toBe(fallback);
  });

  it("when a crash turns her group while her ask is in flight, then the model's later answer does not replace the crash thought", () => {
    const { crowd, resident, world, gaze, worker } = asked();
    world.poses!.shown.fill(0);
    world.poses!.shown[resident] = 1;
    world.poses!.shown[resident + 1] = 1;
    putStimulus(gaze, 0, STIMULUS.crash, 2, 0, 1, KIND_LIFE[STIMULUS.crash]!);
    for (let frame = 0; frame < FRAME_HZ / 2; frame++) crowd.frame(FRAME);
    const crash = 'Thinks "What\'s going on with the crash?"';
    expect(crowd.lookAt(resident), "control: the group's crash thought").toBe(crash);
    worker.reply({ kind: "answer", id: worker.lastAsk(), text: '<tool_call>[{"name":"ignore","arguments":{}}]' });
    expect(crowd.lookAt(resident), "her line after the answer").toBe(crash);
  });

  it("when the setting is turned off with a worker running, then the worker is ended, and her thought in a new hour makes none", () => {
    const { crowd, world, resident, worker, workers } = asked();
    crowd.setOn(false);
    expect(worker.terminated, "the worker ended").toBe(true);
    world.tick += TICKS_PER_GAME_HOUR;
    expect(crowd.lookAt(resident), "her new thought").toMatch(/^Thinks "/);
    expect(workers.length, "workers made").toBe(1);
  });
});

describe("given the log of what Needle was asked", () => {
  // mutation: sed -i 's/^    pickFallback(sit, rulesPick);/    void sit;/' src/game/present/minds/crowd-minds.ts
  it("when Needle's fitting answer is not what the rules pick, then the log has the sentence it was sent, its own words, the rules' pick beside its own and the seconds it took, and her thought is marked Needle's", () => {
    const { crowd, resident, fallback, worker } = asked();
    expect([crowd.log.asks.length, crowd.thoughtNow(resident)!.by], "before the answer").toEqual([0, "thinking"]);
    for (let frame = 0; frame < 3 * FRAME_HZ; frame++) crowd.frame(FRAME);
    worker.reply({ kind: "answer", id: worker.lastAsk(), text: IGNORES });
    const ask = crowd.log.asks[0]!;
    const sent = worker.sent.at(-1)!;
    expect(ask.query, "the sentence").toBe(sent.kind === "ask" ? sent.query : null);
    expect(ask.choices, "a choice it had").toContain("think_about: ");
    expect([ask.answer, ask.pick, ask.rules], "its words, its pick, the rules'").toEqual([IGNORES, 'Thinks "Minding my own business."', fallback]);
    expect([ask.became, ask.differs, crowd.log.differed], "what became of it").toEqual(["taken", true, 1]);
    expect(ask.seconds, "seconds it took").toBeCloseTo(3, 1);
    expect(crowd.thoughtNow(resident)!.by, "whose thought").toBe("needle");
  });

  // mutation: sed -i 's/^    this.settle(null, VERDICT.late);/    this.verdicts[VERDICT.late]!++;/' src/game/present/minds/crowd-minds.ts
  it("when Needle runs out of time, then the log says so with no words of its own, her thought is the rules', and the status says why it rests", () => {
    const { crowd, resident } = asked();
    for (let frame = 0; frame < 16 * FRAME_HZ; frame++) crowd.frame(FRAME);
    const ask = crowd.log.asks[0]!;
    expect([ask.became, ask.answer, ask.pick, ask.differs], "the ask").toEqual(["late", null, null, false]);
    expect(crowd.thoughtNow(resident)!.by, "whose thought").toBe("rules");
    expect(crowd.status(), "the status").toMatch(/^resting \d+ s: /);
  });

  it("when her thought has changed before Needle's fitting answer comes, then the answer is overtaken, not taken", () => {
    const { crowd, resident, worker } = asked();
    crowd["thoughtStamp"][resident]!++;
    worker.reply({ kind: "answer", id: worker.lastAsk(), text: IGNORES });
    expect([crowd.log.asks[0]!.became, crowd.verdicts[VERDICT.taken]], "the ask, and answers taken").toEqual(["overtaken", 0]);
  });

  it("when the setting is off, loading, ready, thinking and failed in turn, then the status names each", () => {
    const { crowd, resident, workers } = minds();
    expect(crowd.status(), "off").toBeNull();
    crowd.setOn(true);
    expect(crowd.status(), "on, nobody looked at").toBe("on, loads at its first question");
    crowd.lookAt(resident);
    expect([crowd.status(), crowd.thoughtNow(resident)!.by], "while it loads").toEqual(["loading", "thinking"]);
    workers[0]!.reply({ kind: "ready" });
    expect(crowd.status(), "with her ask in hand").toBe("ready, thinking");
    vi.spyOn(console, "error").mockImplementation(() => {});
    workers[0]!.reply({ kind: "failed", message: "Error: out of memory\n    at load" });
    expect([crowd.status(), crowd.thoughtNow(resident)!.by], "after it failed").toEqual(["failed: Error: out of memory", "rules"]);
  });

  // mutation: sed -i 's/^const ASKS_KEPT = 32;/const ASKS_KEPT = 99;/' src/game/present/minds/ask-log.ts
  it("when Needle has answered 40 times, then the log keeps the last 32, newest first", () => {
    const { crowd, world, resident, worker } = asked();
    for (let hour = 1; hour <= 40; hour++) {
      worker.reply({ kind: "answer", id: worker.lastAsk(), text: `answer ${hour}` });
      world.tick += TICKS_PER_GAME_HOUR;
      crowd.lookAt(resident);
    }
    expect([crowd.log.asks.length, crowd.log.asks[0]!.answer, crowd.log.asks.at(-1)!.answer]).toEqual([32, "answer 40", "answer 9"]);
  });
});

describe("given a crowd standing together", () => {
  it("when a crash pulse appears 2 m away with the Minds on, then within 2.5 s a group of them turn to it one after another, the last over a second after the first, and no worker is made: a group's thought is the pick's", () => {
    const { crowd, gaze, workers } = minds();
    crowd.setOn(true);
    const turned: number[] = [];
    vi.spyOn(gaze, "attend").mockImplementation((index, x, _y, z) => {
      expect(firstMismatch([x, z], [2, 0]), `${index} turns to the crash`).toBeUndefined();
      turned.push(crowd["seconds"]);
    });
    putStimulus(gaze, 0, STIMULUS.crash, 2, 0, 1, KIND_LIFE[STIMULUS.crash]!);
    for (let frame = 0; frame < 2.5 * FRAME_HZ; frame++) crowd.frame(FRAME);
    expect(turned.length, "heads turned").toBe(12);
    expect(Math.max(...turned) - Math.min(...turned), "seconds from the first head to the last").toBeGreaterThan(1);
    expect(workers.length, "workers made").toBe(0);
  });

  it("when the crash pulse in the table is already old, then nobody turns to it", () => {
    const { crowd, gaze } = minds();
    const attend = vi.spyOn(gaze, "attend");
    putStimulus(gaze, 0, STIMULUS.crash, 2, 0, 1, 1);
    for (let frame = 0; frame < 2.5 * FRAME_HZ; frame++) crowd.frame(FRAME);
    expect(attend, "heads turned").not.toHaveBeenCalled();
  });
});
