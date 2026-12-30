import type { SagSkin, TyreSize } from "../deform/tyre-sag-kernel.ts";
import { FALL, HELD_ELEMENTS } from "./tyre-carried.ts";

/** How far (m) a triangle spanning a tyre's top must stand over it: twice the 5 mm the drawn skin keeps over a tyre, so a stretched triangle's chord is lifted before it dips through. */
export const SAG_CLEAR = 0.01;
/** The share of the tread's half width past its edge, and of the radius inside the read's end along the road, over which the sag read fades. */
export const SAG_EDGE_FADE = 0.1;

/** How far (m) a wheel's hub may go from where its triangles were listed before they are listed again: about an arch's working travel over a few frames. */
const HUB_ROOM = 0.03;
/** The same for its axle and the two directions across it (of a unit vector): 3 degrees of steer or camber. */
const TURN_ROOM = 0.05;
/** How far (m) a point of its triangles may go from where it stood when they were listed: most of a crush's writes move the skin over a tyre by less. */
const SKIN_ROOM = 0.004;
/** How much (m) its radius and tread may grow meanwhile, together: a pose is read to a millimetre, and its scale with it. */
const RIM_ROOM = 0.002;
/** Over the rounding (some 1e-15 m) between a bound here and the kernel's own read of a point. */
const ROUNDING = 1e-6;
/** The share of the radius out along the road a tangent is taken to: farther out the arc's slope multiplies the room a corner needs. */
const TANGENT_OUT = 0.7;
/** An axle tilted further than this (its unit vector's height) may lower a point beside the tread as it is lifted, so the fall there is not counted on. */
const TILT_MOST = 0.5;
/** Triangles a list has room for at first: most wheels of a wreck keep under it. */
const LEAST_TRIANGLES = 64;

/** Where a wheel's numbers lie in its frame: hub, unit axle, the road's direction across it, up between them, the radius, and the tread's read edge. */
const HUB = 0;
const AXLE = 3;
const ROAD = 6;
const UP = 9;
const RADIUS = 12;
const EDGE = 13;
const FRAME_LENGTH = 14;

/** The wheel's frame as last read, and per corner of the triangle in hand how it stands in it and how far (m) any of that may move while the list stands. */
const _frame = new Float64Array(FRAME_LENGTH);
const _ahead = new Float64Array(3);
const _side = new Float64Array(3);
const _along = new Float64Array(3);
const _up = new Float64Array(3);
const _stray = new Float64Array(3);

function readFrame(heldAt: Float64Array, w: number, tyre: TyreSize): void {
  const o = w * HELD_ELEMENTS.length;
  const x = heldAt[o]!;
  const y = heldAt[o + 1]!;
  const z = heldAt[o + 2]!;
  const scale = Math.sqrt(x * x + y * y + z * z);
  const ax = x / scale;
  const ay = y / scale;
  const az = z / scale;
  const flat = Math.sqrt(ax * ax + az * az);
  const fx = -az / flat;
  const fz = ax / flat;
  _frame[HUB] = heldAt[o + 3]!;
  _frame[HUB + 1] = heldAt[o + 4]!;
  _frame[HUB + 2] = heldAt[o + 5]!;
  _frame[AXLE] = ax;
  _frame[AXLE + 1] = ay;
  _frame[AXLE + 2] = az;
  _frame[ROAD] = fx;
  _frame[ROAD + 1] = 0;
  _frame[ROAD + 2] = fz;
  _frame[UP] = -fz * ay;
  _frame[UP + 1] = flat;
  _frame[UP + 2] = fx * ay;
  _frame[RADIUS] = tyre.r * scale;
  _frame[EDGE] = tyre.halfW * scale * (1 + SAG_EDGE_FADE);
}

/** Whether the three numbers at `o` of `_frame` stand within `room` of `from`'s; not for a NaN. */
function within(from: Float64Array, o: number, room: number): boolean {
  const x = _frame[o]! - from[o]!;
  const y = _frame[o + 1]! - from[o + 1]!;
  const z = _frame[o + 2]! - from[o + 2]!;
  return x * x + y * y + z * z <= room * room;
}

function frameCorner(pos: Float32Array, i: number, k: number): void {
  const dx = pos[i]! - _frame[HUB]!;
  const dy = pos[i + 1]! - _frame[HUB + 1]!;
  const dz = pos[i + 2]! - _frame[HUB + 2]!;
  _ahead[k] = dx * _frame[ROAD]! + dz * _frame[ROAD + 2]!;
  _side[k] = dx * _frame[ROAD + 2]! - dz * _frame[ROAD]!;
  _along[k] = dx * _frame[AXLE]! + dy * _frame[AXLE + 1]! + dz * _frame[AXLE + 2]!;
  _up[k] = dx * _frame[UP]! + dy * _frame[UP + 1]! + dz * _frame[UP + 2]!;
  _stray[k] = HUB_ROOM + TURN_ROOM * (Math.sqrt(dx * dx + dy * dy + dz * dz) + SKIN_ROOM) + SKIN_ROOM;
}

/**
 * Whether no point of the triangle in hand can ask a corner up, at any pose in the wheel's room and however far its corners are lifted: a lift moves a point neither ahead nor, seen from above, to the side,
 * and only raises it over the tyre. `none`: the share of the radius the read ends at. False for a corner that is NaN.
 */
function asksNothing(none: number): boolean {
  let ahead = Infinity;
  let behind = Infinity;
  let right = Infinity;
  let left = Infinity;
  let lowest = Infinity;
  for (let k = 0; k < 3; k++) {
    const stray = _stray[k]!;
    ahead = Math.min(ahead, _ahead[k]! - stray);
    behind = Math.min(behind, -_ahead[k]! - stray);
    right = Math.min(right, _side[k]! - stray);
    left = Math.min(left, -_side[k]! - stray);
    lowest = Math.min(lowest, _up[k]! - stray);
  }
  const r = _frame[RADIUS]!;
  if (Math.max(ahead, behind) > none * r + RIM_ROOM + ROUNDING) return true;
  const tilt = Math.abs(_frame[AXLE + 1]!) + TURN_ROOM;
  // A point read inside the tread's edge at height `h` over the hub stands at most the edge and `tilt * |h|` to the side.
  if (Math.max(right, left) > _frame[EDGE]! + RIM_ROOM + ROUNDING + tilt * Math.max(r + RIM_ROOM + SAG_CLEAR, -lowest)) return true;
  // The tyre's surface is an arc that falls off past the tread: it stands under each of its tangent planes.
  const at = Math.max(-TANGENT_OUT * r, Math.min(TANGENT_OUT * r, (_ahead[0]! + _ahead[1]! + _ahead[2]!) / 3));
  const root = Math.sqrt(r * r - at * at);
  const slope = at / root;
  const halfW = _frame[EDGE]! / (1 + SAG_EDGE_FADE);
  const along = (_along[0]! + _along[1]! + _along[2]!) / 3;
  const fall = tilt > TILT_MOST || Math.abs(along) <= halfW ? 0 : along > 0 ? FALL : -FALL;
  const strays = 1 + Math.abs(slope) + Math.abs(fall);
  let least = Infinity;
  for (let k = 0; k < 3; k++) least = Math.min(least, _up[k]! + slope * _ahead[k]! + fall * _along[k]! - strays * _stray[k]!);
  return least > (r * r) / root + Math.abs(fall) * halfW + SAG_CLEAR + RIM_ROOM + ROUNDING;
}

/** A buffer of `kind` twice as long as `buffer`, holding what it held. */
function doubled<T extends Float32Array | Int32Array | Uint8Array>(kind: new (length: number) => T, buffer: T): T {
  const twice = new kind(2 * buffer.length);
  twice.set(buffer);
  return twice;
}

/**
 * The triangles over one wheel's tyre that a sag pass can lift anything for: a tenth or so of those with a point resting over it. They stand while the wheel keeps within
 * `HUB_ROOM` and `TURN_ROOM` and the skin within `SKIN_ROOM` of where they were listed; their places are always the skin's as last written. Each corner is an entry of its own,
 * its place, rest and lift beside its neighbours'.
 */
export class SagNear {
  /** How many entries are in use, three a triangle: the arrays are buffers kept, longer than what they hold. */
  corners = 0;
  pos = new Float32Array(LEAST_TRIANGLES * 9);
  rest = new Float32Array(LEAST_TRIANGLES * 9);
  liftable = new Uint8Array(LEAST_TRIANGLES * 3);
  /** The welded point each corner's lift is read at and written to. */
  points = new Int32Array(LEAST_TRIANGLES * 3);
  /** The vertex each corner is. */
  private vertices = new Int32Array(LEAST_TRIANGLES * 3);
  /** Where every corner of the wheel's triangles, listed or not, stood when they were listed (x, y, z). */
  private stood = new Float32Array(0);
  /** Each corner's lift when a sag pass last read it. */
  read = new Float32Array(LEAST_TRIANGLES * 3);
  private readonly from = new Float64Array(FRAME_LENGTH).fill(NaN);
  private writes = -1;

  /** The points resting over the tyre were found again: the next hold lists its triangles again. */
  forget(): void {
    this.writes = -1;
  }

  /** The list for wheel `w` as `skin.heldAt` has it, over the skin `pos` as its write number `writes` left it. */
  follow(skin: SagSkin, pos: Float32Array, writes: number, w: number, tyre: TyreSize): void {
    const { from } = this;
    readFrame(skin.heldAt, w, tyre);
    const grew = Math.abs(_frame[RADIUS]! - from[RADIUS]!) + Math.abs(_frame[EDGE]! - from[EDGE]!);
    const wheelStands = this.writes >= 0 && grew <= RIM_ROOM && within(from, HUB, HUB_ROOM) && within(from, AXLE, TURN_ROOM) && within(from, ROAD, TURN_ROOM) && within(from, UP, TURN_ROOM);
    if (wheelStands && writes === this.writes) return;
    this.writes = writes;
    if (wheelStands && this.skinStands(skin, pos, w)) {
      for (let n = 0; n < this.corners; n++) this.place(pos, n, this.vertices[n]!);
      return;
    }
    from.set(_frame);
    this.list(skin, pos, w);
  }

  /** Whether every corner of the wheel's triangles stands within `SKIN_ROOM` of where it did when they were listed. */
  private skinStands(skin: SagSkin, pos: Float32Array, w: number): boolean {
    const { stood } = this;
    const tris = skin.overTris[w]!;
    for (let k = 0; k < skin.overTrisN[w]!; k++) {
      const v = tris[k]! * 3;
      const x = pos[v]! - stood[k * 3]!;
      const y = pos[v + 1]! - stood[k * 3 + 1]!;
      const z = pos[v + 2]! - stood[k * 3 + 2]!;
      if (!(x * x + y * y + z * z <= SKIN_ROOM * SKIN_ROOM)) return false;
    }
    return true;
  }

  private list(skin: SagSkin, pos: Float32Array, w: number): void {
    const { sagFree } = skin;
    const tris = skin.overTris[w]!;
    const none = skin.sagTop[1]!;
    this.corners = 0;
    if (this.stood.length < skin.overTrisN[w]! * 3) this.growStood(skin.overTrisN[w]!);
    const { stood } = this;
    for (let k = 0; k < skin.overTrisN[w]!; k++) for (let c = 0; c < 3; c++) stood[k * 3 + c] = pos[tris[k]! * 3 + c]!;
    for (let t = 0; t < skin.overTrisN[w]!; t += 3) {
      if (sagFree[tris[t]!]! + sagFree[tris[t + 1]!]! + sagFree[tris[t + 2]!]! > 0) continue;
      for (let k = 0; k < 3; k++) frameCorner(pos, tris[t + k]! * 3, k);
      if (asksNothing(none)) continue;
      if (this.corners === this.points.length) this.grow();
      for (let k = t; k < t + 3; k++) this.put(skin, pos, tris[k]!);
    }
  }

  private put(skin: SagSkin, pos: Float32Array, v: number): void {
    const n = this.corners++;
    this.points[n] = skin.weld[v]!;
    this.liftable[n] = skin.liftable[v]!;
    this.vertices[n] = v;
    for (let c = 0; c < 3; c++) this.rest[n * 3 + c] = skin.rest[v * 3 + c]!;
    this.place(pos, n, v);
  }

  private place(pos: Float32Array, n: number, v: number): void {
    for (let c = 0; c < 3; c++) this.pos[n * 3 + c] = pos[v * 3 + c]!;
  }

  /** Room for `corners` places and a third more: the next search may find a few more. */
  private growStood(corners: number): void {
    this.stood = new Float32Array(corners * 4);
  }

  private grow(): void {
    this.pos = doubled(Float32Array, this.pos);
    this.rest = doubled(Float32Array, this.rest);
    this.liftable = doubled(Uint8Array, this.liftable);
    this.points = doubled(Int32Array, this.points);
    this.vertices = doubled(Int32Array, this.vertices);
    this.read = doubled(Float32Array, this.read);
  }
}
