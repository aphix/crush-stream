import { detCos, hypot2 } from "../kernel/physics-core.js";
import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { cameThroughTop, FF_CLOSING, FF_CX, FF_CZ, FF_FD, FF_FNX, FF_FNZ, FF_FW, FF_FX, FF_FZ, FF_GAP, FF_NX, FF_NZ, FF_PEN, FF_SIZE, FOOT_FX, FOOT_FZ, FOOT_HL, FOOT_HW, FOOT_MX, FOOT_MZ, FOOT_RX, FOOT_RZ, FOOT_SIZE, FOOT_X, FOOT_Z, footFace, PR_BASE, PR_COS, PR_ENDS, PR_GU, PR_GW, PR_HARD, PR_HX, PR_HZ, PR_ID, PR_KNOCK_V, PR_MASS, PR_R, PR_SIN, PR_TOP, PR_VX, PR_VZ, PR_WALL, PR_X, PR_YAW, PR_Z, sideFace } from "../world/prism.ts";
import { ENTRY_WINDOW, SOLID_AT_REST } from "../world/constants.ts";
import { ROOT_GIVES, type PostField } from "../world/posts.ts";
import { C_ARG, C_DEPTH, C_NX, C_NY, C_NZ, HIT_SIZE, KNOCK, P_STRIDE, PROP, pointContact, PQ_BODY, PQ_SIZE, PQ_VX, PQ_VY, PQ_VZ, PQ_X, PQ_Y, PQ_Z, prismCut, RIG, sideOf, WALL, type Surface } from "../world/surfaces.ts";
import { bodyHit, type ContactBox, makeBox, partContact, solidFace, strikeCar } from "./external-contact.ts";
import { bodySpan } from "./body-face.ts";
import { leans } from "./hull-gap.ts";
import { PUSH_SPEED } from "../deform/push-budget.ts";
import { HIT_AHEAD, impulseCar, markApproach, wallBounce } from "./pair-contact.ts";
import { BELLY_ABSENT, HUBS, POINT_X, POINT_Y, POINT_Z, WALL_CRUSH } from "../vehicle/car-air-body.ts";
import { hubsUnderBody, loadPoints } from "../vehicle/car-air-points.ts";
import { cageLift, centreInto, centreY } from "../vehicle/car-cage-rig.ts";
import type { CageFields } from "../vehicle/car-cage.ts";
import { rigidPress } from "../vehicle/paint-scrapes.ts";
import { carClass, CLASSES } from "../vehicle/vehicle-classes.ts";

/** What a scene does with a car's prop contacts (`propContact`): the race records and draws them, the Lab reads them back. */
export type PropHits = {
  /** Knockable prop `index` was knocked off its spot by car `car`, flying off at (vx, vy, vz) m/s; `at`, a post's only: how high (m) over its foot it was hit. */
  knock(index: number, car: number, vx: number, vy: number, vz: number, at?: number): void;
  /** Post `index` leans by the plan vector (x, z), rad, its foot where it was. */
  lean?(index: number, x: number, z: number): void;
  /** A contact worth FX at `at`, normal `n` out of the prop, `closing` m/s. */
  fx(at: THREE.Vector3, n: THREE.Vector3, closing: number): void;
  /** Solid prop `index` met by car `i` closing at `closing` m/s at (x, z), its normal (nx, nz) out of the prop. */
  wall(index: number, i: number, closing: number, x: number, z: number, nx: number, nz: number): void;
};

const _c = new THREE.Vector3();
/** How far (m) over the car's origin a hit's sparks and debris start (`PropHits.fx`). */
const FX_UP = 0.5;
const _n = new THREE.Vector3();
/** The solid face of the prism the car is meeting this slice (`solidFace`), reused. */
const _face = makeBox();
/** The prism the car's doors are meeting this slice (`prismBox`), reused. */
const _solid = makeBox();
const _foot = new Float64Array(FOOT_SIZE);
const _hit = new Float64Array(FF_SIZE);

/**
 * The car this slice, as every solid meets it (`measure`): its body's lowest and highest points (m) and its vertical speed (`fall`, m/s), whether it was a wreck as the slice began (`wreck`), its footprint (`footprint`'s plan
 * box: the middle's offset (`cx` along right, `cz` along forward) from the origin, half width `hw`, half length `hl`, the far
 * corner's reach from the origin), its centre of mass (`mx`, `mz`, world) as it stood with its origin at `atX`, `atZ`, how far past a solid's reach a hard-driving car is still asked about (`markApproach`), and the
 * plane of the wall piece whose hold face it was last held on (`braked`, the face's unit normal and its offset): the pieces of one
 * wall hold a car once.
 */
const _span = { low: 0, high: 0, fall: 0, wreck: false, cx: 0, cz: 0, hw: 0, hl: 0, mx: 0, mz: 0, atX: 0, atZ: 0, reach: 0, ahead: 0, braked: false, nx: 0, nz: 0, off: 0, bentPost: -1 };

/** Two wall faces are one wall's: normals within 5° (cos), planes within this many metres of each other. */
const SAME_WALL_COS = 0.996;
const SAME_WALL_GAP = 0.25;
/** How far (m) past its footprint a prism still touches a car's doors and mirrors, and the margin the reach adds. */
const DOOR_REACH = 0.3;
/** The same for its trunk lid off its latch: a wagon's raised gate and a pickup's level one reach 0.44 m past it. */
const LID_REACH = 0.5;
/** The mass (kg) of a car a knocked prop's momentum share is taken against: a sedan's. */
const KNOCK_CAR_MASS = 1400;
/** The footprint's plan box on the car's flat axes (x min, x max, z min, z max): `planBox` grown by the drawn body at the car's tilt (a leaning car's: that body alone) and by a wreck's masses (`footprint`). */
const _plan = new Float64Array(4);
/** The drawn body's plan box at the car's tilt (`bodySpan`), grown into the footprint. */
const _tilt = new Float64Array(4);

/**
 * `car`'s footprint into `_plan` (after `bodySpan` filled `_tilt`): the plan box grown over the drawn body at the car's whole tilt and, for a
 * wreck, its masses as a face meets them (the body is baked a slice behind them). A car that leans (`leans`) has the drawn body for its plan box,
 * as the strike reads it: the untilted box stands past a nose-up car (a monster climbing 20 degrees: 0.66 m), and a whole car in a wall by that
 * box alone bounced off it uncrashed (`wallBounce`, `WALL_HOLD`). Also `_span.mx`/`mz`, the centre of mass: a wreck's masses'
 * centroid with its lift (`liftOffset`), else the point `centreY` up the car's own axis, which is off the origin in plan once the car leans.
 */
function footprint(car: DeformableCar): void {
  _plan.set(leans(car) ? _tilt : car.cage.fields.planBox);
  _plan[0] = Math.min(_plan[0]!, _tilt[0]!);
  _plan[1] = Math.max(_plan[1]!, _tilt[1]!);
  _plan[2] = Math.min(_plan[2]!, _tilt[2]!);
  _plan[3] = Math.max(_plan[3]!, _tilt[3]!);
  const pos = car.group.position;
  _span.atX = pos.x;
  _span.atZ = pos.z;
  const d = car.deform;
  let mass = 0;
  let cx = 0;
  let cz = 0;
  if (d.massActive) {
    const r = car.rightFlat;
    const f = car.fwdFlat;
    for (let i = 0; i < d.masses.length; i++) {
      const m = d.masses[i]!;
      if (!m.dynamic) continue;
      mass += m.mass;
      cx += m.world.x * m.mass;
      cz += m.world.z * m.mass;
      if (m.hub && !m.popped) continue;
      const ox = m.world.x - pos.x;
      const oz = m.world.z - pos.z;
      const lx = ox * r.x + oz * r.z;
      const lz = ox * f.x + oz * f.z;
      const h = m.radius * 0.5;
      _plan[0] = Math.min(_plan[0]!, lx - h);
      _plan[1] = Math.max(_plan[1]!, lx + h);
      _plan[2] = Math.min(_plan[2]!, lz - h);
      _plan[3] = Math.max(_plan[3]!, lz + h);
    }
  }
  if (mass > 1e-8) {
    _span.mx = cx / mass + d.liftOffset.x;
    _span.mz = cz / mass + d.liftOffset.z;
    return;
  }
  // An intact car's centre of mass stands `centreY` up its own axis from the origin on the ground under it: off the origin in plan once it leans.
  const { x, y, z, w } = car.group.quaternion;
  const up = centreY(car);
  _span.mx = pos.x + 2 * (x * y - z * w) * up;
  _span.mz = pos.z + 2 * (y * z + x * w) * up;
}

/** Slack (m) on `footprintBound` for the rounding of the two rotations `bodySpan` applies. */
const BOUND_SLACK = 1e-3;
const _radii = new WeakMap<DeformableCar, { fields: CageFields; serial: number; radius: number }>();

/** The farthest (m) a hull vertex of `car`'s cage stands from the car's origin, kept per fit. */
function hullRadius(car: DeformableCar): number {
  const { fields, serial } = car.cage;
  let memo = _radii.get(car);
  if (memo === undefined || memo.fields !== fields || memo.serial !== serial) {
    const pos = fields.pos;
    let r2 = 0;
    for (let k = 0; k < car.cage.style.vertexCount; k++) r2 = Math.max(r2, pos[k * 3]! * pos[k * 3]! + pos[k * 3 + 1]! * pos[k * 3 + 1]! + pos[k * 3 + 2]! * pos[k * 3 + 2]!);
    memo = { fields, serial, radius: Math.sqrt(r2) };
    _radii.set(car, memo);
  }
  return memo.radius;
}

/**
 * A distance (m) from the car's origin that `measure`'s `reach` never passes: the farthest of the drawn body's vertices (its plan box at any
 * tilt stays within that on both axes), the body-frame plan box, and for a wreck its masses with their half radii; times the root of two (the
 * box's corner). Asked first, so the prisms are queried before the body is measured at all.
 */
function footprintBound(car: DeformableCar): number {
  const pb = car.cage.fields.planBox;
  let d = Math.max(hullRadius(car) + Math.abs(cageLift(car)), Math.abs(pb[0]!), Math.abs(pb[1]!), Math.abs(pb[2]!), Math.abs(pb[3]!));
  const deform = car.deform;
  if (deform.massActive) {
    const pos = car.group.position;
    for (let i = 0; i < deform.masses.length; i++) {
      const m = deform.masses[i]!;
      if (!m.dynamic || (m.hub && !m.popped)) continue;
      // A plain root: the bound only gates, and `BOUND_SLACK` covers the rounding `hypot2`'s scaling would avoid.
      const dx = m.world.x - pos.x;
      const dz = m.world.z - pos.z;
      d = Math.max(d, Math.sqrt(dx * dx + dz * dz) + m.radius * 0.5);
    }
  }
  return Math.SQRT2 * d + BOUND_SLACK;
}

/** How far ahead (m) a hard-driving car is still asked about (`markApproach`); 0 below `WALL_CRUSH`. */
function aheadOf(car: DeformableCar): number {
  const v = car.velocity;
  return v.x * v.x + v.z * v.z > WALL_CRUSH * WALL_CRUSH ? hypot2(v.x, v.z) * HIT_AHEAD : 0;
}

/** The car as every solid meets it this slice: `_span` filled from its drawn body (`bodySpan`), its footprint and its centre of mass (`footprint`). */
function measure(car: DeformableCar): void {
  const v = car.velocity;
  bodySpan(car, _span, _tilt);
  footprint(car);
  const plan = _plan;
  _span.cx = (plan[0]! + plan[1]!) / 2;
  _span.cz = (plan[2]! + plan[3]!) / 2;
  _span.hw = (plan[1]! - plan[0]!) / 2;
  _span.hl = (plan[3]! - plan[2]!) / 2;
  _span.reach = hypot2(Math.max(-plan[0]!, plan[1]!), Math.max(-plan[2]!, plan[3]!));
  _span.ahead = aheadOf(car);
  _span.braked = false;
  _span.bentPost = -1;
  _span.fall = v.y;
  _span.wreck = car.deform.massActive;
}

/** Whether wall piece `b` of `s` continues piece `a`'s face: its plane is within `SAME_WALL_GAP` (centres across `a`'s axis) and `SAME_WALL_COS` of it. */
function coplanar(P: Float64Array, a: number, b: number): boolean {
  const c = P[a + PR_COS]!;
  const n = P[a + PR_SIN]!;
  return Math.abs(detCos(P[a + PR_YAW]! - P[b + PR_YAW]!)) >= SAME_WALL_COS && Math.abs((P[b + PR_X]! - P[a + PR_X]!) * c - (P[b + PR_Z]! - P[a + PR_Z]!) * n) <= SAME_WALL_GAP;
}

/**
 * Wall piece `i`'s hold face (`solidFace` into `_face`, where the car meets it at the footprint's face): over each joint end it
 * goes on across the pieces that continue it in one plane, up to a car's footprint length, so a car over a joint is held on the wall's
 * one face. Each piece holding only its own half left the other half's masses out in front of it, and the crush hulls that
 * follow the masses read that as a hit deep in the face (the car was shoved back by it, a different crush each way it met the grid).
 */
function holdFace(s: Surface, i: number, hit: Float64Array): ContactBox {
  const P = s.p;
  const o = i * P_STRIDE;
  const reach = 2 * _span.hl;
  let lo = 0;
  for (let k = i; lo < reach && (P[k * P_STRIDE + PR_ENDS]! & 1) === 0 && k > 0 && P[(k - 1) * P_STRIDE + PR_WALL] === WALL && coplanar(P, o, (k - 1) * P_STRIDE); k--) lo += 2 * P[(k - 1) * P_STRIDE + PR_HZ]!;
  let hi = 0;
  for (let k = i; hi < reach && (P[k * P_STRIDE + PR_ENDS]! & 2) === 0 && k + 1 < s.count && P[(k + 1) * P_STRIDE + PR_WALL] === WALL && coplanar(P, o, (k + 1) * P_STRIDE); k++) hi += 2 * P[(k + 1) * P_STRIDE + PR_HZ]!;
  lo = Math.min(lo, reach);
  hi = Math.min(hi, reach);
  // Along the piece (its local z) the face's middle moves by half the difference of the two reaches.
  const shift = (hi - lo) / 2;
  const fx = hit[FF_FX]!;
  const fz = hit[FF_FZ]!;
  return solidFace(_face, hit[FF_FNX]!, hit[FF_FNZ]!, fx, fz, fx + P[o + PR_SIN]! * shift, fz + P[o + PR_COS]! * shift, hit[FF_FW]! + (lo + hi) / 2, hit[FF_FD]!);
}

/** `out` as prism `i` of `s` for `partContact`: its plan shape exact (a circle of radius `r`, or a box), its heights the prism's, its hardness the prism's. */
function prismBox(out: ContactBox, s: Surface, i: number): ContactBox {
  const P = s.p;
  const o = i * P_STRIDE;
  out.x = P[o + PR_X]!;
  out.z = P[o + PR_Z]!;
  out.y = (P[o + PR_BASE]! + P[o + PR_TOP]!) / 2;
  out.hy = (P[o + PR_TOP]! - P[o + PR_BASE]!) / 2;
  out.yaw = P[o + PR_YAW]!;
  out.round = P[o + PR_R]! > 0;
  out.hx = out.round ? P[o + PR_R]! : P[o + PR_HX]!;
  out.hz = out.round ? P[o + PR_R]! : P[o + PR_HZ]!;
  out.hardness = P[o + PR_HARD]!;
  out.fixed = true;
  return out;
}

/**
 * `car` came down onto a solid's top `under` m deep: the fall stops (a wreck's masses with it: a body velocity alone leaves them falling
 * through it, and the next rigid step reads that as crush: 12 mm a slice) and the body rises out of it by what the slice could have sunk
 * it by (its fall) and the solver's push-out speed (`PUSH_SPEED`), the rest of a deeper sink the next slices'. A wreck's masses rise
 * with it, and `_span` stands where the body now does for the prisms after this one.
 */
function standOnTop(car: DeformableCar, under: number, dt: number): void {
  const rise = Math.min(under, (Math.max(0, -_span.fall) + PUSH_SPEED) * dt);
  const stop = Math.max(0, -car.velocity.y);
  car.velocity.y += stop;
  car.group.position.y += rise;
  if (car.deform.massActive) {
    for (const m of car.deform.masses) {
      m.world.y += rise;
      if (m.dynamic) m.vel.y += stop;
    }
  }
  _span.low += rise;
  _span.high += rise;
}

/** What knocking a loose thing of `mass` kg costs the car, whole or a wreck, met at `closing` along `_n`: its share of the closing momentum, away from the thing, and a puff where they met (`_c`). */
function payKnock(car: DeformableCar, mass: number, closing: number, hits: PropHits): void {
  impulseCar(car, _n.x, 0, _n.z, ((mass * closing) / (mass + KNOCK_CAR_MASS)) * car.deform.totalMass);
  if (closing > 2) hits.fx(_c, _n, closing * 0.4);
}

/** Knocked prop `id` of `mass` kg flies off ahead of car `i`, away from where they met (`_c`, `_n`), and the car pays for it (`payKnock`). */
function flingProp(car: DeformableCar, i: number, id: number, mass: number, closing: number, hits: PropHits): void {
  const v = car.velocity;
  hits.knock(id, i, v.x * 1.1 - _n.x * 1.5, propLift(hypot2(v.x, v.z)), v.z * 1.1 - _n.z * 1.5);
  payKnock(car, mass, closing, hits);
}

/** A broken post leaves a little slower than the car and close to the road, turning about where it was hit, not thrown over the street. */
const POST_LIFT = 1;
const POST_LIFT_SHARE = 0.1;
/** How fast (m/s) a post broken by a car doing `speed` goes up, and a knocked prop. */
export const postLift = (speed: number): number => POST_LIFT + speed * POST_LIFT_SHARE;
export const propLift = (speed: number): number => 2 + speed * 0.25;
/** How deep (m) the face is put in a corner that had not reached it yet (`payPost`). */
const CORNER_BITE = 0.01;
/** Post `slot` breaks at its base under car `i`: nothing of it is solid from here on, this slice's other pieces included, and it flies from where it was hit (`_c`). */
function breakPost(car: DeformableCar, i: number, s: Surface, slot: number, knocked: Uint8Array, hits: PropHits, closing: number): void {
  const posts: PostField = s.posts!;
  const id = posts.prop[slot]!;
  const v = car.velocity;
  s.fellPost(slot);
  knocked[id] = 1;
  hits.knock(id, i, v.x, postLift(hypot2(v.x, v.z)), v.z, posts.over(slot, _c.y));
  if (closing > 2) hits.fx(_c, _n, closing * 0.4);
}

/**
 * What breaking post `slot` does to the car that met it at `closing` with `box` (its face): the post gives, so it crumples as at a face running ahead of it that it closes on at the post's own speed
 * (`hitOf`), for this one slice, and loses the post's cost in all.
 */
function payPost(car: DeformableCar, posts: PostField, slot: number, box: ContactBox, closing: number, top: number, dt: number): void {
  const v = car.velocity;
  const hit = posts.hitOf(slot, closing);
  if (hit > WALL_CRUSH) {
    box.y = car.group.position.y + FX_UP;
    box.vx = v.x + _n.x * hit;
    box.vz = v.z + _n.z * hit;
    strikeCar(car, box, dt, true, true, false, top);
    if (!bodyHit.touching && bodyHit.depth > -Infinity) {
      // A rounded corner is still short of the face its footprint is in, and there is no next slice for it to arrive in.
      // A lifted body with no point before the face (a monster truck's) has no depth to move it by: it pays the post's cost below.
      box.x -= _n.x * (bodyHit.depth - CORNER_BITE);
      box.z -= _n.z * (bodyHit.depth - CORNER_BITE);
      strikeCar(car, box, dt, true, true, false, top);
    }
    box.vx = 0;
    box.vz = 0;
  }
  const lost = closing + v.x * _n.x + v.z * _n.z;
  impulseCar(car, _n.x, 0, _n.z, Math.max(0, posts.costOf(slot, closing) - lost) * car.deform.totalMass);
}

/** Car `i` against prism `k` of `s` over a slice of `dt` s (`propContact`), the car as `measure` left it. */
function solidContact(car: DeformableCar, i: number, s: Surface, k: number, knocked: Uint8Array, hits: PropHits, dt: number): void {
  const P = s.p;
  const o = k * P_STRIDE;
  const role = P[o + PR_WALL];
  const id = P[o + PR_ID]!;
  // A rig's box (the slab, a press plate) meets a car through its own response; a sloped top (a ramp) through its body points (`sideContact`).
  // A prop with no mass in the knocked one's role is not there (`Surface.standPrism`).
  if (role === RIG || (role === KNOCK && (knocked[id] === 1 || P[o + PR_MASS] === 0)) || _span.low >= P[o + PR_TOP]! || _span.high <= P[o + PR_BASE]! || sloped(s, k)) return;
  const v = car.velocity;
  const pos = car.group.position;
  _foot[FOOT_X] = pos.x + car.rightFlat.x * _span.cx + car.fwdFlat.x * _span.cz;
  _foot[FOOT_Z] = pos.z + car.rightFlat.z * _span.cx + car.fwdFlat.z * _span.cz;
  _foot[FOOT_RX] = car.rightFlat.x;
  _foot[FOOT_RZ] = car.rightFlat.z;
  _foot[FOOT_FX] = car.fwdFlat.x;
  _foot[FOOT_FZ] = car.fwdFlat.z;
  _foot[FOOT_HW] = _span.hw;
  _foot[FOOT_HL] = _span.hl;
  // The centre of mass goes with the car: a solid met earlier this slice may have pushed it past this one's middle, and this one pushes to the side it is on now.
  _foot[FOOT_MX] = _span.mx + (pos.x - _span.atX);
  _foot[FOOT_MZ] = _span.mz + (pos.z - _span.atZ);
  if (role !== KNOCK) partContact(car, prismBox(_solid, s, k), dt);
  const touched = footFace(P, o, _foot, v.x, v.z, dt, _hit);
  if (touched) s.prismTouches++;
  if (!touched) {
    if (_span.ahead > 0 && role !== KNOCK) markApproach(car, _hit[FF_GAP]!, _hit[FF_CLOSING]!);
    return;
  }
  const pen = _hit[FF_PEN]!;
  // A body that came down onto a solid's top (its lowest point just under it while its footprint lies metres over the prism) is met by
  // the top, not by a side: the plan overlap is no face it entered by, and pushing it out of that overlap shoved a derby wreck 0.4-1.3 m
  // in a step. The rule is `exitFace`'s (`cameThroughTop`); the body stands on the top.
  if (role !== KNOCK) {
    const rvx = v.x - P[o + PR_VX]!;
    const rvz = v.z - P[o + PR_VZ]!;
    const into = -(rvx * _hit[FF_NX]! + rvz * _hit[FF_NZ]!);
    const sideTime = into > 0 && pen / into <= ENTRY_WINDOW ? pen / into : Infinity;
    const under = P[o + PR_TOP]! - _span.low;
    // Crossed within a step (`ENTRY_WINDOW`), as a side must have been: a body deep in a wall's plan over its 12 m is under no top.
    if (under <= Math.max(0, -_span.fall) * ENTRY_WINDOW && cameThroughTop(rvx * rvx + _span.fall * _span.fall + rvz * rvz > SOLID_AT_REST * SOLID_AT_REST, _span.fall, under, pen, sideTime)) {
      standOnTop(car, under, dt);
      return;
    }
  }

  const nx = _hit[FF_NX]!;
  const nz = _hit[FF_NZ]!;
  const closing = Math.max(0, -(v.x * nx + v.z * nz));
  if (role !== KNOCK) markApproach(car, -pen, closing);
  // No higher than the middle of what the two share: a hop meets a low wall near its top, and a car on its side or roof has its origin near its own.
  const shared = (Math.max(_span.low, P[o + PR_BASE]!) + Math.min(_span.high, P[o + PR_TOP]!)) / 2;
  _c.set(_hit[FF_CX]!, Math.min(car.group.position.y + FX_UP, shared), _hit[FF_CZ]!);
  _n.set(nx, 0, nz);
  // A knockable prop goes at a hit closing above its knock speed (0: any touch); a slower one meets it as a solid (a lamp post under its fold speed).
  const knocks = role === KNOCK && closing > P[o + PR_KNOCK_V]!;
  if (knocks) {
    knocked[id] = 1;
    flingProp(car, i, id, P[o + PR_MASS]!, closing, hits);
    return;
  }
  const hardness = P[o + PR_HARD]!;
  if (role !== WALL) {
    const posts = role === PROP ? s.posts : null;
    const post = posts === null ? -1 : posts.slotOf(id);
    const gain = post < 0 ? 0 : posts!.blowGain(post, _span.low, _span.high, pos.y, CLASSES[carClass(car)].mass);
    const box = solidFace(_face, _hit[FF_FNX]!, _hit[FF_FNZ]!, _hit[FF_FX]!, _hit[FF_FZ]!, _hit[FF_FX]!, _hit[FF_FZ]!, _hit[FF_FW]!, _hit[FF_FD]!);
    box.hardness = hardness;
    box.openEnds = true;
    const breaks = post >= 0 && posts!.breaksAt(post, closing * gain);
    if (breaks) payPost(car, posts!, post, box, closing, P[o + PR_TOP]!, dt);
    else wallBounce(car, box, nx, nz, pen, dt, false, _span.wreck, P[o + PR_TOP]!);
    scrapeSide(car, s, k, closing);
    // A post that breaks is felt at what it took of the car, not as a wall that stopped it.
    const felt = breaks ? Math.max(posts!.hitOf(post, closing), posts!.costOf(post, closing)) : closing;
    if (felt > 1.5) hits.fx(_c, _n, felt);
    hits.wall(id, i, felt, _hit[FF_CX]!, _hit[FF_CZ]!, nx, nz);
    if (post < 0) return;
    if (!breaks) {
      const after = -(v.x * nx + v.z * nz);
      if (!posts!.bend(post, closing * gain, Math.max(0, after) * gain, -nx, -nz)) return;
      // What bent the post does not throw the car back.
      if (after < 0) impulseCar(car, nx, 0, nz, after * car.deform.totalMass);
      if (posts!.bent[post]! < ROOT_GIVES) {
        hits.lean?.(id, posts!.leanX[post]!, posts!.leanZ[post]!);
        return;
      }
    }
    breakPost(car, i, s, post, knocked, hits, closing);
    return;
  }
  // A wall piece: held on the wall's face, which the wall's other pieces in this plane share, so once a slice.
  const fnx = _hit[FF_FNX]!;
  const fnz = _hit[FF_FNZ]!;
  const off = fnx * _hit[FF_FX]! + fnz * _hit[FF_FZ]!;
  const again = _span.braked && fnx * _span.nx + fnz * _span.nz >= SAME_WALL_COS && Math.abs(off - _span.off) <= SAME_WALL_GAP;
  const hold = holdFace(s, k, _hit);
  hold.hardness = hardness;
  wallBounce(car, hold, nx, nz, pen, dt, again, _span.wreck, P[o + PR_TOP]!);
  if (again) return;
  _span.braked = true;
  _span.nx = fnx;
  _span.nz = fnz;
  _span.off = off;
  scrapeSide(car, s, k, closing);
  if (closing > 1.5) hits.fx(_c, _n, closing);
  hits.wall(id, i, closing, _hit[FF_CX]!, _hit[FF_CZ]!, nx, nz);
}

const _hub = new THREE.Vector3();
/** A thing under a tyre is crushed at any speed (m/s) past a car's creep at rest. */
const TYRE_ROLLS = 0.2;

/**
 * Whether one of `car`'s tyres stands in prism `o` of `P`, met by its side or rolled onto: `_foot` is then that tyre's plan at the prism's height (its width, and its length where it is longest there) and
 * `_hit` the face it met. The body's box (`bodySpan`) knows no tyre, and a monster truck's body clears a bench.
 */
function tyreIn(car: DeformableCar, P: Float64Array, o: number, dt: number): boolean {
  const { r: stock, halfW } = car.frame.rig.tyre;
  const wreck = car.deform.massActive;
  const top = P[o + PR_TOP]!;
  const base = P[o + PR_BASE]!;
  _foot[FOOT_RX] = car.rightFlat.x;
  _foot[FOOT_RZ] = car.rightFlat.z;
  _foot[FOOT_FX] = car.fwdFlat.x;
  _foot[FOOT_FZ] = car.fwdFlat.z;
  for (let i = 0; i < 4; i++) {
    if (car.deform.hubPopped(HUBS[i]!)) continue;
    const scale = car.wheels[i]!.scale.x;
    const r = stock * scale;
    const at = wreck ? car.deform.massLocal(HUBS[i]!) : null;
    _hub.set(at === null ? car.frame.wx[i]! : at.x, r, at === null ? car.frame.wz[i]! : at.z).applyQuaternion(car.group.quaternion).add(car.group.position);
    const off = top < _hub.y ? _hub.y - top : Math.max(0, base - _hub.y);
    if (off >= r) continue;
    _foot[FOOT_X] = _foot[FOOT_MX] = _hub.x;
    _foot[FOOT_Z] = _foot[FOOT_MZ] = _hub.z;
    _foot[FOOT_HW] = halfW * scale;
    _foot[FOOT_HL] = Math.sqrt(r * r - off * off);
    if (footFace(P, o, _foot, car.velocity.x, car.velocity.z, dt, _hit)) return true;
  }
  return false;
}

/**
 * The tyre `tyreIn` found meets post `slot`, closing at `before` m/s as the slice began and at `after` now: it breaks by the posts' own law, at the tyre's height, and costs the car what a post costs
 * (no body to crumple). A slower tyre climbs it or is held by it (`readTyreSides`), and what that took of its speed bends the post as a bumper's hit does, once a slice, however many pieces the post has.
 */
function tyrePost(car: DeformableCar, i: number, s: Surface, slot: number, before: number, after: number, knocked: Uint8Array, hits: PropHits): void {
  const posts = s.posts!;
  const r = car.frame.rig.tyre.r * car.wheels[0]!.scale.x;
  const gain = posts.blowGain(slot, _hub.y - r, _hub.y + r, car.group.position.y, CLASSES[carClass(car)].mass);
  if (posts.breaksAt(slot, before * gain)) {
    const cost = Math.min(after, posts.costOf(slot, before));
    impulseCar(car, _n.x, 0, _n.z, cost * car.deform.totalMass);
    hits.wall(posts.prop[slot]!, i, cost, _c.x, _c.z, _n.x, _n.z);
  } else {
    if (_span.bentPost === slot) return;
    _span.bentPost = slot;
    if (!posts.bend(slot, before * gain, after * gain, -_n.x, -_n.z)) return;
    if (posts.bent[slot]! < ROOT_GIVES) {
      hits.lean?.(posts.prop[slot]!, posts.leanX[slot]!, posts.leanZ[slot]!);
      return;
    }
  }
  breakPost(car, i, s, slot, knocked, hits, before);
}

/** Car `i`'s tyres against knockable prism or post `k` of `s` its body left standing: a tyre that rolls into a knockable thing or onto it knocks it off its spot at any speed, a thing between the wheels stays. */
function tyreContact(car: DeformableCar, i: number, s: Surface, k: number, knocked: Uint8Array, hits: PropHits, dt: number): void {
  const P = s.p;
  const o = k * P_STRIDE;
  const id = P[o + PR_ID]!;
  const role = P[o + PR_WALL];
  const post = role === PROP && s.posts !== null ? s.posts.slotOf(id) : -1;
  if ((post < 0 && (role !== KNOCK || P[o + PR_MASS] === 0)) || knocked[id] === 1 || (_span.low < P[o + PR_TOP]! && !hubsUnderBody(car)) || !tyreIn(car, P, o, dt)) return;
  const v = car.velocity;
  const nx = _hit[FF_NX]!;
  const nz = _hit[FF_NZ]!;
  const closing = Math.max(0, -(v.x * nx + v.z * nz));
  if (post < 0 && closing <= TYRE_ROLLS && v.y > -TYRE_ROLLS) return;
  _c.set(_hit[FF_CX]!, Math.min(_hub.y, (P[o + PR_BASE]! + P[o + PR_TOP]!) / 2), _hit[FF_CZ]!);
  _n.set(nx, 0, nz);
  if (post >= 0) {
    tyrePost(car, i, s, post, Math.max(closing, closing - car.sliceTook.x * nx - car.sliceTook.z * nz), closing, knocked, hits);
    return;
  }
  knocked[id] = 1;
  flingProp(car, i, id, P[o + PR_MASS]!, closing, hits);
}

const _sideAt = new THREE.Vector3();
const _sideSlide = new THREE.Vector3();
const _sideBand = new THREE.Vector2();

/** `car`'s paint where it slides along prism `k` of `s`, closing at `closing`: over the patch its footprint has in the face (`_hit`, `_n`) and the heights the two share, pressed as a rigid face presses (`rigidPress`). */
function scrapeSide(car: DeformableCar, s: Surface, k: number, closing: number): void {
  const o = k * P_STRIDE;
  const v = car.velocity;
  _sideSlide.set(s.p[o + PR_VX]! - v.x, 0, s.p[o + PR_VZ]! - v.z);
  _sideSlide.addScaledVector(_n, -_sideSlide.dot(_n));
  // The patch runs from the deepest point along the footprint's edge nearer the face's line, until the edge leaves the face: `pen` over its tilt to the face, at most the edge.
  const nf = _n.x * _foot[FOOT_FX]! + _n.z * _foot[FOOT_FZ]!;
  const nr = _n.x * _foot[FOOT_RX]! + _n.z * _foot[FOOT_RZ]!;
  const flank = Math.abs(nf) < Math.abs(nr);
  const tilt = flank ? nf : nr;
  const half = Math.min(flank ? _foot[FOOT_HL]! : _foot[FOOT_HW]!, _hit[FF_PEN]! / (2 * Math.abs(tilt)));
  const along = Math.sign(tilt) * half;
  _sideBand.set(Math.max(_span.low, s.p[o + PR_BASE]!), Math.min(_span.high, s.p[o + PR_TOP]!));
  _sideAt.set(_hit[FF_CX]! + along * (flank ? _foot[FOOT_FX]! : _foot[FOOT_RX]!), (_sideBand.x + _sideBand.y) / 2, _hit[FF_CZ]! + along * (flank ? _foot[FOOT_FZ]! : _foot[FOOT_RZ]!));
  car.scrape(_sideAt, _n, _sideSlide, half, rigidPress(closing, _sideSlide.length()), prismCut(s, k), _sideBand);
}

/**
 * Car `i` against the prisms of `solids` near it over a slice of `dt` s: solid ones push the car out (and crumple it on a hard
 * hit); knockable ones not yet `knocked` fly off. The car's footprint meets each prism by the face it entered through
 * (`world/prism.ts` `footFace`), whatever the prism is: a prop, a race wall piece, a wedge's flank, a lamp post, a room wall.
 * A prism touches only a car whose body box (`lowestY`) spans part of its height: a car flying over it, or passing under it on
 * a road beneath its deck, clears it. The race's walls and props, the fleet's rigs and the Lab's room share it.
 */
export function propContact(car: DeformableCar, i: number, solids: Surface, knocked: Uint8Array, hits: PropHits, dt: number): void {
  const pos = car.group.position;
  const partReach = car.lidAngle() > 0 ? LID_REACH : DOOR_REACH;
  solids.prismQueries++;
  // No prism within the bound is none within the reach: most slices of most cars end here without measuring the body.
  if (solids.prismsNear(pos.x, pos.z, footprintBound(car) + partReach + aheadOf(car)) === 0) return;
  measure(car);
  const count = solids.prismsNear(pos.x, pos.z, _span.reach + partReach + _span.ahead);
  solids.prismsVisited += count;
  const list = solids.nearList;
  // Each prism counts the masses on its own face; the next slice's structure step asks whether any prism of the slice held some (`world-step.ts` zeroes the count before the pass), so the order the prisms are listed in decides nothing.
  const d = car.deform;
  let onFaces = d.faceContacts;
  for (let n = 0; n < count; n++) {
    solidContact(car, i, solids, list[n]!, knocked, hits, dt);
    tyreContact(car, i, solids, list[n]!, knocked, hits, dt);
    onFaces = Math.max(onFaces, d.faceContacts);
  }
  d.faceContacts = onFaces;
}

/** Fastest a side pushes a body point out (m/s): a point that came down deep in a wedge slides out, never teleports (a step's push stays under 1 cm); it ends this far (m) outside, so the push leaves nothing on its plane. */
const SIDE_PUSH_SPEED = 1;
const SIDE_PUSH_SKIN = 0.002;
const _pq = new Float64Array(PQ_SIZE);
const _pout = new Float64Array(HIT_SIZE);
const _pw = new THREE.Vector3();
const _pr = new THREE.Vector3();
const _pv = new THREE.Vector3();
const _pcom = new THREE.Vector3();
/** The deepest side a body point of this slice is in: how far (m), its normal out of the prism, the point (plan) and the patch. */
const _side = { depth: 0, nx: 0, nz: 0, x: 0, z: 0, patch: -1 };

/** Whether prism patch `k` of `s` has a sloped top: a ramp's, met by the body's points (a plane top has no one height a rectangle could be over). */
function sloped(s: Surface, k: number): boolean {
  return s.p[k * P_STRIDE + PR_GU] !== 0 || s.p[k * P_STRIDE + PR_GW] !== 0;
}

/** Car-local body point (`lx`, `ly`, `lz`) of `car`, as the body is posed, asked of the one query with its own velocity (about the centre `_pcom`); a side of a ramp it is in is kept if it is the deepest. */
function askPoint(car: DeformableCar, s: Surface, lx: number, ly: number, lz: number): void {
  const q = car.group.quaternion;
  const pos = car.group.position;
  _pw.set(lx, ly, lz).applyQuaternion(q).add(pos);
  _pr.subVectors(_pw, pos).sub(_pcom);
  _pv.crossVectors(car.angular, _pr).add(car.velocity);
  _pq[PQ_X] = _pw.x;
  _pq[PQ_Y] = _pw.y;
  _pq[PQ_Z] = _pw.z;
  _pq[PQ_VX] = _pv.x;
  _pq[PQ_VY] = _pv.y;
  _pq[PQ_VZ] = _pv.z;
  _pq[PQ_BODY] = 1;
  pointContact(_pq, car.slot, _pout);
  const depth = _pout[C_DEPTH]!;
  if (_pout[C_NY] !== 0 || !(depth > _side.depth) || !sideOf(s, _pout)) return;
  const patch = _pout[C_ARG]!;
  if (!sloped(s, patch)) return;
  _side.depth = depth;
  _side.nx = _pout[C_NX]!;
  _side.nz = _pout[C_NZ]!;
  _side.x = _pw.x;
  _side.z = _pw.z;
  _side.patch = patch;
}

/**
 * The car's body points against the sides of the sloped prisms of `s` (a wedge's flanks and back), over a slice of `dt` s: the points the
 * rigid step meets the world with (`loadPoints`: the drawn body, torn lids off it, and its belly, a wreck's crushed with it), as the one
 * query answers them (`pointContact`: a point is in a side when it came in by one, on the top when it came down onto it). The tyres meet
 * every side in the rigid step (`readTyreSides`). The deepest pushes the car out and takes the hit as a solid face does (`wallBounce`):
 * a light touch bounces, a hard hit crushes. True when a point was in a side. A plane top gives no height a plan rectangle could be
 * over, so the rectangle (`propContact`) leaves sloped prisms to the points.
 */
export function sideContact(car: DeformableCar, s: Surface, hits: PropHits, dt: number): boolean {
  _side.depth = 0;
  const bellyFrom = loadPoints(car);
  const pointEnd = bellyFrom + car.frame.belly.length;
  centreInto(car, _pcom).applyQuaternion(car.group.quaternion);
  for (let k = 0; k < pointEnd; k++) {
    if (k >= bellyFrom && BELLY_ABSENT[k - bellyFrom] === 1) continue;
    askPoint(car, s, POINT_X[k]!, POINT_Y[k]!, POINT_Z[k]!);
  }
  if (_side.depth <= 0) return false;
  const o = _side.patch * P_STRIDE;
  const nx = _side.nx;
  const nz = _side.nz;
  sideFace(s.p, o, nx, nz, _hit);
  const box = solidFace(_face, _hit[FF_FNX]!, _hit[FF_FNZ]!, _hit[FF_FX]!, _hit[FF_FZ]!, _hit[FF_FX]!, _hit[FF_FZ]!, _hit[FF_FW]!, _hit[FF_FD]!);
  box.hardness = s.p[o + PR_HARD]!;
  const v = car.velocity;
  const closing = Math.max(0, -(v.x * nx + v.z * nz));
  wallBounce(car, box, nx, nz, Math.min(_side.depth + SIDE_PUSH_SKIN, SIDE_PUSH_SPEED * dt), dt, false, false, Infinity, _side.depth + SIDE_PUSH_SKIN);
  car.deform.notifyContact();
  hits.wall(s.p[o + PR_ID]!, car.slot, closing, _side.x, _side.z, nx, nz);
  return true;
}
