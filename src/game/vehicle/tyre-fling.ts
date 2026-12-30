import * as THREE from "three";
import type { DeformableCar } from "./car.ts";
import type { LooseBody } from "./car-core.ts";
import { G, invInertia, type TopMet, WHEELS } from "./car-air-body.ts";
import { carClass, CLASSES, drivenAxles } from "./vehicle-classes.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { C_GRIP, C_H, C_PX, C_PY, C_PZ, HIT_SIZE, MU_TYRE } from "../world/surfaces.ts";

/** No tyre of a car stands further (m) from the car's middle than this. */
const CAR_REACH = 3;

const _centre = new THREE.Vector3();
const _patch = new THREE.Vector3();
const _arm = new THREE.Vector3();
const _slip = new THREE.Vector3();
const _turn = new THREE.Vector3();
const _inverse = new THREE.Quaternion();

/** `_slip`: how fast (m/s, plan) wheel `i`'s tread moves over the ground at `_patch`: nothing where it rolls, the spin backward, a locked wheel's whole travel. */
function treadSlip(car: DeformableCar, i: number, driven: number): void {
  _arm.copy(_patch).sub(car.group.position);
  _slip.crossVectors(car.angular, _arm).add(car.velocity);
  const turned = (car.treadTravel(i, car.velocity.dot(car.forward), driven) - car.angular.y * car.frame.wx[i]!) * (1 - car.wheelLock(i));
  _slip.addScaledVector(car.fwdFlat, -turned).setY(0);
}

/** Whether the tread of wheel `i` presses part `p` at `_patch`: the part's box is within half the tyre's width of it. */
function pressed(p: LooseBody, car: DeformableCar, i: number): boolean {
  const { half } = p.shape;
  const near = car.frame.rig.tyre.halfW * car.wheels[i]!.scale.x;
  _arm.copy(_patch).sub(_centre).applyQuaternion(_inverse);
  return Math.abs(_arm.x) <= half.x + near && Math.abs(_arm.y) <= half.y + near && Math.abs(_arm.z) <= half.z + near;
}

/**
 * The tread's friction on part `p` (`mass` kg) for a slice: it takes the part toward the tread's own speed there, by at most the `push` (N) the wheel's tread has. The car has that push
 * from `applyDrive` already, whether the road or a part takes the other end: given again here, a coasting car sped up by every bumper its body shoved ahead of its tyres.
 */
function drag(p: LooseBody, mass: number, push: number, dt: number): void {
  _arm.copy(_patch).sub(_centre);
  _slip.sub(_turn.crossVectors(p.angular, _arm)).sub(p.velocity).setY(0);
  const speed = _slip.length();
  if (speed === 0) return;
  _slip.divideScalar(speed);
  invInertia(_turn.crossVectors(_arm, _slip), p.object.quaternion, _inverse, p.shape.invI);
  const yields = 1 + _patch.crossVectors(_turn, _arm).dot(_slip);
  const j = Math.min(speed / yields, (push * dt) / mass);
  p.velocity.addScaledVector(_slip, j);
  p.angular.addScaledVector(_turn, j);
}

/**
 * Every tyre of `cars` that stands on car `owner`'s torn part `p` drags it along its tread: a spinning wheel flings it out behind, a locked one takes it along, a rolling one holds it still.
 * `met` hears of each other car whose tyre did: a clip that keeps the part's car must keep that one.
 */
export function flingUnderTyres(p: LooseBody, mass: number, owner: number, cars: readonly DeformableCar[], met: TopMet | undefined, dt: number): void {
  const q = p.object.quaternion;
  _centre.copy(p.shape.centre).applyQuaternion(q).add(p.object.position);
  _inverse.copy(q).invert();
  for (let c = 0; c < cars.length; c++) {
    const car = cars[c]!;
    if (car.wheelsDown === 0 || car.asleep) continue;
    const at = car.group.position;
    if (hypot2(at.x - _centre.x, at.z - _centre.z) > CAR_REACH + p.shape.reach) continue;
    const driven = drivenAxles(CLASSES[carClass(car)]);
    const load = (car.deform.totalMass * G) / WHEELS;
    for (let i = 0; i < WHEELS; i++) {
      if (((car.wheelsDown >> i) & 1) === 0) continue;
      const o = i * HIT_SIZE;
      _patch.set(car.wheelHit[o + C_PX]!, car.wheelHit[o + C_PY]! + car.wheelHit[o + C_H]!, car.wheelHit[o + C_PZ]!);
      if (!pressed(p, car, i)) continue;
      treadSlip(car, i, driven);
      drag(p, mass, MU_TYRE * car.wheelHit[o + C_GRIP]! * load, dt);
      if (c !== owner) met?.(owner, c);
    }
  }
}
