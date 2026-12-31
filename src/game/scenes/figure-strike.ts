import * as THREE from "three";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { clamp } from "../kernel/scalar.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { LooseBody } from "../vehicle/car-core.ts";
import { LOOSE_BODIES } from "../vehicle/part-state.ts";

/** A standing figure's mass (kg): the dummy's (`TOTAL_MASS`), which this layer cannot import; a test pins them equal. */
export const FIGURE_KG = 101.448;
/** The share of a grown-up's mass somebody `size` times as tall weighs (`STATURE_OF_AGE`): her body is his, as much smaller every way. */
export const weightShare = (size: number): number => size * size * size;
/** A sticking hit that changes a standing man's speed by this much (m/s) knocks him down: the push-recovery research's "fall likely" band. */
const KNOCK_DV = 1;
/** A grown-up's body for a striker to meet, anybody else's as much smaller as she is: a post of this radius (m: his arms' reach) and this height (m) over the ground. */
const BODY_RADIUS = 0.3;
const BODY_HEIGHT = 1.8;
/** Feet this far (m) over a car's own ground are on it or going over it: slower than this (m/s) it does not run him down; and this far over it he is on a bridge or a roof above it. */
const ON_CAR = 0.5;
const ON_CAR_SPEED = 3.5;
const ABOVE_CAR = 2.5;
/** A torso's centre higher (m) than this over the ground is no standing man's: his feet are this far (m) under it then, his knees up. */
const FOOTING_FROM = 1.4;
const TORSO_OVER_KNEES_UP = 0.9;
/** A car's plan box reaches no further than this (m) from its origin (a truck's far corner is under 5): only a car nearer than it is tested against a figure. */
const CAR_REACH = 6.5;
/** `CAR_REACH` squared, compared with a squared plan distance: no root per car per figure per step. */
export const CAR_REACH_SQUARED = CAR_REACH * CAR_REACH;
/**
 * How his launch takes the motion of the car's metal where he stood (`fell`: its spin counts): its horizontal velocity, a lift of `LIFT_PER_MPS` per m/s of its speed up to
 * `LIFT_MAX` (m/s), a kick away from the car's centre line of `KICK_PER_MPS` per m/s up to `KICK_MAX` (the car goes on at speed
 * whatever it hit, so he is thrown clear of its path), and a turn of `TUMBLE_PER_MPS` rad/s per m/s up to `TUMBLE_MAX`, legs
 * ahead of his head (guessed, set by eye).
 */
const LIFT_PER_MPS = 0.2;
const LIFT_MAX = 5;
const KICK_PER_MPS = 0.3;
const KICK_MAX = 6;
const TUMBLE_PER_MPS = 0.3;
const TUMBLE_MAX = 8;

/** Where a bullet lands on somebody: the world point on her as she is drawn, its way (a unit vector) and the speed (m/s) it gives what it hits; 0: her body has had that already. */
export type StrikePoint = { x: number; y: number; z: number; dirX: number; dirY: number; dirZ: number; speed: number };

/**
 * A standing figure a car ran down, or a loose part of it reached (`loose`): who (`guard`: the squad's index, -1 for the VIP), the car,
 * where his feet stood and which way he faced (a unit vector on the ground), and how he is launched (world velocity and spin). Every
 * number is f32-exact (`Math.fround`), so the copy a clip stored is the launch the live race made.
 */
export type FigureStrike = {
  guard: number;
  car: number;
  x: number;
  y: number;
  z: number;
  faceX: number;
  faceZ: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
  loose: boolean;
  /** A shot: she is hit there and goes limp where she is, and is not launched whole. Only on the machine that saw it land. */
  point?: StrikePoint;
};

/** A fresh record (decoders fill it). */
export function blankStrike(): FigureStrike {
  return { guard: 0, car: 0, x: 0, y: 0, z: 0, faceX: 0, faceZ: 1, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, loose: false };
}

/**
 * Does a striker of `kg` moving at `v` m/s toward a standing figure (its own velocity at the touch point, along the touch normal) knock
 * him down? The one law for every striker: his speed change if it sticks to him. `size`: how tall he is to a grown-up.
 */
export function knocksDown(kg: number, v: number, size = 1): boolean {
  return (kg * v) / (kg + FIGURE_KG * weightShare(size)) >= KNOCK_DV;
}

/** `car`'s right and forward unit directions on the ground (x, z), and the ground point (x, z) in its frame: across (along the right) and ahead (along the forward). */
const _frame = { rightX: 0, rightZ: 0, fwdX: 0, fwdZ: 0, across: 0, ahead: 0 };
const _at = new THREE.Vector3();
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _n = new THREE.Vector3();
const _inv = new THREE.Quaternion();

/** `_frame` for the ground point (x, z) against `car`'s pose. */
function inCarFrame(car: DeformableCar, x: number, z: number): void {
  const { x: qx, y: qy, z: qz, w: qw } = car.group.quaternion;
  const dx = x - car.group.position.x;
  const dz = z - car.group.position.z;
  _frame.rightX = 1 - 2 * (qy * qy + qz * qz);
  _frame.rightZ = 2 * (qx * qz - qw * qy);
  _frame.fwdX = 2 * (qx * qz + qw * qy);
  _frame.fwdZ = 1 - 2 * (qx * qx + qy * qy);
  _frame.across = dx * _frame.rightX + dz * _frame.rightZ;
  _frame.ahead = dx * _frame.fwdX + dz * _frame.fwdZ;
}

/**
 * Does `car` run down a figure `size` times a grown-up's height standing with his feet at (x, groundY, z)? Its cage's plan box (as crushed) grown by his body's radius
 * holds him, its origin no higher over the ground than he stands tall, and it knocks him down (`knocksDown`) at its whole mass, with its
 * velocity at his feet along the normal of the grown face he is least inside; a car already over him (landed on him, or a step past
 * its face) meets him at its whole ground speed.
 */
export function runsDown(car: DeformableCar, x: number, z: number, groundY: number, size = 1): boolean {
  if (car.falling || car.vaporized || !car.group.visible || car.group.position.y - groundY > BODY_HEIGHT * size) return false;
  const over = groundY - car.group.position.y;
  if (over > ABOVE_CAR || (over > ON_CAR && hypot2(car.velocity.x, car.velocity.z) < ON_CAR_SPEED)) return false;
  inCarFrame(car, x, z);
  const plan = car.cage.fields.planBox;
  const radius = BODY_RADIUS * size;
  const left = _frame.across - plan[0]! + radius;
  const right = plan[1]! + radius - _frame.across;
  const rear = _frame.ahead - plan[2]! + radius;
  const front = plan[3]! + radius - _frame.ahead;
  const inside = Math.min(left, right, rear, front);
  if (inside < 0) return false;
  car.pointVelocity(_at.set(x, groundY, z), _v);
  if (inside > 2 * radius) return knocksDown(car.deform.totalMass, hypot2(_v.x, _v.z), size);
  const side = inside === left || inside === right;
  const sign = inside === left || inside === rear ? -1 : 1;
  const nx = sign * (side ? _frame.rightX : _frame.fwdX);
  const nz = sign * (side ? _frame.rightZ : _frame.fwdZ);
  return knocksDown(car.deform.totalMass, _v.x * nx + _v.z * nz, size);
}

/** How high (m) the feet of a man on his feet stand whose torso's centre is at `torsoY`, the ground under him at `ground`: on it, or, higher than he stands, on or over something (his knees up). */
export function footing(torsoY: number, ground: number): number {
  return torsoY - ground > FOOTING_FROM ? torsoY - TORSO_OVER_KNEES_UP : ground;
}

/** `body`'s middle in the world, into `out`. */
function looseMiddle(body: LooseBody, out: THREE.Vector3): void {
  out.copy(body.shape.centre).applyQuaternion(body.object.quaternion).add(body.object.position);
}

/** How near (m, in plan) `body`'s middle must be to a figure's axis to touch him, whatever its turn. */
function looseReach(body: LooseBody): number {
  const { half } = body.shape;
  return hypot3(half.x, half.y, half.z) + BODY_RADIUS;
}

/** A flying body's note (`noteFlying`): its middle (x, z) and its reach to a figure, m. */
const FLYING_X = 0;
const FLYING_Z = 1;
const FLYING_REACH = 2;
const FLYING_FLOATS = 3;
/** The numbers the notes of one car's flying bodies take at most. */
export const FLYING_NOTES = LOOSE_BODIES * FLYING_FLOATS;

/** Notes `car`'s awake loose bodies into `out` (`FLYING_NOTES` numbers) for `flyingNear` to ask of many figures; how many there are. */
export function noteFlying(car: DeformableCar, out: Float64Array): number {
  let count = 0;
  for (let b = 0; b < LOOSE_BODIES; b++) {
    const body = car.looseBody(b);
    if (body === null || body.shape.asleep) continue;
    looseMiddle(body, _at);
    const o = count * FLYING_FLOATS;
    out[o + FLYING_X] = _at.x;
    out[o + FLYING_Z] = _at.z;
    out[o + FLYING_REACH] = looseReach(body);
    count++;
  }
  return count;
}

/** Whether one of the `count` bodies in `notes` (`noteFlying`) is near enough in plan to touch a figure at (x, z): asked before his ground is read. */
export function flyingNear(notes: Float64Array, count: number, x: number, z: number): boolean {
  for (let o = 0; o < count * FLYING_FLOATS; o += FLYING_FLOATS) if (hypot2(notes[o + FLYING_X]! - x, notes[o + FLYING_Z]! - z) <= notes[o + FLYING_REACH]!) return true;
  return false;
}

/**
 * Does a loose body of `car` (a torn part, a popped wheel) knock down a figure standing with his feet at (x, groundY, z)? Its box (a
 * wheel's disk's) grown by his body's radius holds his axis at its middle's height, and it knocks him down (`knocksDown`) at its mass,
 * with its velocity along the line from the box to him; he is `size` times a grown-up. An asleep one strikes nobody. Asked of the loose bodies from slot `first` on.
 */
function looseRunsDown(car: DeformableCar, x: number, z: number, groundY: number, first: number, size: number): boolean {
  const radius = BODY_RADIUS * size;
  for (let b = first; b < LOOSE_BODIES; b++) {
    const body = car.looseBody(b);
    if (body === null || body.shape.asleep) continue;
    const { half } = body.shape;
    const q = body.object.quaternion;
    looseMiddle(body, _at);
    if (hypot2(_at.x - x, _at.z - z) > looseReach(body)) continue;
    _d.set(x, clamp(_at.y, groundY, groundY + BODY_HEIGHT * size), z).sub(_at).applyQuaternion(_inv.copy(q).invert());
    if (Math.abs(_d.x) > half.x + radius || Math.abs(_d.y) > half.y + radius || Math.abs(_d.z) > half.z + radius) continue;
    _n.set(_d.x - clamp(_d.x, -half.x, half.x), _d.y - clamp(_d.y, -half.y, half.y), _d.z - clamp(_d.z, -half.z, half.z));
    // His axis inside the box: it meets him along its way.
    if (_n.lengthSq() < 1e-12) _n.copy(body.velocity);
    else _n.applyQuaternion(q);
    const length = _n.length();
    if (length > 0 && knocksDown(car.looseKg(b), body.velocity.dot(_n) / length, size)) return true;
  }
  return false;
}

/** What of a car knocks a standing figure down (`runDownBy`). */
export const RUN_DOWN = { no: 0, byCar: 1, byPart: 2 } as const;

/**
 * What of `car` knocks down a figure `size` times a grown-up's height standing with his feet at (x, groundY, z): the car (`runsDown`), else a loose body of it from slot
 * `firstLoose` on (`PART_SLOTS`: its wheels only; `LOOSE_BODIES`: none), else nothing. Every figure that only stands is judged by this.
 */
export function runDownBy(car: DeformableCar, x: number, z: number, groundY: number, firstLoose = 0, size = 1): number {
  const dx = car.group.position.x - x;
  const dz = car.group.position.z - z;
  if (dx * dx + dz * dz <= CAR_REACH_SQUARED && runsDown(car, x, z, groundY, size)) return RUN_DOWN.byCar;
  return looseRunsDown(car, x, z, groundY, firstLoose, size) ? RUN_DOWN.byPart : RUN_DOWN.no;
}

/** `out` as the launch of the figure `by` knocked down (`runDownBy`'s answer): the car's (`fell`), or none of his own for its loose part to strike (`stood`). */
export function thrownBy(by: number, car: DeformableCar, carIndex: number, guard: number, x: number, groundY: number, z: number, faceX: number, faceZ: number, out: FigureStrike): FigureStrike {
  if (by === RUN_DOWN.byPart) return stood(carIndex, guard, x, groundY, z, faceX, faceZ, out);
  return fell(car, carIndex, guard, x, groundY, z, faceX, faceZ, out);
}

/**
 * `out` as the launch of a figure a loose part of car `carIndex` reached (`looseRunsDown`): standing still where he stood, the part's own
 * strike (`LooseProxies`) then landing on him in the dummies' world, as on any dummy.
 */
export function stood(carIndex: number, guard: number, x: number, groundY: number, z: number, faceX: number, faceZ: number, out: FigureStrike): FigureStrike {
  out.guard = guard;
  out.car = carIndex;
  out.x = Math.fround(x);
  out.y = Math.fround(groundY);
  out.z = Math.fround(z);
  out.faceX = Math.fround(faceX);
  out.faceZ = Math.fround(faceZ);
  out.vx = out.vy = out.vz = out.wx = out.wy = out.wz = 0;
  out.loose = true;
  return out;
}

/** A fist's knock-down: how fast the struck figure leaves (m/s), how far up, and its tumble (rad/s). */
const PUNCH_KO_SPEED = 3;
const PUNCH_KO_LIFT = 1.5;
const PUNCH_KO_TUMBLE = 4;

/** `out` as the launch of figure `guard` standing at (x, groundY, z) felled by a blow going (dirX, dirZ): no car, thrown along the blow, tumbling over backwards, facing whoever struck. */
export function felled(guard: number, x: number, groundY: number, z: number, dirX: number, dirZ: number, out: FigureStrike): FigureStrike {
  out.guard = guard;
  out.car = -1;
  out.x = Math.fround(x);
  out.y = Math.fround(groundY);
  out.z = Math.fround(z);
  out.faceX = Math.fround(-dirX);
  out.faceZ = Math.fround(-dirZ);
  out.vx = Math.fround(dirX * PUNCH_KO_SPEED);
  out.vy = Math.fround(PUNCH_KO_LIFT);
  out.vz = Math.fround(dirZ * PUNCH_KO_SPEED);
  out.wx = Math.fround(-dirZ * PUNCH_KO_TUMBLE);
  out.wy = 0;
  out.wz = Math.fround(dirX * PUNCH_KO_TUMBLE);
  out.loose = false;
  return out;
}

/**
 * `out` as the launch of the figure `car` (slot `carIndex`) just ran down (`runsDown`): at the velocity of the car at his feet, the one it was judged by, with a lift, a kick to
 * the side of its centre line he stood on and a tumble that grow with that speed, his legs swept ahead and his head left behind.
 */
export function fell(car: DeformableCar, carIndex: number, guard: number, x: number, groundY: number, z: number, faceX: number, faceZ: number, out: FigureStrike): FigureStrike {
  // A guest throws whom he hears knocked from the car nearest by his own frames, which may be far off: a spin times that distance is no metal's speed.
  const dx = x - car.group.position.x;
  const dz = z - car.group.position.z;
  if (dx * dx + dz * dz <= CAR_REACH_SQUARED) car.pointVelocity(_at.set(x, groundY, z), _v);
  else _v.copy(car.velocity);
  const speed = hypot2(_v.x, _v.z);
  const dirX = speed > 0 ? _v.x / speed : 0;
  const dirZ = speed > 0 ? _v.z / speed : 0;
  const turn = Math.min(TUMBLE_MAX, TUMBLE_PER_MPS * speed);
  inCarFrame(car, x, z);
  const kick = (_frame.across < 0 ? -1 : 1) * Math.min(KICK_MAX, KICK_PER_MPS * speed);
  out.guard = guard;
  out.car = carIndex;
  out.x = Math.fround(x);
  out.y = Math.fround(groundY);
  out.z = Math.fround(z);
  out.faceX = Math.fround(faceX);
  out.faceZ = Math.fround(faceZ);
  out.vx = Math.fround(_v.x + _frame.rightX * kick);
  out.vy = Math.fround(Math.min(LIFT_MAX, LIFT_PER_MPS * speed));
  out.vz = Math.fround(_v.z + _frame.rightZ * kick);
  out.wx = Math.fround(-dirZ * turn);
  out.wy = 0;
  out.wz = Math.fround(dirX * turn);
  out.loose = false;
  return out;
}
