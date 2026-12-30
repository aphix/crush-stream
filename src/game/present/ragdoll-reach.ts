import type { RigidBody } from "@dimforge/rapier3d-simd";
import { hypot3 } from "../kernel/physics-core.js";
import { readLinvel, readRotation, readTranslation } from "../kernel/rapier.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { type Doll, PARTS } from "./ragdoll-body.ts";
import { SLOTS } from "./ragdoll-config.ts";
import { BOX_FLOATS } from "./ragdoll-proxy.ts";

/** How far (m) a part may stray from its foreseen way before the boxes are chosen again: gravity and a swinging limb stay inside it for a frame, a hit does not. */
const STRAY = 0.1;
/** A box left out stays at least this far (m) from every part: whoever leaves a door seated is clear of his car only at that distance (`CarProxies.clearOf`). */
export const KEPT_OFF = 0.1;
/** A box already in the world stays until it is this much (m) farther off: to put one in costs more than to keep it a few frames. */
const KEPT_IN = 0.25;
/** How far (m) past a sunk part's way out `Untangle` looks for something in it. */
const PAST_EXIT = 0.06;

const PARTS_MOST = SLOTS * PARTS.length;
/** A part's ball in a car's frame: its middle, and how far from it the part's own middle may go. */
const BALL = 4;

/** The car's frame now: its place, then the rows that turn a world direction into it. */
const _frame = new Float64Array(12);
const _pose = new Float64Array(7);
const _to = new Float64Array(3);

function setFrame(pose: ArrayLike<number>, o: number): void {
  const x = pose[o + 3]!;
  const y = pose[o + 4]!;
  const z = pose[o + 5]!;
  const w = pose[o + 6]!;
  _frame[0] = pose[o]!;
  _frame[1] = pose[o + 1]!;
  _frame[2] = pose[o + 2]!;
  _frame[3] = 1 - 2 * (y * y + z * z);
  _frame[4] = 2 * (x * y + w * z);
  _frame[5] = 2 * (x * z - w * y);
  _frame[6] = 2 * (x * y - w * z);
  _frame[7] = 1 - 2 * (x * x + z * z);
  _frame[8] = 2 * (y * z + w * x);
  _frame[9] = 2 * (x * z + w * y);
  _frame[10] = 2 * (y * z - w * x);
  _frame[11] = 1 - 2 * (x * x + y * y);
}

/** World point `o` of `at`, `ahead` s on at its `speed`, in the car's frame (`setFrame`) into `out` at `to`. */
function intoFrame(at: Float64Array, speed: Float64Array, o: number, ahead: number, out: Float64Array, to: number): void {
  const x = at[o]! + speed[o]! * ahead - _frame[0]!;
  const y = at[o + 1]! + speed[o + 1]! * ahead - _frame[1]!;
  const z = at[o + 2]! + speed[o + 2]! * ahead - _frame[2]!;
  out[to] = _frame[3]! * x + _frame[4]! * y + _frame[5]! * z;
  out[to + 1] = _frame[6]! * x + _frame[7]! * y + _frame[8]! * z;
  out[to + 2] = _frame[9]! * x + _frame[10]! * y + _frame[11]! * z;
}

/**
 * Which boxes of a car's proxy a thrown dummy's parts can touch before the frame's steps are done. Each part gets a ball in the car's frame round the way it is foreseen to go (`foresee`);
 * a box none of them reaches is out of reach for as long as every part's middle keeps to its ball, which `strayed` asks before each step.
 */
export class PartReach {
  /** Per part, how long it has been stuck in something (`Untangle.held`), which then looks for a way out as long as the part. */
  private readonly sunk: ArrayLike<number>;
  private dolls: readonly Doll[] = [];
  /** The thrown parts out this frame (slot × `PARTS.length` + part). */
  private readonly parts = new Int32Array(PARTS_MOST);
  private partN = 0;
  private readonly at = new Float64Array(PARTS_MOST * 3);
  private readonly speed = new Float64Array(PARTS_MOST * 3);
  /** Where each of `parts` is in the frame of the car being chosen for. */
  private readonly from = new Float64Array(PARTS_MOST * 3);
  private readonly balls = new Float32Array(MAX_CARS * PARTS_MOST * BALL);
  /** The balls of the car being chosen for that come near it at all: middle, and the reach (m) of the part's surface. */
  private readonly near = new Float64Array(PARTS_MOST * BALL);
  private nearN = 0;
  /** The seconds of steps the boxes are chosen for, and how far (m) from its frame's middle the car's farthest box reaches. Fields: a double handed to a call is boxed. */
  ahead = 0;
  hull = 0;

  constructor(sunk: ArrayLike<number>) {
    this.sunk = sunk;
  }

  /** The thrown dummies out this frame, a walker's body not among them: whom the rest is about. */
  gather(dolls: readonly Doll[]): void {
    this.dolls = dolls;
    this.partN = 0;
    for (let s = 0; s < dolls.length; s++) {
      if (!dolls[s]!.live || dolls[s]!.driven) continue;
      for (let k = 0; k < PARTS.length; k++) this.parts[this.partN++] = s * PARTS.length + k;
    }
  }

  /** Where every thrown part is now, and with `speeds` how fast it goes. */
  look(speeds: boolean): void {
    for (let n = 0; n < this.partN; n++) {
      const part = this.parts[n]!;
      const body = this.dolls[Math.floor(part / PARTS.length)]!.bodies[part % PARTS.length]!;
      readTranslation(body, this.at, part * 3);
      if (speeds) readLinvel(body, this.speed, part * 3);
    }
  }

  /** The balls of car `i`, whose `body` goes to the pose at `o` of `aim` within `ahead` s; those that come near it (`hull`) are the ones `reaches` asks. */
  foresee(i: number, body: RigidBody, aim: ArrayLike<number>, o: number): void {
    this.nearN = 0;
    this.frameOf(body);
    for (let n = 0; n < this.partN; n++) intoFrame(this.at, this.speed, this.parts[n]! * 3, 0, this.from, n * 3);
    setFrame(aim, o);
    for (let n = 0; n < this.partN; n++) {
      const part = this.parts[n]!;
      const d = this.dolls[Math.floor(part / PARTS.length)]!;
      intoFrame(this.at, this.speed, part * 3, this.ahead, _to, 0);
      const b = (i * PARTS_MOST + part) * BALL;
      this.close(n, b);
      // Apart from the car he was thrown from he passes through it; only one who left it seated is measured against its boxes.
      if (d.apart === i && !d.early) this.balls[b + 3] = Infinity;
      else this.keepNear(d, part, b);
    }
  }

  /** The ball at `b` closed round the way of the `n`th part, from `from` to `_to`. */
  private close(n: number, b: number): void {
    const { balls, from } = this;
    const x = (_to[0]! - from[n * 3]!) / 2;
    const y = (_to[1]! - from[n * 3 + 1]!) / 2;
    const z = (_to[2]! - from[n * 3 + 2]!) / 2;
    balls[b] = from[n * 3]! + x;
    balls[b + 1] = from[n * 3 + 1]! + y;
    balls[b + 2] = from[n * 3 + 2]! + z;
    balls[b + 3] = hypot3(x, y, z) + STRAY;
  }

  private keepNear(d: Doll, part: number, b: number): void {
    const { balls, near, hull } = this;
    const h = d.rig.parts[part % PARTS.length]!.h;
    const size = d.size * hypot3(h[0], h[1], h[2]);
    const reach = balls[b + 3]! + size + KEPT_OFF + (this.sunk[part]! > 0 ? 2 * size + PAST_EXIT : 0);
    if (hypot3(balls[b]!, balls[b + 1]!, balls[b + 2]!) > hull + reach + KEPT_IN) return;
    const n = this.nearN++ * BALL;
    near[n] = balls[b]!;
    near[n + 1] = balls[b + 1]!;
    near[n + 2] = balls[b + 2]!;
    near[n + 3] = reach;
  }

  private frameOf(body: RigidBody): void {
    readTranslation(body, _pose, 0);
    readRotation(body, _pose, 3);
    setFrame(_pose, 0);
  }

  /** Whether any part has left its ball of car `i`: its boxes are to be chosen again. */
  strayed(i: number, body: RigidBody): boolean {
    this.frameOf(body);
    for (let n = 0; n < this.partN; n++) {
      const part = this.parts[n]!;
      const b = (i * PARTS_MOST + part) * BALL;
      intoFrame(this.at, this.speed, part * 3, 0, _to, 0);
      const x = _to[0]! - this.balls[b]!;
      const y = _to[1]! - this.balls[b + 1]!;
      const z = _to[2]! - this.balls[b + 2]!;
      const goes = this.balls[b + 3]!;
      if (x * x + y * y + z * z > goes * goes) return true;
    }
    return false;
  }

  /** Whether a part `foresee` found near its car can touch the cuboid at `o` of `boxes` (`BOX_FLOATS`), which is within `rad` m of its middle; `held`: it is in the world. */
  reaches(boxes: Float64Array, o: number, rad: number, held: boolean): boolean {
    const more = held ? KEPT_IN : 0;
    for (let n = 0; n < this.nearN * BALL; n += BALL) {
      const reach = this.near[n + 3]! + more;
      const x = this.near[n]! - boxes[o]!;
      const y = this.near[n + 1]! - boxes[o + 1]!;
      const z = this.near[n + 2]! - boxes[o + 2]!;
      if (x * x + y * y + z * z < (reach + rad) * (reach + rad) && gapSquared(boxes, o, x, y, z) < reach * reach) return true;
    }
    return false;
  }
}

/** The squared distance (m²) from the cuboid at `o` of `boxes` to the point (x, y, z) from its middle, both in the car's frame. */
function gapSquared(boxes: Float64Array, o: number, x: number, y: number, z: number): number {
  const qx = -boxes[o + BOX_FLOATS - 4]!;
  const qy = -boxes[o + BOX_FLOATS - 3]!;
  const qz = -boxes[o + BOX_FLOATS - 2]!;
  const qw = boxes[o + BOX_FLOATS - 1]!;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  const ex = Math.max(Math.abs(x + qw * tx + qy * tz - qz * ty) - boxes[o + 3]!, 0);
  const ey = Math.max(Math.abs(y + qw * ty + qz * tx - qx * tz) - boxes[o + 4]!, 0);
  const ez = Math.max(Math.abs(z + qw * tz + qx * ty - qy * tx) - boxes[o + 5]!, 0);
  return ex * ex + ey * ey + ez * ez;
}
