import { afterEach, describe, expect, it } from "vitest";
import { PageWorker } from "../../engine/page-worker.test-util.ts";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { cityOf } from "./busy-city.test-util.ts";
import { cityDifference } from "./city-compare.test-util.ts";
import { packCity } from "./city-snapshot.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, NEVER_TICK, PLAN_LEAD_TICKS, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { buildFixtureMap, placeNamed } from "./civilian-graph.test-util.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { answerDigest, stateDigest, tickOfHour } from "./civilian-run.test-util.ts";
import { queueEvents } from "./civilian-events.ts";
import { markDirty } from "./civilian-state.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer, type FromCivilianWorker, type TickAnswer, type ToCivilianWorker } from "./civilian-wire.ts";
import { createCityState } from "./society.ts";

const map = buildFixtureMap();
const SEED = 17;
const RESIDENTS = 60;
const TICKS = 3200;
/** What the host tells the brain: a knock on one resident, a wreck at the bodega and one at the pizza place, by crowd second. */
const HOST_EVENTS = new Map<number, number[]>([
  [1500, [EVENT_KIND.knock, 21, 750]],
  [1300, [EVENT_KIND.wreck, placeNamed(map, PLACE_NAMES.bodega), 650]],
  [2200, [EVENT_KIND.wreck, placeNamed(map, "Moore Street Pizza"), 1100]],
]);

function eventsAt(tick: number): number[] {
  return HOST_EVENTS.get(tick) ?? [];
}

function noFailure(err: Error): never {
  throw err;
}

/** A worker thread (the page's `Worker` in node) that remembers what was posted to it and lets a test wait for its answers by event, not by time. */
class SpyWorker extends PageWorker {
  static last: SpyWorker;
  readonly posted: ToCivilianWorker[] = [];
  private answers = 0;
  private waiting: { count: number; resolve: () => void; reject: (err: Error) => void } | null = null;

  constructor(url: string | URL) {
    super(url);
    SpyWorker.last = this;
    this.addEventListener("message", () => {
      this.answers++;
      if (this.waiting !== null && this.answers >= this.waiting.count) this.waiting.resolve();
    });
    this.addEventListener("error", (event) => this.waiting?.reject(new Error(event.message ?? "worker thread failed")));
  }

  override postMessage(message: ToCivilianWorker, transfer?: ArrayBuffer[] | { transfer?: ArrayBuffer[] }): void {
    this.posted.push(message);
    super.postMessage(message, transfer);
  }

  /** Resolves when the worker has sent `count` messages. */
  whenAnswered(count: number): Promise<void> {
    if (this.answers >= count) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.waiting = { count, resolve, reject };
    });
  }
}

/** A Worker that records what is posted to it and says only what the test has it say. */
class ScriptedWorker {
  static last: ScriptedWorker;
  readonly posted: { message: ToCivilianWorker; transfer: ArrayBuffer[] }[] = [];
  onmessage: ((event: { data: FromCivilianWorker }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;

  constructor() {
    ScriptedWorker.last = this;
  }

  postMessage(message: ToCivilianWorker, transfer: ArrayBuffer[] = []): void {
    this.posted.push({ message, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  say(message: FromCivilianWorker): void {
    this.onmessage!({ data: message });
  }
}

function usePageWorker(kind: typeof SpyWorker | typeof ScriptedWorker): void {
  Object.assign(globalThis, { Worker: kind });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "Worker");
});

describe("given the brain in a worker thread and the same brain computing in the main thread alone, both told the same events", () => {
  it("when a game day and more of ticks is taken from each, then every tick's answer and the final state are the same", async () => {
    const alone = CivilianRemote.open(noFailure);
    alone.init(SEED, buildFixtureMap(), RESIDENTS);
    usePageWorker(SpyWorker);
    const threaded = CivilianRemote.open(noFailure);
    threaded.init(SEED, buildFixtureMap(), RESIDENTS);
    for (let tick = 0; tick <= TICKS; tick++) {
      alone.post(tick, eventsAt(tick));
      threaded.post(tick, eventsAt(tick));
    }
    await SpyWorker.last.whenAnswered(TICKS + 1);
    const answerRows: number[] = [];
    for (let tick = 0; tick <= TICKS; tick++) {
      const computed = alone.take(tick);
      const heard = threaded.take(tick);
      expect(answerDigest(heard), `answer of tick ${tick} from the worker against the main thread's own`).toBe(answerDigest(computed));
      answerRows.push(heard.residents.length);
    }
    expect(alone.usingWorker, "the lone brain has no worker").toBe(false);
    expect(threaded.usingWorker, "the other still uses its worker").toBe(true);
    expect(threaded.traffic.heardMessages, "answers the worker sent").toBe(TICKS + 1);
    expect(threaded.traffic.lateAnswers, "answers that came after the main thread had the tick").toBe(0);
    expect(stateDigest(threaded.state), "final state with the worker against without").toBe(stateDigest(alone.state));
    expect(Math.max(...answerRows), "most rows one tick changed").toBeGreaterThan(0);
    expect(answerRows.reduce((sum, rows) => sum + rows, 0), "rows changed over the run").toBeGreaterThan(100);
  });

  it("when the map and events are posted to a worker, then copies of the map's arrays and the events go by transfer, and the main thread's own arrays do not", () => {
    usePageWorker(ScriptedWorker);
    const remote = CivilianRemote.open(noFailure);
    remote.init(SEED, map, RESIDENTS);
    remote.post(0, [EVENT_KIND.wreck, placeNamed(map, PLACE_NAMES.bodega), 0]);
    const [init, plan] = ScriptedWorker.last.posted;
    const mainBuffers = [map.graph.nodeX.buffer, map.graph.nodeZ.buffer, map.graph.edgeStart.buffer, map.graph.edgeTo.buffer, map.graph.edgeLength.buffer, map.graph.edgeCrossing.buffer, map.portals.buffer];
    expect(init!.transfer.length, "buffers handed over with the map").toBe(mainBuffers.length);
    for (const buffer of init!.transfer) expect(mainBuffers.includes(buffer), "a handed-over map buffer is the main thread's own").toBe(false);
    expect(plan!.message.kind === "plan" && plan!.transfer.some((buffer) => buffer === (plan!.message.kind === "plan" ? plan!.message.events.buffer : null)), "the events are handed over").toBe(true);
    expect(remote.traffic.postedMessages, "messages posted").toBe(2);
    expect(remote.traffic.postedBytes, "bytes handed over").toBeGreaterThan(map.graph.nodeX.byteLength);
  });

  it("when events are posted to a worker thread, then the posted array has been handed over and holds no bytes here", async () => {
    usePageWorker(SpyWorker);
    const remote = CivilianRemote.open(noFailure);
    remote.init(SEED, buildFixtureMap(), RESIDENTS);
    remote.post(0, [EVENT_KIND.wreck, placeNamed(map, PLACE_NAMES.bodega), 0]);
    await SpyWorker.last.whenAnswered(1);
    const plan = SpyWorker.last.posted[1]!;
    expect(plan.kind, "second message").toBe("plan");
    expect(plan.kind === "plan" ? plan.events.buffer.byteLength : -1, "bytes left in the posted events").toBe(0);
  });
});

describe("given a guest's brain in a worker thread that starts from the city a host packed at tick 1306, with a wreck of tick 1300 in it that has yet to come true", () => {
  // mutation: sed -i 's/signals, city: copy }, copy === null/signals, city: null }, copy === null/' src/game/ai/civilians/civilian-remote.ts
  it("when the next 400 ticks are taken, then every answer comes from the worker and is the one the host's brain has", async () => {
    const from = 1306;
    const ticks = 400;
    const host = CivilianRemote.open(noFailure);
    host.init(SEED, buildFixtureMap(), RESIDENTS);
    for (let tick = 0; tick < from; tick++) {
      host.post(tick, eventsAt(tick));
      host.take(tick);
    }
    expect(host.state.events.length, "control: an event waits").toBeGreaterThan(0);
    usePageWorker(SpyWorker);
    const guest = CivilianRemote.open(noFailure);
    expect(guest.init(SEED, buildFixtureMap(), RESIDENTS, false, packCity(host.state, new Float64Array(0))), "the log that came with it").not.toBe(null);
    for (let tick = from; tick < from + ticks; tick++) {
      host.post(tick, eventsAt(tick));
      guest.post(tick, eventsAt(tick));
    }
    await SpyWorker.last.whenAnswered(ticks);
    for (let tick = from; tick < from + ticks; tick++) expect(answerDigest(guest.take(tick)), `answer of tick ${tick}`).toBe(answerDigest(host.take(tick)));
    expect(guest.usingWorker, "the worker is still at it").toBe(true);
    expect(guest.traffic.lateAnswers, "answers the main thread did not wait for").toBe(0);
    expect(cityDifference(host.state, guest.state), "the two cities after it").toBe(null);
  });
});

describe("given a brain and its mirror on the main thread in a town with rooms, with a row nobody lives in", () => {
  // mutation: sed -i 's/if (seat !== NO_SEAT \&\& state.ints\[intBase + RESIDENT_INT.alive\] === 1)/if (seat !== NO_SEAT)/' src/game/ai/civilians/civilian-wire.ts
  it("when an answer carries that row, then the mirror gives it no seat, as the brain does", () => {
    const brain = cityOf(RESIDENTS, SEED).state;
    const mirror = cityOf(RESIDENTS, SEED).state;
    expect(mirror.seatOwner.length, "control: seats in the town").toBeGreaterThan(0);
    const empty = brain.capacity - 1;
    expect(brain.ints[empty * RESIDENT_INT_STRIDE + RESIDENT_INT.alive], "control: nobody lives in it").toBe(0);
    markDirty(brain, empty);
    const answer = computeTick(brain, 0);
    expect(answer.residents.includes(empty), "control: the answer carries it").toBe(true);
    applyAnswer(mirror, answer);
    expect(firstMismatch(mirror.seatOwner, brain.seatOwner), "who holds which seat").toBeUndefined();
  });
});

/** The answers a worker would send for ticks 0..`last`, computed on a state of its own. */
function workersAnswers(last: number): TickAnswer[] {
  const state = createCityState(SEED, map, RESIDENTS);
  const answers: TickAnswer[] = [];
  for (let tick = 0; tick <= last; tick++) {
    queueEvents(state, tick, eventsAt(tick));
    answers.push(computeTick(state, tick));
  }
  return answers;
}

describe("given the same city on two machines, one stepping each game day's first tick and one taking that step's answer", () => {
  it("when everyone is knocked down an hour before each of thirty days, then both keep the same people off the street for the same ticks, and someone born or moved into a dead one's place is on it at once", () => {
    const stepped = createCityState(SEED, map, RESIDENTS);
    const answered = createCityState(SEED, map, RESIDENTS);
    let cameIn = 0;
    for (let day = 1; day <= 30; day++) {
      const tick = tickOfHour(stepped, day, 0);
      const struck = (tick - TICKS_PER_GAME_HOUR) / DECISION_HZ;
      const knocks = Array.from({ length: stepped.capacity }, (_, resident) => [EVENT_KIND.knock, resident, struck]).flat();
      for (const state of [stepped, answered]) {
        state.nextTick = tick;
        queueEvents(state, tick, knocks);
      }
      const before = stepped.ints.slice();
      applyAnswer(answered, computeTick(stepped, tick));
      for (let resident = 0; resident < stepped.capacity; resident++) if (before[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 1 && stepped.hiddenUntilTick[resident] === NEVER_TICK) cameIn++;
      expect(firstMismatch(answered.hiddenFromTick, stepped.hiddenFromTick), `day ${day}: the tick each is off the street from`).toBeUndefined();
      expect(firstMismatch(answered.hiddenUntilTick, stepped.hiddenUntilTick), `day ${day}: the tick each is back`).toBeUndefined();
    }
    expect(cameIn, "control: people who came into a place whose last one was just knocked down").toBeGreaterThan(0);
    expect(stateDigest(answered), "control: the rows of both cities").toBe(stateDigest(stepped));
  });
});

describe("given the main thread asks for a tick before the worker has answered it", () => {
  it("when the worker's answers come afterwards, then the tick was computed by the main thread to the same bytes, and the late answers are dropped", () => {
    usePageWorker(ScriptedWorker);
    const remote = CivilianRemote.open(noFailure);
    remote.init(SEED, map, RESIDENTS);
    for (let tick = 0; tick <= 8; tick++) remote.post(tick, eventsAt(tick));
    const taken = remote.take(5);
    const theirs = workersAnswers(8);
    for (let tick = 0; tick <= 5; tick++) ScriptedWorker.last.say({ kind: "answer", answer: theirs[tick]! });
    expect(remote.traffic.lateAnswers, "late answers dropped").toBe(6);
    expect(answerDigest(taken), "tick 5 computed here against the worker's own").toBe(answerDigest(theirs[5]!));
    ScriptedWorker.last.say({ kind: "answer", answer: theirs[6]! });
    expect(answerDigest(remote.take(6)), "tick 6 as the worker's answer was").toBe(answerDigest(theirs[6]!));
    expect(answerDigest(remote.take(8)), "tick 8, with tick 7 computed here on the way").toBe(answerDigest(theirs[8]!));
    expect(remote.traffic.lateAnswers, "late answers after those").toBe(6);
  });
});

describe("given the crowd's frame loop advancing the brain a tick at a time", () => {
  it("when ticks are advanced, then plans go to the worker two seconds (four ticks) ahead, the events with the first of them, and each answer is the one computed alone", () => {
    usePageWorker(ScriptedWorker);
    const remote = CivilianRemote.open(noFailure);
    remote.init(SEED, map, RESIDENTS);
    const reference = workersAnswers(3);
    const wreck = [EVENT_KIND.wreck, placeNamed(map, PLACE_NAMES.bodega), 0];
    expect(answerDigest(remote.advance(0, wreck)), "answer of tick 0").toBe(answerDigest(reference[0]!));
    for (let tick = 1; tick <= 3; tick++) expect(answerDigest(remote.advance(tick, [])), `answer of tick ${tick}`).toBe(answerDigest(reference[tick]!));
    const plans = ScriptedWorker.last.posted.flatMap((entry) => (entry.message.kind === "plan" ? [entry.message] : []));
    expect(firstMismatch(plans.map((plan) => plan.tick), [0, 1, 2, 3, 4, 5, 6, 7]), "ticks planned, in order, four ahead of the last advanced").toBeUndefined();
    expect(plans[0]!.events.length, "numbers in the first plan's events").toBe(3);
    expect(plans[1]!.events.length, "numbers in the second plan's events").toBe(0);
  });
});

describe("given a crowd that tells its brain of ten people run down within a tick, each on its own", () => {
  // mutation: sed -i 's/^    this.sendPlan(this.postedThrough, events);/    this.sendPlan(this.postedThrough + 1, events);/' src/game/ai/civilians/civilian-remote.ts
  it("when they are told, then every one of them is due at the tick six seconds on, and no plan is asked for ahead of its time", () => {
    usePageWorker(ScriptedWorker);
    const remote = CivilianRemote.open(noFailure);
    remote.init(SEED, map, RESIDENTS);
    const struck = 3;
    for (let tick = 0; tick <= struck; tick++) remote.advance(tick, []);
    for (let person = 0; person < 10; person++) remote.tell([EVENT_KIND.knock, remote.state.cast.length + person, struck / DECISION_HZ]);
    expect(remote.state.events.map((event) => event.reactionTick).join(), "ticks they are due").toBe(Array.from({ length: 10 }, () => struck + EVENT_LEAD_TICKS).join());
    const plans = ScriptedWorker.last.posted.flatMap((entry) => (entry.message.kind === "plan" ? [entry.message] : []));
    expect(Math.max(...plans.map((plan) => plan.tick)), "the last tick asked for").toBe(struck + PLAN_LEAD_TICKS);
  });
});

describe("given the worker dies after its first answers", () => {
  it("when ticks are taken after that, then the main thread carries on alone to the same state, and nothing more is posted", () => {
    usePageWorker(ScriptedWorker);
    let failures = 0;
    const remote = CivilianRemote.open(() => failures++);
    remote.init(SEED, map, RESIDENTS);
    remote.post(0, []);
    ScriptedWorker.last.onerror!({ message: "worker error" });
    const postedBefore = ScriptedWorker.last.posted.length;
    for (let tick = 1; tick <= 30; tick++) remote.post(tick, eventsAt(tick));
    const answers = workersAnswers(30);
    for (let tick = 0; tick <= 30; tick++) expect(answerDigest(remote.take(tick)), `tick ${tick} computed alone`).toBe(answerDigest(answers[tick]!));
    expect(failures, "failures reported").toBe(1);
    expect(remote.usingWorker, "worker still in use").toBe(false);
    expect(ScriptedWorker.last.terminated, "worker terminated").toBe(true);
    expect(ScriptedWorker.last.posted.length, "messages posted after the failure").toBe(postedBefore);
  });
});

describe("given the worker's module loaded against a scripted scope", () => {
  type Sent = { message: FromCivilianWorker; transfer: ArrayBuffer[] };
  const sent: Sent[] = [];
  const scope: { postMessage: (message: FromCivilianWorker, options: { transfer: ArrayBuffer[] }) => void; onmessage: ((event: { data: ToCivilianWorker }) => void) | null } = {
    postMessage: (message, options) => void sent.push({ message, transfer: options.transfer }),
    onmessage: null,
  };
  Object.assign(globalThis, { self: scope });

  async function hear(message: ToCivilianWorker): Promise<void> {
    await import("./civilian-worker.ts");
    scope.onmessage!({ data: message });
  }

  it("when a plan comes before the city was told, then it says so and answers nothing", async () => {
    await hear({ kind: "plan", tick: 0, events: new Float64Array(0) });
    expect(sent.length, "messages sent").toBe(1);
    const reply = sent[0]!.message;
    expect(reply.kind, "kind of the one message").toBe("failed");
    expect(reply.kind === "failed" ? reply.message : "", "what it said").toContain("plan before init");
    sent.length = 0;
  });

  it("when it is told the city and the tick to reach, then it answers each tick in order, handing over every buffer of each answer", async () => {
    await hear({ kind: "init", seed: SEED, playableResidents: RESIDENTS, map, signals: false, city: null });
    await hear({ kind: "plan", tick: 4, events: Float64Array.of(EVENT_KIND.wreck, placeNamed(map, PLACE_NAMES.bodega), 1) });
    const ticks: number[] = [];
    for (const entry of sent) {
      if (entry.message.kind !== "answer") continue;
      const { answer } = entry.message;
      ticks.push(answer.tick);
      const held = Object.entries(answer).filter(([, value]) => ArrayBuffer.isView(value));
      expect(held.length, "control: arrays in an answer").toBeGreaterThan(1);
      for (const [name, value] of held) expect(ArrayBuffer.isView(value) && entry.transfer.some((buffer) => buffer === value.buffer), `${name} handed over with tick ${answer.tick}`).toBe(true);
      expect(entry.transfer.length, `buffers handed over with tick ${answer.tick}, each once`).toBe(held.length);
    }
    expect(firstMismatch(ticks, [0, 1, 2, 3, 4]), "ticks answered").toBeUndefined();
  });
});
