import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import { CLASSES, carClass } from "../vehicle/vehicle-classes.ts";
import { detSin, detCos, detAtan2 } from "../kernel/physics-core.js";
import { bodyContact, BODY_HARD, BODY_I, BODY_M, BODY_SIZE, BODY_VX, BODY_VZ, BODY_W, BODY_X, BODY_Z, CT_DEPTH, CT_E, CT_JMAX, CT_MU, CT_NX, CT_NZ, CT_SIZE, CT_X, CT_Z, OUT_EBS_A, OUT_PUSH_A, OUT_SIZE } from "./body-contact.ts";
import { FACE_ROW, type FaceSpan } from "../deform/deform-contact.ts";
import { ARM_CLOSING, SOLID_MU } from "./constants.ts";
import { CRASH } from "../deform/physics-util.ts";
import { OUTLINE_REACH, outlineOf, type CageOutline } from "./cage-outline.ts";
import { leans } from "./hull-gap.ts";
import { CAGE_VERTICES } from "../vehicle/car-cage.ts";
import { _lane, hitDoor, hitLid, hitMirror, hitPanel, partHit, shutDoorsOnSolid, SIDES } from "./door-contact.ts";

/**
 * One contact model for anything that strikes a car (the Doors ram, a press plate, a piston face, another car's body): an oriented
 * box with a velocity and a mass (`Infinity`: a kinematic driver), met by the same door and mirror colliders (`partContact`) and body
 * crush (`bodyContact`), and reporting the struck end to the car (`DeformableCar.noteContactEnd`).
 */
export type ContactBox = {
  /** Centre (world, m). */
  x: number;
  y: number;
  z: number;
  /** Half extents along the box's own right, up and forward axes (m). */
  hx: number;
  hy: number;
  hz: number;
  /** Heading of the box's +z, as `DeformableCar.yaw` (rad). */
  yaw: number;
  /** World velocity (m/s). */
  vx: number;
  vz: number;
  /** kg; `Infinity` for a kinematic driver. */
  kg: number;
  /** Share of the crush energy the struck car takes: 1 for a rigid face, less for a face that
   *  crushes too (a piston's honeycomb). */
  hardness: number;
  /**
   * A solid fixed in the world (`solidFace`): a fresh hard touch re-arms a wreck's hit (`DeformableCar.applyImpact`, on quiet
   * time and energy, as the barrier and car-car do), and a particle in it leaves by the car-side face, never round an end unless the
   * box has `openEnds` (a wall's end is the joint to its neighbour, so the particle would stay in the wall).
   */
  fixed: boolean;
  /**
   * The face's span ends are the solid's own ends (a rail, a container, a pad), not a joint to a neighbour (a wall's hold face): a body
   * point nearer an end than the car-side face is out round that end when the car's centre stands beyond it (`faceDepth`).
   */
  openEnds: boolean;
  /** Whether the plan shape is a circle of radius `hx` (a palm, a lamp post) rather than a box (`partContact`, on a `fixed` box). */
  round: boolean;
  /** World height (m) of a solid's top a leaning body may pass over (the fleet's slab); `Infinity` where the striker has none, or `strikeCar` is told it (`topY`). */
  top: number;
};

export function makeBox(): ContactBox {
  return { x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: 0, yaw: 0, vx: 0, vz: 0, kg: Infinity, hardness: 1, fixed: false, openEnds: false, round: false, top: Infinity };
}

/**
 * `out` as the car-side face of a fixed solid (a race wall, a prop's side, a ramp's flank): its leading face lies on (`fx`, `fz`)
 * with the unit normal (`nx`, `nz`) out of the solid toward the car, `halfWidth` wide either side of the line through (`mx`, `mz`)
 * along that normal, `depth` thick behind the face.
 */
export function solidFace(out: ContactBox, nx: number, nz: number, fx: number, fz: number, mx: number, mz: number, halfWidth: number, depth: number): ContactBox {
  // The face's lateral centre is where (mx, mz) projects onto it; the box centre is `depth` behind that.
  const lat = (mx - fx) * -nz + (mz - fz) * nx;
  out.x = fx - nz * lat - nx * depth;
  out.z = fz + nx * lat - nz * depth;
  out.y = 0.48;
  out.hx = halfWidth;
  out.hy = 0.48;
  out.hz = depth;
  out.yaw = detAtan2(nx, nz);
  out.vx = 0;
  out.vz = 0;
  out.kg = Infinity;
  out.hardness = 1;
  out.fixed = true;
  out.openEnds = false;
  out.round = false;
  out.top = Infinity;
  return out;
}

const _p = new THREE.Vector3();
const _n = new THREE.Vector3();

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
const pressure = { x: 0, z: 0 };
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
function faceOverlap(car: DeformableCar, box: ContactBox, point: THREE.Vector3, topY: number): number {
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

function shiftVelocities(car: DeformableCar, dx: number, dz: number): void {
  const masses = car.deform.masses;
  for (let q = 0; q < masses.length; q++) {
    const m = masses[q]!;
    if (!m.dynamic) continue;
    m.vel.x += dx;
    m.vel.z += dz;
  }
}

/** Result of the last `strikeCar` (reused): whether the face touches the hulls (or is a slice's travel from them) or held a particle, whether it `held` the wreck, their depth in it (m, negative: the gap), the closing speed (m/s), and the contact point and unit normal into the car (plan). */
export const bodyHit = { touching: false, held: false, depth: 0, closing: 0, x: 0, z: 0, nx: 0, nz: 0 };

// The kernel's rows (`contact/body-contact.ts`): the struck car, the striker, the contact and the result, reused by every call.
const rows = new Float64Array(2 * BODY_SIZE);
const STRIKER = BODY_SIZE;
const contact = new Float64Array(CT_SIZE);
const result = new Float64Array(OUT_SIZE);

/**
 * Row `o` of `rows`: the car as one rigid body in plan, read off its masses: mass, yaw inertia, centre and spin about it. What closes on
 * the face is the structure still driving into it (a nose held on it is at rest, out of the face's impulse's reach): the row's velocity
 * is the mean of the masses moving into the face faster than `faceVn` along the normal, referred back to the centre by the body's spin
 * (else a spinning rigid wreck closes on its partner by its own turn every slice). With none driving, or no wreck, it is every mass.
 * The body's own roll and pitch are taken out of the masses' motion first: on a leaning wreck they have a plan part a yaw fit reads as spin.
 */
export function carRow(out: Float64Array, o: number, car: DeformableCar, nx: number, nz: number, faceVn: number): void {
  const masses = car.deform.masses;
  const live = car.deform.massActive;
  let mass = 0;
  let cx = 0;
  let cz = 0;
  let px = 0;
  let pz = 0;
  let cy = 0;
  let drivingMass = 0;
  let drivingPX = 0;
  let drivingPZ = 0;
  let drivingX = 0;
  let drivingZ = 0;
  for (let i = 0; i < masses.length; i++) {
    const m = masses[i]!;
    if (live && !m.dynamic) continue;
    mass += m.mass;
    cx += m.mass * m.world.x;
    cz += m.mass * m.world.z;
    cy += m.mass * m.world.y;
    px += m.mass * m.vel.x;
    pz += m.mass * m.vel.z;
    if (m.vel.x * nx + m.vel.z * nz < faceVn) {
      drivingMass += m.mass;
      drivingX += m.mass * m.vel.x;
      drivingZ += m.mass * m.vel.z;
      drivingPX += m.mass * m.world.x;
      drivingPZ += m.mass * m.world.z;
    }
  }
  cx /= mass;
  cz /= mass;
  cy /= mass;
  const wx = live ? car.angular.x : 0;
  const wz = live ? car.angular.z : 0;
  const meanX = live ? px / mass : car.velocity.x;
  const meanZ = live ? pz / mass : car.velocity.z;
  let inertia = 0;
  let spin = 0;
  for (let i = 0; i < masses.length; i++) {
    const m = masses[i]!;
    if (live && !m.dynamic) continue;
    const rx = m.world.x - cx;
    const rz = m.world.z - cz;
    const ry = m.world.y - cy;
    inertia += m.mass * (rx * rx + rz * rz);
    spin += m.mass * (rz * (m.vel.x - meanX + wz * ry) - rx * (m.vel.z - meanZ - wx * ry));
  }
  const driving = live && drivingMass > 0;
  out[o + BODY_M] = mass;
  out[o + BODY_I] = inertia;
  out[o + BODY_X] = cx;
  out[o + BODY_Z] = cz;
  const w = live ? spin / inertia : car.angular.y;
  // The driving masses' mean velocity is the body's at their centroid, referred to the centre by the yaw spin the kernel adds back at its lever. Their roll and pitch speed stays: the kernel has no lever for it.
  const lever = driving ? drivingMass : 1;
  out[o + BODY_VX] = driving ? drivingX / drivingMass - w * (drivingPZ / lever - cz) : meanX;
  out[o + BODY_VZ] = driving ? drivingZ / drivingMass + w * (drivingPX / lever - cx) : meanZ;
  out[o + BODY_W] = w;
  out[o + BODY_HARD] = 1;
}

/**
 * The kernel's change of row `o` (its velocity and spin against `vx`, `vz`, `w` before the call) onto the car's masses (the normal part
 * along (`nx`, `nz`) only to those driving in faster than `refVn`: `shiftBody`), or onto the car's own motion when it is no wreck.
 * Returns the normal momentum taken (N·s).
 */
export function takeRow(car: DeformableCar, rows: Float64Array, o: number, vx: number, vz: number, w: number, nx: number, nz: number, refVn: number): number {
  const dvx = rows[o + BODY_VX]! - vx;
  const dvz = rows[o + BODY_VZ]! - vz;
  const dw = rows[o + BODY_W]! - w;
  if (car.deform.massActive) return car.deform.shiftBody(car.velocity, car.angular, dvx, dvz, dw, rows[o + BODY_X]!, rows[o + BODY_Z]!, nx, nz, refVn);
  car.velocity.x += dvx;
  car.velocity.z += dvz;
  car.angular.y += dw;
  return (dvx * nx + dvz * nz) * rows[o + BODY_M]!;
}

/**
 * Every dynamic mass of `car` takes the rigid motion of the row at `o` of `rows` (its velocity and spin about its centre) and the body's own roll and pitch
 * about their centroid: momentum and angular momentum kept, the internal motion gone. The carry turns the masses with the body's whole spin, so a mass
 * left without its roll and pitch part spun against the body and its drift was frozen as crush.
 */
export function moveAsOneBody(car: DeformableCar, rows: Float64Array, o: number): void {
  if (!car.deform.massActive) return;
  const vx = rows[o + BODY_VX]!;
  const vz = rows[o + BODY_VZ]!;
  const w = rows[o + BODY_W]!;
  const cx = rows[o + BODY_X]!;
  const cz = rows[o + BODY_Z]!;
  car.velocity.x = vx;
  car.velocity.z = vz;
  car.angular.y = w;
  const wx = car.angular.x;
  const wz = car.angular.z;
  const masses = car.deform.masses;
  let heights = 0;
  let weight = 0;
  for (let i = 0; i < masses.length; i++) {
    const q = masses[i]!;
    if (!q.dynamic) continue;
    heights += q.mass * q.world.y;
    weight += q.mass;
  }
  const cy = heights / weight;
  for (let i = 0; i < masses.length; i++) {
    const q = masses[i]!;
    if (!q.dynamic) continue;
    const ry = q.world.y - cy;
    q.vel.x = vx + w * (q.world.z - cz) - wz * ry;
    q.vel.z = vz - w * (q.world.x - cx) + wx * ry;
  }
}

/** Row 1 of `rows`: the striker box on rails (no spin of its own), its mass (`Infinity` kinematic) and the hardness of its face. */
function strikerRow(box: ContactBox): void {
  rows[STRIKER + BODY_M] = box.kg;
  rows[STRIKER + BODY_I] = Infinity;
  rows[STRIKER + BODY_X] = box.x;
  rows[STRIKER + BODY_Z] = box.z;
  rows[STRIKER + BODY_VX] = box.vx;
  rows[STRIKER + BODY_VZ] = box.vz;
  rows[STRIKER + BODY_W] = 0;
  rows[STRIKER + BODY_HARD] = box.hardness;
}

/**
 * The one momentum exchange of a striker and a car at the face's deepest hull point (`_p`, normal `_n` into the car), at the most
 * `maxJ` of normal impulse (the crush force over the slice; 0 only reads the equivalent barrier speed). Plastic: the rebound of a
 * light touch is `wallBounce`'s. A rigid exchange (`maxJ` infinite) reads the whole body (every mass), as the pair's does. Returns the
 * momentum the striker gave back to the caller.
 */
function exchange(car: DeformableCar, box: ContactBox, depth: number, maxJ: number): number {
  const faceVn = maxJ === Infinity ? Infinity : box.vx * _n.x + box.vz * _n.z;
  carRow(rows, 0, car, _n.x, _n.z, faceVn);
  strikerRow(box);
  contact[CT_X] = pressure.x;
  contact[CT_Z] = pressure.z;
  contact[CT_NX] = _n.x;
  contact[CT_NZ] = _n.z;
  contact[CT_DEPTH] = depth;
  contact[CT_E] = 0;
  contact[CT_MU] = SOLID_MU;
  contact[CT_JMAX] = maxJ;
  const vx = rows[BODY_VX]!;
  const vz = rows[BODY_VZ]!;
  const w = rows[BODY_W]!;
  const j = bodyContact(rows, 0, STRIKER, contact, result);
  if (j === 0) return 0;
  const taken = takeRow(car, rows, 0, vx, vz, w, _n.x, _n.z, faceVn);
  if (maxJ === Infinity) moveAsOneBody(car, rows, 0);
  return car.deform.massActive ? taken : j;
}

/** Most masses one slab can hold rows for (a car has 20); `faceHits` drops the rest. */
const FACE_MAX = 64;
const faceHits = new Float64Array(FACE_MAX * FACE_ROW);
const faceWho = new Int32Array(FACE_MAX);
const faceRows = new Float64Array(2 * BODY_SIZE);
const faceContact = new Float64Array(CT_SIZE);
const faceResult = new Float64Array(OUT_SIZE);

/** [0]: the deepest mass (m) past the face in the last `holdOnFace` call, as it met them; -Infinity when none was inside. */
const holdDepth = new Float64Array(1);

/** The deepest (m) a mass may stand in a face for the whole wreck to be moved out with it (`holdOnFace`): a wreck leaning on a wall is pressed in by a slice's travel, millimetres; an offset hit's turning wreck swings a corner 0.5 m in. */
const WHOLE_HOLD_MAX = 0.02;

/** Whether a mass of `d` touches the slab `holdOnFace` would hold it on (its rows are rebuilt by that call). */
function touchesFace(d: DeformableCar["deform"], box: ContactBox, ends: boolean, topY: number): boolean {
  d.faceHits(box.x, box.z, box.hz, box.hx, box.yaw - Math.PI / 2, ends, faceHits, faceWho, topY);
  return d.faceContacts > 0;
}

/**
 * The rigid slab (centre `cx`/`cz`, half extents `hx`/`hz`, rotated by `yaw`) at rest in the frame the masses' velocities are in: each
 * mass inside it is one kernel contact along the nearer face's normal (plastic, no friction, the slab kinematic) that takes the inbound
 * speed off the mass and moves it out by the whole depth. Returns the momentum the slab took (N·s). Without `ends` a mass never leaves round an end face.
 */
export function holdOnFace(d: DeformableCar["deform"], cx: number, cz: number, hx: number, hz: number, yaw: number, ends: boolean, topY = Infinity): number {
  const n = d.faceHits(cx, cz, hx, hz, yaw, ends, faceHits, faceWho, topY);
  if (n === 0) {
    holdDepth[0] = -Infinity;
    return 0;
  }
  const masses = d.masses;
  faceRows[BODY_SIZE + BODY_M] = Infinity;
  faceRows[BODY_SIZE + BODY_I] = Infinity;
  faceRows[BODY_SIZE + BODY_X] = cx;
  faceRows[BODY_SIZE + BODY_Z] = cz;
  faceRows[BODY_SIZE + BODY_VX] = 0;
  faceRows[BODY_SIZE + BODY_VZ] = 0;
  faceRows[BODY_SIZE + BODY_W] = 0;
  faceRows[BODY_SIZE + BODY_HARD] = 1;
  faceRows[BODY_I] = Infinity;
  faceRows[BODY_W] = 0;
  faceRows[BODY_HARD] = 1;
  faceContact[CT_E] = 0;
  faceContact[CT_MU] = 0;
  faceContact[CT_JMAX] = Infinity;
  let taken = 0;
  let wx = 0;
  let wz = 0;
  let deepest = 0;
  holdDepth[0] = -Infinity;
  for (let i = 0; i < n; i++) holdDepth[0] = Math.max(holdDepth[0]!, faceHits[i * FACE_ROW + 4]!);
  // A settled wreck (crash window closed, no squeeze) leaning on a fixed face with closed ends is held out whole, like `separateAlong`'s: its dent is kept, the face's deepest push moves every mass once. An open end (a post, a moving head) meets masses on both sides, and a whole move cannot clear both; a part through the face by more than `WHOLE_HOLD_MAX` is a turning or sliding wreck's, and only that part is pushed out.
  const whole = !ends && d.settled && holdDepth[0] <= WHOLE_HOLD_MAX;
  for (let i = 0; i < n; i++) {
    const o = i * FACE_ROW;
    const m = masses[faceWho[i]!]!;
    faceRows[BODY_M] = m.mass;
    faceRows[BODY_X] = faceHits[o]!;
    faceRows[BODY_Z] = faceHits[o + 1]!;
    faceRows[BODY_VX] = m.vel.x;
    faceRows[BODY_VZ] = m.vel.z;
    faceContact[CT_X] = faceHits[o]!;
    faceContact[CT_Z] = faceHits[o + 1]!;
    faceContact[CT_NX] = faceHits[o + 2]!;
    faceContact[CT_NZ] = faceHits[o + 3]!;
    faceContact[CT_DEPTH] = faceHits[o + 4]!;
    taken += bodyContact(faceRows, 0, BODY_SIZE, faceContact, faceResult);
    m.vel.x = faceRows[BODY_VX]!;
    m.vel.z = faceRows[BODY_VZ]!;
    const push = faceResult[OUT_PUSH_A]!;
    if (!whole) d.pushMass(faceWho[i]!, faceHits[o + 2]! * push, faceHits[o + 3]! * push);
    else if (push > deepest) {
      deepest = push;
      wx = faceHits[o + 2]! * push;
      wz = faceHits[o + 3]! * push;
    }
  }
  if (whole && deepest > 0) d.moveWhole(wx, wz);
  d.packEngineBlock(cx, cz, yaw);
  return taken;
}

const _span: FaceSpan = { x: 0, z: 0, rx: 0, rz: 0, hx: 0 };

/** A fixed face with no open ends (a slab, a wall's hold face) presses only the masses under its span: a car half over a slab's end loads the corner on it. A solid with open ends may be narrower than the car and is fed beside its span. */
function faceSpan(box: ContactBox): FaceSpan | undefined {
  if (!box.fixed || box.openEnds) return undefined;
  _span.x = box.x;
  _span.z = box.z;
  _span.rx = detCos(box.yaw);
  _span.rz = -detSin(box.yaw);
  _span.hx = box.hx;
  return _span;
}

/**
 * A striker's contact with a car, one physics slice. The contact begins before the overlap: active while the face is nearer the hull
 * than this slice's closing travel, so the hit starts at 0 depth. The particles are held on the face (`holdOnFace`) and, with `crush`,
 * the momentum exchange (`bodyContact`) is capped by the structure's crush force over the slice. `rigid` (closing no faster than
 * `CRASH.grazeMps`) makes every mass take the car's rigid motion. Returns the momentum (N·s) the car took off the striker along its travel.
 */
export function strikeCar(car: DeformableCar, box: ContactBox, dt: number, crush: boolean, arm = crush, rigid = false, topY = Infinity): number {
  const d = car.deform;
  const fx = detSin(box.yaw);
  const fz = detCos(box.yaw);
  const closing = (box.vx - car.velocity.x) * fx + (box.vz - car.velocity.z) * fz;
  // A wreck only resting on a fixed solid (a kept dent against the wall) is no contact; a moving striker (press plate, piston) pushes however slowly it closes.
  const resting = box.fixed && closing <= CRASH.grazeMps;
  const overlap = faceOverlap(car, box, _p, Math.min(topY, box.top));
  const near = overlap > -Math.max(0, closing) * dt;
  _n.set(fx, 0, fz);
  bodyHit.touching = near;
  bodyHit.depth = overlap;
  bodyHit.closing = closing;
  bodyHit.x = _p.x;
  bodyHit.z = _p.z;
  bodyHit.nx = fx;
  bodyHit.nz = fz;
  let onset = false;
  // The hit's equivalent barrier speed is read before the face takes anything off the particles' speed.
  let armable = arm && closing > ARM_CLOSING && (box.fixed || !car.crashed);
  let barrierSpeed = 0;
  if (armable) {
    exchange(car, box, Math.max(0, overlap), 0);
    barrierSpeed = result[OUT_EBS_A]!;
    if (near) {
      onset = car.applyImpact(_p, _n, closing, barrierSpeed);
      armable = false;
    }
  }
  let taken = 0;
  let held = false;
  if (d.massActive) {
    d.markMotion();
    const ub = box.vx * fx + box.vz * fz;
    shiftVelocities(car, -fx * ub, -fz * ub);
    // The slab's thin axis (`holdOnFace` x) is the striker's travel.
    const ends = !box.fixed || box.openEnds;
    // A wreck coming back for another hit touches the face with its particles while its shrunken hulls are clear of it: the fresh hit
    // arms before the face holds it (before the contact is marked: a re-arm needs the quiet time the wreck has had), so the hold reads the armed state.
    if (armable && touchesFace(d, box, ends, topY)) {
      d.takeMotion(car.velocity, car.angular);
      car.applyImpact(_p, _n, closing, barrierSpeed);
      d.markMotion();
      armable = false;
    }
    taken = holdOnFace(d, box.x, box.z, box.hz, box.hx, box.yaw - Math.PI / 2, ends, topY);
    // A fixed solid narrower than the car (a palm between the bumpers) meets the crush hulls before any particle: hulls on the face
    // are a contact all the same, and the hit stays open (the quiet clock ran out while the hulls held the wreck off: an 8 m/s tap
    // read 0.016 m of block travel against the slab's 0). The hulls crush the particles (`feedOverlap`) until they are on the face.
    const hulled = box.fixed && overlap > 0.004 && closing > ARM_CLOSING;
    if (d.faceContacts > 0 || hulled) {
      held = true;
      bodyHit.touching = true;
      if (armable) {
        d.takeMotion(car.velocity, car.angular);
        car.applyImpact(_p, _n, closing, barrierSpeed);
        d.markMotion();
      }
      // A resting face is no contact: the wreck goes quiet and settles, as a pair's does.
      if ((crush || arm) && !resting) d.notifyContact();
      // A fixed solid's hulls are fed as crush while they overlap it. A moving striker (piston head, press plate) feeds them only until
      // a particle reaches its face: then the structure's stroke (`exchange`) spends the hit, and feeding both crushes the corner twice
      // (wing 0.188 m against 0.029 m). A fixed solid no particle reaches (a 0.4 m arm tip between the bumper particles) has the hulls
      // alone to crush the nose: the tip's 0.409 m of block travel against the slab's 0.499 at 55 m/s.
      if (crush && overlap > 0 && (box.fixed || d.faceContacts === 0)) d.feedOverlap(_p, _n, overlap, closing, dt, 0, box.fixed && d.faceContacts === 0, faceSpan(box));
    }
    shiftVelocities(car, fx * ub, fz * ub);
    d.takeMotion(car.velocity, car.angular);
  }
  bodyHit.held = held;
  // A frozen wreck resting on the face takes no exchange: its tiny impulse would thaw it every slice, before its centre caches.
  if (crush && held && (rigid || !d.frozen || !resting)) {
    const ebs = Math.max(0, d.hitSpeedValue);
    // The arming slice starts the stroke at the masses' first touch, not at the slice's end: they (armed at the slice's start, `unstep`)
    // met the face earlier by the depth they are in then (`holdDepth`) and the slice's travel, so the grid cut does not move it. With no mass in, the hull's overlap reads it.
    const deepest = holdDepth[0]!;
    const inContact = onset && closing > 0 ? (deepest > -Infinity ? Math.max(0, dt + deepest / closing) : Math.min(dt, Math.max(0, dt + overlap / closing))) : dt;
    const maxJ = rigid ? Infinity : ((d.totalMass * ebs * ebs) / (2 * Math.max(0.05, d.hitStroke()))) * inContact;
    taken += exchange(car, box, Math.max(0, overlap), maxJ);
  }
  return taken;
}

/** A car's body as a striker: its cage's plan box and height span (level about its origin), heading, velocity and mass. */
function carBox(car: DeformableCar, out: ContactBox): ContactBox {
  const p = car.group.position;
  const plan = car.cage.fields.planBox;
  const midX = (plan[0]! + plan[1]!) / 2;
  const midZ = (plan[2]! + plan[3]!) / 2;
  const cage = car.cage;
  const pos = cage.fields.pos;
  let low = Infinity;
  let high = -Infinity;
  for (let k = 0; k < cage.style.vertexCount; k++) {
    const y = pos[k * 3 + 1]!;
    if (y < low) low = y;
    if (y > high) high = y;
  }
  const lift = CLASSES[carClass(car)].lift;
  out.x = p.x + car.rightFlat.x * midX + car.fwdFlat.x * midZ;
  out.y = p.y + lift + (low + high) / 2;
  out.z = p.z + car.rightFlat.z * midX + car.fwdFlat.z * midZ;
  out.hx = (plan[1]! - plan[0]!) / 2;
  out.hy = (high - low) / 2;
  out.hz = (plan[3]! - plan[2]!) / 2;
  out.yaw = detAtan2(car.fwdFlat.x, car.fwdFlat.z);
  out.vx = car.velocity.x;
  out.vz = car.velocity.z;
  out.kg = car.deform.totalMass;
  out.hardness = 1;
  return out;
}

/** cos 15°: how far off the car's axis a striker may run and still sweep a door/mirror lane. */
const PARALLEL = 0.966;

/**
 * Door and mirror colliders of `car` against `box`, both sides: only a striker's travel along the car moves a door or mirror (a
 * shut door struck square is body crush). A `fixed` solid shuts doors instead (`shutDoorsOnSolid`). The caller takes `du` off the striker along (`nx`, `nz`).
 */
export function partContact(car: DeformableCar, box: ContactBox, dt: number): typeof partHit {
  partHit.touched = false;
  partHit.du = 0;
  if (box.fixed) {
    shutDoorsOnSolid(car, box, dt);
    return partHit;
  }
  const ax = car.rightFlat;
  const az = car.fwdFlat;
  const p = car.group.position;
  const rx = box.x - p.x;
  const rz = box.z - p.z;
  const lx = rx * ax.x + rz * ax.z;
  const lz = rx * az.x + rz * az.z;
  const uz = (box.vx - car.velocity.x) * az.x + (box.vz - car.velocity.z) * az.z;
  if (Math.abs(uz) < 0.05) return partHit;
  // The box's car-frame bounds (its own axes: right (c, −s), forward (s, c)). Only a striker running along the car (within
  // `PARALLEL`) sweeps a lane; an angled one is a body hit.
  const c = detCos(box.yaw);
  const s = detSin(box.yaw);
  if (Math.abs(s * az.x + c * az.z) < PARALLEL) return partHit;
  const ex = box.hx * Math.abs(c * ax.x - s * ax.z) + box.hz * Math.abs(s * ax.x + c * ax.z);
  const ez = box.hx * Math.abs(c * az.x - s * az.z) + box.hz * Math.abs(s * az.x + c * az.z);
  const lane = _lane;
  lane.dir = uz > 0 ? 1 : -1;
  lane.face = lz + lane.dir * ez;
  lane.length = 2 * ez;
  // The doors, mirrors and panels stand at the style's own heights; a lifted class's body rides over them (`bodyEdge` reads the world's).
  const lift = CLASSES[carClass(car)].lift;
  const bottom = box.y - box.hy - p.y;
  const top = box.y + box.hy - p.y;
  lane.bottom = bottom - lift;
  lane.top = top - lift;
  lane.kg = box.kg;
  const u0 = Math.abs(uz);
  lane.u = u0;
  for (let q = 0; q < SIDES.length; q++) {
    const side = SIDES[q]!;
    if (side * lx + ex <= 0) continue;
    lane.inner = side * lx - ex;
    // Past the open door's trailing edge and the mirror cap: nothing to meet; inside the body's width at the striker's heights is a body hit.
    if (lane.inner > car.style.door.hingeX + car.style.door.length || lane.inner < bodyEdge(car, side, bottom, top)) continue;
    lane.width = 2 * ex;
    hitMirror(car, side, lane);
    hitDoor(car, side, lane);
    hitPanel(car, side, lane);
  }
  hitLid(car, lane, lx, ex);
  partHit.du = u0 - lane.u;
  partHit.nx = az.x * lane.dir;
  partHit.nz = az.z * lane.dir;
  return partHit;
}

const _ba = makeBox();
const _bb = makeBox();

/** Take `du` (m/s) off a striker car's speed along (`nx`, `nz`): the whole car, every particle alike. */
function slowStriker(car: DeformableCar, nx: number, nz: number, du: number): void {
  car.velocity.x -= nx * du;
  car.velocity.z -= nz * du;
  if (car.deform.massActive) shiftVelocities(car, -nx * du, -nz * du);
}

/**
 * Car-car share of the contact model, once per slice per close pair: each body (as its cage's plan box) against the other's doors and
 * mirrors. Returns whether a door, mirror or panel met the other body: a sideswipe has no SAT contact and the highlight recorder keeps both cars.
 */
export function partContactPair(a: DeformableCar, b: DeformableCar, dt: number): boolean {
  carBox(a, _ba);
  carBox(b, _bb);
  let hit = partContact(a, _bb, dt);
  const first = hit.touched;
  if (hit.du > 0) slowStriker(b, hit.nx, hit.nz, hit.du);
  hit = partContact(b, _ba, dt);
  if (hit.du > 0) slowStriker(a, hit.nx, hit.nz, hit.du);
  return first || hit.touched;
}
