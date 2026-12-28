import { afterEach, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { PageWorker } from "../../engine/page-worker.test-util.ts";
import { tickAt } from "./civilian-clock.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { drawnAt } from "./civilian-aside.ts";
import { isDwelling, isFighter, isFreePerson } from "./society-reactions.ts";
import { isOutdoorPurpose } from "./society-venues.ts";
import { ALARM_SIGHT, DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { historyLines } from "./civilian-mood.ts";
import { buildFixtureMap, placeNamed } from "./civilian-graph.test-util.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { stateDigest } from "./civilian-run.test-util.ts";
import { walksToFight } from "./society.test-util.ts";
import { queueEvents } from "./civilian-events.ts";
import { computeTick } from "./civilian-tick.ts";
import type { FromCivilianWorker, TickAnswer, ToCivilianWorker } from "./civilian-wire.ts";
import { createCityState } from "./society.ts";
import type { CityState } from "./civilian-state.ts";
import { CROWD_RESIDENTS, newCrowd, posesDigest, shownResident } from "./civilian-crowd.test-util.ts";

const map = buildFixtureMap();
const bodega = placeNamed(map, PLACE_NAMES.bodega);
/** The walk-graph node nearest (x, z): where the host hears of a danger, beside a person who is out, so someone sees it. */
function nodeNear(x: number, z: number): number {
  const { nodeX, nodeZ } = map.graph;
  let best = 0;
  for (let node = 1; node < nodeX.length; node++) if (hypot2(nodeX[node]! - x, nodeZ[node]! - z) < hypot2(nodeX[best]! - x, nodeZ[best]! - z)) best = node;
  return best;
}

/** The shown person nearest the door of someone standing out at it until the ambulance is called (within half the street's sight, so the call has a caller), else the first shown: the one the host's knock runs down. */
function victimInSight(crowd: CivilianCrowd, tick: number): number {
  const { state, poses } = crowd;
  for (let out = 0; out < state.capacity; out++) {
    const base = out * RESIDENT_INT_STRIDE;
    if (!isFreePerson(state, out) || !isDwelling(state, out, tick) || state.ints[base + RESIDENT_INT.nextDecisionTick]! <= tickAt(secondsAt(AMBULANCE_FRAME)) || !isOutdoorPurpose(state.ints[base + RESIDENT_INT.legPurpose]!)) continue;
    const door = map.places[state.ints[base + RESIDENT_INT.place]!]!;
    for (let resident = 0; resident < poses.count; resident++) {
      if (resident !== out && poses.shown[resident] === 1 && isFreePerson(state, resident) && hypot2(poses.x[resident]! - door.doorX, poses.z[resident]! - door.doorZ) < ALARM_SIGHT / 2) return resident;
    }
  }
  return shownResident(crowd);
}

/** The first who walks the street and comes to blows: the one who turns on the player. */
function walkerIn(state: CityState, tick: number): number {
  for (let resident = state.cast.length; resident < state.capacity; resident++) if (walksToFight(state, resident, tick)) return resident;
  return -1;
}

const spot = { x: 0, z: 0 };

/** Two of one place who come to blows and stay there, not drawn in its room, past the start of a fight. */
function pairIn(state: CityState, tick: number): [number, number] {
  const stays = (resident: number): boolean => isFighter(state, resident, tick) && isDwelling(state, resident, tick) && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick]! > tick + EVENT_LEAD_TICKS && !drawnAt(state, resident, tick / DECISION_HZ, spot);
  for (let first = state.cast.length; first < state.capacity; first++) {
    if (!stays(first)) continue;
    for (let second = first + 1; second < state.capacity; second++) if (stays(second) && placeOf(state, second) === placeOf(state, first)) return [first, second];
  }
  return [-1, -1];
}

function placeOf(state: CityState, resident: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!;
}

/** The first city in which every event below meets somebody: one inside the bodega at the wreck, two who come to blows, and one who stands out within sight of the one run down when the ambulance is called. */
const SEED = 157;

/** Frames of a sixteenth of a crowd second (a power of two: the clock sums exactly), five minutes of them; the host's knock and wreck land at these. */
const FRAME_SECONDS = 1 / 16;
/** Its first frame falls a game day into the city, as old as one is when it opens: at second 0 everybody is at home. */
const START_SECONDS = TICKS_PER_GAME_DAY / DECISION_HZ;
const secondsAt = (frame: number): number => START_SECONDS + frame * FRAME_SECONDS;
const FRAMES = 300 * 16;
const PLAYER_FIGHT_FRAME = 60 * 16;
const JAYWALK_FRAME = 70 * 16;
const DANGER_FRAME = 90 * 16;
const AMBULANCE_FRAME = 106 * 16;
const KNOCK_FRAME = 100 * 16;
/** Two are at the taco spot together then: a fight is between two who are near each other. */
const FIGHT_FRAME = 140 * 16;
const BUST_FRAME = 150 * 16;
/** The wreck is heard a minute before the hour tick at crowd second 60 (tick 120), when a named customer, still settled in the bodega until tick 224, is inside it. */
const WRECK_FRAME = 50 * 16;
const BEFORE_HOUR_FRAME = 58 * 16;
const AFTER_HOUR_FRAME = 62 * 16;
/** The jaywalker the police take in; `EAST`: the way the one who turns on the player was shoved from, a quarter turn in the wire's steps. */
const JAYWALKER_OFFSET = 23;
const EAST = WALKER_BEARING_STEPS / 4;

function noFailure(err: Error): never {
  throw err;
}

/** A worker thread (the page's `Worker` in node) that lets a test wait for its answers by count, not by time. */
class CountingWorker extends PageWorker {
  static last: CountingWorker;
  private answers = 0;
  private waiting: { count: number; resolve: () => void } | null = null;

  constructor(url: string | URL) {
    super(url);
    CountingWorker.last = this;
    this.addEventListener("message", () => {
      this.answers++;
      if (this.waiting !== null && this.answers >= this.waiting.count) this.waiting.resolve();
    });
  }

  whenAnswered(count: number): Promise<void> {
    if (this.answers >= count) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.waiting = { count, resolve };
    });
  }
}

/** A worker that computes each plan at once as the real one does but says nothing until told, and then only of ticks the main thread has taken already: every answer of it is late. */
class LateWorker {
  static last: LateWorker;
  onmessage: ((event: { data: FromCivilianWorker }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  private brain: CityState | null = null;
  private readonly unsent: TickAnswer[] = [];

  constructor() {
    LateWorker.last = this;
  }

  postMessage(message: ToCivilianWorker): void {
    if (message.kind === "init") {
      this.brain = createCityState(message.seed, message.map, message.playableResidents);
      return;
    }
    queueEvents(this.brain!, message.tick, message.events);
    while (this.brain!.nextTick <= message.tick) this.unsent.push(computeTick(this.brain!, this.brain!.nextTick));
  }

  terminate(): void {}

  say(throughTick: number): void {
    while (this.unsent.length > 0 && this.unsent[0]!.tick <= throughTick) this.onmessage!({ data: { kind: "answer", answer: this.unsent.shift()! } });
  }
}

type Run = { label: string; crowd: CivilianCrowd; remote: CivilianRemote };

/** A crowd whose brain is the kind of `Worker` installed while it opens (none: the main thread's own). */
function openRun(label: string, worker?: typeof CountingWorker | typeof LateWorker): Run {
  if (worker === undefined) Reflect.deleteProperty(globalThis, "Worker");
  else Object.assign(globalThis, { Worker: worker });
  const remote = CivilianRemote.open(noFailure);
  return { label, crowd: newCrowd(map, CROWD_RESIDENTS, SEED, remote), remote };
}

/** The host's log as it was heard by `frame`: the wreck, a fight with the player, a jaywalk arrest, a danger at a node, the knock, an ambulance call for the one run down, a fight of two residents and the bust of one of them, each from its own frame on and in the order of those frames, as the host's log grows: `CivilianCrowd.hear` takes only what follows the last triple it has, so an event listed before one logged earlier would be inserted, never heard. */
function logAt(frame: number, knocked: number, fighters: readonly number[], dangerNode: number, skip = -1): Float64Array {
  const fightSeconds = secondsAt(FIGHT_FRAME);
  const playerFightSeconds = secondsAt(PLAYER_FIGHT_FRAME);
  const heard: readonly { from: number; triples: readonly number[] }[] = [
    { from: WRECK_FRAME, triples: [EVENT_KIND.wreck, bodega, secondsAt(WRECK_FRAME)] },
    { from: PLAYER_FIGHT_FRAME, triples: [EVENT_KIND.fight, fighters[2]!, playerFightSeconds, EVENT_KIND.walker, EAST, playerFightSeconds] },
    { from: JAYWALK_FRAME, triples: [EVENT_KIND.jaywalk, fighters[3]!, secondsAt(JAYWALK_FRAME)] },
    { from: DANGER_FRAME, triples: [EVENT_KIND.danger, dangerNode, secondsAt(DANGER_FRAME)] },
    { from: KNOCK_FRAME, triples: [EVENT_KIND.knock, knocked, secondsAt(KNOCK_FRAME)] },
    { from: AMBULANCE_FRAME, triples: [EVENT_KIND.ambulance, knocked, secondsAt(AMBULANCE_FRAME)] },
    { from: FIGHT_FRAME, triples: [EVENT_KIND.fight, fighters[0]!, fightSeconds, EVENT_KIND.alongside, fighters[1]!, fightSeconds] },
    { from: BUST_FRAME, triples: [EVENT_KIND.bust, fighters[0]!, secondsAt(BUST_FRAME)] },
  ];
  return Float64Array.from(heard.filter((event) => frame >= event.from && event.triples[0] !== skip).flatMap((event) => event.triples));
}

/** What a run shows and holds at this frame: its poses and its society's rows. */
function look(run: Run): string {
  return `${posesDigest(run.crowd.poses)}/${stateDigest(run.crowd.state)}`;
}

/** Every frame's step of all runs in lockstep, as a client's: the real worker's answers awaited by count before the tick that needs them, the late worker's said after the step. Returns the frames at which a run differed from the first. */
async function runAll(runs: readonly Run[], plain: Run, without: readonly { run: Run; skip: number; apart: number }[], knocked: { resident: number; node: number }, fighters: number[], inBodega: { resident: number; before: number; after: number }): Promise<string[]> {
  const apart: string[] = [];
  let lastTick = -1;
  for (let frame = 1; frame <= FRAMES; frame++) {
    const seconds = secondsAt(frame);
    const tick = tickAt(seconds);
    if (frame === DANGER_FRAME) {
      const crowd = runs[0]!.crowd;
      const near = shownResident(crowd);
      knocked.node = nodeNear(crowd.poses.x[near]!, crowd.poses.z[near]!);
    }
    if (frame === KNOCK_FRAME) knocked.resident = victimInSight(runs[0]!.crowd, tick);
    if (frame === PLAYER_FIGHT_FRAME) fighters[2] = walkerIn(runs[0]!.crowd.state, tick);
    if (frame === FIGHT_FRAME) [fighters[0], fighters[1]] = pairIn(runs[0]!.crowd.state, tick);
    if (lastTick >= 0 && tick > lastTick) await CountingWorker.last.whenAnswered(tick + 1);
    for (const run of runs) {
      run.crowd.hear(logAt(frame, knocked.resident, fighters, knocked.node));
      run.crowd.step(seconds, [], false);
    }
    plain.crowd.step(seconds, [], false);
    for (const { run, skip } of without) {
      run.crowd.hear(logAt(frame, knocked.resident, fighters, knocked.node, skip));
      run.crowd.step(seconds, [], false);
    }
    LateWorker.last.say(tick);
    for (const w of without) if (w.apart < 0 && look(w.run) !== look(runs[0]!)) w.apart = frame;
    const lone = runs[0]!.crowd.state;
    if (frame === BEFORE_HOUR_FRAME) {
      for (let resident = 0; resident < lone.capacity; resident++) if (lone.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place] === bodega && inBodega.resident < 0 && isDwelling(lone, resident, tick) && isFreePerson(lone, resident)) inBodega.resident = resident;
      inBodega.before = inBodega.resident < 0 ? -1 : lone.ints[inBodega.resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!;
    }
    if (frame === AFTER_HOUR_FRAME && inBodega.resident >= 0) inBodega.after = lone.ints[inBodega.resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!;
    lastTick = tick;
    for (const run of runs.slice(1)) if (look(run) !== look(runs[0]!)) apart.push(`${run.label} at frame ${frame}`);
  }
  return apart;
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "Worker");
});

describe("given the same crowd stepped five minutes with the real worker, with none, and with a worker whose answers come late, a player's fight, a jaywalk arrest, a danger, a knock, an ambulance call, a fight, a bust and a wreck heard at fixed frames", () => {
  it("when every frame's poses and society rows are compared, then the three are bit for bit the same, and the events changed the crowd", async () => {
    const alone = openRun("alone");
    const threaded = openRun("worker", CountingWorker);
    const late = openRun("late worker", LateWorker);
    const plain = openRun("no events");
    const knocked = { resident: -1, node: -1 };
    const fighters = [-1, -1, -1, alone.crowd.state.cast.length + JAYWALKER_OFFSET];
    const inBodega = { resident: -1, before: -1, after: -1 };
    const noDanger = { run: openRun("no danger"), skip: EVENT_KIND.danger, apart: -1 };
    const noAmbulance = { run: openRun("no ambulance"), skip: EVENT_KIND.ambulance, apart: -1 };
    const apart = await runAll([alone, threaded, late], plain, [noDanger, noAmbulance], knocked, fighters, inBodega);
    expect(noDanger.apart, "the frame at which the crowd that never heard the danger first differed from the one that did").toBeGreaterThanOrEqual(DANGER_FRAME);
    expect(noAmbulance.apart, "the frame at which the crowd that never heard the ambulance call first differed from the one that did").toBeGreaterThanOrEqual(AMBULANCE_FRAME);
    expect(apart.slice(0, 5), "frames at which a run differed from the main thread's own").toEqual([]);
    expect(inBodega.resident, "control: a resident is inside the bodega a few ticks before the wreck's hour tick").toBeGreaterThanOrEqual(0);
    expect(inBodega.before, "where she is before the hour tick").toBe(bodega);
    expect(inBodega.after, "where she is bound once the hour tick has passed: not the wrecked bodega").not.toBe(bodega);
    expect(alone.remote.usingWorker, "the lone run has no worker").toBe(false);
    expect(threaded.remote.usingWorker, "the worker run still uses it").toBe(true);
    expect(threaded.remote.traffic.heardMessages, "answers the worker sent").toBeGreaterThan(300);
    expect(threaded.remote.traffic.lateAnswers, "answers that came after their tick was taken: only those of the first frame, which lives through the day before").toBeLessThanOrEqual(tickAt(START_SECONDS) + 1);
    expect(late.remote.traffic.lateAnswers, "answers that came late").toBeGreaterThan(300);
    expect(alone.crowd.state.ints[knocked.resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.hurt, "the knocked is hurt").toBe(FLAG.hurt);
    expect(alone.crowd.state.closedUntilTick[bodega]!, "the bodega is shut").toBeGreaterThan(tickAt(secondsAt(FRAMES)));
    expect(alone.crowd.state.ints[fighters[0]! * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.custody, "the busted fighter is in custody").toBe(FLAG.custody);
    expect(alone.crowd.state.ints[fighters[1]! * RESIDENT_INT_STRIDE + RESIDENT_INT.fightTick], "the other fighter's fight ended or was ended").toBe(NEVER_TICK);
    expect(alone.crowd.state.ints[fighters[2]! * RESIDENT_INT_STRIDE + RESIDENT_INT.fightBearing], "the way the one who turned on the player faced").toBe(EAST);
    expect(historyLines(alone.crowd.state, fighters[3]!), "the jaywalker's log").toContain("was arrested for crossing against the light");
    expect(look(plain), "control: a crowd that heard nothing is another crowd").not.toBe(look(alone));
  }, 120_000);
});
