import { hypot2 } from "../../kernel/physics-core.js";
import { LADDER, overRoof, PARAPET, type Roof } from "../../world/openworld/openworld-roofs.ts";
import { wayPoint, type RoofSolids, type WayUp } from "../../world/openworld/openworld-ways-up.ts";
import { WAY, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import type { Spot } from "./offence-source.ts";

/** A cop steps from one roof to the next over a gap this wide (m), and up or down this far (m). */
const GAP = 0.35;
const STEPS_UP = 1.2;
const DROPS = 3;
const NO_WAY = 255;
const STEP_IN = 0.5;
/** Points along a side of a roof tried for a neighbour. */
const SIDE_POINTS = 8;
/** Somebody is on a roof with his feet within this far (m) of it, and hangs on a wall's ladder within this far (m) of its middle. */
const ON_ROOF = 1.1;
const ON_WAY = 2.4;
/** What stands on a roof higher than this (m) is walked round, this far (m) off; lower he steps over it. A rail thinner than this (m) he climbs. */
const STEPS_OVER = 0.5;
const ROUND = 0.3;
const THIN = 0.3;
/** An eye in the street and a chest on a roof (m over the feet), and the pace (m) a sight line is followed at to the roof's edge. */
const EYE = 1.6;
const CHEST = 1.3;
const SIGHT_PACE = 0.1;
/** A point this far (m) past the edge is clear of the building's wall. */
const CLEAR_OF_WALL = 0.5;

/** The city's roofs as somebody on foot goes over them: which touch, which way up serves which, and what is seen of them from the street. */
export class RoofRoutes {
  readonly ways: readonly WayUp[];
  private readonly solids: readonly RoofSolids[];
  /** Where one crosses from roof `from` to roof `to`: a point just over the second. */
  private readonly from: number[] = [];
  private readonly to: number[] = [];
  private readonly crossX: number[] = [];
  private readonly crossZ: number[] = [];
  /** The crossing to take first from one roof (row) to get to another (column), -1 for no way there. */
  private readonly hop: Int16Array;
  /** How many crossings that way takes, `NO_WAY` for none. */
  private readonly hops: Uint8Array;
  /** Per roof: a way down is reached from it. */
  private readonly hasWay: Uint8Array;
  /** Per way, where a cop in the street takes it: the foot of the ladder, or the front door of a house with a hatch. */
  private readonly footX: Float64Array;
  private readonly footZ: Float64Array;

  constructor(map: Pick<OpenWorldMap, "ways" | "roofs" | "places">) {
    this.ways = map.ways ?? [];
    this.solids = map.roofs ?? [];
    const roofs = this.solids.length;
    for (let a = 0; a < roofs; a++) for (let b = 0; b < roofs; b++) if (a !== b) this.join(a, b);
    this.hop = new Int16Array(roofs * roofs).fill(-1);
    this.hops = new Uint8Array(roofs * roofs).fill(NO_WAY);
    for (let roof = 0; roof < roofs; roof++) this.spread(roof);
    this.hasWay = new Uint8Array(roofs);
    for (let roof = 0; roof < roofs; roof++) this.hasWay[roof] = this.ways.some((way) => this.leads(roof, way.roof)) ? 1 : 0;
    const feet = this.ways.map((way) => (way.kind === WAY.hatch ? { x: map.places[way.place]!.doorX, z: map.places[way.place]!.doorZ } : wayPoint(way, 0, LADDER.climber)));
    this.footX = Float64Array.from(feet, ({ x }) => x);
    this.footZ = Float64Array.from(feet, ({ z }) => z);
  }

  /** One crosses from roof `a` to roof `b` in the middle of where they touch, if they do. */
  private join(a: number, b: number): void {
    const { roof } = this.solids[a]!;
    const other = this.solids[b]!.roof;
    if (other.top - roof.top > STEPS_UP || roof.top - other.top > DROPS || hypot2(roof.x - other.x, roof.z - other.z) > roof.halfDepth + roof.halfWidth + other.halfDepth + other.halfWidth) return;
    let met = 0;
    let sumX = 0;
    let sumZ = 0;
    for (let point = -SIDE_POINTS; point <= SIDE_POINTS; point++) {
      for (let side = 0; side < 4; side++) {
        const sign = side % 2 === 0 ? 1 : -1;
        const out = side < 2 ? sign * (roof.halfDepth + GAP) : (point / SIDE_POINTS) * roof.halfDepth;
        const across = side < 2 ? (point / SIDE_POINTS) * roof.halfWidth : sign * (roof.halfWidth + GAP);
        const x = roof.x + roof.cos * out + roof.sin * across;
        const z = roof.z - roof.sin * out + roof.cos * across;
        if (!overRoof(other, x, z)) continue;
        met++;
        // A step in from the edge, where the roof he leaves is no longer under him.
        const inward = side < 2 ? 0 : sign * STEP_IN;
        const onward = side < 2 ? sign * STEP_IN : 0;
        sumX += x + roof.cos * onward + roof.sin * inward;
        sumZ += z - roof.sin * onward + roof.cos * inward;
      }
    }
    if (met < 2) return;
    this.from.push(a);
    this.to.push(b);
    this.crossX.push(sumX / met);
    this.crossZ.push(sumZ / met);
  }

  /** The first crossing from `start` to every roof it leads to, nearest first. */
  private spread(start: number): void {
    const { from, to, hop } = this;
    const row = start * this.solids.length;
    const queue = [start];
    this.hops[row + start] = 0;
    for (let at = 0; at < queue.length; at++) {
      const roof = queue[at]!;
      for (let edge = 0; edge < from.length; edge++) {
        const next = to[edge]!;
        if (from[edge] !== roof || next === start || hop[row + next] !== -1) continue;
        hop[row + next] = roof === start ? edge : hop[row + roof]!;
        this.hops[row + next] = this.hops[row + roof]! + 1;
        queue.push(next);
      }
    }
  }

  /** Whether one gets from roof `a` to roof `b` over the roofs. */
  leads(a: number, b: number): boolean {
    return a === b || this.hop[a * this.solids.length + b]! >= 0;
  }

  /** Whether somebody on roof `a` who goes for roof `goal` gets no farther from it by stepping onto roof `b`. */
  isOnward(a: number, b: number, goal: number): boolean {
    const roofs = this.solids.length;
    return a === b || this.hops[b * roofs + goal]! <= (a < 0 ? NO_WAY - 1 : this.hops[a * roofs + goal]!);
  }

  /** Whether a cop goes up `way` for somebody on roof `roof`: it leads there, and he gets down again. */
  serves(way: WayUp, roof: number): boolean {
    return this.hasWay[roof] === 1 && this.leads(way.roof, roof);
  }

  /** From roof `a` toward roof `b`: the point to cross at, into `out`; false with none. */
  crossing(a: number, b: number, out: Spot): boolean {
    const edge = this.hop[a * this.solids.length + b]!;
    if (edge < 0) return false;
    out.x = this.crossX[edge]!;
    out.z = this.crossZ[edge]!;
    return true;
  }

  /** The roof somebody with his feet at (x, feet, z) is on, or whose wall's ladder he hangs on; -1 for neither. */
  roofOf(x: number, feet: number, z: number): number {
    for (let at = 0; at < this.solids.length; at++) {
      const { roof } = this.solids[at]!;
      if (Math.abs(feet - roof.top) <= ON_ROOF && overRoof(roof, x, z, -GAP)) return at;
    }
    for (let at = 0; at < this.ways.length; at++) {
      const way = this.ways[at]!;
      if (feet < way.top && hypot2(way.x - x, way.z - z) <= ON_WAY) return way.roof;
    }
    return -1;
  }

  /** The roof under a cop with his feet at (x, y, z), the highest he can step or drop to there; -1 for none. */
  under(x: number, y: number, z: number): number {
    let best = -1;
    for (let at = 0; at < this.solids.length; at++) {
      const { roof } = this.solids[at]!;
      if (roof.top - y > STEPS_UP || y - roof.top > DROPS || (best >= 0 && roof.top <= this.topOf(best)) || !overRoof(roof, x, z, -GAP)) continue;
      best = at;
    }
    return best;
  }

  /** The height (m) of roof `roof`. */
  topOf(roof: number): number {
    return this.solids[roof]!.roof.top;
  }

  /** Where a cop in the street takes way `at`, into `out`. */
  footOf(at: number, out: Spot): void {
    out.x = this.footX[at]!;
    out.z = this.footZ[at]!;
  }

  /** Whether a cop on a roof with his feet at `y` can stand at (x, z): over that roof or one he steps to, and clear of what stands on it. */
  holds(x: number, z: number, y: number): boolean {
    let isOver = false;
    for (let at = 0; at < this.solids.length; at++) {
      const { roof, boxes } = this.solids[at]!;
      if (roof.top - y > STEPS_UP || y - roof.top > DROPS || !overRoof(roof, x, z, -GAP)) continue;
      isOver = true;
      for (let box = 0; box < boxes.length; box++) {
        const { x0, x1, z0, z1, y1 } = boxes[box]!;
        if (y1 - roof.top > STEPS_OVER && x1 - x0 > THIN && z1 - z0 > THIN && x > x0 - ROUND && x < x1 + ROUND && z > z0 - ROUND && z < z1 + ROUND) return false;
      }
    }
    return isOver;
  }

  /** Where the street's sight of somebody on roof `roof` at (x, z) from (eyeX, eyeZ) passes the roof's edge, into `out`; false when the parapet or the roof hides his chest. */
  overEdge(roof: number, x: number, z: number, eyeX: number, eyeZ: number, out: Spot): boolean {
    const on: Roof = this.solids[roof]!.roof;
    const far = hypot2(eyeX - x, eyeZ - z);
    let along = 0;
    while (along < far && overRoof(on, x + ((eyeX - x) / far) * along, z + ((eyeZ - z) / far) * along)) along += SIGHT_PACE;
    const clear = (along + CLEAR_OF_WALL) / Math.max(far, 1e-6);
    out.x = x + (eyeX - x) * clear;
    out.z = z + (eyeZ - z) * clear;
    return along < far && CHEST - (on.top + CHEST - EYE) * (along / far) >= PARAPET.height;
  }
}
