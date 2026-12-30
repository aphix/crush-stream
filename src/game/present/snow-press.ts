import * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SNOW_HEIGHT } from "../vehicle/snow-relief.ts";
import { activeGround } from "../world/ground.ts";
import { heightInto, PQ_SIZE, PQ_X, PQ_Y, PQ_Z } from "../world/surfaces.ts";
import { FOOTPRINT, FP, FP_FLOATS, KIND } from "./snow-tracks.ts";

/** What takes the footprint in `FOOTPRINT` into the snow: `SkidMarks`. `agains` counts how often it has lost prints or they have been snowed on: whatever still stands in one presses it again. */
export type SnowPrinter = { print(kind: number): void; readonly agains?: number };

/** A thing that has moved this far (m), grown as much, sunk this much further (a share) or turned past this cosine presses anew. */
const STIRRED = { moved: 0.05, sunk: 0.06, turned: 0.985 } as const;
/** Further than this (m) between two frames it was put there, not dragged. */
const JUMPED = 3;
/** The ground is asked from this far (m) over a thing's middle: a car's roof or a deck above it is not what it lies on. */
export const ASK_OVER = 0.3;
/** A wheel whose axle is steeper than this lies on its face. */
const ON_ITS_FACE = 0.7;

/** Per thing: its middle and turn when last read, then its print (`FP`) and that print's kind; `deep` 0: it presses nothing. */
const POSE = 7;
const ROW = POSE + FP_FLOATS + 1;
const KIND_AT = ROW - 1;

/** What `drag` and `boxShadow` are told, in slots: a double crossing a call is boxed. */
const TOLD = new Float64Array(4);
const WAY_X = 0;
const WAY_Z = 1;
const MOVED = 2;
const SUNK = 3;

const _axis = new THREE.Matrix4();
const QUERY = new Float64Array(PQ_SIZE);

/** Whatever may come down on the snow, each thing by its key: its box against the snow's height, whoever it is. */
export class SnowPress {
  private rows: Float64Array;
  private readonly printer: SnowPrinter;

  constructor(keys: number, printer: SnowPrinter) {
    this.rows = new Float64Array(keys * ROW).fill(NaN);
    this.printer = printer;
  }

  /** Nothing lies anywhere, among `keys` things from now on. */
  reset(keys = this.rows.length / ROW): void {
    if (keys * ROW === this.rows.length) this.rows.fill(NaN);
    else this.rows = new Float64Array(keys * ROW).fill(NaN);
  }

  /** Thing `key` is gone or up in the air. */
  lift(key: number): void {
    this.rows[key * ROW] = NaN;
    this.rows[key * ROW + POSE + FP.deep] = 0;
  }

  /** Whether thing `key` is down in the snow; where its print is (x, how deep, z) goes into `out` from `from`. */
  at(key: number, out: Float64Array, from: number): boolean {
    const print = key * ROW + POSE;
    out[from] = this.rows[print + FP.x]!;
    out[from + 1] = this.rows[print + FP.deep]!;
    out[from + 2] = this.rows[print + FP.z]!;
    return out[from + 1]! > 0;
  }

  /** Every print whose thing still lies in it is laid again: the map lost it, or it has been snowed on. */
  again(): void {
    const { rows } = this;
    for (let row = 0; row < rows.length; row += ROW) {
      if (!(rows[row + POSE + FP.deep]! > 0)) continue;
      for (let at = 0; at < FP_FLOATS; at++) FOOTPRINT[at] = rows[row + POSE + at]!;
      this.printer.print(rows[row + KIND_AT]!);
    }
  }

  /** Thing `key`, a box of half sizes `half` about `at` turned by `turn` (or, `disk`, a wheel: axle x, radius y), as deep in the snow as it is; dragged, it leaves its trough. */
  touch(key: number, at: THREE.Vector3, turn: THREE.Quaternion, half: THREE.Vector3, disk: boolean): void {
    if (MATERIAL_SNOW.value === 0) return;
    const { rows } = this;
    const row = key * ROW;
    if (rows[row] === at.x && rows[row + 1] === at.y && rows[row + 2] === at.z && rows[row + 3] === turn.x && rows[row + 4] === turn.y && rows[row + 5] === turn.z && rows[row + 6] === turn.w) return;
    rows[row] = at.x;
    rows[row + 1] = at.y;
    rows[row + 2] = at.z;
    rows[row + 3] = turn.x;
    rows[row + 4] = turn.y;
    rows[row + 5] = turn.z;
    rows[row + 6] = turn.w;
    this.leave(key, shadowOf(at, turn, half, disk));
  }

  /** `FOOTPRINT` is thing `key`'s now, of `kind`, `deep` 0 for none: printed if it is another than its last, with the trough it was dragged in from there. */
  leave(key: number, kind: number): void {
    const { rows } = this;
    const row = key * ROW;
    const last = row + POSE;
    if (FOOTPRINT[FP.deep]! <= 0) {
      rows[last + FP.deep] = 0;
      return;
    }
    const wasDown = rows[last + FP.deep]! > 0;
    const dx = FOOTPRINT[FP.x]! - rows[last + FP.x]!;
    const dz = FOOTPRINT[FP.z]! - rows[last + FP.z]!;
    const moved = wasDown ? hypot2(dx, dz) : 0;
    const alike = Math.abs(FOOTPRINT[FP.dirX]! * rows[last + FP.dirX]! + FOOTPRINT[FP.dirZ]! * rows[last + FP.dirZ]!);
    const grown = Math.max(FOOTPRINT[FP.long]! - rows[last + FP.long]!, FOOTPRINT[FP.wide]! - rows[last + FP.wide]!);
    if (wasDown && moved < STIRRED.moved && grown < STIRRED.moved && FOOTPRINT[FP.deep]! < rows[last + FP.deep]! + STIRRED.sunk && alike > STIRRED.turned) return;
    const wasDeep = rows[last + FP.deep]!;
    for (let k = 0; k < FP_FLOATS; k++) rows[last + k] = FOOTPRINT[k]!;
    rows[row + KIND_AT] = kind;
    this.printer.print(kind);
    if (moved <= 0 || moved >= JUMPED) return;
    TOLD[WAY_X] = dx / moved;
    TOLD[WAY_Z] = dz / moved;
    TOLD[MOVED] = moved;
    FOOTPRINT[FP.deep] = Math.min(FOOTPRINT[FP.deep]!, wasDeep);
    this.drag(kind === KIND.scrape ? KIND.scrape : KIND.box);
  }

  /** The trough, a `kind`, from the last print to the one in `FOOTPRINT`, `TOLD`'s way and length back, where the two do not cover it. */
  private drag(kind: number): void {
    const f = FOOTPRINT;
    const wayX = TOLD[WAY_X]!;
    const wayZ = TOLD[WAY_Z]!;
    const moved = TOLD[MOVED]!;
    const along = Math.abs(f[FP.dirX]! * wayX + f[FP.dirZ]! * wayZ);
    const aside = Math.abs(f[FP.dirX]! * wayZ - f[FP.dirZ]! * wayX);
    if (moved <= along * f[FP.long]! + aside * f[FP.wide]!) return;
    const wide = aside * f[FP.long]! + along * f[FP.wide]!;
    f[FP.x] = f[FP.x]! - (wayX * moved) / 2;
    f[FP.z] = f[FP.z]! - (wayZ * moved) / 2;
    f[FP.dirX] = wayX;
    f[FP.dirZ] = wayZ;
    f[FP.long] = moved / 2;
    f[FP.wide] = wide;
    this.printer.print(kind);
  }
}

/** `FOOTPRINT` as what of the box is under the snow's top, seen from above (`deep` 0 or less: none of it); its kind. */
function shadowOf(at: THREE.Vector3, turn: THREE.Quaternion, half: THREE.Vector3, disk: boolean): number {
  const e = _axis.makeRotationFromQuaternion(turn).elements;
  const f = FOOTPRINT;
  const lying = SNOW_HEIGHT.deep * MATERIAL_SNOW.value;
  const upX = Math.abs(e[1]!);
  const level = Math.sqrt(Math.max(0, 1 - upX * upX));
  const under = disk ? upX * half.x + level * half.y : upX * half.x + Math.abs(e[5]!) * half.y + Math.abs(e[9]!) * half.z;
  QUERY[PQ_X] = at.x;
  QUERY[PQ_Z] = at.z;
  QUERY[PQ_Y] = at.y + ASK_OVER;
  heightInto(activeGround(), QUERY);
  const sunk = QUERY[PQ_Y]! + lying - (at.y - under);
  f[FP.deep] = lying > 0 ? Math.min(1, sunk / lying) : 0;
  if (!(f[FP.deep]! > 0)) {
    f[FP.deep] = 0;
    return KIND.box;
  }
  f[FP.x] = at.x;
  f[FP.z] = at.z;
  f[FP.side] = 1;
  if (disk && upX > ON_ITS_FACE) {
    f[FP.dirX] = 0;
    f[FP.dirZ] = 1;
    f[FP.wide] = f[FP.long] = half.y;
    return KIND.round;
  }
  if (disk) {
    f[FP.dirX] = -e[2]! / level;
    f[FP.dirZ] = e[0]! / level;
    f[FP.wide] = half.x;
    const inSnow = Math.min(sunk, half.y);
    f[FP.long] = Math.sqrt(inSnow * (2 * half.y - inSnow));
    return KIND.box;
  }
  TOLD[SUNK] = sunk;
  boxShadow(e, half);
  return KIND.box;
}

/** The box's own axis that lies longest over the ground is the print's length; an end that stands out of the snow is cut off it. */
function boxShadow(e: ArrayLike<number>, half: THREE.Vector3): void {
  const f = FOOTPRINT;
  const reachX = half.x * hypot2(e[0]!, e[2]!);
  const reachY = half.y * hypot2(e[4]!, e[6]!);
  const reachZ = half.z * hypot2(e[8]!, e[10]!);
  const o = reachX >= reachY && reachX >= reachZ ? 0 : reachY >= reachZ ? 4 : 8;
  const flat = hypot2(e[o]!, e[o + 2]!);
  const dirX = e[o]! / flat;
  const dirZ = e[o + 2]! / flat;
  let long = Math.abs(e[0]! * dirX + e[2]! * dirZ) * half.x + Math.abs(e[4]! * dirX + e[6]! * dirZ) * half.y + Math.abs(e[8]! * dirX + e[10]! * dirZ) * half.z;
  const wide = Math.abs(e[2]! * dirX - e[0]! * dirZ) * half.x + Math.abs(e[6]! * dirX - e[4]! * dirZ) * half.y + Math.abs(e[10]! * dirX - e[8]! * dirZ) * half.z;
  const rises = 2 * (o === 0 ? half.x : o === 4 ? half.y : half.z) * e[o + 1]!;
  const share = Math.min(1, TOLD[SUNK]! / Math.max(1e-6, Math.abs(rises)));
  const cut = long * (1 - share) * Math.sign(rises);
  long *= share;
  f[FP.x] = f[FP.x]! - dirX * cut;
  f[FP.z] = f[FP.z]! - dirZ * cut;
  f[FP.dirX] = dirX;
  f[FP.dirZ] = dirZ;
  f[FP.long] = long;
  f[FP.wide] = wide;
}
