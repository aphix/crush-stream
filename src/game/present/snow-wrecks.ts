import type { DeformableCar } from "../vehicle/car.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import type { CarCage } from "../vehicle/car-cage.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SNOW_HEIGHT } from "../vehicle/snow-relief.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { activeGround } from "../world/ground.ts";
import { heightInto, PQ_SIZE, PQ_X, PQ_Y, PQ_Z } from "../world/surfaces.ts";
import { ASK_OVER, type SnowPrinter, SnowPress } from "./snow-press.ts";
import { FOOTPRINT, FP, KIND } from "./snow-tracks.ts";

/** A body's print is a box each for its front, its middle and its rear: a car on its roof lies on roof and hood, not on what is between them. */
const BOXES = 3;
/** The car's own length points the print while at least this much of it (cosine) is level; standing on its nose its width does. */
const LEVEL = 0.5;
/** The least half size (m) of a corner that only just reaches into the snow. */
const LEAST = 0.04;

/** Per car: its pose and its cage's fit when last read, then the lowest and highest point (m) of the body in its own frame, as of that fit. */
const SEEN = { serial: 7, low: 8, high: 9 } as const;
const SEEN_FLOATS = 10;

const QUERY = new Float64Array(PQ_SIZE);
/** The car's turn, row by row, its place and the way its print points (x, z). */
const R = new Float64Array(9);
const AT = new Float64Array(3);
const WAY = new Float64Array(2);
/** Per box: the snow's top (m) there, then its extent along and across the way, and its lowest point. */
const BOX = { top: 0, along0: 1, along1: 2, across0: 3, across1: 4, low: 5 } as const;
const BOX_FLOATS = 6;
const boxes = new Float64Array(BOXES * BOX_FLOATS);
/** The point `reach` takes into a box: a double that crosses a call is boxed. */
const POINT = new Float64Array(3);

/**
 * The cars' own bodies in the snow: what of the drawn body, dents and all (`CarCage`, what its contacts stand on), is under the snow's top presses it. A car on its wheels does not reach down to
 * snow of its usual height; one on its roof, its flank or its nose does, and nothing here asks which.
 */
export class SnowWrecks {
  private readonly press: SnowPress;
  private readonly seen: Float64Array;
  /** Per car: 1 while any of it is in the snow. */
  private readonly down: Uint8Array;
  /** The body's points in the world (x, y, z), as far as any car has them. */
  private points = new Float64Array(0);
  /** Per point: its box, or -1 for one that is not on the car. */
  private boxOf = new Int8Array(0);

  constructor(cars: number, printer: SnowPrinter) {
    this.press = new SnowPress(cars * BOXES, printer);
    this.seen = new Float64Array(cars * SEEN_FLOATS).fill(NaN);
    this.down = new Uint8Array(cars);
  }

  reset(): void {
    this.press.reset();
    this.seen.fill(NaN);
    this.down.fill(0);
  }

  /** The map lost prints, or it snowed on them: whoever lies in one presses it again. */
  again(): void {
    this.press.again();
  }

  /** Once a frame: car `c` where it is drawn; null or put away, it is in no snow. */
  lie(c: number, car: DeformableCar | undefined): void {
    if (car === undefined || car.stored) {
      this.rise(c);
      return;
    }
    if (!this.hasStirred(c, car)) return;
    if (!this.isLow(c, car)) {
      this.rise(c);
      return;
    }
    this.down[c] = 1;
    this.pointWay();
    this.place(car);
    this.cut(car.cage);
    for (let box = 0; box < BOXES; box++) this.leave(c * BOXES + box, box * BOX_FLOATS);
  }

  /** Car `c` is out of the snow. */
  private rise(c: number): void {
    if (this.down[c] === 0) return;
    this.down[c] = 0;
    this.seen[c * SEEN_FLOATS] = NaN;
    for (let box = 0; box < BOXES; box++) this.press.lift(c * BOXES + box);
  }

  /** Whether the car stands otherwise than when last read, or is dented anew; what it now is is kept. */
  private hasStirred(c: number, car: DeformableCar): boolean {
    const { seen } = this;
    const at = c * SEEN_FLOATS;
    const { position: p, quaternion: q } = car.group;
    const { serial } = car.cage;
    const isRefit = seen[at + SEEN.serial] !== serial;
    if (!isRefit && seen[at] === p.x && seen[at + 1] === p.y && seen[at + 2] === p.z && seen[at + 3] === q.x && seen[at + 4] === q.y && seen[at + 5] === q.z && seen[at + 6] === q.w) return false;
    seen[at] = p.x;
    seen[at + 1] = p.y;
    seen[at + 2] = p.z;
    seen[at + 3] = q.x;
    seen[at + 4] = q.y;
    seen[at + 5] = q.z;
    seen[at + 6] = q.w;
    if (!isRefit) return true;
    seen[at + SEEN.serial] = serial;
    const { pos } = car.cage.fields;
    let low = Infinity;
    let high = -Infinity;
    for (let y = 1, end = car.cage.style.vertexCount * 3; y < end; y += 3) {
      low = Math.min(low, pos[y]!);
      high = Math.max(high, pos[y]!);
    }
    seen[at + SEEN.low] = low;
    seen[at + SEEN.high] = high;
    return true;
  }

  /** Whether the lowest corner of the box round the whole body is under the snow's top there. `R` and `AT` are the car's from here on. */
  private isLow(c: number, car: DeformableCar): boolean {
    const { x, y, z, w } = car.group.quaternion;
    R[0] = 1 - 2 * (y * y + z * z);
    R[1] = 2 * (x * y - z * w);
    R[2] = 2 * (x * z + y * w);
    R[3] = 2 * (x * y + z * w);
    R[4] = 1 - 2 * (x * x + z * z);
    R[5] = 2 * (y * z - x * w);
    R[6] = 2 * (x * z - y * w);
    R[7] = 2 * (y * z + x * w);
    R[8] = 1 - 2 * (x * x + y * y);
    const lift = cageLift(car);
    AT[0] = car.group.position.x + R[1]! * lift;
    AT[1] = car.group.position.y + R[4]! * lift;
    AT[2] = car.group.position.z + R[7]! * lift;
    const plan = car.cage.fields.planBox;
    const at = c * SEEN_FLOATS;
    const cx = R[3]! > 0 ? plan[0]! : plan[1]!;
    const cy = R[4]! > 0 ? this.seen[at + SEEN.low]! : this.seen[at + SEEN.high]!;
    const cz = R[5]! > 0 ? plan[2]! : plan[3]!;
    const height = AT[1]! + R[3]! * cx + R[4]! * cy + R[5]! * cz;
    QUERY[PQ_X] = AT[0]! + R[0]! * cx + R[1]! * cy + R[2]! * cz;
    QUERY[PQ_Z] = AT[2]! + R[6]! * cx + R[7]! * cy + R[8]! * cz;
    QUERY[PQ_Y] = height + ASK_OVER;
    heightInto(activeGround(), QUERY);
    return height < QUERY[PQ_Y]! + SNOW_HEIGHT.usual * MATERIAL_SNOW.value;
  }

  /** `WAY`: the car's length as it lies over the ground, or on its nose or tail its width. */
  private pointWay(): void {
    const isLong = hypot2(R[2]!, R[8]!) > LEVEL;
    const x = isLong ? R[2]! : R[0]!;
    const z = isLong ? R[8]! : R[6]!;
    const far = hypot2(x, z);
    WAY[0] = x / far;
    WAY[1] = z / far;
  }

  /** `points` and `boxOf` from the car's body as it stands, and each box empty with the snow's top over the ground under its middle. */
  private place(car: DeformableCar): void {
    const { pos, panelOn, planBox } = car.cage.fields;
    const { vertexCount, vertexGroup } = car.cage.style;
    if (this.boxOf.length < vertexCount) {
      this.points = new Float64Array(vertexCount * 3);
      this.boxOf = new Int8Array(vertexCount);
    }
    const { points, boxOf } = this;
    const rear = planBox[2]!;
    const length = planBox[3]! - rear;
    for (let k = 0; k < vertexCount; k++) {
      const group = vertexGroup[k]!;
      const x = pos[k * 3]!;
      const y = pos[k * 3 + 1]!;
      const z = pos[k * 3 + 2]!;
      boxOf[k] = group > 0 && panelOn[group - 1] === 0 ? -1 : Math.max(0, Math.min(BOXES - 1, Math.floor(((z - rear) / length) * BOXES)));
      points[k * 3] = AT[0]! + R[0]! * x + R[1]! * y + R[2]! * z;
      points[k * 3 + 1] = AT[1]! + R[3]! * x + R[4]! * y + R[5]! * z;
      points[k * 3 + 2] = AT[2]! + R[6]! * x + R[7]! * y + R[8]! * z;
    }
    for (let box = 0; box < BOXES; box++) {
      const o = box * BOX_FLOATS;
      const z = rear + (length * (box + 0.5)) / BOXES;
      QUERY[PQ_X] = AT[0]! + R[2]! * z;
      QUERY[PQ_Z] = AT[2]! + R[8]! * z;
      QUERY[PQ_Y] = AT[1]! + R[5]! * z + ASK_OVER;
      heightInto(activeGround(), QUERY);
      boxes[o + BOX.top] = QUERY[PQ_Y]! + SNOW_HEIGHT.usual * MATERIAL_SNOW.value;
      boxes[o + BOX.along0] = boxes[o + BOX.across0] = boxes[o + BOX.low] = Infinity;
      boxes[o + BOX.along1] = boxes[o + BOX.across1] = -Infinity;
    }
  }

  /** Each box as far as the body under the snow's top reaches: its triangles' corners that are under it, and where their edges come out of it. */
  private cut(cage: CarCage): void {
    const { points, boxOf } = this;
    const { tris, triGroup, triCount, panelCount } = cage.style;
    const { panelOn } = cage.fields;
    for (let t = 0; t < triCount; t++) {
      const group = triGroup[t]!;
      // The interior (the group past the panels) is no part of the body's surface.
      if (group > panelCount || (group > 0 && panelOn[group - 1] === 0)) continue;
      for (let e = 0; e < 3; e++) {
        const a = tris[t * 3 + e]!;
        const b = tris[t * 3 + ((e + 1) % 3)]!;
        const boxA = boxOf[a]!;
        const boxB = boxOf[b]!;
        if (boxA < 0 || boxB < 0) continue;
        const underA = boxes[boxA * BOX_FLOATS + BOX.top]! - points[a * 3 + 1]!;
        const underB = boxes[boxB * BOX_FLOATS + BOX.top]! - points[b * 3 + 1]!;
        if (underA <= 0 && underB <= 0) continue;
        if (underA > 0) this.reach(boxA, a, a, 0);
        if (underA > 0 && underB > 0) {
          // Both ends down, in two boxes: they meet half way.
          if (boxA !== boxB) {
            this.reach(boxA, a, b, 0.5);
            this.reach(boxB, a, b, 0.5);
          }
          continue;
        }
        this.reach(underA > 0 ? boxA : boxB, a, b, underA / (underA - underB));
      }
    }
  }

  /** Box `box` reaches as far as the point `share` of the way from body point `a` to `b`. */
  private reach(box: number, a: number, b: number, share: number): void {
    const { points } = this;
    for (let k = 0; k < 3; k++) POINT[k] = points[a * 3 + k]! + (points[b * 3 + k]! - points[a * 3 + k]!) * share;
    const along = (POINT[0]! - AT[0]!) * WAY[0]! + (POINT[2]! - AT[2]!) * WAY[1]!;
    const across = (POINT[0]! - AT[0]!) * WAY[1]! - (POINT[2]! - AT[2]!) * WAY[0]!;
    const o = box * BOX_FLOATS;
    boxes[o + BOX.along0] = Math.min(boxes[o + BOX.along0]!, along);
    boxes[o + BOX.along1] = Math.max(boxes[o + BOX.along1]!, along);
    boxes[o + BOX.across0] = Math.min(boxes[o + BOX.across0]!, across);
    boxes[o + BOX.across1] = Math.max(boxes[o + BOX.across1]!, across);
    boxes[o + BOX.low] = Math.min(boxes[o + BOX.low]!, POINT[1]!);
  }

  /** The box at `o` leaves its print as thing `key`, or is out of the snow. */
  private leave(key: number, o: number): void {
    const sunk = boxes[o + BOX.top]! - boxes[o + BOX.low]!;
    if (!(sunk > 0)) {
      this.press.lift(key);
      return;
    }
    const along = (boxes[o + BOX.along0]! + boxes[o + BOX.along1]!) / 2;
    const across = (boxes[o + BOX.across0]! + boxes[o + BOX.across1]!) / 2;
    FOOTPRINT[FP.x] = AT[0]! + WAY[0]! * along + WAY[1]! * across;
    FOOTPRINT[FP.z] = AT[2]! + WAY[1]! * along - WAY[0]! * across;
    FOOTPRINT[FP.dirX] = WAY[0]!;
    FOOTPRINT[FP.dirZ] = WAY[1]!;
    FOOTPRINT[FP.long] = Math.max(LEAST, (boxes[o + BOX.along1]! - boxes[o + BOX.along0]!) / 2);
    FOOTPRINT[FP.wide] = Math.max(LEAST, (boxes[o + BOX.across1]! - boxes[o + BOX.across0]!) / 2);
    FOOTPRINT[FP.side] = 1;
    FOOTPRINT[FP.deep] = Math.min(1, sunk / (SNOW_HEIGHT.usual * MATERIAL_SNOW.value));
    this.press.leave(key, KIND.box);
  }
}
