import type { Cuboid, Ray, RayColliderHit, RigidBody, World } from "@dimforge/rapier3d-simd";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { Rapier } from "../kernel/rapier.ts";
import { NO_FLOOR } from "../world/ground.ts";
import { PR_COS, PR_HX, PR_HZ, PR_SIN, PR_WALL, PR_X, PR_Z } from "../world/prism.ts";
import { armedSolids, P_STRIDE, WALL } from "../world/surfaces.ts";
import { SIGHT_GROUPS } from "./ragdoll-config.ts";

/** Room for a man standing (m): half his breadth, half his height and half his depth, a hair under the body's own, and how far over the floor it begins (a kerb's or a sill's lip is no lack of room). */
const STAND_ACROSS = 0.2;
const STAND_HALF = 0.78;
const STAND_DEEP = 0.13;
const STAND_CLEAR = 0.12;
/** A probe ahead is a plate this thick (half, m), so it starts inside his own chest. */
const PLATE = 0.01;

/** What he stands on turns over when it rolls or pitches faster than this (rad/s) and its top is steeper than this (the upward share of its normal, 40 degrees). */
const TIPS_RATE = 0.2;
const TIPS_STEEP = 0.77;
const _at = { x: 0, y: 0, z: 0 };
const _turn = { x: 0, y: 0, z: 0, w: 1 };
const _way = { x: 0, y: 0, z: 0 };
const _span = new Float64Array(2);
/** A heel stands this far (m) behind his middle, and a toe as far before it. */
const HEEL = 0.12;

/** Whether a way from `from` to `to` along one axis of a box of half extent `half` is within it, the share of it that is in `_span`. */
function within(from: number, to: number, half: number): boolean {
  const go = to - from;
  if (go === 0) return Math.abs(from) <= half;
  const a = (-half - from) / go;
  const b = (half - from) / go;
  _span[0] = Math.max(_span[0]!, Math.min(a, b));
  _span[1] = Math.min(_span[1]!, Math.max(a, b));
  return _span[0]! <= _span[1]!;
}

/** What stands round a walker in the dummies' world: its fixed solids and floors, the props on their spots and the cars, never a dummy or a thing that lies about. */
export class Reach {
  private R: Rapier | null = null;
  private world: World | null = null;
  private ray: Ray | null = null;
  private box: Cuboid | null = null;
  /** The car `drift` last found. */
  private carrier: RigidBody | null = null;

  load(R: Rapier, world: World): void {
    this.R = R;
    this.world = world;
    this.carrier = null;
    this.ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    this.box = new R.Cuboid(1, 1, 1);
  }

  /** The highest top (m) straight under (x, z) between heights `from` and `to`: `NO_FLOOR` for none, Infinity where `from` is inside a solid. */
  top(x: number, z: number, from: number, to: number): number {
    const hit = this.down(x, from, z, from - to);
    if (hit === null) return NO_FLOOR;
    return hit.timeOfImpact === 0 ? Infinity : from - hit.timeOfImpact;
  }

  /** The higher top (m) under a man's heel and his toe at (x, z), facing `yaw`, between heights `from` and `to`: over a gap no foot falls into (a car's between its shoulder and its cabin) they still stand; `NO_FLOOR` where there is none. */
  footing(x: number, z: number, yaw: number, from: number, to: number): number {
    let best = NO_FLOOR;
    for (let foot = -1; foot <= 1; foot += 2) {
      const top = this.top(x + detSin(yaw) * foot * HEEL, z + detCos(yaw) * foot * HEEL, from, to);
      if (top !== Infinity) best = Math.max(best, top);
    }
    return best;
  }

  /** The top (m) a man can stand on under (x, z) between heights `from` and `to`, with room over it for all of him; `NO_FLOOR` where there is none. */
  standTop(x: number, z: number, from: number, to: number): number {
    const top = this.top(x, z, from, to);
    if (!Number.isFinite(top)) return NO_FLOOR;
    return this.free(x, top + STAND_CLEAR + STAND_HALF, z, 0, STAND_ACROSS, STAND_HALF, STAND_DEEP) ? top : NO_FLOOR;
  }

  /** How far (m, at most `most`) straight ahead of (x, z), facing `yaw`, the first solid stands between heights `low` and `high`, `across` m to either side of him. */
  ahead(x: number, z: number, yaw: number, low: number, high: number, across: number, most: number): number {
    return most * this.sweep(x, (low + high) / 2, z, yaw, across, (high - low) / 2, PLATE, most * detSin(yaw), 0, most * detCos(yaw));
  }

  /** The share (0 to 1) of the way (dx, dy, dz) a box of half extents (`hx`, `hy`, `hz`), its middle at (x, y, z) and turned by `yaw`, goes before it meets something. */
  sweep(x: number, y: number, z: number, yaw: number, hx: number, hy: number, hz: number, dx: number, dy: number, dz: number): number {
    if (this.world === null) return 1;
    this.shape(x, y, z, yaw, hx, hy, hz);
    _way.x = dx;
    _way.y = dy;
    _way.z = dz;
    const hit = this.world.castShape(_at, _turn, _way, this.box!, 0, 1, true, this.R!.QueryFilterFlags.EXCLUDE_SENSORS, SIGHT_GROUPS);
    return hit === null ? 1 : Math.min(1, hit.time_of_impact);
  }

  /** Whether nothing is in a box of half extents (`hx`, `hy`, `hz`) with its middle at (x, y, z), turned by `yaw`. */
  free(x: number, y: number, z: number, yaw: number, hx: number, hy: number, hz: number): boolean {
    if (this.world === null) return true;
    this.shape(x, y, z, yaw, hx, hy, hz);
    return this.world.intersectionWithShape(_at, _turn, this.box!, this.R!.QueryFilterFlags.EXCLUDE_SENSORS, SIGHT_GROUPS) === null;
  }

  /** Whether a man standing at (x, z), his soles at `y` and facing `yaw`, is in something fixed (a wall, never a car): the world is pushing him out of it. */
  inWall(x: number, y: number, z: number, yaw: number): boolean {
    if (this.world === null) return false;
    this.shape(x, y + STAND_CLEAR + STAND_HALF, z, yaw, STAND_ACROSS, STAND_HALF, STAND_DEEP);
    return this.world.intersectionWithShape(_at, _turn, this.box!, this.R!.QueryFilterFlags.EXCLUDE_SENSORS | this.R!.QueryFilterFlags.ONLY_FIXED, SIGHT_GROUPS) !== null;
  }

  /** The speed (m/s, x and z) into `out` of what a man standing at (x, z), his soles at `y`, stands on: true and a car's, or false and nothing for what is fixed. */
  drift(x: number, y: number, z: number, out: Float64Array): boolean {
    out[0] = out[1] = 0;
    const body = this.down(x, y + STAND_CLEAR, z, 2 * STAND_CLEAR)?.collider.parent() ?? null;
    if (body === null || !body.isKinematic()) return false;
    _at.x = x;
    _at.y = y;
    _at.z = z;
    const v = body.velocityAtPoint(_at);
    out[0] = v.x;
    out[1] = v.z;
    this.carrier = body;
    return true;
  }

  /** How fast (m/s, up) the car `drift` last found carries the point (x, y, z) of it. */
  riseAt(x: number, y: number, z: number): number {
    _at.x = x;
    _at.y = y;
    _at.z = z;
    return this.carrier!.velocityAtPoint(_at).y;
  }

  /** Whether what a man standing at (x, z), his soles at `y`, stands on is turning over under him: a car whose top there is steeper than he can stand on, and still going. */
  tips(x: number, y: number, z: number): boolean {
    const body = this.down(x, y + STAND_CLEAR, z, 2 * STAND_CLEAR)?.collider.parent() ?? null;
    if (body === null || !body.isKinematic()) return false;
    const turn = body.angvel();
    // `down` has left the ray where it asked from.
    return hypot2(turn.x, turn.z) > TIPS_RATE && this.world!.castRayAndGetNormal(this.ray!, 2 * STAND_CLEAR, true, this.R!.QueryFilterFlags.EXCLUDE_SENSORS, SIGHT_GROUPS)!.normal.y < TIPS_STEEP;
  }

  /** Whether the way from (`fromX`, `fromZ`) to (`toX`, `toZ`) meets a course's wall at any height: the wall keeps him in, however he got over its top. */
  walled(fromX: number, fromZ: number, toX: number, toZ: number): boolean {
    const solids = armedSolids();
    if (solids === null) return false;
    const x = (fromX + toX) / 2;
    const z = (fromZ + toZ) / 2;
    const n = solids.prismsNear(x, z, hypot2(toX - fromX, toZ - fromZ) / 2);
    const P = solids.p;
    for (let k = 0; k < n; k++) {
      const o = solids.nearList[k]! * P_STRIDE;
      if (P[o + PR_WALL] !== WALL) continue;
      const cos = P[o + PR_COS]!;
      const sin = P[o + PR_SIN]!;
      const ax = fromX - P[o + PR_X]!;
      const az = fromZ - P[o + PR_Z]!;
      const bx = toX - P[o + PR_X]!;
      const bz = toZ - P[o + PR_Z]!;
      _span[0] = 0;
      _span[1] = 1;
      if (within(ax * cos - az * sin, bx * cos - bz * sin, P[o + PR_HX]!) && within(ax * sin + az * cos, bx * sin + bz * cos, P[o + PR_HZ]!)) return true;
    }
    return false;
  }

  /** The first thing a ray from (x, y, z) straight down meets within `depth` m. */
  private down(x: number, y: number, z: number, depth: number): RayColliderHit | null {
    if (this.world === null) return null;
    const ray = this.ray!;
    ray.origin.x = x;
    ray.origin.y = y;
    ray.origin.z = z;
    return this.world.castRay(ray, depth, true, this.R!.QueryFilterFlags.EXCLUDE_SENSORS, SIGHT_GROUPS);
  }

  private shape(x: number, y: number, z: number, yaw: number, hx: number, hy: number, hz: number): void {
    const half = this.box!.halfExtents;
    half.x = hx;
    half.y = hy;
    half.z = hz;
    _at.x = x;
    _at.y = y;
    _at.z = z;
    _turn.y = detSin(yaw / 2);
    _turn.w = detCos(yaw / 2);
  }
}
