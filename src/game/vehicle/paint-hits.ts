import { hypot3 } from "../kernel/physics-core.js";

/** Small dents and bullet holes a car keeps: one more, and the oldest goes. */
export const HIT_MAX = 32;
/**
 * A hit's bytes: its rest point x, y, z (two each, low byte first, `HIT_STEP` m from -`HIT_REACH` m), its radius (mm), and its depth in `DEPTH_STEP` m with
 * `HOLED` added where something went in. The paint's shader (`present/paint-scratch.ts`) reads them as they are.
 */
export const HIT_BYTES = 8;
export const HIT_STEP = 1 / 8000;
export const HIT_REACH = 4.096;
export const RADIUS_STEP = 0.001;
export const DEPTH_STEP = 0.00025;
export const HOLED = 128;
const RADIUS_AT = 6;
const DEPTH_AT = 7;
const DEEPEST = HOLED - 1;
/** A dent struck again within this share of its radius gets deeper in place; a hole within this far (m) is the same hole. */
const SAME_DENT = 0.5;
const SAME_HOLE = 0.006;

/** What something leaves where it lands on a car's paint: how wide (m, its radius) and how deep (m) it presses it in, and whether it goes through. */
export type Dint = { readonly radius: number; readonly depth: number; readonly holed: boolean };

/** Rest coordinate `x` (m) as its two bytes' number. */
const coded = (x: number): number => Math.max(0, Math.min(0xffff, Math.round((x + HIT_REACH) / HIT_STEP)));

/**
 * The small dents (a club's, a golf ball's) and the bullet holes in a car's paint as data, oldest first: rest points, so each goes along with the door,
 * the lid or the crushed skin it is in. The body's shape is untouched and the car no wreck for them. Rides the wreck section, as the scratches do;
 * nothing in physics reads it. `version` moves on every change.
 */
export class PaintHits {
  readonly list = new Uint8Array(HIT_MAX * HIT_BYTES);
  count = 0;
  version = 0;

  /** `dint` at rest point (x, y, z): one struck there before gets deeper, else it is one more. */
  strike(x: number, y: number, z: number, dint: Dint): void {
    const depth = Math.max(1, Math.round(dint.depth / DEPTH_STEP));
    this.version++;
    const { list } = this;
    for (let at = 0; at < this.count * HIT_BYTES; at += HIT_BYTES) {
      const was = list[at + DEPTH_AT]!;
      if (was >= HOLED !== dint.holed) continue;
      const near = dint.holed ? SAME_HOLE : SAME_DENT * Math.min(dint.radius, list[at + RADIUS_AT]! * RADIUS_STEP);
      if (this.away(at, x, y, z) > near) continue;
      list[at + DEPTH_AT] = (was & HOLED) | Math.min(DEEPEST, (was & DEEPEST) + depth);
      return;
    }
    if (this.count === HIT_MAX) {
      list.copyWithin(0, HIT_BYTES);
      this.count--;
    }
    const o = this.count++ * HIT_BYTES;
    this.point(o, 0, coded(x));
    this.point(o, 1, coded(y));
    this.point(o, 2, coded(z));
    list[o + RADIUS_AT] = Math.min(255, Math.round(dint.radius / RADIUS_STEP));
    list[o + DEPTH_AT] = (dint.holed ? HOLED : 0) | Math.min(DEEPEST, depth);
  }

  /** How deep (m) the paint is pressed in at rest point (x, y, z): every hit's bowl there, added up. The shader's sum. */
  depthAt(x: number, y: number, z: number): number {
    let deep = 0;
    for (let at = 0; at < this.count * HIT_BYTES; at += HIT_BYTES) {
      const share = this.away(at, x, y, z) / (this.list[at + RADIUS_AT]! * RADIUS_STEP);
      const bowl = Math.max(0, 1 - share * share);
      deep += (this.list[at + DEPTH_AT]! & DEEPEST) * DEPTH_STEP * bowl * bowl;
    }
    return deep;
  }

  /** A repaired car. */
  clear(): void {
    if (this.count === 0) return;
    this.list.fill(0);
    this.count = 0;
    this.version++;
  }

  /** The list as `count` hits of `bytes` (a peer's or a clip's): the version moves only if it differs. */
  load(bytes: Uint8Array, count: number): void {
    if (count > HIT_MAX) throw new RangeError(`${count} hits in a car's paint, past the ${HIT_MAX} it keeps`);
    const n = count * HIT_BYTES;
    let same = count === this.count;
    for (let i = 0; same && i < n; i++) same = this.list[i] === bytes[i];
    if (same) return;
    for (let i = 0; i < this.list.length; i++) this.list[i] = i < n ? bytes[i]! : 0;
    this.count = count;
    this.version++;
  }

  private point(o: number, axis: number, code: number): void {
    this.list[o + 2 * axis] = code & 0xff;
    this.list[o + 2 * axis + 1] = code >> 8;
  }

  /** How far (m) the hit at byte `at` is from rest point (x, y, z). */
  private away(at: number, x: number, y: number, z: number): number {
    const { list } = this;
    const dx = (list[at]! | (list[at + 1]! << 8)) * HIT_STEP - HIT_REACH - x;
    const dy = (list[at + 2]! | (list[at + 3]! << 8)) * HIT_STEP - HIT_REACH - y;
    const dz = (list[at + 4]! | (list[at + 5]! << 8)) * HIT_STEP - HIT_REACH - z;
    return hypot3(dx, dy, dz);
  }
}

/** A rest point and a dint in a poke's three numbers (`POKE.dint`), exact: x, y; z and the radius; the depth, less than 0 for a hole. */
export function dintPoke(x: number, y: number, z: number, dint: Dint): readonly [number, number, number] {
  const depth = Math.max(1, Math.round(dint.depth / DEPTH_STEP));
  return [coded(x) * 0x10000 + coded(y), coded(z) * 0x100 + Math.min(255, Math.round(dint.radius / RADIUS_STEP)), dint.holed ? -depth : depth];
}

/** `dintPoke` read back into `hits`. */
export function strikeFromPoke(hits: PaintHits, a: number, b: number, c: number): void {
  const metres = (code: number): number => (code & 0xffff) * HIT_STEP - HIT_REACH;
  hits.strike(metres(Math.floor(a / 0x10000)), metres(a % 0x10000), metres(Math.floor(b / 0x100)), { radius: (b % 0x100) * RADIUS_STEP, depth: Math.abs(c) * DEPTH_STEP, holed: c < 0 });
}
