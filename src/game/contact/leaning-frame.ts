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

/**
 * The body's up is this far up (cos 25 degrees) while its doors, mirrors, panels and lid are met on its heading's level axes. No road tips a car past it: the courses' steepest nodes
 * stand 20.8 degrees off level (four-count, a 19.9 degree grade with its bank) and 18.1 (stunt's bowl), and the leaning way costs a pair twice the level one's time.
 */
const LIES_UP_Y = 0.9063;

/** Whether `car` is tipped past any road (`LIES_UP_Y`): on its side, on its roof or on its way there. */
export function liesOver(car: DeformableCar): boolean {
  const { x, z } = car.group.quaternion;
  return 1 - 2 * (x * x + z * z) < LIES_UP_Y;
}

/** The box being read: its middle from the car's origin, then its half sides across, up and along as world vectors (x, y, z each, m). */
const solid = new Float64Array(12);

/** `box`, level at its yaw, into `solid` for a car whose origin is at `p`. */
function levelSolid(box: ContactBox, p: { x: number; y: number; z: number }): void {
  const c = detCos(box.yaw);
  const s = detSin(box.yaw);
  solid.fill(0);
  solid[0] = box.x - p.x;
  solid[1] = box.y - p.y;
  solid[2] = box.z - p.z;
  solid[3] = box.hx * c;
  solid[5] = -box.hx * s;
  solid[7] = box.hy;
  solid[9] = box.hz * s;
  solid[11] = box.hz * c;
}

/** `striker`'s body into `solid` as it is tilted: `box` holds its half sides and its middle's height over its origin, read as if it stood level (`carBox`). */
function tiltedSolid(striker: DeformableCar, box: ContactBox, p: { x: number; y: number; z: number }): void {
  readAxes(striker);
  const plan = striker.cage.fields.planBox;
  const at = striker.group.position;
  const midX = (plan[0]! + plan[1]!) / 2;
  const midY = box.y - at.y;
  const midZ = (plan[2]! + plan[3]!) / 2;
  solid[0] = at.x - p.x + midX * axes[0]! + midY * axes[3]! + midZ * axes[6]!;
  solid[1] = at.y - p.y + midX * axes[1]! + midY * axes[4]! + midZ * axes[7]!;
  solid[2] = at.z - p.z + midX * axes[2]! + midY * axes[5]! + midZ * axes[8]!;
  for (let i = 0; i < 3; i++) {
    solid[3 + i] = box.hx * axes[i]!;
    solid[6 + i] = box.hy * axes[3 + i]!;
    solid[9 + i] = box.hz * axes[6 + i]!;
  }
}

/** The corners of a box, and where each lies across the car and up it (m), as `readSection` last left them. */
const CORNERS = 8;
const cornerX = new Float64Array(CORNERS);
const cornerY = new Float64Array(CORNERS);

/** A box as a leaning car sees it (m, the car's own frame, its body's lift off the heights): its span along the car, up it and across it (`readSection`), then across it at the heights last asked (`sectionWithin`). */
export const section = { back: 0, front: 0, low: 0, high: 0, x0: 0, x1: 0 };

/**
 * `box`'s eight corners in `car`'s own frame, for `sectionWithin`, and its span on the car's axes into `section`. With `striker`, the car whose body `box` is, the corners are that body's
 * as it is tilted: two cars side by side on a bank stand as far apart as on the flat, where a level box round the tilted one reached 12 cm further at 10 degrees.
 */
export function readSection(car: DeformableCar, box: ContactBox, striker: DeformableCar | null): void {
  const p = car.group.position;
  if (striker === null) levelSolid(box, p);
  else tiltedSolid(striker, box, p);
  readAxes(car);
  const lift = cageLift(car);
  section.x0 = Infinity;
  section.x1 = -Infinity;
  section.back = Infinity;
  section.front = -Infinity;
  section.low = Infinity;
  section.high = -Infinity;
  for (let k = 0; k < CORNERS; k++) {
    const u = (k & 1) === 0 ? -1 : 1;
    const v = (k & 2) === 0 ? -1 : 1;
    const w = (k & 4) === 0 ? -1 : 1;
    const x = solid[0]! + u * solid[3]! + v * solid[6]! + w * solid[9]!;
    const y = solid[1]! + u * solid[4]! + v * solid[7]! + w * solid[10]!;
    const z = solid[2]! + u * solid[5]! + v * solid[8]! + w * solid[11]!;
    const across = x * axes[0]! + y * axes[1]! + z * axes[2]!;
    const up = x * axes[3]! + y * axes[4]! + z * axes[5]! - lift;
    const along = x * axes[6]! + y * axes[7]! + z * axes[8]!;
    cornerX[k] = across;
    cornerY[k] = up;
    section.x0 = Math.min(section.x0, across);
    section.x1 = Math.max(section.x1, across);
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
