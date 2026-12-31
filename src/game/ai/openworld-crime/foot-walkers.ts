import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { wrapPi } from "../../kernel/scalar.ts";
import type { WalkGraph } from "../../world/openworld/walk-graph.ts";
import type { LineOfSight } from "./offence-source.ts";
import { OUT_OF_STEP, RUN_STRIDES_PER_SECOND, STRIDE_RADIANS_PER_METRE } from "../civilians/civilian-crowd-constants.ts";
import type { PathFinder } from "../civilians/walk-path.ts";
import { COP_PATROL_SPEED, CRIME_STEP_SECONDS, MAX_ROUTE_NODES } from "./crime-constants.ts";
import { HOP, type Hurdles } from "./hurdles.ts";

/** How many blocked nodes `nearestSeenNode` steps past, nearest first, before it takes the full pass. */
const SEEN_TRIES = 6;
/** Somebody who runs looks this far (m) along her way for something low; she takes it within 40 degrees of square (their cosine and sine), as the player does. */
const LOOK = 4;
const SQUARE = { cos: 0.766, sin: 0.643 } as const;
/** Nearer than this (m) before it there is no room to bring her feet up: she steps back first. */
const ROOM_TO_RISE = 1;
/** From close by she goes up in no less than this long (s), from a stand this long, and comes down at least this far (m) past it. */
const RISE_SECONDS = 0.25;
const STANDING_RISE_SECONDS = 0.75;
const LANDS_LEAST = 0.5;
/** She does not come to a stand nearer than this (m) before it. */
const KEEPS_OFF = 0.2;

/**
 * Cops and suspects as struct-of-arrays walkers on the sidewalk graph: one node route each, walked at a pace. Each grid step keeps where it began (`snapshot`), so the
 * drawing blends between the last two steps at any frame rate. Nothing here allocates after construction.
 */
export class FootWalkers {
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** The feet's height over the street (m): 0 but for a cop on a ladder or a roof. */
  readonly y: Float64Array;
  readonly yaw: Float64Array;
  /** The stride's phase (rad, a whole stride per 2π): the civilians' per metre at a walk, never faster than `RUN_STRIDES_PER_SECOND`. */
  readonly stride: Float64Array;
  /** Metres per second over the last advance. */
  readonly speed: Float64Array;
  private readonly graph: WalkGraph;
  private readonly clear: LineOfSight | null;
  private readonly route: Uint16Array;
  private readonly routeCount: Uint16Array;
  private readonly routeAt: Uint16Array;
  private readonly fromY: Float64Array;
  /** The roofs somebody up there walks on; none without any. */
  roofs: { holds(x: number, z: number, y: number): boolean } | null = null;
  /** The low things somebody who runs gets over; none without any. */
  hurdles: Hurdles | null = null;
  /** How fast each goes over them, by the pace they run at: 1, or less for a child, the old and the drunk. */
  readonly nimble: Float64Array;
  /** Per walker over something: the metres left till she runs on (0: none) now and as the step began, those past its near edge, and how fast (m/s) she goes before that edge and after it. */
  private readonly hopLeft: Float64Array;
  private readonly fromHopLeft: Float64Array;
  private readonly hopPast: Float64Array;
  private readonly hopRise: Float64Array;
  private readonly hopPace: Float64Array;
  private readonly fromX: Float64Array;
  private readonly fromZ: Float64Array;
  private readonly fromYaw: Float64Array;
  private readonly fromStride: Float64Array;

  /** `clear`: whether a person at one point sees one at another past the buildings (null: open ground): a walker leaves the graph only along a line it holds. */
  constructor(graph: WalkGraph, count: number, clear: LineOfSight | null) {
    this.graph = graph;
    this.clear = clear;
    this.x = new Float64Array(count);
    this.z = new Float64Array(count);
    this.y = new Float64Array(count);
    this.fromY = new Float64Array(count);
    this.yaw = new Float64Array(count);
    this.stride = Float64Array.from({ length: count }, (_, walker) => walker * OUT_OF_STEP);
    this.fromX = new Float64Array(count);
    this.fromZ = new Float64Array(count);
    this.fromYaw = new Float64Array(count);
    this.fromStride = this.stride.slice();
    this.speed = new Float64Array(count);
    this.nimble = new Float64Array(count).fill(1);
    this.hopLeft = new Float64Array(count);
    this.fromHopLeft = new Float64Array(count);
    this.hopPast = new Float64Array(count);
    this.hopRise = new Float64Array(count);
    this.hopPace = new Float64Array(count);
    this.route = new Uint16Array(count * MAX_ROUTE_NODES);
    this.routeCount = new Uint16Array(count);
    this.routeAt = new Uint16Array(count);
  }

  /** Stands `walker` at (x, z), its feet `y` m over the street, at once: the drawing does not slide it there. */
  place(walker: number, x: number, z: number, y = 0): void {
    this.x[walker] = x;
    this.z[walker] = z;
    this.y[walker] = y;
    this.fromY[walker] = y;
    this.fromX[walker] = x;
    this.fromZ[walker] = z;
    this.speed[walker] = 0;
    this.hopLeft[walker] = this.fromHopLeft[walker] = 0;
    this.halt(walker);
  }

  /** `walker`'s spot is pulled to at most `slack` m from (x, z), where it is drawn from with it; a way it had is dropped when a house is in it from there. Whether it was pulled. */
  leash(walker: number, x: number, z: number, slack: number): boolean {
    const dx = x - this.x[walker]!;
    const dz = z - this.z[walker]!;
    const gap = hypot2(dx, dz);
    if (gap <= slack) return false;
    const share = 1 - slack / gap;
    this.x[walker]! += dx * share;
    this.z[walker]! += dz * share;
    this.fromX[walker]! += dx * share;
    this.fromZ[walker]! += dz * share;
    const next = this.nextNode(walker);
    if (next >= 0 && !this.straightClear(this.x[walker]!, this.z[walker]!, this.graph.nodeX[next]!, this.graph.nodeZ[next]!)) this.halt(walker);
    return true;
  }

  /** The start of a grid step: every walker's place, heading and stride now are what the drawing blends from. */
  snapshot(): void {
    this.fromX.set(this.x);
    this.fromZ.set(this.z);
    this.fromY.set(this.y);
    this.fromYaw.set(this.yaw);
    this.fromStride.set(this.stride);
    this.fromHopLeft.set(this.hopLeft);
  }

  /** Whether `walker` is over something low, or came down from it in this step: till the next she does nothing else, whatever has become of her chase. */
  isOver(walker: number): boolean {
    return this.hopLeft[walker]! > 0 || this.fromHopLeft[walker]! > 0;
  }

  /** The step of `dt` s of everybody who is over something. */
  flyOn(dt: number): void {
    for (let walker = 0; walker < this.hopLeft.length; walker++) if (this.hopLeft[walker]! > 0) this.fly(walker, dt);
  }

  private fly(walker: number, dt: number): void {
    const before = Math.max(0, this.hopLeft[walker]! - this.hopPast[walker]!);
    const rises = Math.min(dt, before / this.hopRise[walker]!);
    const metres = Math.min(this.hopLeft[walker]!, rises * this.hopRise[walker]! + (dt - rises) * this.hopPace[walker]!);
    this.hopLeft[walker]! -= metres;
    if (this.hopLeft[walker]! < 1e-6) this.hopLeft[walker] = 0;
    this.x[walker]! += detSin(this.yaw[walker]!) * metres;
    this.z[walker]! += detCos(this.yaw[walker]!) * metres;
    this.carry(walker, metres, dt);
  }

  /** Whether something low stands between `walker` and (x, z). */
  hasHurdleTo(walker: number, x: number, z: number): boolean {
    const dx = x - this.x[walker]!;
    const dz = z - this.z[walker]!;
    const gap = hypot2(dx, dz);
    return this.hurdles !== null && gap > 0 && this.hurdles.find(this.x[walker]!, this.z[walker]!, dx / gap, dz / gap, gap, true);
  }

  /** `walker`, at `pace` m/s with `dt` s of her step left, makes for a place `gap` m off along the unit (dirX, dirZ): how far that way is free of anything low. -1 when she runs, it is on her way, and she has spent the step taking off over it or making room for it. */
  private freeWay(walker: number, dirX: number, dirZ: number, gap: number, pace: number, dt: number): number {
    const { hurdles } = this;
    const x = this.x[walker]!;
    const z = this.z[walker]!;
    if (hurdles === null || this.y[walker]! > 0 || pace <= COP_PATROL_SPEED || !hurdles.find(x, z, dirX, dirZ, LOOK, true)) return gap;
    if (gap <= hurdles.near) return Math.min(gap, Math.max(0, hurdles.near - KEEPS_OFF));
    // From beyond a bench she would only turn back to a place on it.
    if (gap < hurdles.far) return gap;
    const { faceX, faceZ } = hurdles;
    const square = dirX * faceX + dirZ * faceZ;
    const takesOff = HOP.before + pace * dt;
    if (hurdles.near * Math.min(1, square / SQUARE.cos) > takesOff) return gap;
    let wayX = dirX;
    let wayZ = dirZ;
    if (square < SQUARE.cos) {
      const aside = SQUARE.sin / Math.sqrt(1 - square * square);
      wayX = faceX * SQUARE.cos + (dirX - square * faceX) * aside;
      wayZ = faceZ * SQUARE.cos + (dirZ - square * faceZ) * aside;
      // Past its end there is nothing to turn to.
      if (!hurdles.find(x, z, wayX, wayZ, takesOff, true)) {
        wayX = dirX;
        wayZ = dirZ;
        hurdles.find(x, z, wayX, wayZ, LOOK, true);
      }
    }
    const { near, far } = hurdles;
    const room = ROOM_TO_RISE + 0.01 - near;
    const back = Math.min(room, pace * dt);
    const isClearFromBack = near < ROOM_TO_RISE && this.straightClear(x, z, x - wayX * back, z - wayZ * back) && this.straightClear(x - wayX * back, z - wayZ * back, x + wayX * (far + LANDS_LEAST), z + wayZ * (far + LANDS_LEAST));
    // With something else next from back there, or a post before the landing, she would run up and step back for good.
    if (isClearFromBack && hurdles.find(x - wayX * room, z - wayZ * room, wayX, wayZ, LOOK, true) && hurdles.near > ROOM_TO_RISE) {
      this.yaw[walker] = detAtan2(wayX, wayZ);
      this.x[walker] = x - wayX * back;
      this.z[walker] = z - wayZ * back;
      this.carry(walker, back, dt);
      return -1;
    }
    let lands = far + Math.max(LANDS_LEAST, Math.min(HOP.after, gap - far));
    if (hurdles.find(x + wayX * far, z + wayZ * far, wayX, wayZ, lands - far, true)) lands = far + LANDS_LEAST;
    if (!this.straightClear(x, z, x + wayX * lands, z + wayZ * lands)) return gap;
    this.yaw[walker] = detAtan2(wayX, wayZ);
    this.hopLeft[walker] = lands;
    this.hopPast[walker] = lands - near;
    const over = pace * this.nimble[walker]!;
    const rises = Math.max(this.speed[walker]! < pace / 2 ? STANDING_RISE_SECONDS : RISE_SECONDS, near / over);
    // A hair faster or slower, she is down as a step ends: a walker moves by whole steps.
    const seconds = rises + (lands - near) / over;
    const share = seconds / (dt + CRIME_STEP_SECONDS * Math.max(1, Math.round((seconds - dt) / CRIME_STEP_SECONDS)));
    this.hopPace[walker] = over * share;
    this.hopRise[walker] = (near / rises) * share;
    this.fly(walker, dt);
    return -1;
  }

  /** Where `walker` is drawn `share` (0 to 1) of the way through the step after the last one taken. */
  drawnX(walker: number, share: number): number {
    return this.fromX[walker]! + (this.x[walker]! - this.fromX[walker]!) * share;
  }

  drawnZ(walker: number, share: number): number {
    return this.fromZ[walker]! + (this.z[walker]! - this.fromZ[walker]!) * share;
  }

  drawnY(walker: number, share: number): number {
    return this.fromY[walker]! + (this.y[walker]! - this.fromY[walker]!) * share;
  }

  drawnYaw(walker: number, share: number): number {
    return this.fromYaw[walker]! + wrapPi(this.yaw[walker]! - this.fromYaw[walker]!) * share;
  }

  drawnStride(walker: number, share: number): number {
    return this.fromStride[walker]! + (this.stride[walker]! - this.fromStride[walker]!) * share;
  }

  /** `walker` covered `metres` in `dt` s: its pace, and its stride on by the metres at the stride length that pace takes. */
  carry(walker: number, metres: number, dt: number): void {
    const speed = dt > 0 ? metres / dt : 0;
    this.speed[walker] = speed;
    this.stride[walker]! += metres * (speed > 0 ? Math.min(STRIDE_RADIANS_PER_METRE, (2 * Math.PI * RUN_STRIDES_PER_SECOND) / speed) : STRIDE_RADIANS_PER_METRE);
  }

  /** The lowest-numbered node nearest (x, z), so a tie is the same on every peer. */
  nearestNode(x: number, z: number): number {
    const { nodeX, nodeZ } = this.graph;
    let best = 0;
    let bestGap = Infinity;
    for (let node = 0; node < nodeX.length; node++) {
      const gap = hypot2(nodeX[node]! - x, nodeZ[node]! - z);
      if (gap >= bestGap) continue;
      bestGap = gap;
      best = node;
    }
    return best;
  }

  /** Whether nothing solid stands between (ax, az) and (bx, bz): a walker may step straight from one to the other. */
  straightClear(ax: number, az: number, bx: number, bz: number): boolean {
    return this.clear === null || this.clear(ax, az, bx, bz);
  }

  /**
   * The nearest node (the lowest on a tie) a straight step from (x, z) reaches without crossing a building; the plain nearest node when none is in the clear.
   * Nodes are tried nearest first (`clear` costs a sight line each, and in index order most of the graph is tried before a near node is), and the plain scan takes over after `SEEN_TRIES` blocked ones.
   */
  nearestSeenNode(x: number, z: number): number {
    if (this.clear === null) return this.nearestNode(x, z);
    const { nodeX, nodeZ } = this.graph;
    let tried = -1;
    let triedGap = -1;
    for (let round = 0; round < SEEN_TRIES; round++) {
      let next = -1;
      let nextGap = Infinity;
      for (let node = 0; node < nodeX.length; node++) {
        const gap = hypot2(nodeX[node]! - x, nodeZ[node]! - z);
        if (gap < triedGap || (gap === triedGap && node <= tried) || gap >= nextGap) continue;
        nextGap = gap;
        next = node;
      }
      if (next < 0) break;
      if (this.clear(x, z, nodeX[next]!, nodeZ[next]!)) return next;
      tried = next;
      triedGap = nextGap;
    }
    return this.scanSeenNode(x, z);
  }

  /** `nearestSeenNode` by one pass over every node: the nearest in the clear, in node order. */
  private scanSeenNode(x: number, z: number): number {
    const { nodeX, nodeZ } = this.graph;
    let seen = -1;
    let seenGap = Infinity;
    let any = 0;
    let anyGap = Infinity;
    for (let node = 0; node < nodeX.length; node++) {
      const gap = hypot2(nodeX[node]! - x, nodeZ[node]! - z);
      if (gap < anyGap) {
        anyGap = gap;
        any = node;
      }
      if (gap >= seenGap || !this.clear!(x, z, nodeX[node]!, nodeZ[node]!)) continue;
      seenGap = gap;
      seen = node;
    }
    return seen >= 0 ? seen : any;
  }

  /** Plans the cheapest walk from where `walker` stands to `toNode` under `fear`; false (route cleared) when there is none. */
  plan(walker: number, finder: PathFinder, toNode: number, fear: Float32Array, fearWeight: number): boolean {
    const first = walker * MAX_ROUTE_NODES;
    const count = finder.find(this.nearestSeenNode(this.x[walker]!, this.z[walker]!), toNode, fear, fearWeight, this.route, first, MAX_ROUTE_NODES);
    this.routeCount[walker] = count;
    this.routeAt[walker] = count >= 2 && this.startsPastFirst(walker, first) ? 1 : 0;
    return count > 0;
  }

  /** A route of the one node `node`. */
  goToNode(walker: number, node: number): void {
    this.route[walker * MAX_ROUTE_NODES] = node;
    this.routeCount[walker] = 1;
    this.routeAt[walker] = 0;
  }

  halt(walker: number): void {
    this.routeCount[walker] = 0;
    this.routeAt[walker] = 0;
  }

  hasRoute(walker: number): boolean {
    return this.routeAt[walker]! < this.routeCount[walker]!;
  }

  /** The node `walker` walks to next, or -1 with no route. */
  nextNode(walker: number): number {
    return this.hasRoute(walker) ? this.route[walker * MAX_ROUTE_NODES + this.routeAt[walker]!]! : -1;
  }

  /** The last node of the route, or -1 with none. */
  routeEnd(walker: number): number {
    return this.routeCount[walker]! === 0 ? -1 : this.route[walker * MAX_ROUTE_NODES + this.routeCount[walker]! - 1]!;
  }

  /** How far (m) it is for `walker` along its route and from there straight to (x, z). */
  metresTo(walker: number, x: number, z: number): number {
    const { nodeX, nodeZ } = this.graph;
    const first = walker * MAX_ROUTE_NODES;
    let atX = this.x[walker]!;
    let atZ = this.z[walker]!;
    let metres = 0;
    for (let at = this.routeAt[walker]!; at < this.routeCount[walker]!; at++) {
      const node = this.route[first + at]!;
      metres += hypot2(nodeX[node]! - atX, nodeZ[node]! - atZ);
      atX = nodeX[node]!;
      atZ = nodeZ[node]!;
    }
    return metres + hypot2(x - atX, z - atZ);
  }

  /** Walks `distance` metres of the route in `dt` s (the pace read off by `speed`); stands still with no route. */
  advance(walker: number, distance: number, dt: number): void {
    const { nodeX, nodeZ } = this.graph;
    const first = walker * MAX_ROUTE_NODES;
    let remaining = distance;
    let moved = 0;
    while (remaining > 0 && this.routeAt[walker]! < this.routeCount[walker]!) {
      const node = this.route[first + this.routeAt[walker]!]!;
      const dx = nodeX[node]! - this.x[walker]!;
      const dz = nodeZ[node]! - this.z[walker]!;
      const gap = hypot2(dx, dz);
      if (gap > 0) this.yaw[walker] = detAtan2(dx, dz);
      if (gap > 0 && this.freeWay(walker, dx / gap, dz / gap, gap, distance / dt, (remaining / distance) * dt) < 0) return;
      if (gap <= remaining) {
        this.x[walker] = nodeX[node]!;
        this.z[walker] = nodeZ[node]!;
        remaining -= gap;
        moved += gap;
        this.routeAt[walker]! += 1;
        continue;
      }
      const share = remaining / gap;
      this.x[walker]! += dx * share;
      this.z[walker]! += dz * share;
      moved += remaining;
      remaining = 0;
    }
    this.carry(walker, moved, dt);
  }

  /** Steps `distance` metres straight toward (x, z), off the graph, for the last metres of a run. */
  moveToward(walker: number, x: number, z: number, distance: number, dt: number): void {
    const dx = x - this.x[walker]!;
    const dz = z - this.z[walker]!;
    const gap = hypot2(dx, dz);
    const free = gap > 0 ? this.freeWay(walker, dx / gap, dz / gap, gap, distance / dt, dt) : 0;
    if (free < 0) return;
    const step = Math.min(free, distance);
    if (gap > 0) {
      this.x[walker]! += (dx / gap) * step;
      this.z[walker]! += (dz / gap) * step;
      this.yaw[walker] = detAtan2(dx, dz);
    }
    this.carry(walker, step, dt);
  }

  /** Whether `walker` may step to (x, z): nothing solid in between, nor from there to the corner it walks to next; up on the roofs, that one holds it there. */
  canStep(walker: number, x: number, z: number): boolean {
    if (this.isOver(walker)) return false;
    if (this.y[walker]! > 0) return this.roofs?.holds(x, z, this.y[walker]!) === true;
    if (!this.straightClear(this.x[walker]!, this.z[walker]!, x, z)) return false;
    if (!this.hasRoute(walker)) return true;
    const next = this.nextNode(walker);
    return this.straightClear(x, z, this.graph.nodeX[next]!, this.graph.nodeZ[next]!);
  }

  /** `walker` steps aside to (x, z) in this step of `dt` s, facing as it does: its feet go as far as it moves. */
  shift(walker: number, x: number, z: number, dt: number): void {
    const metres = hypot2(x - this.x[walker]!, z - this.z[walker]!);
    this.x[walker] = x;
    this.z[walker] = z;
    this.stride[walker]! += metres * STRIDE_RADIANS_PER_METRE;
    this.speed[walker] = Math.max(this.speed[walker]!, metres / dt);
  }

  /** Turns `walker` to face (x, z). */
  face(walker: number, x: number, z: number): void {
    const dx = x - this.x[walker]!;
    const dz = z - this.z[walker]!;
    if (dx !== 0 || dz !== 0) this.yaw[walker] = detAtan2(dx, dz);
  }

  /** A route from the nearest node starts past it when the walker already stands nearer the second node than the first is. */
  private startsPastFirst(walker: number, first: number): boolean {
    const { nodeX, nodeZ } = this.graph;
    const start = this.route[first]!;
    const next = this.route[first + 1]!;
    return hypot2(this.x[walker]! - nodeX[next]!, this.z[walker]! - nodeZ[next]!) < hypot2(nodeX[start]! - nodeX[next]!, nodeZ[start]! - nodeZ[next]!);
  }
}
