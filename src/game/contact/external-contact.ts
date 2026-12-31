import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import { detSin, detCos, detAtan2 } from "../kernel/physics-core.js";
import { bodyContact, BODY_HARD, BODY_I, BODY_M, BODY_SIZE, BODY_VX, BODY_VZ, BODY_W, BODY_X, BODY_Z, CT_DEPTH, CT_E, CT_JMAX, CT_MU, CT_NX, CT_NZ, CT_SIZE, CT_X, CT_Z, OUT_EBS_A, OUT_PUSH_A, OUT_SIZE } from "./body-contact.ts";
import { FACE_ROW, type FaceSpan } from "../deform/deform-contact.ts";
import { ARM_CLOSING, SOLID_MU } from "./constants.ts";
import { CRASH } from "../deform/physics-util.ts";
import { bodyEdge, bodySpan, faceOverlap, pressure } from "./body-face.ts";
import { liesOver, readSection, section, sectionWithin } from "./leaning-frame.ts";
import type { LidProfile } from "../vehicle/car-parts.ts";
import { _lane, hitDoor, hitLid, hitMirror, hitPanel, partHit, shutDoorsOnSolid, shutLidOn, SIDES } from "./door-contact.ts";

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
  // A lifted body's centre stands its lift up its own axis over its masses' (`liftOffset`), off it in plan once it leans; a wreck's speed there is the masses' with the yaw spin's share.
  const lift = car.deform.liftOffset;
  if (lift.x === 0 && lift.z === 0) return;
  out[o + BODY_X] = cx + lift.x;
  out[o + BODY_Z] = cz + lift.z;
  if (!live) return;
  out[o + BODY_VX] = out[o + BODY_VX]! + w * lift.z;
  out[o + BODY_VZ] = out[o + BODY_VZ]! - w * lift.x;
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
  car.angular.y = w;
  const wx = car.angular.x;
  const wz = car.angular.z;
  // The row's speed is the lifted centre's but for its pitch and roll (`carRow` takes them out): left out, a pitching monster gained its spin times its lift every slice it was pressed.
  const { y: lift } = car.deform.liftOffset;
  car.velocity.x = vx - wz * lift;
  car.velocity.z = vz + wx * lift;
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

/** A leaning striker's lowest and highest points (world, m) and its plan box at its tilt (`bodySpan`). */
const _tall = { low: 0, high: 0 };
const _tilted = new Float64Array(4);

/** A car's body as a striker: its cage's plan box and height span, level about its origin (with `tilted`, the level box round its drawn body as it leans, `bodySpan`), its heading, velocity and mass. */
function carBox(car: DeformableCar, out: ContactBox, tilted: boolean): ContactBox {
  if (tilted) bodySpan(car, _tall, _tilted);
  const p = car.group.position;
  const plan = tilted ? _tilted : car.cage.fields.planBox;
  const midX = (plan[0]! + plan[1]!) / 2;
  const midZ = (plan[2]! + plan[3]!) / 2;
  if (tilted) {
    out.y = (_tall.low + _tall.high) / 2;
    out.hy = (_tall.high - _tall.low) / 2;
  } else levelHeights(car, out);
  out.x = p.x + car.rightFlat.x * midX + car.fwdFlat.x * midZ;
  out.z = p.z + car.rightFlat.z * midX + car.fwdFlat.z * midZ;
  out.hx = (plan[1]! - plan[0]!) / 2;
  out.hz = (plan[3]! - plan[2]!) / 2;
  out.yaw = detAtan2(car.fwdFlat.x, car.fwdFlat.z);
  out.vx = car.velocity.x;
  out.vz = car.velocity.z;
  out.kg = car.deform.totalMass;
  out.hardness = 1;
  return out;
}

/** The height (`y`) and half height (`hy`) of a level car's body, from its cage's lowest vertex to its highest, into `out`. */
function levelHeights(car: DeformableCar, out: ContactBox): void {
  const cage = car.cage;
  const pos = cage.fields.pos;
  let low = Infinity;
  let high = -Infinity;
  for (let k = 0; k < cage.style.vertexCount; k++) {
    const y = pos[k * 3 + 1]!;
    if (y < low) low = y;
    if (y > high) high = y;
  }
  const lift = cageLift(car);
  out.y = car.group.position.y + lift + (low + high) / 2;
  out.hy = (high - low) / 2;
}

/** cos 15°: how far off the car's axis a striker may run and still sweep a door/mirror lane. */
const PARALLEL = 0.966;

/**
 * Door and mirror colliders of `car` against `box`, both sides: only a striker's travel along the car moves a door or mirror (a
 * shut door struck square is body crush). A `fixed` solid shuts doors instead (`shutDoorsOnSolid`), every striker an open trunk lid (`shutLidOn`); a car that leans is swept in its own axes (`sweepLeaning`).
 * `striker`: the car whose body `box` is, read as if level (`carBox`). The caller takes `du` off the striker along (`nx`, `nz`).
 */
export function partContact(car: DeformableCar, box: ContactBox, dt: number, striker: DeformableCar | null = null): typeof partHit {
  partHit.touched = false;
  partHit.du = 0;
  shutLidOn(car, box, dt, striker);
  if (box.fixed) {
    shutDoorsOnSolid(car, box, dt);
    return partHit;
  }
  if (liesOver(car)) return sweepLeaning(car, box, striker);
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
  const lift = cageLift(car);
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

const _lidAt: LidProfile = { hingeY: 0, hingeZ: 0, edgeY: 0, edgeZ: 0, halfWidth: 0 };

/**
 * `partContact` for a car that leans or lies over: the striker as the car's own axes see it (`readSection`), each side's lane as wide as the box is at the doors' heights and the
 * lid's at the lid's (`sectionWithin`). On the heading's level axes every height of a car on its roof was read upside down and its left door looked for on its right.
 */
function sweepLeaning(car: DeformableCar, box: ContactBox, striker: DeformableCar | null): typeof partHit {
  const f = car.forward;
  const along = (box.vx - car.velocity.x) * f.x + (box.vz - car.velocity.z) * f.z;
  if (Math.abs(along) < 0.05 || Math.abs(detSin(box.yaw) * car.fwdFlat.x + detCos(box.yaw) * car.fwdFlat.z) < PARALLEL) return partHit;
  readSection(car, box, striker);
  const d = car.style.door;
  // Out of reach of either side's open door, and so of all that hangs on the car.
  if (section.x0 > d.hingeX + d.length || section.x1 < -d.hingeX - d.length) return partHit;
  const lane = _lane;
  lane.dir = along > 0 ? 1 : -1;
  lane.face = lane.dir > 0 ? section.front : section.back;
  lane.length = section.front - section.back;
  lane.bottom = section.low;
  lane.top = section.high;
  lane.kg = box.kg;
  const u0 = Math.abs(along);
  lane.u = u0;
  if (sectionWithin(d.hingeY - d.halfHeight, d.hingeY + d.halfHeight)) {
    for (let q = 0; q < SIDES.length; q++) {
      const side = SIDES[q]!;
      const near = side > 0 ? section.x0 : -section.x1;
      const far = side > 0 ? section.x1 : -section.x0;
      if (far <= 0 || near > d.hingeX + d.length || near < bodyEdge(car, side, lane.bottom, lane.top)) continue;
      lane.inner = near;
      lane.width = far - near;
      hitMirror(car, side, lane);
      hitDoor(car, side, lane);
      hitPanel(car, side, lane);
    }
  }
  // Only a rear to front face meets the lid (`hitLid`).
  if (lane.dir > 0) {
    const lid = car.lidProfile(_lidAt);
    if (sectionWithin(Math.min(lid.hingeY, lid.edgeY), Math.max(lid.hingeY, lid.edgeY))) hitLid(car, lane, (section.x0 + section.x1) / 2, (section.x1 - section.x0) / 2);
  }
  partHit.du = u0 - lane.u;
  partHit.nx = car.fwdFlat.x * lane.dir;
  partHit.nz = car.fwdFlat.z * lane.dir;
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
  // A car that lies over reads the other as it is tilted (`readSection`); only one on its wheels needs the level box round a striker that lies over.
  const aLies = liesOver(a);
  const bLies = liesOver(b);
  carBox(a, _ba, aLies && !bLies);
  carBox(b, _bb, bLies && !aLies);
  let hit = partContact(a, _bb, dt, b);
  const first = hit.touched;
  if (hit.du > 0) slowStriker(b, hit.nx, hit.nz, hit.du);
  hit = partContact(b, _ba, dt, a);
  if (hit.du > 0) slowStriker(a, hit.nx, hit.nz, hit.du);
  return first || hit.touched;
}
