import * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { SEAT_DRIVER, seatHip } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import type { Pole } from "../present/ragdoll-ground.ts";

/** Where he stands to use a door, in the car's frame (m): out past the open door, level with the seat. */
const SPOT_OUT = 1.75;
const SPOT_ALONG = 0.15;
/** How near (m) his torso must be to that spot to get in. */
const DOOR_REACH = 1.9;
/** With his torso more than this (m) over the car's own road he is on a ladder, a landing or a roof above it, and no door of it is in his reach; standing on the car's roof he is lower. */
const DOOR_UNDER = 3;
/** Room (m) the spot needs: clear of another car's middle, of a lamp post and of the edge of the ground. */
const CAR_CLEARANCE = 2.6;
const POLE_CLEARANCE = 0.9;
const RIM_CLEARANCE = 1;
/** A car tipped past this far (its up axis's height) is on its side or roof: no door to step out of. */
const UPRIGHT_MIN = 0.5;

const _local = new THREE.Vector3();
const _hip = { x: 0, y: 0, z: 0 };

/** The spot outside `car`'s door at x sign `side` (`DRIVER_SIDE` its driver's), on the ground, into `out`; level with `seat`: a rear one's door is that far behind. */
export function doorSpot(car: DeformableCar, out: THREE.Vector3, side = DRIVER_SIDE, seat = SEAT_DRIVER): THREE.Vector3 {
  const behind = seatHip(car.style, SEAT_DRIVER, _hip).z - seatHip(car.style, seat, _hip).z;
  out.set(side * SPOT_OUT, 0, SPOT_ALONG - behind).applyQuaternion(car.group.quaternion).add(car.group.position);
  const ground = activeGround().heightAt(out.x, out.z);
  out.y = ground === NO_FLOOR ? 0 : ground;
  return out;
}

/** A load he sets down as he gets in stands this far (m) from him along the car, its middle this far (m) clear of the body and of the open door's reach: its corner is 0.39 m from its middle. */
const ASIDE = 0.7;
const ASIDE_BODY = 0.35;
const ASIDE_DOOR = 0.42;

/** Beside `car`, on the side `torso` is on, out of its door's whole swing: behind the door (`way` -1) or ahead of its hinge (1), into `out` (x and z). */
export function besideDoor(car: DeformableCar, torso: THREE.Vector3, way: number, out: THREE.Vector3): THREE.Vector3 {
  const { hingeZ, length } = car.style.door;
  const plan = car.cage.fields.planBox;
  car.group.worldToLocal(out.copy(torso));
  const side = out.x < 0 ? -1 : 1;
  out.x = side * Math.max(Math.abs(out.x), (side < 0 ? -plan[0]! : plan[1]!) + ASIDE_BODY);
  out.z = way < 0 ? Math.min(out.z - ASIDE, hingeZ - length - ASIDE_DOOR) : Math.max(out.z + ASIDE, hingeZ + ASIDE_DOOR);
  return car.group.localToWorld(out);
}

/** Is a car in play: not falling off the ground, put away or blown away? */
export function inPlay(car: DeformableCar): boolean {
  return !car.falling && !car.vaporized && !car.stored && car.group.visible;
}

const isFarOver = (car: DeformableCar, torso: THREE.Vector3): boolean => torso.y - car.group.position.y > DOOR_UNDER;

/** Is `torso` within `DOOR_REACH` of `car`'s driver door (a car in play)? Its speed (m/s) goes to `speed[0]`. */
export function doorInReach(car: DeformableCar, torso: THREE.Vector3, speed: Float64Array): boolean {
  if (!inPlay(car) || isFarOver(car, torso)) return false;
  doorSpot(car, _local);
  if (hypot2(_local.x - torso.x, _local.z - torso.z) >= DOOR_REACH) return false;
  speed[0] = car.velocity.length();
  return true;
}

/** The gap (m) from `torso` to the spot outside `car`'s door at x sign `side`, on the level. */
function gapToDoor(car: DeformableCar, torso: THREE.Vector3, side: number): number {
  doorSpot(car, _local, side);
  return hypot2(_local.x - torso.x, _local.z - torso.z);
}

/** The x sign of the door of `car` that `torso` is within `DOOR_REACH` of, the nearer one when both are (a car in play), 0 when neither. Its speed (m/s) goes to `speed[0]`. */
export function doorAt(car: DeformableCar, torso: THREE.Vector3, speed: Float64Array): number {
  if (!inPlay(car) || isFarOver(car, torso)) return 0;
  const driver = gapToDoor(car, torso, DRIVER_SIDE);
  const other = gapToDoor(car, torso, -DRIVER_SIDE);
  if (driver >= DOOR_REACH && other >= DOOR_REACH) return 0;
  speed[0] = car.velocity.length();
  return driver <= other ? DRIVER_SIDE : -DRIVER_SIDE;
}

/** Is ground under (`x`, `z`) and a metre round it on each side? */
function groundAround(x: number, z: number): boolean {
  const ground = activeGround();
  return (
    ground.heightAt(x, z) !== NO_FLOOR &&
    ground.heightAt(x + RIM_CLEARANCE, z) !== NO_FLOOR &&
    ground.heightAt(x - RIM_CLEARANCE, z) !== NO_FLOOR &&
    ground.heightAt(x, z + RIM_CLEARANCE) !== NO_FLOOR &&
    ground.heightAt(x, z - RIM_CLEARANCE) !== NO_FLOOR
  );
}

/** Is `car` unfit to step out of at the door at x sign `side`: on its side or roof, or the spot outside that door another car's middle, a standing lamp post, or without ground round it? */
export function doorBlocked(cars: readonly DeformableCar[], car: DeformableCar, poles: readonly Pole[], side = DRIVER_SIDE): boolean {
  const q = car.group.quaternion;
  if (1 - 2 * (q.x * q.x + q.z * q.z) < UPRIGHT_MIN) return true;
  doorSpot(car, _local, side);
  for (let i = 0; i < cars.length; i++) {
    const other = cars[i]!;
    if (other === car || !inPlay(other)) continue;
    if (hypot2(other.group.position.x - _local.x, other.group.position.z - _local.z) < CAR_CLEARANCE) return true;
  }
  for (let i = 0; i < poles.length; i++) {
    const pole = poles[i]!;
    if (!pole.intact || !pole.group.visible) continue;
    if (hypot2(pole.group.position.x - _local.x, pole.group.position.z - _local.z) < POLE_CLEARANCE + pole.radius) return true;
  }
  return !groundAround(_local.x, _local.z);
}

/** The door (x sign) a seat whose own door is at `side` is left by: its own when there is room to step out there; else, when `mayCross` (a front seat with the one beside it empty: he slides across), the other front door when that has room; 0 when neither has. */
export function exitSide(cars: readonly DeformableCar[], car: DeformableCar, poles: readonly Pole[], side: number, mayCross: boolean): number {
  if (!doorBlocked(cars, car, poles, side)) return side;
  return mayCross && !doorBlocked(cars, car, poles, -side) ? -side : 0;
}
