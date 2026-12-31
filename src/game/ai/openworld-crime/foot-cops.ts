import { hypot2 } from "../../kernel/physics-core.js";
import type { WalkGraph } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY_SECONDS } from "../civilians/civilian-activity.ts";
import type { PathFinder } from "../civilians/walk-path.ts";
import { CAR_COP, COPS_PER_CASE, CAR_COP_BACK_REACH, COP_PATROL_SPEED, COP_PHONE_SECONDS, COP_REPLAN_STEPS, COP_RUN_SPEED, CRIME_HZ, CRIME_STEP_SECONDS, ESCORT_SPEED, CRIME_STREAM, FOOT_COP_COUNT, PATROL_COPS, PATROL_LEG_MAX, PATROL_LEG_MIN, PATROL_PAUSE_SECONDS, PATROL_PAUSE_SPAN, PATROL_RECENT, PATROL_TRIES, STRAIGHT_APPROACH } from "./crime-constants.ts";
import type { CaseTable } from "./case-table.ts";
import { crimeDraw } from "./crime-draw.ts";
import type { FootWalkers } from "./foot-walkers.ts";

/** A corner this much (m) nearer to the aim than the cop is, is still worth walking to. */
const CORNER_SLACK = 0.1;

/** A cop somebody shook off needs this long (s) before he goes for him again: the length of the clip he takes the blow in. */
const DAZED_SECONDS = ACTIVITY_SECONDS.hit;

export const COP_MODE = { patrol: 0, respond: 1, grip: 2, returning: 3, off: 4, escort: 5, down: 6, riding: 7, tackle: 8, climb: 9, roof: 10, inside: 11, gettingOut: 12, rising: 13 } as const;

/** He gets out of his car this many times as fast as somebody who parks, in so many seconds. */
const GET_OUT_HURRY = 2;
const GET_OUT_SECONDS = ACTIVITY_SECONDS.carOut / GET_OUT_HURRY;

/** The dive's clip has him flat on the street at this second: from there he gets up. */
const FLAT_AT = 0.9;
const RISE_SECONDS = ACTIVITY_SECONDS.tackle - FLAT_AT;

/** The foot cops: walkers 0 .. FOOT_COP_COUNT - 1. The ones on patrol wander the sidewalks on seeded turns; a case calls the nearest free ones, who run to what they are aimed at. */
export class FootCops {
  readonly mode = new Uint8Array(FOOT_COP_COUNT).fill(COP_MODE.patrol);
  /** The case each cop serves, -1 on patrol or off. */
  readonly caseOf = new Int8Array(FOOT_COP_COUNT).fill(-1);
  readonly aimX = new Float64Array(FOOT_COP_COUNT);
  readonly aimZ = new Float64Array(FOOT_COP_COUNT);
  private readonly walkers: FootWalkers;
  private readonly graph: WalkGraph;
  private readonly finder: PathFinder;
  private readonly noFear: Float32Array;
  private readonly seed: number;
  /** Per cop: the last corners he walked to, newest over oldest in a ring, and the grid steps he still stands for. */
  private readonly recent = new Int32Array(FOOT_COP_COUNT * PATROL_RECENT).fill(-1);
  private readonly recentAt = new Uint8Array(FOOT_COP_COUNT);
  private readonly pauseLeft = new Uint16Array(FOOT_COP_COUNT);
  private readonly patrolDraws = new Uint32Array(FOOT_COP_COUNT);
  /** The gap (m) `nearestOfCase` found. */
  nearestGap = Infinity;
  /** The crowd second the car's cop began to get out of it. */
  private outAt = -Infinity;
  private carHomeX = 0;
  private carHomeZ = 0;
  /** Per cop: where his beat starts, and the crowd second a car's knock leaves him off the street until. */
  private readonly beatNode = new Int32Array(FOOT_COP_COUNT);
  private readonly downUntil = new Float64Array(FOOT_COP_COUNT);
  /** Per cop: the crowd second until which he is still finding his feet after somebody shook him off. */
  private readonly dazedUntil = new Float64Array(FOOT_COP_COUNT);
  /** Per cop: the crowd second until which he is on the phone for the tow truck. */
  private readonly phonesUntil = new Float64Array(FOOT_COP_COUNT);
  /** Per cop with a body of his own (`FootLaw.keepAt`): 1 while it lies, and he can do nothing; 1 while a cable holds it, and he gets into no car. */
  readonly lies = new Uint8Array(FOOT_COP_COUNT);
  readonly roped = new Uint8Array(FOOT_COP_COUNT);
  /** Per cop: how far (m) from his aim he leaves the sidewalk graph and closes in straight. */
  private readonly straightReach = new Float64Array(FOOT_COP_COUNT).fill(STRAIGHT_APPROACH);

  constructor(walkers: FootWalkers, graph: WalkGraph, finder: PathFinder, seed: number) {
    this.walkers = walkers;
    this.graph = graph;
    this.finder = finder;
    this.noFear = new Float32Array(graph.nodeX.length);
    this.seed = seed;
    const nodeCount = graph.nodeX.length;
    for (let cop = 0; cop < PATROL_COPS; cop++) {
      const node = Math.min(nodeCount - 1, Math.floor(crimeDraw(seed, CRIME_STREAM.patrolStart, cop, 0) * nodeCount));
      this.beatNode[cop] = node;
      walkers.place(cop, graph.nodeX[node]!, graph.nodeZ[node]!);
    }
    this.mode[CAR_COP] = COP_MODE.off;
  }

  /** The patrolling cop nearest (x, z), the lower number on a tie; -1 when none is free. */
  nearestFree(x: number, z: number): number {
    let best = -1;
    let bestGap = Infinity;
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      if (!this.isFree(cop)) continue;
      const gap = hypot2(this.walkers.x[cop]! - x, this.walkers.z[cop]! - z);
      if (gap >= bestGap) continue;
      bestGap = gap;
      best = cop;
    }
    return best;
  }

  /** Whether cop `cop` is on patrol with no case: one a chase may call. */
  isFree(cop: number): boolean {
    return cop >= 0 && cop < FOOT_COP_COUNT && this.mode[cop] === COP_MODE.patrol && this.caseOf[cop] === -1;
  }

  /** Whether cop `cop` can turn on whoever attacks him: in the street with free hands, whatever case he is on. */
  canTurn(cop: number): boolean {
    const mode = this.mode[cop];
    return (mode === COP_MODE.patrol || mode === COP_MODE.respond || mode === COP_MODE.returning) && this.walkers.y[cop] === 0;
  }

  /** Cop `cop` phones for the tow truck at crowd second `seconds`. */
  phone(cop: number, seconds: number): void {
    this.phonesUntil[cop] = seconds + COP_PHONE_SECONDS;
  }

  /** How long (s) cop `cop`, on his beat, is still on the phone; 0 or less: he is not. */
  phoneLeft(cop: number, seconds: number): number {
    return this.isFree(cop) ? this.phonesUntil[cop]! - seconds : 0;
  }

  /** Cop `cop` answers case `caseIndex`. */
  assign(cop: number, caseIndex: number): void {
    this.caseOf[cop] = caseIndex;
    this.mode[cop] = COP_MODE.respond;
    this.walkers.halt(cop);
  }

  /** Whether cop `cop` is out on the street: not in his car, not down from a car's knock. */
  onStreet(cop: number): boolean {
    return this.mode[cop] !== COP_MODE.off && this.mode[cop] !== COP_MODE.down && this.mode[cop] !== COP_MODE.riding && this.mode[cop] !== COP_MODE.inside;
  }

  /** Cop `cop` goes back to patrol; the car's cop runs back to where it stepped out, to its car. A cop down stays down. */
  release(cop: number): void {
    this.caseOf[cop] = -1;
    if (this.mode[cop] === COP_MODE.down) return;
    this.walkers.halt(cop);
    // Up on the roofs, or on his way there, he comes down first (`CopClimbs`).
    if (this.mode[cop] === COP_MODE.climb || this.mode[cop] === COP_MODE.inside) return;
    if (this.walkers.y[cop]! > 0) {
      this.mode[cop] = COP_MODE.roof;
      return;
    }
    if (cop !== CAR_COP) this.mode[cop] = COP_MODE.patrol;
    else if (this.onStreet(cop)) this.mode[cop] = COP_MODE.returning;
  }

  /** Whether the car's cop sits in his car with nobody to see to. */
  get isCarCopFree(): boolean {
    return this.mode[CAR_COP] === COP_MODE.off;
  }

  /** The car's cop, put at the door (`emerge`), gets out of it from crowd second `seconds` on, facing `yaw`; then he runs for his case. */
  getOut(yaw: number, seconds: number): void {
    this.mode[CAR_COP] = COP_MODE.gettingOut;
    this.outAt = seconds;
    this.walkers.yaw[CAR_COP] = yaw;
    this.walkers.speed[CAR_COP] = 0;
  }

  /** How far (s) the car's cop is into getting out at crowd second `seconds`, in the clip's own seconds; -1 while he does not. */
  gettingOutFor(seconds: number): number {
    return this.mode[CAR_COP] === COP_MODE.gettingOut ? Math.min(ACTIVITY_SECONDS.carOut, Math.max(0, seconds - this.outAt) * GET_OUT_HURRY) : -1;
  }

  /** The car's cop steps out of its car at (x, z) for case `caseIndex`. */
  emerge(x: number, z: number, caseIndex: number): void {
    this.walkers.place(CAR_COP, x, z);
    this.aimX[CAR_COP] = x;
    this.aimZ[CAR_COP] = z;
    this.carHomeX = x;
    this.carHomeZ = z;
    this.assign(CAR_COP, caseIndex);
  }

  /** The patrol car's cop drove it: it stands at (x, z) now, where he goes back to it. Any other cop's car waits by his beat. */
  carStandsAt(cop: number, x: number, z: number): void {
    if (cop !== CAR_COP) return;
    this.carHomeX = x;
    this.carHomeZ = z;
  }

  /** The cop of case `caseIndex` of `table` nearest (x, z) (the lower number on a tie), its gap left in `nearestGap`; -1 with none on the street and on his feet. */
  nearestOfCase(table: CaseTable, caseIndex: number, x: number, z: number): number {
    let best = -1;
    this.nearestGap = Infinity;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = table.copAt(caseIndex, index);
      if (cop < 0 || !this.onStreet(cop) || this.lies[cop] === 1 || this.walkers.isOver(cop)) continue;
      const gap = this.gapTo(cop, x, z);
      if (gap >= this.nearestGap) continue;
      this.nearestGap = gap;
      best = cop;
    }
    return best;
  }

  /** Cop `cop` takes hold of whoever it reached: it stands. */
  grip(cop: number): void {
    this.mode[cop] = COP_MODE.grip;
    this.walkers.halt(cop);
    this.walkers.speed[cop] = 0;
  }

  /** Cop `cop` dives at whoever he is after (`CopTackles`). */
  tackle(cop: number): void {
    this.mode[cop] = COP_MODE.tackle;
    this.walkers.halt(cop);
  }

  /** Somebody shook cop `cop` off at crowd second `seconds`. */
  daze(cop: number, seconds: number): void {
    this.dazedUntil[cop] = seconds + DAZED_SECONDS;
  }

  isDazed(cop: number, seconds: number): boolean {
    return seconds < this.dazedUntil[cop]!;
  }

  /** How long (s) ago cop `cop`, dazed still, was shaken off. */
  dazedFor(cop: number, seconds: number): number {
    return DAZED_SECONDS - (this.dazedUntil[cop]! - seconds);
  }

  /** A car ran cop `cop` down: he is off the street until crowd second `until`, his case's work dropped. */
  knockDown(cop: number, until: number): void {
    this.caseOf[cop] = -1;
    this.mode[cop] = COP_MODE.down;
    this.downUntil[cop] = until;
    this.walkers.halt(cop);
    this.walkers.speed[cop] = 0;
  }

  /** Cop `cop`, who is down, is given a hand at (x, z) at crowd second `seconds`: he gets up there and is on his beat again. */
  helpUp(cop: number, x: number, z: number, seconds: number): void {
    this.walkers.place(cop, x, z, this.walkers.y[cop]!);
    this.mode[cop] = COP_MODE.rising;
    this.downUntil[cop] = seconds + RISE_SECONDS;
  }

  /** The second of the `tackle` clip cop `cop` gets up at, at crowd second `seconds`; -1 while he does not. */
  risingAt(cop: number, seconds: number): number {
    return this.mode[cop] === COP_MODE.rising ? ACTIVITY_SECONDS.tackle - Math.max(0, this.downUntil[cop]! - seconds) : -1;
  }

  /** Cop `cop` is in a patrol car with his suspect: off the street until `resume` or `release`. */
  ride(cop: number): void {
    this.mode[cop] = COP_MODE.riding;
    this.walkers.halt(cop);
    this.walkers.speed[cop] = 0;
  }

  /** The graph node cop `cop`'s beat starts at: where his own patrol car is parked beside. */
  homeNode(cop: number): number {
    return this.beatNode[cop]!;
  }

  /** Cop `cop` leads a cuffed suspect at a walk to (x, z). */
  escort(cop: number, x: number, z: number): void {
    this.straightReach[cop] = STRAIGHT_APPROACH;
    this.mode[cop] = COP_MODE.escort;
    this.aimX[cop] = x;
    this.aimZ[cop] = z;
    this.walkers.halt(cop);
  }

  /** Cop `cop` (escorting) closes in straight on his aim from `metres` off, over the kerb space between a sidewalk and a car's door. */
  leaveSidewalkFor(cop: number, metres: number): void {
    this.straightReach[cop] = metres;
  }

  /** Whether cop `cop` has come to the end of his way at the node nearest his aim and stands there. */
  hasStopped(cop: number): boolean {
    return this.walkers.speed[cop] === 0 && this.walkers.routeEnd(cop) >= 0;
  }

  /** Cop `cop` runs again for its case. */
  resume(cop: number): void {
    this.mode[cop] = this.walkers.y[cop]! > 0 ? COP_MODE.roof : COP_MODE.respond;
  }

  /** Cop `cop` is down from the roofs: he runs for his case, or walks his beat. */
  backOnStreet(cop: number): void {
    this.resume(cop);
    if (this.caseOf[cop]! < 0) this.release(cop);
  }

  /** Whether cop `cop` is on his feet after somebody with free hands. */
  isAfter(cop: number): boolean {
    return (this.mode[cop] === COP_MODE.respond || this.mode[cop] === COP_MODE.roof) && this.lies[cop] === 0 && !this.walkers.isOver(cop);
  }

  x(cop: number): number {
    return this.walkers.x[cop]!;
  }

  z(cop: number): number {
    return this.walkers.z[cop]!;
  }

  gapTo(cop: number, x: number, z: number): number {
    return hypot2(this.walkers.x[cop]! - x, this.walkers.z[cop]! - z);
  }

  /** One grid step of cop `cop`. */
  step(cop: number, stepIndex: number): void {
    if (this.walkers.isOver(cop)) return;
    if (this.lies[cop] === 1 && this.onStreet(cop)) {
      this.walkers.speed[cop] = 0;
      return;
    }
    switch (this.mode[cop]) {
      case COP_MODE.patrol:
        this.patrol(cop);
        break;
      case COP_MODE.respond:
        if (this.isDazed(cop, stepIndex * CRIME_STEP_SECONDS)) this.walkers.speed[cop] = 0;
        else this.run(cop, stepIndex, COP_RUN_SPEED);
        break;
      case COP_MODE.escort:
        this.run(cop, stepIndex, ESCORT_SPEED);
        break;
      case COP_MODE.returning:
        this.aimX[cop] = this.carHomeX;
        this.aimZ[cop] = this.carHomeZ;
        this.run(cop, stepIndex, COP_RUN_SPEED);
        if (this.roped[cop] === 0 && this.gapTo(cop, this.carHomeX, this.carHomeZ) <= CAR_COP_BACK_REACH) this.mode[cop] = COP_MODE.off;
        break;
      case COP_MODE.grip:
      case COP_MODE.tackle:
        this.walkers.speed[cop] = 0;
        this.walkers.face(cop, this.aimX[cop]!, this.aimZ[cop]!);
        break;
      case COP_MODE.gettingOut:
        this.walkers.speed[cop] = 0;
        if (stepIndex * CRIME_STEP_SECONDS >= this.outAt + GET_OUT_SECONDS) this.resume(cop);
        break;
      case COP_MODE.down:
        if (stepIndex * CRIME_STEP_SECONDS >= this.downUntil[cop]!) this.getUp(cop);
        break;
      case COP_MODE.rising:
        if (stepIndex * CRIME_STEP_SECONDS >= this.downUntil[cop]!) this.backOnStreet(cop);
        break;
      default:
        this.walkers.speed[cop] = 0;
    }
  }

  /** Back from a knock: a patrol cop at his beat's start, the car's cop in his car. */
  private getUp(cop: number): void {
    if (cop === CAR_COP) {
      this.mode[cop] = COP_MODE.off;
      return;
    }
    const node = this.beatNode[cop]!;
    this.walkers.place(cop, this.graph.nodeX[node]!, this.graph.nodeZ[node]!);
    this.mode[cop] = COP_MODE.patrol;
  }

  /** A beat: walk to a corner a block or two off, stand a moment looking about, and on to another: never back to the last few. */
  private patrol(cop: number): void {
    const walkers = this.walkers;
    if (walkers.hasRoute(cop)) {
      walkers.advance(cop, COP_PATROL_SPEED * CRIME_STEP_SECONDS, CRIME_STEP_SECONDS);
      return;
    }
    walkers.speed[cop] = 0;
    if (this.pauseLeft[cop]! > 0) {
      this.pauseLeft[cop]!--;
      return;
    }
    const corner = this.nextCorner(cop);
    if (corner < 0 || !walkers.plan(cop, this.finder, corner, this.noFear, 0)) return;
    this.remember(cop, corner);
    const draw = crimeDraw(this.seed, CRIME_STREAM.patrolPause, cop, this.patrolDraws[cop]!++);
    this.pauseLeft[cop] = Math.ceil((PATROL_PAUSE_SECONDS + PATROL_PAUSE_SPAN * draw) * CRIME_HZ);
  }

  /** A corner (a node with a way on: no door's spur) `PATROL_LEG_MIN` to `PATROL_LEG_MAX` m from cop `cop` that is not one of his recent ones, by seeded draws; the farthest drawn when none fits, -1 for a graph with none. */
  private nextCorner(cop: number): number {
    const { nodeX, nodeZ, edgeStart } = this.graph;
    const x = this.walkers.x[cop]!;
    const z = this.walkers.z[cop]!;
    let fallback = -1;
    let fallbackGap = -1;
    for (let attempt = 0; attempt < PATROL_TRIES; attempt++) {
      const node = Math.min(nodeX.length - 1, Math.floor(crimeDraw(this.seed, CRIME_STREAM.patrolTurn, cop, this.patrolDraws[cop]!++) * nodeX.length));
      if (edgeStart[node + 1]! - edgeStart[node]! < 2 || this.isRecent(cop, node)) continue;
      const gap = hypot2(nodeX[node]! - x, nodeZ[node]! - z);
      if (gap >= PATROL_LEG_MIN && gap <= PATROL_LEG_MAX) return node;
      if (gap > fallbackGap && gap <= PATROL_LEG_MAX) {
        fallbackGap = gap;
        fallback = node;
      }
    }
    return fallback;
  }

  private isRecent(cop: number, node: number): boolean {
    for (let at = 0; at < PATROL_RECENT; at++) if (this.recent[cop * PATROL_RECENT + at] === node) return true;
    return false;
  }

  private remember(cop: number, node: number): void {
    this.recent[cop * PATROL_RECENT + this.recentAt[cop]!] = node;
    this.recentAt[cop] = (this.recentAt[cop]! + 1) % PATROL_RECENT;
  }

  /** Whether cop `cop`, `gap` m from (aimX, aimZ) and at the end of his way, is as near as the corners bring him: the rest, to somebody who stands in the middle of a crossing, is straight up to her. */
  private noCornerNearer(cop: number, aimX: number, aimZ: number, gap: number): boolean {
    const { walkers } = this;
    if (walkers.hasRoute(cop)) return false;
    const node = walkers.nearestSeenNode(aimX, aimZ);
    return hypot2(this.graph.nodeX[node]! - aimX, this.graph.nodeZ[node]! - aimZ) >= gap - CORNER_SLACK;
  }

  /** Along the sidewalks to the aim's nearest node, replanned a few times a second as the aim moves; the last metres straight. */
  private run(cop: number, stepIndex: number, speed: number): void {
    const walkers = this.walkers;
    const aimX = this.aimX[cop]!;
    const aimZ = this.aimZ[cop]!;
    const distance = speed * CRIME_STEP_SECONDS;
    const gap = hypot2(walkers.x[cop]! - aimX, walkers.z[cop]! - aimZ);
    if ((gap <= this.straightReach[cop]! || this.noCornerNearer(cop, aimX, aimZ, gap)) && walkers.straightClear(walkers.x[cop]!, walkers.z[cop]!, aimX, aimZ)) {
      walkers.halt(cop);
      walkers.moveToward(cop, aimX, aimZ, distance, CRIME_STEP_SECONDS);
      return;
    }
    if (!walkers.hasRoute(cop)) walkers.plan(cop, this.finder, walkers.nearestSeenNode(aimX, aimZ), this.noFear, 0);
    else if ((stepIndex + cop) % COP_REPLAN_STEPS === 0) this.replanIfAimMoved(cop, aimX, aimZ);
    walkers.advance(cop, distance, CRIME_STEP_SECONDS);
  }

  /** A route under way is kept while it still ends at the aim's node: planned afresh from the nearest node, a walk along a sidewalk past a door's spur would turn back into it and loop. */
  private replanIfAimMoved(cop: number, aimX: number, aimZ: number): void {
    const node = this.walkers.nearestSeenNode(aimX, aimZ);
    if (this.walkers.routeEnd(cop) !== node) this.walkers.plan(cop, this.finder, node, this.noFear, 0);
  }
}
