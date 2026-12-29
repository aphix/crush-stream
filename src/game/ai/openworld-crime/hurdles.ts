import { detCos, detSin } from "../../kernel/physics-core.js";
import { PREFAB } from "../../world/constants.ts";
import { STOOP } from "../../world/openworld/openworld-facade-solids.ts";
import type { Placed, PropCollider } from "../../world/placements.ts";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { type CrowdPoses, sizeOf } from "../civilians/crowd-poses.ts";

/**
 * A runner's way over something low, as the player sprints over it (`walker-leap-plan.ts`: he leaves the ground 0.28 m and 0.2 s of his speed before it): she takes off this far (m) before it, is over it until `holds` m past
 * its near edge, goes on so over something deeper, and runs on `after` m past its far one, at the `pace` (m/s) her clip is made for.
 */
export const HOP = { before: 1.24, holds: 0.3, after: 1.16, pace: 4.8 } as const;
/** Over what stands higher than this (m) she leans on a hand, as the player does (`HANDS_FROM`). */
const HAND_FROM = 0.62;

/** Lower than this (m) is a step, higher than her waist she does not get over it, and deeper (m) neither: the player's numbers (`STEP_OVER`, `WAIST`, `DEEP_RUNNING`). */
const STEP = 0.35;
export const WAIST = 1.15;
const DEEP = 2;
/** Two things with less than this (m) between them are one: there is no room to come down. */
const NO_ROOM = 0.6;
/** What hangs over her head is not in her way (m). */
const OVERHEAD = 1.9;
/** The side (m) of a cell of the search. */
const CELL = 8;

const cellKey = (column: number, row: number): number => (column + 4096) * 8192 + row + 4096;

/** The low things of a course that somebody who runs gets over: fences, railings, benches, stones. Every machine has them, so a runner over one is drawn from her place and the way she faces alone. */
export class Hurdles {
  /** What `find` found on the line: how far along it (m) its near and its far edge are, its top (m, world), and the way straight through its near face (a unit vector). */
  near = 0;
  far = 0;
  top = 0;
  faceX = 0;
  faceZ = 1;
  private readonly solids: readonly PropCollider[];
  /** Each solid's own axes: the cosine and the sine of its yaw. */
  private readonly turned: Float64Array;
  private readonly gone: Uint8Array;
  private readonly cells = new Map<number, number[]>();
  /** The line asked about (x, z, dirX, dirZ), and on each of a solid's axes her place and her way across it and its half extent: read from here, since a number handed to a call is one more on the heap. */
  private readonly line = new Float64Array(4);
  private readonly across = new Float64Array(6);
  /** Where the line comes into the solid asked about last and leaves it. */
  private into = 0;
  private out = 0;
  private inX = 0;
  private inZ = 1;
  /** 1 when the line comes in by a face across the solid's own z. */
  private side = 0;

  /** `colliders` of the props `placed`; `gone`: 1 for one off its spot (`RaceField.knocked`, the live array). Steps are for walking up. */
  constructor(colliders: readonly PropCollider[], placed: readonly Pick<Placed, "stairs">[], gone: Uint8Array = new Uint8Array(0)) {
    this.gone = gone;
    this.solids = colliders.filter((c) => c.top > STEP && c.base < OVERHEAD && placed[c.index]!.stairs !== true && !(c.prefab === PREFAB.invisibleWall && Math.abs(c.top - STOOP.sill) < 1e-6));
    this.turned = new Float64Array(2 * this.solids.length);
    for (const [at, c] of this.solids.entries()) {
      this.turned[2 * at] = detCos(c.yaw);
      this.turned[2 * at + 1] = detSin(c.yaw);
      const reach = c.kind === "circle" ? c.r : c.hx + c.hz;
      for (let column = Math.floor((c.x - reach) / CELL); column <= Math.floor((c.x + reach) / CELL); column++) {
        for (let row = Math.floor((c.z - reach) / CELL); row <= Math.floor((c.z + reach) / CELL); row++) {
          const key = cellKey(column, row);
          const cell = this.cells.get(key);
          if (cell === undefined) this.cells.set(key, [at]);
          else cell.push(at);
        }
      }
    }
  }

  /** The nearest thing on the line from (x, z) along the unit (dirX, dirZ), at most `most` m ahead, that she can get over; false for none. With `ahead` only what begins before her, else also what she is over or has just come over. */
  find(x: number, z: number, dirX: number, dirZ: number, most: number, ahead: boolean): boolean {
    const { line } = this;
    line[0] = x;
    line[1] = z;
    line[2] = dirX;
    line[3] = dirZ;
    const least = ahead ? 0 : -HOP.after - DEEP;
    let nearest = Infinity;
    for (let pass = 0; ; pass++) {
      const near = this.near;
      const far = this.far;
      let isBlocked = false;
      const fromX = x + dirX * least;
      const fromZ = z + dirZ * least;
      const toX = x + dirX * (most + DEEP);
      const toZ = z + dirZ * (most + DEEP);
      for (let column = Math.floor(Math.min(fromX, toX) / CELL); column <= Math.floor(Math.max(fromX, toX) / CELL); column++) {
        for (let row = Math.floor(Math.min(fromZ, toZ) / CELL); row <= Math.floor(Math.max(fromZ, toZ) / CELL); row++) {
          const cell = this.cells.get(cellKey(column, row));
          if (cell === undefined) continue;
          for (let k = 0; k < cell.length; k++) {
            const solid = this.solids[cell[k]!]!;
            if (this.gone[solid.index] === 1 || !this.meets(solid, cell[k]!) || (ahead && this.into <= 0)) continue;
            if (pass > 0) {
              if (solid.top > WAIST) isBlocked ||= this.into <= this.far && this.out >= this.near;
              else if (this.into <= this.far + NO_ROOM && this.out >= this.near - NO_ROOM) this.takeIn(solid.top);
              continue;
            }
            const gap = Math.max(this.into, -this.out, 0);
            if (solid.top > WAIST || this.into > most || this.out < -HOP.after || gap >= nearest) continue;
            nearest = gap;
            this.near = this.into;
            this.far = this.out;
            this.top = solid.top;
            this.faceX = this.inX;
            this.faceZ = this.inZ;
          }
        }
      }
      if (isBlocked || nearest === Infinity) return false;
      if (pass > 0 && near === this.near && far === this.far) return this.far - this.near <= DEEP;
    }
  }

  /** The solid asked about last belongs to what is found. */
  private takeIn(top: number): void {
    if (this.into < this.near) {
      this.near = this.into;
      this.faceX = this.inX;
      this.faceZ = this.inZ;
    }
    this.far = Math.max(this.far, this.out);
    this.top = Math.max(this.top, top);
  }

  /** Whether the line passes through `solid`, number `number`, and from where to where (`into`, `out`). */
  private meets(solid: PropCollider, number: number): boolean {
    const { line, across } = this;
    const dx = line[0]! - solid.x;
    const dz = line[1]! - solid.z;
    const dirX = line[2]!;
    const dirZ = line[3]!;
    if (solid.kind === "circle") {
      const along = -(dx * dirX + dz * dirZ);
      const aside = dx * dirZ - dz * dirX;
      const half = solid.r * solid.r - aside * aside;
      if (half <= 0) return false;
      const reach = Math.sqrt(half);
      this.into = along - reach;
      this.out = along + reach;
      this.inX = dirX;
      this.inZ = dirZ;
      return true;
    }
    const cos = this.turned[2 * number]!;
    const sin = this.turned[2 * number + 1]!;
    across[0] = dx * cos - dz * sin;
    across[1] = dirX * cos - dirZ * sin;
    across[2] = solid.hx;
    across[3] = dx * sin + dz * cos;
    across[4] = dirX * sin + dirZ * cos;
    across[5] = solid.hz;
    this.into = -Infinity;
    this.out = Infinity;
    if (!this.clip(0) || !this.clip(1) || this.into >= this.out) return false;
    const sign = across[3 * this.side + 1]! < 0 ? -1 : 1;
    if (this.side === 0) {
      this.inX = sign * cos;
      this.inZ = -sign * sin;
    } else {
      this.inX = sign * sin;
      this.inZ = sign * cos;
    }
    return true;
  }

  /** The line's part between the solid's two faces on axis `side`. */
  private clip(side: number): boolean {
    const at = this.across[3 * side]!;
    const along = this.across[3 * side + 1]!;
    const half = this.across[3 * side + 2]!;
    if (Math.abs(along) < 1e-6) return Math.abs(at) < half;
    const middle = -at / along;
    const reach = half / Math.abs(along);
    if (middle - reach > this.into) {
      this.into = middle - reach;
      this.side = side;
    }
    this.out = Math.min(this.out, middle + reach);
    return true;
  }

  /** Row `row` of `poses`, over something, is drawn so from where she is on the way she faces: the clip, how far into it she is, and the top her hand goes to. False where nothing is under her any more. */
  pose(poses: CrowdPoses, row: number): boolean {
    const yaw = poses.yaw[row]!;
    if (!this.find(poses.x[row]!, poses.z[row]!, detSin(yaw), detCos(yaw), HOP.before + 1, false)) return false;
    const past = -this.near;
    const clock = (HOP.before + (past <= HOP.holds ? past : Math.max(HOP.holds, -this.far))) / HOP.pace;
    poses.activity[row] = this.top > HAND_FROM ? ACTIVITY.vault : ACTIVITY.hop;
    poses.activityClock[row] = Math.max(0, clock);
    poses.activityLeft[row] = Math.max(0, (HOP.before + HOP.after) / HOP.pace - clock);
    // The drawing makes her body as small as she is, and her leap with it.
    poses.floorY[row] = this.top / sizeOf(poses, row);
    return true;
  }
}
