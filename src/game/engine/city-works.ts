import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "../ai/civilians/civilian-activity.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { ALARM_SIGHT, DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, EVENT_TRIPLE, FLAG, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentPick } from "../ai/civilians/civilian-draws.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { CrowdWalkers } from "../ai/civilians/crowd-walkers.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { isInAtWork, isUnseenInside, stayLeft } from "../ai/civilians/society-aboard.ts";
import { isWanted } from "../ai/civilians/society-crime.ts";
import { FootWalkers } from "../ai/openworld-crime/foot-walkers.ts";
import type { LineOfSight } from "../ai/openworld-crime/offence-source.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { BODY_KIND, type BodyFrame } from "../net/body-codec.ts";
import { PLACE_NAMES } from "../world/openworld/openworld-programme.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";
import { writePoseRows } from "./openworld-shared.ts";

/** Where a broken thing belongs, where it lies, and whether it is off its foot (else it only leans). */
export type BrokenThing = { x: number; z: number; lieX: number; lieZ: number; isDown: boolean };

/** The course's things as the crew handles them (`RaceField`), by their number in the course. */
export type RepairPorts = {
  count(): number;
  /** Moves when any of them breaks, is mended or is carried. */
  serial(): number;
  /** The broken ones into `out`; how many. */
  broken(out: Int32Array): number;
  isTakenAway(index: number): boolean;
  /** A block is dark until it stands. */
  isPole(index: number): boolean;
  /** In somebody's hands or on a hook. */
  isHeld(index: number): boolean;
  /** Somebody of the city sees to it himself (`SavedSpot`): it is none of the crew's. */
  isKept(index: number): boolean;
  canStand(index: number): boolean;
  takeAway(index: number): void;
  mend(index: number, swing: boolean): void;
  /** The things brought only for a while, which nobody mends (`PrefabSpec.passing`). */
  passing(): readonly number[];
  /** One of them is taken away, whether it stands or lies. */
  putAway(index: number): void;
  placeOf(index: number, out: BrokenThing): void;
  /** How far (m) it reaches from its middle, standing. */
  reachOf(index: number): number;
};

/** Who could watch: `seen` a spot any player has in view or could turn to, `anyoneNear` one near enough for the crew to be drawn to him. */
type RepairEyes = { seen(x: number, z: number): boolean; anyoneNear(x: number, z: number): boolean };

const NOTHING = -1;
/** The crew's walker is the only one of its walkers. */
const HER = 0;
/** How often (s) the crew looks over the street, and how many spots it tries at each look: one try reads every solid of the course. */
const LOOK_EVERY_S = 1;
const TRIES_A_LOOK = 4;
/** This long after it was due, a thing near a player is mended while he looks away, with no worker. */
const OVERDUE_TICKS = 6 * TICKS_PER_GAME_HOUR;
/** A pole that carries power is due this long after it came down, by a draw of its own, and is overdue sooner. */
const POLE_DUE = { least: 90 * TICKS_PER_GAME_MINUTE, most: 150 * TICKS_PER_GAME_MINUTE } as const;
const THING_DUE = { least: TICKS_PER_GAME_DAY, most: 2 * TICKS_PER_GAME_DAY } as const;
const POLE_OVERDUE_TICKS = 30 * TICKS_PER_GAME_MINUTE;
/** One nobody could stand up is tried again after this. */
const LATER_TICKS = TICKS_PER_GAME_HOUR;
/** Farther (m) than this from its spot a thing is fetched first. */
const FETCH_M = 3;
/** She stops this far (m) from a thing's edge, give or take `STOP_SLACK`. */
const ARM_M = 0.5;
const STOP_SLACK = 0.05;
const FETCH_S = 4;
const MEND_S = 5;
/** She stays on her knee this long (s) while it swings up. */
const SEE_IT_STAND_S = 1.6;
const WAIT_S = 20;
const TRY_EVERY_S = 1;
/** Streets are this many times as long as the straight line, and a job takes this long (s): what a shift must have left for it. */
const STREETS_LONGER = 1.5;
const JOB_S = 40;
/** She goes over to her own row at a node no farther ahead than she walks in this long (s), so that she need not run there (`readOutOfCar`). */
const HAND_OVER_S = (EVENT_LEAD_TICKS - 1) / DECISION_HZ;
/** Her row takes her on from the nearest walk node, whichever way it lies: she need not run there. */
const ANY_WAY = { x: 0, z: 0 };
/** After something befell her nobody else goes out for this long (s). */
const SHAKEN_S = 60;
/** The longest step (s) she walks at once: a skipped hour does not carry her through the city. */
const LONGEST_STEP_S = 0.25;

/** What is broken in the street and when each thing is due: one to two game days after it broke, by a draw of its own; a pole that carries power within the hour. */
class RepairBook {
  /** By thing: the tick it is due, 0 while it is whole. */
  readonly dueTick: Int32Array;
  list: Int32Array;
  count = 0;
  private spare: Int32Array;
  private readonly listedIn: Int32Array;
  private readonly ports: RepairPorts;
  private readonly seed: number;
  private reading = 0;
  private serial = -1;

  constructor(ports: RepairPorts, seed: number) {
    const things = ports.count();
    this.ports = ports;
    this.seed = seed;
    this.dueTick = new Int32Array(things);
    this.list = new Int32Array(things);
    this.spare = new Int32Array(things);
    this.listedIn = new Int32Array(things);
  }

  /** What broke since the last call gets its time; what stands again is forgotten. A thing taken away already (by a host before this one) is due at once. */
  read(tick: number): void {
    const { ports, dueTick, listedIn } = this;
    if (ports.serial() === this.serial) return;
    this.serial = ports.serial();
    this.reading++;
    const now = this.spare;
    const count = ports.broken(now);
    for (let at = 0; at < count; at++) {
      const index = now[at]!;
      listedIn[index] = this.reading;
      if (dueTick[index] !== 0 || ports.isKept(index)) continue;
      const { least, most } = ports.isPole(index) ? POLE_DUE : THING_DUE;
      dueTick[index] = ports.isTakenAway(index) ? Math.max(1, tick) : tick + least + residentPick(this.seed, index, STREAM.repair, tick, most - least);
    }
    for (let at = 0; at < this.count; at++) if (listedIn[this.list[at]!] !== this.reading) dueTick[this.list[at]!] = 0;
    this.spare = this.list;
    this.list = now;
    this.count = count;
  }

  /** Whether `index` is broken and its time has come: asked by the unseen mending, the choice of the next job and the job under way. */
  isDue(index: number, tick: number): boolean {
    return this.dueTick[index] !== 0 && tick >= this.dueTick[index]!;
  }
}

/**
 * City Works, on the machine that has the city: what was knocked off in the street is mended a day or two later. Out of every player's sight it happens unseen; near one, a resident on shift there walks out,
 * kneels at it and stands it up. She is drawn away from her row, which has her at work, as the law draws a suspect; `comeOff` gives her back to it.
 */
export class CityWorks {
  /** The resident who is out, -1 for nobody. */
  worker = NOTHING;
  readonly book: RepairBook;
  private readonly crowd: CivilianCrowd;
  private readonly ports: RepairPorts;
  private readonly eyes: RepairEyes;
  private readonly walkers: FootWalkers;
  private readonly depot: number;
  private readonly depotX: number;
  private readonly depotZ: number;
  private readonly depotNode: number;
  private readonly nodeX: Float32Array;
  private readonly nodeZ: Float32Array;
  private readonly seed: number;
  /** The worker as the list `writePoseRows` takes. */
  private readonly sent = new Int32Array(1);
  private readonly thing: BrokenThing = { x: 0, z: 0, lieX: 0, lieZ: 0, isDown: false };
  private readonly spot = { x: 0, y: 0, z: 0 };
  private target = NOTHING;
  private isFetching = false;
  /** Nothing is left for her: she is on her way back to the depot. */
  private isGoingBack = false;
  private goalX = 0;
  private goalZ = 0;
  private stop = 0;
  /** How long (s) she has been at it, -1 on her way; how long since it stood, -1 before. */
  private atIt = -1;
  private stoodFor = -1;
  private nextTry = 0;
  private seconds: number;
  private nextLook = 0;
  private restUntil = 0;
  private from = 0;

  constructor(crowd: CivilianCrowd, map: OpenWorldMap, ports: RepairPorts, eyes: RepairEyes, lineOfSight: LineOfSight | null, seed: number) {
    this.crowd = crowd;
    this.ports = ports;
    this.eyes = eyes;
    this.seed = seed;
    this.book = new RepairBook(ports, seed);
    this.walkers = new FootWalkers(map.graph, 1, lineOfSight);
    this.depot = map.places.findIndex((place) => place.name === PLACE_NAMES.cityWorks);
    this.depotX = map.places[this.depot]?.doorX ?? 0;
    this.depotZ = map.places[this.depot]?.doorZ ?? 0;
    this.depotNode = map.places[this.depot]?.doorNode ?? NOTHING;
    this.nodeX = map.graph.nodeX;
    this.nodeZ = map.graph.nodeZ;
    this.seconds = crowd.crowdSeconds;
    crowd.befell = (resident, how) => {
      if (resident === this.worker) this.comeOff(how, SHAKEN_S);
    };
    this.takeOnWorker();
  }

  /** Once a crowd step, after everybody is placed by their rows and before the law's own step. */
  step(now: number): void {
    const since = this.seconds;
    this.seconds = now;
    if (this.worker !== NOTHING) this.work(since, Math.min(LONGEST_STEP_S, Math.max(0, now - since)));
    if (now < this.nextLook) return;
    this.nextLook = now + LOOK_EVERY_S;
    const tick = tickAt(now);
    this.book.read(tick);
    if (this.book.count === 0) return;
    this.mendUnseen(tick);
    if (this.worker === NOTHING && now >= this.restUntil) this.sendOut(tick);
  }

  /** The one way she stops: from where she is her own row has her again, on every machine (`OUT_HOW.work`; `fell`: she is struck down there, and that is the next event). */
  comeOff(how: number = OUT_HOW.work, rest = 0): void {
    const resident = this.worker;
    if (resident === NOTHING) return;
    this.worker = NOTHING;
    this.target = NOTHING;
    this.restUntil = this.seconds + rest;
    const { ints } = this.crowd.state;
    const base = resident * RESIDENT_INT_STRIDE;
    // Her row has nothing to give her a place in the street with.
    if (ints[base + RESIDENT_INT.alive] === 0 || (ints[base + RESIDENT_INT.flags]! & (FLAG.hurt | FLAG.custody)) !== 0) return;
    this.spot.x = this.walkers.x[HER]!;
    this.spot.z = this.walkers.z[HER]!;
    this.isGoingBack = false;
    this.crowd.putOut(resident, how, this.spot, ANY_WAY);
  }

  /** She is a body the others step round. */
  feed(walkers: CrowdWalkers): void {
    if (this.worker === NOTHING) return;
    const { x, z, yaw, speed } = this.walkers;
    walkers.addBody(x[HER]!, z[HER]!, detSin(yaw[HER]!) * speed[HER]!, detCos(yaw[HER]!) * speed[HER]!);
  }

  /** Her record for the guests, under her own number. */
  writePoses(out: BodyFrame, poses: CrowdPoses): void {
    this.sent[0] = this.worker;
    writePoseRows(out, BODY_KIND.civilian, poses, this.sent, 1);
  }

  /** The worker the host before this one had out, still drawn here though her row has her at work, goes on from where she stands. */
  private takeOnWorker(): void {
    const { poses, state } = this.crowd;
    const tick = tickAt(this.seconds);
    for (let resident = 0; resident < poses.count; resident++) {
      if (poses.shown[resident] !== 1 || tick < state.outOfCars.untilTick[resident]! || !this.isOnShift(resident, tick)) continue;
      this.worker = resident;
      this.walkers.place(HER, poses.x[resident]!, poses.z[resident]!);
      this.walkers.yaw[HER] = poses.yaw[resident]!;
      this.book.read(tick);
      if (poses.activity[resident] === ACTIVITY.mend) this.goOnWith(this.nearestAtHand(), poses.activityClock[resident]!, tick);
      return;
    }
  }

  /** The broken thing she kneels at, as the host before this one had it: the nearest of those within her reach. */
  private nearestAtHand(): number {
    const { book, ports, thing, walkers } = this;
    let best = NOTHING;
    let least = Infinity;
    for (let at = 0; at < book.count; at++) {
      const index = book.list[at]!;
      ports.placeOf(index, thing);
      const isFetched = this.mustFetch(index);
      const gap = hypot2((isFetched ? thing.lieX : thing.x) - walkers.x[HER]!, (isFetched ? thing.lieZ : thing.z) - walkers.z[HER]!) - ports.reachOf(index);
      if (gap > 2 * ARM_M || gap >= least) continue;
      least = gap;
      best = index;
    }
    return best;
  }

  /** She has knelt at `index` for `atIt` s and stays there. */
  private goOnWith(index: number, atIt: number, tick: number): void {
    if (index === NOTHING) return;
    this.book.dueTick[index] = Math.max(1, tick);
    this.goTo(index, tick);
    if (this.target === NOTHING) return;
    this.atIt = atIt;
    this.nextTry = MEND_S;
  }

  private isOnShift(resident: number, tick: number): boolean {
    const { state } = this.crowd;
    return state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.work] === this.depot && isInAtWork(state, resident, tick) && !isWanted(state, resident, tick);
  }

  private mendUnseen(tick: number): void {
    const { book, ports, eyes, thing } = this;
    let tries = TRIES_A_LOOK;
    this.from++;
    for (let step = 0; step < book.count && tries > 0; step++) {
      const index = book.list[(this.from + step) % book.count]!;
      if (index === this.target || !book.isDue(index, tick) || ports.isHeld(index)) continue;
      ports.placeOf(index, thing);
      const isAway = ports.isTakenAway(index);
      const isWatched = eyes.anyoneNear(thing.x, thing.z) || (!isAway && eyes.anyoneNear(thing.lieX, thing.lieZ));
      if (isWatched && tick < book.dueTick[index]! + (ports.isPole(index) ? POLE_OVERDUE_TICKS : OVERDUE_TICKS)) continue;
      if (thing.isDown && !isAway) {
        if (eyes.seen(thing.lieX, thing.lieZ)) continue;
        ports.takeAway(index);
      }
      if (eyes.seen(thing.x, thing.z)) continue;
      tries--;
      if (!ports.canStand(index)) continue;
      ports.mend(index, false);
      book.dueTick[index] = 0;
    }
  }

  /** Whoever is in at work with the longest stay left goes out to what has waited longest: the far end of the city gets its turn. */
  private sendOut(tick: number): void {
    const { state, poses } = this.crowd;
    if (!this.hasDue(tick)) return;
    let best = NOTHING;
    let most = 0;
    for (let resident = 0; resident < poses.count; resident++) {
      if (!this.isOnShift(resident, tick) || poses.atWheel[resident] !== 0 || !isUnseenInside(state, resident, poses.shown, tick)) continue;
      const left = stayLeft(state, resident, tick);
      if (left <= most) continue;
      most = left;
      best = resident;
    }
    if (best === NOTHING) return;
    this.walkers.place(HER, this.depotX, this.depotZ);
    const target = this.nextJob(best, tick, true);
    if (target === NOTHING) return;
    this.worker = best;
    this.crowd.dress(best);
    this.goTo(target, tick);
    this.writePose();
  }

  /** Most seconds of a city nothing is due: then nobody is asked for. */
  private hasDue(tick: number): boolean {
    const { book } = this;
    for (let at = 0; at < book.count; at++) if (book.isDue(book.list[at]!, tick)) return true;
    return false;
  }

  /** Of what is due and what is left of `resident`'s shift holds, a pole that carries power, else the thing nearest to where the worker stands, or (`oldest`) the one that has waited longest. */
  private nextJob(resident: number, tick: number, oldest: boolean): number {
    const { book, ports, thing, walkers } = this;
    const reach = ((stayLeft(this.crowd.state, resident, tick) - JOB_S) * this.paceOf(resident)) / STREETS_LONGER;
    let best = NOTHING;
    let least = Infinity;
    for (let at = 0; at < book.count; at++) {
      const index = book.list[at]!;
      if (!book.isDue(index, tick) || ports.isHeld(index)) continue;
      ports.placeOf(index, thing);
      const gap = hypot2(thing.x - walkers.x[HER]!, thing.z - walkers.z[HER]!);
      const cost = ports.isPole(index) ? -1 : oldest ? book.dueTick[index]! : gap;
      if (gap > reach || cost >= least) continue;
      least = cost;
      best = index;
    }
    return best;
  }

  private paceOf(resident: number): number {
    return this.crowd.state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  }

  /** Whether `index`, as `thing` has it, lies too far from its spot to be stood up from there. */
  private mustFetch(index: number): boolean {
    const { thing } = this;
    return thing.isDown && !this.ports.isTakenAway(index) && hypot2(thing.lieX - thing.x, thing.lieZ - thing.z) > FETCH_M;
  }

  /** Whether her job is still the one she set out for. A thing carried off, pushed on or stood up since is gone to anew; one somebody holds is left for later. */
  private isStillSo(tick: number): boolean {
    const { ports, thing, target } = this;
    if (ports.isHeld(target)) {
      this.leaveForLater(tick);
      return false;
    }
    ports.placeOf(target, thing);
    if (this.mustFetch(target) === this.isFetching && (!this.isFetching || hypot2(thing.lieX - this.goalX, thing.lieZ - this.goalZ) <= ARM_M)) return true;
    this.goTo(target, tick);
    return false;
  }

  /** Her next job is `index`: to where it lies when that is far from its spot, else to the spot. One no street leads to is left for later. */
  private goTo(index: number, tick: number): void {
    const { ports, thing, walkers } = this;
    const { finder, fear } = this.crowd.state;
    ports.placeOf(index, thing);
    this.target = index;
    this.isFetching = this.mustFetch(index);
    this.goalX = this.isFetching ? thing.lieX : thing.x;
    this.goalZ = this.isFetching ? thing.lieZ : thing.z;
    this.stop = ports.reachOf(index) + ARM_M;
    this.atIt = -1;
    this.stoodFor = -1;
    if (hypot2(this.goalX - walkers.x[HER]!, this.goalZ - walkers.z[HER]!) <= FETCH_M) walkers.halt(HER);
    else if (!walkers.plan(HER, finder, walkers.nearestSeenNode(this.goalX, this.goalZ), fear, 1)) this.leaveForLater(tick);
  }

  private leaveForLater(tick: number): void {
    this.book.dueTick[this.target] = tick + LATER_TICKS;
    this.target = NOTHING;
  }

  private work(since: number, dt: number): void {
    const tick = tickAt(this.seconds);
    if (!this.isOnShift(this.worker, tick) || this.isFrightened(since)) {
      this.comeOff(OUT_HOW.work, SHAKEN_S);
      return;
    }
    if (!this.isGoingBack && (this.target === NOTHING || (this.stoodFor < 0 && this.book.dueTick[this.target] === 0))) this.takeNext(tick);
    if (this.isGoingBack) this.goBack(dt);
    if (this.worker === NOTHING) return;
    if (this.target !== NOTHING) {
      if (this.atIt < 0) this.walk(dt, tick);
      else if (this.isFetching) this.fetch(dt, tick);
      else this.standItUp(dt, tick);
    }
    this.writePose();
  }

  private takeNext(tick: number): void {
    const next = this.nextJob(this.worker, tick, false);
    if (next !== NOTHING) {
      this.goTo(next, tick);
      return;
    }
    const { finder, fear } = this.crowd.state;
    this.target = NOTHING;
    this.isGoingBack = true;
    this.walkers.plan(HER, finder, this.depotNode, fear, 1);
  }

  /** Along her way back until her row can have her at a walk: near enough to the next node, or at the way's end. */
  private goBack(dt: number): void {
    const { walkers } = this;
    const pace = this.paceOf(this.worker);
    const next = walkers.nextNode(HER);
    if (next === NOTHING || hypot2(this.nodeX[next]! - walkers.x[HER]!, this.nodeZ[next]! - walkers.z[HER]!) <= pace * HAND_OVER_S) this.comeOff();
    else walkers.advance(HER, pace * dt, dt);
  }

  /** Whether a crash or the like happened in her sight since the last step (`EVENT_KIND.danger`, `wreck`). */
  private isFrightened(since: number): boolean {
    const log = this.crowd.eventLog();
    const { nodeX, nodeZ } = this.crowd.state.map.graph;
    const { placeX, placeZ } = this.crowd.state.index;
    const x = this.walkers.x[HER]!;
    const z = this.walkers.z[HER]!;
    for (let at = log.length - EVENT_TRIPLE; at >= 0 && log[at + 2]! >= since; at -= EVENT_TRIPLE) {
      const subject = log[at + 1]!;
      if (log[at] === EVENT_KIND.danger && hypot2(nodeX[subject]! - x, nodeZ[subject]! - z) <= ALARM_SIGHT) return true;
      if (log[at] === EVENT_KIND.wreck && hypot2(placeX[subject]! - x, placeZ[subject]! - z) <= ALARM_SIGHT) return true;
    }
    return false;
  }

  /** Along her route, then straight to `stop` m from the thing, from whichever side she comes: out of its footprint if she stands in it. */
  private walk(dt: number, tick: number): void {
    const { walkers, goalX, goalZ, stop } = this;
    const awayX = walkers.x[HER]! - goalX;
    const awayZ = walkers.z[HER]! - goalZ;
    const gap = hypot2(awayX, awayZ);
    if (Math.abs(gap - stop) <= STOP_SLACK) {
      if (!this.isStillSo(tick)) return;
      walkers.halt(HER);
      walkers.carry(HER, 0, dt);
      walkers.face(HER, goalX, goalZ);
      this.atIt = 0;
      this.nextTry = MEND_S;
      return;
    }
    const metres = this.paceOf(this.worker) * dt;
    if (walkers.hasRoute(HER) && gap > stop + metres) walkers.advance(HER, metres, dt);
    else walkers.moveToward(HER, goalX + (gap > 0 ? awayX / gap : 1) * stop, goalZ + (gap > 0 ? awayZ / gap : 0) * stop, metres, dt);
  }

  private fetch(dt: number, tick: number): void {
    this.atIt += dt;
    if (this.atIt < FETCH_S || !this.isStillSo(tick)) return;
    this.ports.takeAway(this.target);
    this.goTo(this.target, tick);
  }

  private standItUp(dt: number, tick: number): void {
    this.atIt += dt;
    if (this.stoodFor >= 0) {
      this.stoodFor += dt;
      if (this.stoodFor >= SEE_IT_STAND_S) this.target = NOTHING;
      return;
    }
    if (this.atIt < this.nextTry || !this.isStillSo(tick)) return;
    this.nextTry += TRY_EVERY_S;
    if (this.ports.canStand(this.target)) {
      this.ports.mend(this.target, true);
      this.book.dueTick[this.target] = 0;
      this.stoodFor = 0;
    } else if (this.atIt > MEND_S + WAIT_S) this.leaveForLater(tick);
  }

  /** She stands while the spot is taken, and kneels at the work. */
  private writePose(): void {
    const { crowd, walkers, worker } = this;
    const { poses } = crowd;
    const isKneeling = this.target !== NOTHING && this.atIt >= 0 && (this.atIt < MEND_S || this.stoodFor >= 0);
    poses.shown[worker] = 1;
    poses.abed[worker] = 0;
    poses.lying[worker] = 0;
    poses.x[worker] = walkers.x[HER]!;
    poses.z[worker] = walkers.z[HER]!;
    poses.yaw[worker] = walkers.yaw[HER]!;
    poses.speed[worker] = walkers.speed[HER]!;
    poses.stride[worker] = walkers.stride[HER]!;
    poses.feetY[worker] = 0;
    poses.surfaceY[worker] = 0;
    poses.floorY[worker] = 0;
    poses.partner[worker] = NOTHING;
    poses.activity[worker] = isKneeling ? ACTIVITY.mend : ACTIVITY.none;
    poses.activityClock[worker] = isKneeling ? this.atIt : 0;
    poses.activityLeft[worker] = this.stoodFor >= 0 ? SEE_IT_STAND_S - this.stoodFor : ACTIVITY_OPEN_ENDED;
  }
}
