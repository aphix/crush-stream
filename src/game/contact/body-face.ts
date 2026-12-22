import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import { CAGE_VERTICES } from "../vehicle/car-cage.ts";
import { CLASSES, carClass } from "../vehicle/vehicle-classes.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { OUTLINE_REACH, outlineOf, type CageOutline } from "./cage-outline.ts";
import type { ContactBox } from "./external-contact.ts";
import { leans } from "./hull-gap.ts";

/** Where a car's body stands against a striker's face (`ContactBox`): its width at the striker's heights, how deep the face is in it and where, and how a body deep in the face leaves. */

/**
 * The world heights (m) of the lowest and highest points of `car`'s drawn body (its cage's vertices, class lift on) as the group's own
 * quaternion tilts it, never a slice stale: a level car's keel and crown, a nose-down one's front-bottom and rear-top points. And its plan box
 * (`tilted`: x min, x max, z min, z max on the heading's right and forward axes, as `cage.fields.planBox` is) with the body stood at that tilt:
 * a wreck rolled onto its side has its roof a car's height out beside its plan box, in a wall a body-frame plan box says it is clear of.
 */
export function bodySpan(car: DeformableCar, out: { low: number; high: number }, tilted: Float64Array): void {
  const { x, y, z, w } = car.group.quaternion;
  const rightY = 2 * (x * y + w * z);
  const upY = 1 - 2 * (x * x + z * z);
  const fwdY = 2 * (y * z - w * x);
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);
  const rt = car.rightFlat;
  const fw = car.fwdFlat;
  const ax = rt.x * r00 + rt.z * r20;
  const ay = rt.x * r01 + rt.z * r21;
  const az = rt.x * r02 + rt.z * r22;
  const bx = fw.x * r00 + fw.z * r20;
  const by = fw.x * r01 + fw.z * r21;
  const bz = fw.x * r02 + fw.z * r22;
  const cage = car.cage;
  const pos = cage.fields.pos;
  const { panelOn } = cage.fields;
  const { vertexGroup } = cage.style;
  const lift = cageLift(car);
  let low = Infinity;
  let high = -Infinity;
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let k = 0; k < cage.style.vertexCount; k++) {
    const px = pos[k * 3]!;
    const py = pos[k * 3 + 1]! + lift;
    const pz = pos[k * 3 + 2]!;
    const h = rightY * px + upY * py + fwdY * pz;
    if (h < low) low = h;
    if (h > high) high = h;
    const g = vertexGroup[k]!;
    if (g > 0 && panelOn[g - 1] === 0) continue;
    const lx = ax * px + ay * py + az * pz;
    const lz = bx * px + by * py + bz * pz;
    if (lx < x0) x0 = lx;
    if (lx > x1) x1 = lx;
    if (lz < z0) z0 = lz;
    if (lz > z1) z1 = lz;
  }
  out.low = car.group.position.y + low;
  out.high = car.group.position.y + high;
  tilted[0] = x0;
  tilted[1] = x1;
  tilted[2] = z0;
  tilted[3] = z1;
}

/**
 * |x| (m, frame) of the body's edge on side `side` that a striker from `bottom` to `top` m over the car's ground meets: the plan box's where those
 * heights cross the body's widest section (or the car leans, `leans`: the plan alone), else that narrower section's outermost node and its
 * reach (a ram above the shoulder meets the greenhouse); -Infinity where no body stands at those heights.
 */
export function bodyEdge(car: DeformableCar, side: -1 | 1, bottom: number, top: number): number {
  const outline = outlineOf(car);
  const plan = car.cage.fields.planBox;
  const planEdge = side > 0 ? plan[1]! : -plan[0]!;
  if (leans(car)) return planEdge;
  const lift = CLASSES[carClass(car)].lift;
  const edge = outline.edgeAt(side, bottom - lift, top - lift);
  return edge === (side > 0 ? outline.xHi : -outline.xLo) ? planEdge : edge + OUTLINE_REACH;
}

/** Outline nodes a gap from the face (the contact begins before the overlap) are as near as the nearest within this many metres. */
const TIE_GAP = 0.02;
/** Where the last `faceOverlap` found the face pushed: the depth-weighted centre of the body's points on it (plan). */
export const pressure = { x: 0, z: 0 };
/**
 * Whether a striker is clear of the body's width at its heights, so it meets no outline node: the side offset is linear in x and z, so
 * the corners of that width over the outline's z span bound every node's.
 */
function clearOfBody(car: DeformableCar, box: ContactBox, outline: CageOutline, s0: number, axr: number, azr: number): boolean {
  const bottom = box.y - box.hy - car.group.position.y;
  const top = box.y + box.hy - car.group.position.y;
  const xHi = bodyEdge(car, 1, bottom, top);
  const xLo = -bodyEdge(car, -1, bottom, top);
  const sa = s0 + axr * xLo;
  const sb = s0 + axr * xHi;
  const za = azr * outline.zLo;
  const zb = azr * outline.zHi;
  return !(xLo <= xHi) || Math.min(sa, sb) + Math.min(za, zb) > box.hx || Math.max(sa, sb) + Math.max(za, zb) < -box.hx;
}

/** Points a body has across a face's span at the most, a guess with room (`roomAcross` grows it): its vertices and, for a leaning one, four cuts a triangle. */
const ACROSS_POINTS = 4096;
/** The body's points across a face's span, as the last `outlineAcross`, or `cageAcross` and `cutAcross`, read them: `along` the box's travel and `side` across it from its centre (m), and the cage `vertex` each of `cageAcross`'s is. */
const across = { along: new Float64Array(ACROSS_POINTS), side: new Float64Array(ACROSS_POINTS), vertex: new Int32Array(ACROSS_POINTS) };
/** Every cage vertex the last `cageAcross` posed (a torn-off panel's left out): its side and along as `across`'s, and its world height (m). */
const posed = { at: new Float64Array(3 * CAGE_VERTICES) };

function roomAcross(count: number): void {
  if (across.along.length >= count) return;
  across.along = new Float64Array(count);
  across.side = new Float64Array(count);
  across.vertex = new Int32Array(count);
}

function roomPosed(vertices: number): void {
  if (posed.at.length < 3 * vertices) posed.at = new Float64Array(3 * vertices);
}

/** The outline nodes of a level car across the box's face, into `across`; their count (0 where the striker is clear of the body's width at its heights). */
function outlineAcross(car: DeformableCar, box: ContactBox): number {
  const fx = detSin(box.yaw);
  const fz = detCos(box.yaw);
  const rx = fz;
  const rz = -fx;
  const ax = car.rightFlat;
  const az = car.fwdFlat;
  const p = car.group.position;
  const outline = outlineOf(car);
  // The car's frame against the box's: a node at (x, z) is `along` the box's travel and `side` across it, from the box's centre.
  const ox = p.x - box.x;
  const oz = p.z - box.z;
  const a0 = ox * fx + oz * fz;
  const s0 = ox * rx + oz * rz;
  const axf = ax.x * fx + ax.z * fz;
  const azf = az.x * fx + az.z * fz;
  const axr = ax.x * rx + ax.z * rz;
  const azr = az.x * rx + az.z * rz;
  if (clearOfBody(car, box, outline, s0, axr, azr)) return 0;
  roomAcross(outline.count);
  let count = 0;
  for (let n = 0; n < outline.count; n++) {
    const x = outline.xs[n]!;
    const z = outline.zs[n]!;
    const side = s0 + axr * x + azr * z;
    if (Math.abs(side) > box.hx) continue;
    across.side[count] = side;
    across.along[count++] = a0 + axf * x + azf * z;
  }
  return count;
}

/** The rotation of the car the last `cageAcross` read: its horizontal rows (r00, r01, r02, r20, r21, r22). */
const turned = new Float64Array(6);

/**
 * The cage's vertices across the box's face, into `across`, as the body is drawn: at the car's whole orientation, the cage lifted. The heading's flat axes (`rightFlat`, `fwdFlat`) put a car on its side
 * or roof, or tumbling, a car's height from where its vertices are (a monster tail 0.85-1.0 m into the arena wall read 0.1-0.5 m clear: derby side-wedge launch, east ramp). A torn-off or shattered
 * panel's vertices are no part of the body, and one at or over `topY` (world, m) passes over the solid. Returns their count.
 */
function cageAcross(car: DeformableCar, box: ContactBox, topY: number): number {
  const fx = detSin(box.yaw);
  const fz = detCos(box.yaw);
  const rx = fz;
  const rz = -fx;
  const p = car.group.position;
  const q = car.group.quaternion;
  const r00 = 1 - 2 * (q.y * q.y + q.z * q.z);
  const r01 = 2 * (q.x * q.y - q.z * q.w);
  const r02 = 2 * (q.x * q.z + q.y * q.w);
  const r10 = 2 * (q.x * q.y + q.z * q.w);
  const r11 = 1 - 2 * (q.x * q.x + q.z * q.z);
  const r12 = 2 * (q.y * q.z - q.x * q.w);
  const r20 = 2 * (q.x * q.z - q.y * q.w);
  const r21 = 2 * (q.y * q.z + q.x * q.w);
  const r22 = 1 - 2 * (q.x * q.x + q.y * q.y);
  turned[0] = r00;
  turned[1] = r01;
  turned[2] = r02;
  turned[3] = r20;
  turned[4] = r21;
  turned[5] = r22;
  const lift = cageLift(car);
  const { pos, panelOn } = car.cage.fields;
  const { vertexCount, vertexGroup } = car.cage.style;
  roomAcross(vertexCount);
  roomPosed(vertexCount);
  const at = posed.at;
  const ox = p.x - box.x;
  const oz = p.z - box.z;
  let count = 0;
  for (let k = 0; k < vertexCount; k++) {
    const g = vertexGroup[k]!;
    if (g > 0 && panelOn[g - 1] === 0) continue;
    const x = pos[k * 3]!;
    const y = pos[k * 3 + 1]! + lift;
    const z = pos[k * 3 + 2]!;
    const wx = ox + r00 * x + r01 * y + r02 * z;
    const wz = oz + r20 * x + r21 * y + r22 * z;
    const side = wx * rx + wz * rz;
    const along = wx * fx + wz * fz;
    const height = p.y + r10 * x + r11 * y + r12 * z;
    at[k * 3] = side;
    at[k * 3 + 1] = along;
    at[k * 3 + 2] = height;
    if (Math.abs(side) > box.hx || height >= topY) continue;
    across.vertex[count] = k;
    across.side[count] = side;
    across.along[count++] = along;
  }
  return count;
}

/**
 * Where the cage's edges cross the two ends of the box's span, after the `count` vertices `cageAcross` left in `across`: a lamp post or a trunk stands between the vertices of a bumper (at most 12) or
 * a flank and meets the triangle between them, whose deepest point in the span is a vertex in it or such a crossing. One at or over `topY` passes over the solid. Returns the points' count.
 */
function cutAcross(car: DeformableCar, box: ContactBox, count: number, topY: number): number {
  const { panelOn } = car.cage.fields;
  const { tris, triGroup, triCount, panelCount } = car.cage.style;
  roomAcross(count + 4 * triCount);
  const at = posed.at;
  let n = count;
  for (let t = 0; t < triCount; t++) {
    const g = triGroup[t]!;
    // The interior (the group past the panels) is no part of the body's surface.
    if (g > panelCount || (g > 0 && panelOn[g - 1] === 0)) continue;
    for (let e = 0; e < 3; e++) {
      const a = tris[t * 3 + e]! * 3;
      const b = tris[t * 3 + ((e + 1) % 3)]! * 3;
      const sideA = at[a]!;
      const sideB = at[b]!;
      for (let sign = -1; sign <= 1; sign += 2) {
        const end = sign * box.hx;
        if ((sideA < end) === (sideB < end)) continue;
        const f = (end - sideA) / (sideB - sideA);
        if (at[a + 2]! + (at[b + 2]! - at[a + 2]!) * f >= topY) continue;
        across.side[n] = end;
        across.along[n++] = at[a + 1]! + (at[b + 1]! - at[a + 1]!) * f;
      }
    }
  }
  return n;
}

/**
 * How far the box's leading face (its +z end) has pushed into the car's body along its travel (m, ≤ 0 clear: the gap), the contact
 * point in `point`: the depth-weighted centre of the body's points across the face's span (the patch's pressure centre); before any
 * is in, the nearest ones'. The points are the cage's outline nodes, or, where the car leans (`leans`), the drawn body's under `topY`
 * (world, m): its vertices as `faceDepth` reads them and its edges cut at the span's ends, `OUTLINE_REACH` in from them, as the nodes stand.
 * The push-out leaves the drawn body `WALL_SKIN` (1.5 cm) in a face it rests on: read without that, a wreck sliding along a wall on its lean
 * was a new hit every slice (a sedan swiping one at 30 m/s and 15 degrees kept 18.6 m/s along it, not 21).
 */
export function faceOverlap(car: DeformableCar, box: ContactBox, point: THREE.Vector3, topY: number): number {
  const fx = detSin(box.yaw);
  const fz = detCos(box.yaw);
  const rx = fz;
  const rz = -fx;
  const p = car.group.position;
  const points = leans(car) ? cutAcross(car, box, cageAcross(car, box, topY), topY) : outlineAcross(car, box);
  const front = leans(car) ? box.hz - OUTLINE_REACH : box.hz;
  let best = -Infinity;
  let w = 0;
  let latSum = 0;
  for (let n = 0; n < points; n++) {
    const along = across.along[n]!;
    if (along < -box.hz) continue;
    const depth = front - along;
    if (depth > best) best = depth;
    if (depth > 0) {
      w += depth;
      latSum += depth * across.side[n]!;
    }
  }
  let mean = 0;
  if (w > 0) mean = latSum / w;
  else if (best > -Infinity) {
    // No point in yet: the points nearest the face, as near as the nearest within `TIE_GAP`.
    let count = 0;
    for (let n = 0; n < points; n++) {
      const along = across.along[n]!;
      if (along < -box.hz || front - along < best - TIE_GAP) continue;
      latSum += across.side[n]!;
      count++;
    }
    mean = latSum / count;
  }
  pressure.x = box.x + fx * box.hz + rx * mean;
  pressure.z = box.z + fz * box.hz + rz * mean;
  // The point rides at the car's own height (a solid stands where the car does: a monument on its embankment is 4 m up).
  point.set(pressure.x, Math.min(box.y, p.y + 0.48), pressure.z);
  return best;
}

/** What the last `faceDepth` found (reused): the unit normal (plan) the deepest vertex is out along, the face's or an open end's (`atEnd`), and that vertex's offset from the car's origin (world axes). */
export const faceExit = { nx: 0, nz: 0, atEnd: false, offX: 0, offY: 0, offZ: 0 };

/**
 * How far (m, ≤ 0 clear) the box's leading face has passed the deepest vertex of the car's cage across the face's span (the mesh's
 * triangles are convex combinations of them), and where that vertex leaves (`faceExit`): through the face, or, on a box with
 * `openEnds` whose span the car's centre lies beyond, round the end the centre is beyond (a body whose centre stands past an end got
 * in round it: a corner of it that came in round a rail's end read the rail's whole width as its depth through the face, and the
 * push-out shoved the car that far, 0.2-2.1 m on derby wrecks, for as long as the turn kept the corner in). A car whose centre stands
 * over the span drove in through the face, however near an end the vertex lies (a narrow post struck square: its end is as near as
 * its face, and the push-out sideways spun the car). The outline nodes (`faceOverlap`, a level car's) lose a thin tip (a fender's
 * corner stood 15 cm beyond its nearest covered node).
 */
export function faceDepth(car: DeformableCar, box: ContactBox): number {
  const fx = detSin(box.yaw);
  const fz = detCos(box.yaw);
  const rx = fz;
  const rz = -fx;
  const p = car.group.position;
  const q = car.group.quaternion;
  const points = cageAcross(car, box, Infinity);
  const centreSide = (p.x - box.x) * rx + (p.z - box.z) * rz;
  // The end the car's centre is beyond (0: it stands over the span, no end to leave round).
  const endSign = box.openEnds && Math.abs(centreSide) > box.hx ? Math.sign(centreSide) : 0;
  let best = -Infinity;
  let bestAtEnd = false;
  let deepest = 0;
  let inside = false;
  for (let n = 0; n < points; n++) {
    const along = across.along[n]!;
    if (along >= -box.hz) inside = true;
    const throughFace = box.hz - along;
    const endGap = box.hx - endSign * across.side[n]!;
    const atEnd = endSign !== 0 && endGap < throughFace;
    const depth = atEnd ? endGap : throughFace;
    if (depth <= best) continue;
    best = depth;
    bestAtEnd = atEnd;
    deepest = across.vertex[n]!;
  }
  faceExit.nx = bestAtEnd ? endSign * rx : fx;
  faceExit.nz = bestAtEnd ? endSign * rz : fz;
  faceExit.atEnd = bestAtEnd;
  const { pos } = car.cage.fields;
  const dx = pos[deepest * 3]!;
  const dy = pos[deepest * 3 + 1]! + cageLift(car);
  const dz = pos[deepest * 3 + 2]!;
  faceExit.offX = turned[0]! * dx + turned[1]! * dy + turned[2]! * dz;
  faceExit.offY = 2 * (q.x * q.y + q.z * q.w) * dx + (1 - 2 * (q.x * q.x + q.z * q.z)) * dy + 2 * (q.y * q.z - q.x * q.w) * dz;
  faceExit.offZ = turned[3]! * dx + turned[4]! * dy + turned[5]! * dz;
  // A body with a point in the slab is as deep as its farthest point, however far past the back face (the pushed-through corner is
  // what the push-out must bring back); one wholly beyond the back face is on the slab's other side, no contact of this face.
  return inside ? best : -Infinity;
}
