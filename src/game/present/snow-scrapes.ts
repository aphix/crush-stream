import type * as THREE from "three";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import type { LooseShape } from "../vehicle/car-core.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { SNOW_HEIGHT } from "../vehicle/snow-relief.ts";
import { activeGround } from "../world/ground.ts";
import { heightInto, PQ_SIZE, PQ_X, PQ_Y, PQ_Z } from "../world/surfaces.ts";
import { ASK_OVER, type SnowPrinter, SnowPress } from "./snow-press.ts";
import { FOOTPRINT, FP, KIND } from "./snow-tracks.ts";

/** A part stands on the lowest point of each of this many stretches of its length, and at rest the edge between them lies in the snow. */
const CONTACTS = 3;
const KEYS = CONTACTS + CONTACTS - 1;
/** Half the width (m) of the scratch a point ploughs, all of a part's together 0.4 m, and of the line its edge leaves. */
const PLOUGH = 0.066;
const EDGE = 0.045;
/** Another point has to be this much (m) lower before the part stands on that one. */
const LOWER = 0.012;

/** Per part: its pose when last read, whether it has stirred since its edge was laid, and the point each stretch stands on (-1 none). */
const STIRRED = 7;
const STANDS_ON = 8;
const ROW = STANDS_ON + CONTACTS;

const QUERY = new Float64Array(PQ_SIZE);
/** Per contact: where it is (x, y, z). */
const CONTACT = new Float64Array(CONTACTS * 3);
const LOWEST = new Int32Array(CONTACTS);
/** The part's turn, row by row. */
const R = new Float64Array(9);

/**
 * Torn panels and bumpers in the snow. One is a thin curved sheet, too light to press down the box round it: dragged, the points it stands on each plough a scratch; come to rest, its edge between
 * them leaves a line.
 */
export class SnowScrapes {
  private readonly press: SnowPress;
  private readonly rows: Float64Array;

  constructor(parts: number, printer: SnowPrinter) {
    this.press = new SnowPress(parts * KEYS, printer);
    this.rows = new Float64Array(parts * ROW).fill(NaN);
  }

  reset(): void {
    this.press.reset();
    this.rows.fill(NaN);
  }

  /** The map lost prints, or it snowed on them: whatever lies in one presses it again. */
  again(): void {
    this.press.again();
  }

  /** Part `part` is back on its car or gone. */
  lift(part: number): void {
    const row = part * ROW;
    if (Number.isNaN(this.rows[row]!)) return;
    this.rows.fill(NaN, row, row + ROW);
    for (let key = 0; key < KEYS; key++) this.press.lift(part * KEYS + key);
  }

  /** Once a frame: part `part`, whose points are `shape`'s, where `object` is drawn. */
  touch(part: number, object: THREE.Object3D, shape: LooseShape): void {
    if (MATERIAL_SNOW.value === 0 || shape.count === 0) return;
    const { rows } = this;
    const row = part * ROW;
    const { position: p, quaternion: q } = object;
    if (rows[row] === p.x && rows[row + 1] === p.y && rows[row + 2] === p.z && rows[row + 3] === q.x && rows[row + 4] === q.y && rows[row + 5] === q.z && rows[row + 6] === q.w) {
      if (rows[row + STIRRED] === 1) this.settle(part);
      return;
    }
    rows[row] = p.x;
    rows[row + 1] = p.y;
    rows[row + 2] = p.z;
    rows[row + 3] = q.x;
    rows[row + 4] = q.y;
    rows[row + 5] = q.z;
    rows[row + 6] = q.w;
    if (rows[row + STIRRED] !== 1) for (let key = CONTACTS; key < KEYS; key++) this.press.lift(part * KEYS + key);
    rows[row + STIRRED] = 1;
    this.standOn(row, shape);
    const lying = SNOW_HEIGHT.deep * MATERIAL_SNOW.value;
    QUERY[PQ_X] = p.x;
    QUERY[PQ_Z] = p.z;
    QUERY[PQ_Y] = p.y + ASK_OVER;
    heightInto(activeGround(), QUERY);
    const top = QUERY[PQ_Y]! + lying;
    for (let at = 0; at < CONTACTS; at++) {
      const key = part * KEYS + at;
      const deep = LOWEST[at]! < 0 ? 0 : Math.min(1, (top - CONTACT[at * 3 + 1]!) / lying);
      // It stands on another point now: that one was not dragged here from this one.
      if (deep <= 0 || rows[row + STANDS_ON + at] !== LOWEST[at]) this.press.lift(key);
      rows[row + STANDS_ON + at] = deep > 0 ? LOWEST[at]! : -1;
      if (deep <= 0) continue;
      FOOTPRINT[FP.x] = CONTACT[at * 3]!;
      FOOTPRINT[FP.z] = CONTACT[at * 3 + 2]!;
      FOOTPRINT[FP.dirX] = 0;
      FOOTPRINT[FP.dirZ] = 1;
      FOOTPRINT[FP.wide] = FOOTPRINT[FP.long] = PLOUGH;
      FOOTPRINT[FP.deep] = deep;
      FOOTPRINT[FP.side] = 1;
      this.press.leave(key, KIND.scrape);
    }
  }

  /** `LOWEST` and `CONTACT`: the point each stretch of the part at `row` stands on, the one it stood on while no other is clearly lower. */
  private standOn(row: number, shape: LooseShape): void {
    const { rows } = this;
    const x = rows[row + 3]!;
    const y = rows[row + 4]!;
    const z = rows[row + 5]!;
    const w = rows[row + 6]!;
    R[0] = 1 - 2 * (y * y + z * z);
    R[1] = 2 * (x * y - z * w);
    R[2] = 2 * (x * z + y * w);
    R[3] = 2 * (x * y + z * w);
    R[4] = 1 - 2 * (x * x + z * z);
    R[5] = 2 * (y * z - x * w);
    R[6] = 2 * (x * z - y * w);
    R[7] = 2 * (y * z + x * w);
    R[8] = 1 - 2 * (x * x + y * y);
    const { points, count, centre, half } = shape;
    const axis = half.x >= half.y && half.x >= half.z ? 0 : half.y >= half.z ? 1 : 2;
    const length = 2 * (axis === 0 ? half.x : axis === 1 ? half.y : half.z);
    LOWEST.fill(-1);
    for (let k = 0; k < count; k++) {
      const at = Math.max(0, Math.min(CONTACTS - 1, Math.floor((points[k * 3 + axis]! / length + 0.5) * CONTACTS)));
      const px = centre.x + points[k * 3]!;
      const py = centre.y + points[k * 3 + 1]!;
      const pz = centre.z + points[k * 3 + 2]!;
      const high = rows[row + 1]! + R[3]! * px + R[4]! * py + R[5]! * pz;
      const stood = rows[row + STANDS_ON + at]!;
      if (LOWEST[at]! >= 0 && high + (k === stood ? 0 : LOWER) >= CONTACT[at * 3 + 1]! + (LOWEST[at] === stood ? 0 : LOWER)) continue;
      LOWEST[at] = k;
      CONTACT[at * 3] = rows[row]! + R[0]! * px + R[1]! * py + R[2]! * pz;
      CONTACT[at * 3 + 1] = high;
      CONTACT[at * 3 + 2] = rows[row + 2]! + R[6]! * px + R[7]! * py + R[8]! * pz;
    }
  }

  /** Part `part` lies still: its edge, from each point it stands on to the next, is in the snow. */
  private settle(part: number): void {
    const row = part * ROW;
    this.rows[row + STIRRED] = 0;
    for (let at = 0; at + 1 < CONTACTS; at++) {
      if (!this.press.at(part * KEYS + at, CONTACT, 0) || !this.press.at(part * KEYS + at + 1, CONTACT, 3)) continue;
      const dx = CONTACT[3]! - CONTACT[0]!;
      const dz = CONTACT[5]! - CONTACT[2]!;
      const far = hypot2(dx, dz);
      if (far < 2 * PLOUGH) continue;
      FOOTPRINT[FP.x] = CONTACT[0]! + dx / 2;
      FOOTPRINT[FP.z] = CONTACT[2]! + dz / 2;
      FOOTPRINT[FP.dirX] = dx / far;
      FOOTPRINT[FP.dirZ] = dz / far;
      FOOTPRINT[FP.wide] = EDGE;
      FOOTPRINT[FP.long] = far / 2;
      FOOTPRINT[FP.deep] = Math.min(CONTACT[1]!, CONTACT[4]!);
      FOOTPRINT[FP.side] = 1;
      this.press.leave(part * KEYS + CONTACTS + at, KIND.scrape);
    }
  }
}
