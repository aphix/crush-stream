import { afterEach, describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { PageWorker } from "../../engine/page-worker.test-util.ts";
import { tickAt } from "./civilian-clock.ts";
import { drawnAt } from "./civilian-aside.ts";
import { isDwelling, isFighter, isFreePerson } from "./society-reactions.ts";
import { isOutdoorPurpose } from "./society-venues.ts";
import { ALARM_SIGHT, DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, NEURO_INDOORS_FLOOR, NEURO_INDOORS_SLOPE, NEVER_TICK, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import type { CivilianCrowd } from "./civilian-crowd.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { historyLines } from "./civilian-mood.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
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
/** The walk-graph node nearest (x, z): where the host hears of a danger, beside a person who is out, so someone sees it. */
function nodeNear(x: number, z: number): number {
  const { nodeX, nodeZ } = map.graph;
  let best = 0;
  for (let node = 1; node < nodeX.length; node++) if (hypot2(nodeX[node]! - x, nodeZ[node]! - z) < hypot2(nodeX[best]! - x, nodeZ[best]! - z)) best = node;
  return best;
}

/** Somebody inside `place` (-1: any shop, bar or place to eat), staff or guest, who means to stay past the hour tick after the wreck; -1 for none. */
function insiderOf(state: CityState, tick: number, place = -1): number {
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (!isFreePerson(state, resident) || !isDwelling(state, resident, tick) || (place >= 0 ? placeOf(state, resident) !== place : !SHOP_KINDS.has(map.places[placeOf(state, resident)]!.kind))) continue;
    if (state.ints[base + RESIDENT_INT.nextDecisionTick]! > tickAt(secondsAt(AFTER_HOUR_FRAME))) return resident;
  }
  return -1;
}

/** Whether someone out at a door who sees a person run down at `tick` stays out: `alarmAt`'s third draw. */
function staysOut(state: CityState, resident: number, tick: number): boolean {
  const draw = residentDraws(state.seed, resident, STREAM.alarm, tick);
  draw();
  draw();
  return draw() >= NEURO_INDOORS_FLOOR + NEURO_INDOORS_SLOPE * traitOf(state, resident, TRAIT.neuroticism);
}

/** A person shown in sight of someone who stands out at a door until the ambulance is called and does not go in for what she sees, so the call has a caller: the one the host's knock runs down. -1 while there is none. */
function victimInSight(crowd: CivilianCrowd, tick: number): number {
  const { state, poses } = crowd;
  for (let out = 0; out < state.capacity; out++) {
    const base = out * RESIDENT_INT_STRIDE;
    if (!isFreePerson(state, out) || !isDwelling(state, out, tick) || state.ints[base + RESIDENT_INT.nextDecisionTick]! <= tick + AMBULANCE_AFTER_FRAMES * FRAME_SECONDS * DECISION_HZ + EVENT_LEAD_TICKS || !isOutdoorPurpose(state.ints[base + RESIDENT_INT.legPurpose]!) || !staysOut(state, out, tick + EVENT_LEAD_TICKS)) continue;
    const door = map.places[state.ints[base + RESIDENT_INT.place]!]!;
    for (let resident = 0; resident < poses.count; resident++) {
      if (resident !== out && poses.shown[resident] === 1 && isFreePerson(state, resident) && hypot2(poses.x[resident]! - door.doorX, poses.z[resident]! - door.doorZ) < ALARM_SIGHT - WALKS_ON_METRES) return resident;
    }
  }
  return -1;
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

/** The cities `cityWithAll` tries, from this seed on. */
const FIRST_SEED = 8;
const SEEDS_TRIED = 200;

/** Frames of a sixteenth of a crowd second (a power of two: the clock sums exactly), five minutes of them; the host's knock and wreck land at these. */
const FRAME_SECONDS = 1 / 16;
/** Its first frame falls a game day into the city, as old as one is when it opens: at second 0 everybody is at home. */
const START_SECONDS = TICKS_PER_GAME_DAY / DECISION_HZ;
const secondsAt = (frame: number): number => START_SECONDS + frame * FRAME_SECONDS;
const FRAMES = 300 * 16;
const PLAYER_FIGHT_FRAME = 60 * 16;
const JAYWALK_FRAME = 70 * 16;
const DANGER_FRAME = 90 * 16;
/** The knock falls at the first frame from this one on at which somebody is there to see it (`victimInSight`: when that is depends on everybody's day), the ambulance is called this many frames after it, and by then she has walked on by this many metres at most. */
const KNOCK_FROM_FRAME = 100 * 16;
const AMBULANCE_AFTER_FRAMES = 6 * 16;
const WALKS_ON_METRES = 10;
/** Two are at the taco spot together then: a fight is between two who are near each other. */
const FIGHT_FRAME = 140 * 16;
const BUST_FRAME = 150 * 16;
/** The wreck is heard before the hour tick at crowd second 60, with somebody inside (`insiderOf`). */
const WRECK_FRAME = 50 * 16;
const BEFORE_HOUR_FRAME = 58 * 16;
const AFTER_HOUR_FRAME = 62 * 16;
const SHOP_KINDS: ReadonlySet<number> = new Set([PLACE_KIND.food, PLACE_KIND.shop, PLACE_KIND.hangout]);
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

/** What the events are about, found in the first run as each is due (-1: not yet): the place that is wrecked, who is still inside it just before the hour tick and where she is bound after it, the node of the danger, who is run down and at which frame, and the fighters (the two of the fight, the one who turns on the player, the jaywalker). */
type Staged = { wrecked: number; insider: number; after: number; node: number; victim: number; knockFrame: number; fighters: number[] };

type Run = { label: string; crowd: CivilianCrowd; remote: CivilianRemote };

/** A crowd whose brain is the kind of `Worker` installed while it opens (none: the main thread's own). */
function openRun(label: string, seed: number, worker?: typeof CountingWorker | typeof LateWorker): Run {
  if (worker === undefined) Reflect.deleteProperty(globalThis, "Worker");
  else Object.assign(globalThis, { Worker: worker });
  const remote = CivilianRemote.open(noFailure);
  return { label, crowd: newCrowd(map, CROWD_RESIDENTS, seed, remote), remote };
}

/** The host's log as it was heard by `frame`: the wreck, a fight with the player, a jaywalk arrest, a danger at a node, the knock, an ambulance call for the one run down, a fight of two residents and the bust of one of them, each from its own frame on and in the order of those frames, as the host's log grows: `CivilianCrowd.hear` takes only what follows the last triple it has, so an event listed before one logged earlier would be inserted, never heard. */
function logAt(frame: number, { wrecked, node, victim, knockFrame, fighters }: Staged, skip = -1): Float64Array {
  const fightSeconds = secondsAt(FIGHT_FRAME);
  const playerFightSeconds = secondsAt(PLAYER_FIGHT_FRAME);
  const heard: readonly { from: number; triples: readonly number[] }[] = [
    { from: WRECK_FRAME, triples: [EVENT_KIND.wreck, wrecked, secondsAt(WRECK_FRAME)] },
    { from: PLAYER_FIGHT_FRAME, triples: [EVENT_KIND.fight, fighters[2]!, playerFightSeconds, EVENT_KIND.walker, EAST, playerFightSeconds] },
    { from: JAYWALK_FRAME, triples: [EVENT_KIND.jaywalk, fighters[3]!, secondsAt(JAYWALK_FRAME)] },
    { from: DANGER_FRAME, triples: [EVENT_KIND.danger, node, secondsAt(DANGER_FRAME)] },
    { from: knockFrame, triples: [EVENT_KIND.knock, victim, secondsAt(knockFrame)] },
    { from: knockFrame + AMBULANCE_AFTER_FRAMES, triples: [EVENT_KIND.ambulance, victim, secondsAt(knockFrame + AMBULANCE_AFTER_FRAMES)] },
    { from: FIGHT_FRAME, triples: [EVENT_KIND.fight, fighters[0]!, fightSeconds, EVENT_KIND.alongside, fighters[1]!, fightSeconds] },
    { from: BUST_FRAME, triples: [EVENT_KIND.bust, fighters[0]!, secondsAt(BUST_FRAME)] },
  ];
  // In the order they happened: a log only grows.
  return Float64Array.from(
    heard
      .filter((event) => frame >= event.from && event.triples[0] !== skip)
      .sort((a, b) => a.from - b.from)
      .flatMap((event) => event.triples),
  );
}

/** What a run shows and holds at this frame: its poses and its society's rows. */
function look(run: Run): string {
  return `${posesDigest(run.crowd.poses)}/${stateDigest(run.crowd.state)}`;
}

/** Looks up in the first run, before `frame` is stepped, whom that frame's event is about. */
function stage(staged: Staged, crowd: CivilianCrowd, frame: number, tick: number): void {
  const { state, poses } = crowd;
  if (frame === WRECK_FRAME) {
    const insider = insiderOf(state, tick);
    if (insider >= 0) staged.wrecked = placeOf(state, insider);
  }
  if (frame === BEFORE_HOUR_FRAME) staged.insider = insiderOf(state, tick, staged.wrecked);
  if (frame === PLAYER_FIGHT_FRAME) staged.fighters[2] = walkerIn(state, tick);
  if (frame === DANGER_FRAME) {
    const near = shownResident(crowd);
    staged.node = nodeNear(poses.x[near]!, poses.z[near]!);
  }
  if (frame >= KNOCK_FROM_FRAME && staged.victim < 0) {
    staged.victim = victimInSight(crowd, tick);
    if (staged.victim >= 0) staged.knockFrame = frame;
  }
  if (frame === FIGHT_FRAME) [staged.fighters[0], staged.fighters[1]] = pairIn(state, tick);
}

/** Whether somebody has looked up at a danger heard of at `tick` or since. */
function hasLookedUp(state: CityState, tick: number): boolean {
  for (let resident = 0; resident < state.capacity; resident++) {
    const at = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alarmTick]!;
    if (at >= tick && at !== NEVER_TICK) return true;
  }
  return false;
}

function newStaged(crowd: CivilianCrowd): Staged {
  return { wrecked: -1, insider: -1, after: -1, node: -1, victim: -1, knockFrame: Infinity, fighters: [-1, -1, -1, crowd.state.cast.length + JAYWALKER_OFFSET] };
}

/** The first city in which every event below meets somebody within the five minutes. Whom is looked up as they run (`stage`), and when that is depends on everybody's day, which moves with whatever changes people's lives. */
function cityWithAll(): number {
  for (let seed = FIRST_SEED; seed < FIRST_SEED + SEEDS_TRIED; seed++) {
    const { crowd } = openRun("scout", seed);
    const staged = newStaged(crowd);
    let looksUp = false;
    for (let frame = 1; frame <= FRAMES - AMBULANCE_AFTER_FRAMES; frame++) {
      // The calm often do not look up at a danger: then nothing comes of it.
      if (frame === KNOCK_FROM_FRAME) looksUp = hasLookedUp(crowd.state, tickAt(secondsAt(DANGER_FRAME)));
      stage(staged, crowd, frame, tickAt(secondsAt(frame)));
      if (frame > FIGHT_FRAME && staged.victim >= 0) break;
      crowd.hear(logAt(frame, staged));
      crowd.step(secondsAt(frame), [], false);
    }
    if (looksUp && [staged.wrecked, staged.insider, staged.node, staged.victim, ...staged.fighters].every((found) => found >= 0)) return seed;
  }
  throw new Error(`no city in ${SEEDS_TRIED} in which every event meets somebody`);
}

/** Every frame's step of all runs in lockstep, as a client's: the real worker's answers awaited by count before the tick that needs them, the late worker's said after the step. Returns the frames at which a run differed from the first. */
async function runAll(runs: readonly Run[], plain: Run, without: readonly { run: Run; skip: number; apart: number }[], staged: Staged): Promise<string[]> {
  const apart: string[] = [];
  let lastTick = -1;
  for (let frame = 1; frame <= FRAMES; frame++) {
    const seconds = secondsAt(frame);
    const tick = tickAt(seconds);
    stage(staged, runs[0]!.crowd, frame, tick);
    if (lastTick >= 0 && tick > lastTick) await CountingWorker.last.whenAnswered(tick + 1);
    for (const run of runs) {
      run.crowd.hear(logAt(frame, staged));
      run.crowd.step(seconds, [], false);
    }
    plain.crowd.step(seconds, [], false);
    for (const { run, skip } of without) {
      run.crowd.hear(logAt(frame, staged, skip));
      run.crowd.step(seconds, [], false);
    }
    LateWorker.last.say(tick);
    for (const w of without) if (w.apart < 0 && look(w.run) !== look(runs[0]!)) w.apart = frame;
    const lone = runs[0]!.crowd.state;
    if (frame === AFTER_HOUR_FRAME && staged.insider >= 0) staged.after = placeOf(lone, staged.insider);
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
    const seed = cityWithAll();
    const alone = openRun("alone", seed);
    const threaded = openRun("worker", seed, CountingWorker);
    const late = openRun("late worker", seed, LateWorker);
    const plain = openRun("no events", seed);
    const staged = newStaged(alone.crowd);
    const { fighters } = staged;
    const noDanger = { run: openRun("no danger", seed), skip: EVENT_KIND.danger, apart: -1 };
    const noAmbulance = { run: openRun("no ambulance", seed), skip: EVENT_KIND.ambulance, apart: -1 };
    const apart = await runAll([alone, threaded, late], plain, [noDanger, noAmbulance], staged);
    expect(noDanger.apart, "the frame at which the crowd that never heard the danger first differed from the one that did").toBeGreaterThanOrEqual(DANGER_FRAME);
    expect(staged.victim, "control: someone was run down with somebody out at a door to see it").toBeGreaterThanOrEqual(0);
    expect(noAmbulance.apart, "the frame at which the crowd that never heard the ambulance call first differed from the one that did").toBeGreaterThanOrEqual(staged.knockFrame + AMBULANCE_AFTER_FRAMES);
    expect(apart.slice(0, 5), "frames at which a run differed from the main thread's own").toEqual([]);
    expect(staged.wrecked, "control: a shop with somebody in it was wrecked").toBeGreaterThanOrEqual(0);
    expect(staged.insider, "control: somebody is still inside it just before the hour tick").toBeGreaterThanOrEqual(0);
    expect(staged.after, "where she is bound once the hour tick has passed: not the wrecked place").not.toBe(staged.wrecked);
    expect(alone.remote.usingWorker, "the lone run has no worker").toBe(false);
    expect(threaded.remote.usingWorker, "the worker run still uses it").toBe(true);
    expect(threaded.remote.traffic.heardMessages, "answers the worker sent").toBeGreaterThan(300);
    expect(threaded.remote.traffic.lateAnswers, "answers that came after their tick was taken: only those of the first frame, which lives through the day before").toBeLessThanOrEqual(tickAt(START_SECONDS) + 1);
    expect(late.remote.traffic.lateAnswers, "answers that came late").toBeGreaterThan(300);
    expect(alone.crowd.state.ints[staged.victim * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.hurt, "the knocked is hurt").toBe(FLAG.hurt);
    expect(alone.crowd.state.closedUntilTick[staged.wrecked]!, "the wrecked place is shut").toBeGreaterThan(tickAt(secondsAt(FRAMES)));
    expect(alone.crowd.state.ints[fighters[0]! * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.custody, "the busted fighter is in custody").toBe(FLAG.custody);
    expect(alone.crowd.state.ints[fighters[1]! * RESIDENT_INT_STRIDE + RESIDENT_INT.fightTick], "the other fighter's fight ended or was ended").toBe(NEVER_TICK);
    expect(alone.crowd.state.ints[fighters[2]! * RESIDENT_INT_STRIDE + RESIDENT_INT.fightBearing], "the way the one who turned on the player faced").toBe(EAST);
    expect(historyLines(alone.crowd.state, fighters[3]!), "the jaywalker's log").toContain("got a warning from the police for crossing against the light");
    expect(look(plain), "control: a crowd that heard nothing is another crowd").not.toBe(look(alone));
  }, 120_000);
});
