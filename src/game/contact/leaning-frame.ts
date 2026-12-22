import type { DeformableCar } from "../vehicle/car.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import type { ContactBox } from "./external-contact.ts";

/** A leaning car's own right, up and forward axes in the world (x, y, z each), as `readAxes` left them. */
export const axes = new Float64Array(9);

/** `car`'s own axes, as its quaternion tilts it, into `axes`. */
export function readAxes(car: DeformableCar): void {
  const { x, y, z, w } = car.group.quaternion;
  axes[0] = 1 - 2 * (y * y + z * z);
  axes[1] = 2 * (x * y + w * z);
  axes[2] = 2 * (x * z - w * y);
  axes[3] = 2 * (x * y - w * z);
  axes[4] = 1 - 2 * (x * x + z * z);
  axes[5] = 2 * (y * z + w * x);
  axes[6] = 2 * (x * z + w * y);
  axes[7] = 2 * (y * z - w * x);
  axes[8] = 1 - 2 * (x * x + y * y);
}

const CORNERS = 8;
const cornerX = new Float64Array(CORNERS);
const cornerY = new Float64Array(CORNERS);

/** A box as a leaning car sees it (m, the car's own frame, its body's lift off the heights): its span along the car and up it (`readSection`), and across it at the heights last asked (`sectionWithin`). */
export const section = { back: 0, front: 0, low: 0, high: 0, x0: 0, x1: 0 };

/** `box`'s eight corners in `car`'s own frame, for `sectionWithin`, and its span along and up the car into `section`. */
export function readSection(car: DeformableCar, box: ContactBox): void {
  readAxes(car);
  const p = car.group.position;
  const lift = cageLift(car);
  const c = detCos(box.yaw);
  const s = detSin(box.yaw);
  section.back = Infinity;
  section.front = -Infinity;
  section.low = Infinity;
  section.high = -Infinity;
  for (let k = 0; k < CORNERS; k++) {
    const u = (k & 1) === 0 ? -box.hx : box.hx;
    const w = (k & 4) === 0 ? -box.hz : box.hz;
    const x = box.x - p.x + u * c + w * s;
    const y = box.y - p.y + ((k & 2) === 0 ? -box.hy : box.hy);
    const z = box.z - p.z - u * s + w * c;
    const up = x * axes[3]! + y * axes[4]! + z * axes[5]! - lift;
    const along = x * axes[6]! + y * axes[7]! + z * axes[8]!;
    cornerX[k] = x * axes[0]! + y * axes[1]! + z * axes[2]!;
    cornerY[k] = up;
    section.back = Math.min(section.back, along);
    section.front = Math.max(section.front, along);
    section.low = Math.min(section.low, up);
    section.high = Math.max(section.high, up);
  }
}

/**
 * How far across the car (`section.x0` to `section.x1`, m) the box of the last `readSection` reaches between the heights `low` and `high` of the car's own frame; false where it has
 * nothing there. The box's outline seen along the car is the hull of its corners, and the edges of a hull are among the lines between them: each is cut to the heights.
 * The box's whole span across would reach a door at 45 degrees with a corner that passes over the roof.
 */
export function sectionWithin(low: number, high: number): boolean {
  let x0 = Infinity;
  let x1 = -Infinity;
  for (let a = 0; a < CORNERS; a++) {
    for (let b = a + 1; b < CORNERS; b++) {
      const from = cornerY[a]!;
      const rise = cornerY[b]! - from;
      let t0 = 0;
      let t1 = 1;
      if (rise !== 0) {
        t0 = Math.max(0, Math.min((low - from) / rise, (high - from) / rise));
        t1 = Math.min(1, Math.max((low - from) / rise, (high - from) / rise));
        if (t0 > t1) continue;
      } else if (from < low || from > high) continue;
      const xa = cornerX[a]! + t0 * (cornerX[b]! - cornerX[a]!);
      const xb = cornerX[a]! + t1 * (cornerX[b]! - cornerX[a]!);
      x0 = Math.min(x0, xa, xb);
      x1 = Math.max(x1, xa, xb);
    }
  }
  section.x0 = x0;
  section.x1 = x1;
  return x0 <= x1;
}
