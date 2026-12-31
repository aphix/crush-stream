import * as THREE from "three";
import type { DeformableCar } from "./car.ts";
import { G, invInertia, rideAsOneBody, TYRE_SAG, WHEELS } from "./car-air-body.ts";
import { centreInto, inverseInto } from "./car-cage-rig.ts";
import { droop, SPRINGS } from "./car-suspension.ts";
import { carClass, type VehicleClassId } from "./vehicle-classes.ts";
import { C_H, C_OWNER, C_PX, C_PY, C_PZ, HIT_SIZE, MU_TYRE } from "../world/surfaces.ts";

/** `CARRIED`'s layout. Read by the drive: the plan velocity of what the wheels stand on, and the share of a relative speed the drive may take off in one slice. */
export const CARRIED_X = 0;
export const CARRIED_Z = 1;
export const CARRIED_STOP = 2;
/** Written by the drive for `pushCarriers`: its change of the car's plan velocity along the nose and across it, and 1 where the engine made the part along the nose. */
export const CARRIED_LON_X = 3;
export const CARRIED_LON_Z = 4;
export const CARRIED_LAT_X = 5;
export const CARRIED_LAT_Z = 6;
export const CARRIED_ENGINE = 7;
/** Doubles in a typed array: passed or returned out of line they boxed. */
export const CARRIED = new Float64Array(8);

/** A change of speed (m/s) too small to wake or move what a wheel stands on: a parked truck's rounding must not keep a wreck awake. */
const NUDGE = 1e-4;

const carriers: (DeformableCar | null)[] = [null, null, null, null];
const loadShare = new Float64Array(WHEELS);
const engineShare = new Float64Array(WHEELS);

const _arm = new THREE.Vector3();
const _centre = new THREE.Vector3();
const _inertia = new THREE.Vector3();
const _lever = new THREE.Vector3();
const _spin = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _at = new THREE.Vector3();
const _inverse = new THREE.Quaternion();

/** One wheel's spring rate per unit mass of the car. */
function springRate(cls: VehicleClassId): number {
  const omega = 2 * Math.PI * SPRINGS[cls].hz;
  return (omega * omega) / WHEELS;
}

/** The push (per unit mass of the car) of wheel `i`'s spring as `springPushes` has it at rest: a tyre that only touches carries nothing. */
function wheelLoad(car: DeformableCar, i: number, travel: number, stiffness: number): number {
  const rise = car.wheelHit[i * HIT_SIZE + C_H]!;
  const flat = rise + (carriers[i] === null ? travel : 0);
  return Math.max(0, Math.min(G / WHEELS + stiffness * rise, ((G / WHEELS) * flat) / TYRE_SAG));
}

function shareLoads(car: DeformableCar, driven: number): void {
  const cls = carClass(car);
  const travel = droop(cls);
  const stiffness = springRate(cls);
  let sum = 0;
  let standing = 0;
  for (let i = 0; i < WHEELS; i++) {
    const down = (car.wheelsDown >> i) & 1;
    standing += down;
    loadShare[i] = down === 0 ? 0 : wheelLoad(car, i, travel, stiffness);
    sum += loadShare[i]!;
  }
  let engine = 0;
  for (let i = 0; i < WHEELS; i++) {
    loadShare[i] = sum > 0 ? loadShare[i]! / sum : ((car.wheelsDown >> i) & 1) / standing;
    engineShare[i] = (driven & (i < 2 ? 1 : 2)) !== 0 ? loadShare[i]! : 0;
    engine += engineShare[i]!;
  }
  for (let i = 0; i < WHEELS; i++) engineShare[i] = engine > 0 ? engineShare[i]! / engine : loadShare[i]!;
}

/** `_arm`: wheel `i`'s contact point from the centre of mass of the car `under` it (`_centre`). */
function armOnCarrier(car: DeformableCar, i: number, under: DeformableCar): void {
  const o = i * HIT_SIZE;
  const hit = car.wheelHit;
  centreInto(under, _centre).applyQuaternion(under.group.quaternion).add(under.group.position);
  inverseInto(under, _inertia);
  _arm.set(hit[o + C_PX]!, hit[o + C_PY]! + hit[o + C_H]!, hit[o + C_PZ]!).sub(_centre);
}

/** `_spin`: the turn a unit impulse per unit mass along `dir` at `_arm` gives `under`. */
function spinOf(under: DeformableCar, dir: THREE.Vector3): void {
  const q = under.group.quaternion;
  invInertia(_spin.crossVectors(_arm, dir), q, _inverse.copy(q).invert(), _inertia);
}

/** What a unit impulse per unit mass along `dir` at `_arm` changes of that point's own speed along it. */
function yieldAlong(under: DeformableCar, dir: THREE.Vector3): number {
  spinOf(under, dir);
  return 1 + _lever.crossVectors(_spin, _arm).dot(dir);
}

/**
 * Reads the cars `car`'s standing wheels are on into `CARRIED`; false when all of them stand on the world, whose drive this never touches.
 * `driven`: the axles its engine turns (`drivenAxles`).
 */
export function readCarriers(car: DeformableCar, driven: number): boolean {
  const cars = car.surfaces?.cars;
  if (cars === undefined) {
    carriers.fill(null);
    return false;
  }
  let carried = 0;
  for (let i = 0; i < WHEELS; i++) {
    const own = ((car.wheelsDown >> i) & 1) === 0 ? -1 : car.wheelHit[i * HIT_SIZE + C_OWNER]!;
    const under = own < 0 ? undefined : cars[own];
    carriers[i] = under === undefined || under === car ? null : under;
    if (carriers[i] !== null) carried++;
  }
  if (carried === 0) return false;
  shareLoads(car, driven);
  let ux = 0;
  let uz = 0;
  let yields = 0;
  for (let i = 0; i < WHEELS; i++) {
    const under = carriers[i]!;
    if (under === null) continue;
    armOnCarrier(car, i, under);
    _at.crossVectors(under.angular, _arm).add(under.velocity);
    car.wheelGround[i] = _at.dot(car.forward);
    ux += loadShare[i]! * _at.x;
    uz += loadShare[i]! * _at.z;
    const most = Math.max(yieldAlong(under, _dir.copy(car.fwdFlat)), yieldAlong(under, _dir.copy(car.rightFlat)));
    yields += (loadShare[i]! * most) / under.deform.totalMass;
  }
  CARRIED[CARRIED_X] = ux;
  CARRIED[CARRIED_Z] = uz;
  // Both cars change speed: a stop taken whole off this one alone would overshoot, and the pair would shake.
  CARRIED[CARRIED_STOP] = 1 / (1 + car.deform.totalMass * yields);
  return true;
}

/** Car `under` takes the plan impulse (`x`, `z`), N s, at `_arm` as one body, a wreck's masses with it (left behind, they would read it as crush). */
function pushAtArm(under: DeformableCar, x: number, z: number): void {
  const mass = under.deform.totalMass;
  _dir.set(x / mass, 0, z / mass);
  if (_dir.lengthSq() < NUDGE * NUDGE) return;
  if (under.asleep) under.wake();
  spinOf(under, _dir);
  under.velocity.add(_dir);
  under.angular.add(_spin);
  if (under.deform.massActive) rideAsOneBody(under, _dir, _spin);
}

/** The front and the rear axle, the left and the right side, as `wheelsDown` masks. */
const HALVES = [3, 12, 5, 10] as const;

/** Whether `car` stands on one axle, one side or one wheel: nothing on the other half answers what the drive does there. */
function standsOnHalf(car: DeformableCar): boolean {
  const down = car.wheelsDown & 15;
  if (down === 0) return false;
  for (let half = 0; half < HALVES.length; half++) if ((down & HALVES[half]!) === 0) return true;
  return false;
}

/**
 * A car that stands on one axle or one side is driven and braked where those tyres touch: `gain` (m/s, this slice's change of its speed along its nose) also turns it about its centre,
 * nose up under the gas, down under the brake. `axles`: those that make the push (1 the front one, 2 the rear one). Their tyres give at most their friction at the load on them; what the arcade
 * drive has beyond that stays at the centre, and so does the whole of it for a car on both axles and both sides. The heading is the steering's.
 */
export function tipByDrive(car: DeformableCar, gain: number, axles: number, dt: number): void {
  if (gain === 0 || axles === 0 || !standsOnHalf(car)) return;
  const hit = car.wheelHit;
  const cls = carClass(car);
  const travel = droop(cls);
  const stiffness = springRate(cls);
  const at = centreInto(car, _centre).applyQuaternion(car.group.quaternion).add(car.group.position);
  let load = 0;
  _arm.set(0, 0, 0);
  for (let i = 0; i < WHEELS; i++) {
    if (((car.wheelsDown >> i) & 1) === 0 || (axles & (i < 2 ? 1 : 2)) === 0) continue;
    const o = i * HIT_SIZE;
    const bears = wheelLoad(car, i, travel, stiffness);
    _arm.x += bears * (hit[o + C_PX]! - at.x);
    _arm.y += bears * (hit[o + C_PY]! + hit[o + C_H]! - at.y);
    _arm.z += bears * (hit[o + C_PZ]! - at.z);
    load += bears;
  }
  if (load === 0) return;
  _arm.divideScalar(load);
  const most = MU_TYRE * load * dt;
  _dir.copy(car.fwdFlat).multiplyScalar(Math.max(-most, Math.min(most, gain)));
  inverseInto(car, _inertia);
  spinOf(car, _dir);
  _spin.y = 0;
  car.angular.add(_spin);
  if (car.deform.massActive) rideAsOneBody(car, _dir.set(0, 0, 0), _spin);
}

/** Every car under a wheel of `car` (as `readCarriers` last read them) takes the opposite of what the drive gave `car` (`CARRIED`), by the wheel's share of the load. */
export function pushCarriers(car: DeformableCar): void {
  const mass = car.deform.totalMass;
  const alongShare = CARRIED[CARRIED_ENGINE] === 1 ? engineShare : loadShare;
  for (let i = 0; i < WHEELS; i++) {
    const under = carriers[i]!;
    if (under === null) continue;
    const lon = -mass * alongShare[i]!;
    const lat = -mass * loadShare[i]!;
    armOnCarrier(car, i, under);
    pushAtArm(under, lon * CARRIED[CARRIED_LON_X]! + lat * CARRIED[CARRIED_LAT_X]!, lon * CARRIED[CARRIED_LON_Z]! + lat * CARRIED[CARRIED_LAT_Z]!);
  }
}
