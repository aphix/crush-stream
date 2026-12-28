import { describe, expect, it } from "vitest";
import { tickAt } from "../../ai/civilians/civilian-clock.ts";
import { CRIME_KIND, EVENT_KIND, EVENT_TRIPLE, RESIDENT_INT } from "../../ai/civilians/civilian-constants.ts";
import { newCrowd } from "../../ai/civilians/civilian-crowd.test-util.ts";
import type { WeighedOption } from "../../ai/civilians/civilian-state.ts";
import { weighNextDecision } from "../../ai/civilians/civilian-weighed.ts";
import { crimeKindOf } from "../../ai/civilians/society-crime.ts";
import { IDEA_ANSWER, answerIdea, optionName } from "../../ai/civilians/society-ideas.ts";
import { societyMap } from "../../ai/civilians/society-scenes.test-util.ts";
import { intAt } from "../../ai/civilians/society.test-util.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { CrowdMinds } from "./crowd-minds.ts";
import { IdeaAsker } from "./idea-asker.ts";
import { StandInWorker } from "./minds.test-util.ts";
import { MindsWorld } from "./minds-read.ts";
import type { ToolJson } from "./thought-tools.ts";

const SEED = 5;
const PEOPLE = 60;
const FRAME = 1 / 4;
/** The Minds ask for an idea this often at the most (s). */
const IDEA_EVERY = 20;

/** A city of `PEOPLE` with the Minds over it, whose worker (a stand-in) loads at once; `isHost`: this machine has the city. */
class ThinkingCity {
  readonly crowd = newCrowd(societyMap, PEOPLE, SEED);
  readonly workers: StandInWorker[] = [];
  readonly minds: CrowdMinds;
  seconds = 0;
  private readonly world = new MindsWorld();

  constructor(isHost: boolean, isOn: boolean) {
    this.world.ideas = isHost ? this.crowd : null;
    this.minds = new CrowdMinds(this.crowd.state.capacity, this.world, () => this.startWorker());
    this.minds.setOn(isOn);
  }

  /** `seconds` go by in the city, and for the Minds too unless they are `asleep`; `each` is called after every frame. */
  live(seconds: number, each: () => void = () => {}, asleep = false): void {
    for (const end = this.seconds + seconds; this.seconds < end; ) {
      this.seconds += FRAME;
      this.crowd.step(this.seconds, [], true);
      Object.assign(this.world, { state: this.crowd.state, poses: this.crowd.poses, tick: tickAt(this.seconds), crowdSeconds: this.seconds, ...this.besideSomebody() });
      if (asleep) continue;
      this.minds.frame(FRAME);
      each();
    }
  }

  /** Lives on until Needle has been asked for an idea it has not answered; what it may answer with. */
  untilAsked(): ToolJson[] {
    for (let waited = 0; this.minds.ideas.resident < 0; waited++) {
      if (waited > 4000) throw new Error("Needle was never asked for an idea");
      this.live(FRAME);
    }
    return this.lastTools();
  }

  lastTools(): ToolJson[] {
    const ask = this.workers[0]!.sent.at(-1)!;
    // The cast holds: the Minds wrote it from `ToolJson`s.
    return ask.kind === "ask" ? (JSON.parse(ask.tools) as ToolJson[]) : [];
  }

  /** Needle has the idea she ranks `rank`th herself (0: her best). */
  answerRanked(rank: number): void {
    const option = this.minds.ideas["options"].at(rank)!;
    this.answer(this.lastTools().find(({ description }) => description.startsWith(`${optionName(option)} at `))!.name);
  }

  answer(tool: string): void {
    this.workers[0]!.answer(`<tool_call>[{"name":"${tool}","arguments":{}}]`);
  }

  /** The ideas that went to the city. */
  raised(): number {
    const log = this.crowd.eventLog();
    let raised = 0;
    for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.idea) raised++;
    return raised;
  }

  /** The eye beside somebody shown whose next decision is near, another one every few seconds, or where it was. */
  private besideSomebody(): { eyeX: number; eyeZ: number } | null {
    const { poses, state } = this.crowd;
    const first = Math.floor(this.seconds / 5) * 7;
    for (let step = 0; step < poses.count; step++) {
      const resident = (first + step) % poses.count;
      const ahead = intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tickAt(this.seconds);
      if (poses.shown[resident] === 1 && ahead > 24 && ahead < 60) return { eyeX: poses.x[resident]!, eyeZ: poses.z[resident]! };
    }
    return null;
  }

  private startWorker(): StandInWorker {
    const worker = new StandInWorker();
    this.workers.push(worker);
    queueMicrotask(() => worker.reply({ kind: "ready" }));
    return worker;
  }
}

/** A host's city with the Minds on and their worker loaded. */
async function thinkingCity(): Promise<ThinkingCity> {
  const city = new ThinkingCity(true, true);
  city.live(IDEA_EVERY + 1);
  await Promise.resolve();
  return city;
}

describe("given a host's city with the Minds on", () => {
  // mutation: sed -i 's/^    this.ideaDueAt = this.seconds + IDEA_EVERY_S;/    this.ideaDueAt = 0;/' src/game/present/minds/crowd-minds.ts; and in idea-asker.ts `next`, leave out the `answerIdea` of the filter
  it("when Needle answers every question at once for 40 minutes, with her best, her second and her last choice in turn, then it has 2 to 6 things to choose from, is asked no more than once in 20 s, nobody refuses its choice, and what she would not have done anyway goes to the city", async () => {
    const city = await thinkingCity();
    const { ideas, log } = city.minds;
    let took = 0;
    let sinceAsked = IDEA_EVERY;
    let shortest = Infinity;
    const words = new Set<string>();
    city.live(2400, () => {
      sinceAsked += FRAME;
      if (ideas.resident < 0) return;
      shortest = Math.min(shortest, sinceAsked);
      sinceAsked = 0;
      const about = ideas.resident;
      const { length } = city.lastTools();
      expect(length, "things to choose from").toBeGreaterThanOrEqual(2);
      expect(length, "things to choose from").toBeLessThanOrEqual(6);
      city.answerRanked([0, 1, 1, -1][ideas.asked % 4]!);
      words.add(log.asks[0]!.became);
      expect(city.minds.ideaNow(about)?.text, "the label over her head").toBe(`Needle's idea (${log.asks[0]!.became}): ${log.asks[0]!.pick}`);
      if (log.asks[0]!.became === "took it") took++;
    });
    expect(ideas.asked, "ideas asked for").toBeGreaterThan(4);
    expect(shortest, "the shortest time (s) between two asks").toBeGreaterThanOrEqual(IDEA_EVERY);
    expect([...words].sort().join(", "), "what became of them").toBe("agreed, took it");
    expect(took, "ideas taken").toBeGreaterThan(0);
    expect(city.raised(), "events in the city's log").toBe(took);
  });

  // mutation: in idea-asker.ts `settle`, `firstCall(text)` and its `.name` for `calledName(text)`
  it("when Needle's text breaks off at the brackets of the tool it names, as it does with every tool that takes nothing, then that is its idea; and it was given an order in the options' words, with nobody's name or age", async () => {
    const city = await thinkingCity();
    const tools = city.untilAsked();
    const { ideas, log } = city.minds;
    const ask = city.workers[0]!.sent.at(-1)!;
    city.workers[0]!.answer(`<think>\n'some quiet' -> tool.\n</think>\n<tool_call>[{"name":"${tools[0]!.name}","arguments":{"`);
    expect(log.asks[0]!.pick, "what it picked").not.toBeNull();
    expect(ideas.answers.reduce((sum, count) => sum + count, 0), "ideas she has answered").toBe(1);
    expect(ask.kind === "ask" && ask.query, "the question").toMatch(/^Get me [a-z ]+\. I'm [a-z ]+\.$/);
  });

  // mutation: sed -i 's/!== this.decision || next - world.tick < EVENT_LEAD_TICKS ||/=== -1 ||/' src/game/present/minds/idea-asker.ts
  it("when the answer comes after she has decided, then it is late, nobody hears of it, and nothing goes to the city", async () => {
    const city = await thinkingCity();
    const tools = city.untilAsked();
    const about = city.minds.ideas.resident;
    const decisions = intAt(city.crowd.state, about, RESIDENT_INT.decisionCount);
    city.live(60, () => {}, true);
    expect(intAt(city.crowd.state, about, RESIDENT_INT.decisionCount), "control: she has decided").toBeGreaterThan(decisions);
    city.answer(tools[0]!.name);
    expect(city.minds.log.asks[0]!.became).toBe("late");
    expect(city.raised(), "events in the city's log").toBe(0);
  });

  // mutation: sed -i 's/if (this.failure !== null || this.isAsking || this.queued.hour !== NO_HOUR ||/if (this.failure !== null ||/' src/game/present/minds/crowd-minds.ts
  it("when the look panel has asked about somebody just before an idea would be asked for, then none is until the panel has its answer", async () => {
    const twin = await thinkingCity();
    twin.untilAsked();
    const city = await thinkingCity();
    city.live(twin.seconds - FRAME - city.seconds);
    city.minds.lookAt(0);
    expect(city.workers[0]!.sent.length, "sent: the weights to load, the panel's question").toBe(2);
    city.live(14);
    expect(city.workers[0]!.sent.length, "sent while the panel waits").toBe(2);
    city.answer("ignore");
    city.untilAsked();
    expect(city.workers[0]!.sent.length, "sent once it has its answer").toBe(3);
  });
});

describe("given the city as it is played, and everybody's next decision looked at for 5 minutes", () => {
  // mutation: in idea-asker.ts `next`, leave out `crimeKindOf(option.purpose) === CRIME_KIND.none`
  it("when some would sooner or later commit a crime of their own accord, then Needle is offered none", () => {
    const crowd = newCrowd(buildOpenWorldMap(layOutLots()), 150, 2);
    const { poses, state } = crowd;
    const world = new MindsWorld();
    const isCrime = (option: WeighedOption): boolean => crimeKindOf(option.purpose) !== CRIME_KIND.none;
    /** The crimes among what `resident` would do at her next decision. */
    const crimesOf = (resident: number): number => {
      const weighed = weighNextDecision(state, resident);
      return weighed.filter((option) => isCrime(option) && answerIdea(state, resident, intAt(state, resident, RESIDENT_INT.nextDecisionTick), weighed[0]!, option) !== IDEA_ANSWER.refused).length;
    };
    let crimes = 0;
    let offered = 0;
    let asked = 0;
    for (let seconds = 20; seconds < 300; seconds += 10) {
      crowd.step(seconds, [], true);
      Object.assign(world, { state, poses, tick: tickAt(seconds), crowdSeconds: seconds });
      // A new asker each time asks about everybody again.
      const asker = new IdeaAsker(state.capacity);
      for (let resident = 0; resident < poses.count; resident++) {
        if (poses.shown[resident] === 0) continue;
        crimes += crimesOf(resident);
        Object.assign(world, { eyeX: poses.x[resident]!, eyeZ: poses.z[resident]! });
        if (asker.next(world) === null) continue;
        asked++;
        offered += asker["options"].filter(isCrime).length;
      }
    }
    expect(asked, "control: questions").toBeGreaterThan(50);
    expect(crimes, "control: crimes somebody would commit").toBeGreaterThan(0);
    expect(offered, "crimes Needle was offered").toBe(0);
  });
});

describe("given a city that is a guest's copy, or a host's with the Minds off", () => {
  // mutation: sed -i 's/if (this.on \&\& this.world.ideas !== null \&\& /if (/' src/game/present/minds/crowd-minds.ts
  it("when two minutes go by, then no worker is made, nothing is asked, and the city's log has no idea in it", () => {
    for (const city of [new ThinkingCity(false, true), new ThinkingCity(true, false)]) {
      city.live(120);
      expect(city.workers.length, "workers").toBe(0);
      expect(city.minds.ideas.asked, "ideas asked for").toBe(0);
      expect(city.raised(), "events").toBe(0);
    }
  });
});
