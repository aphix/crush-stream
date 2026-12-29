import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";

/** A camera's eye this near (m) to a car's body is in its metal: the shot is over. */
export const LENS_CLEAR = 0.5;

const _local = new THREE.Vector3();
const _turn = new THREE.Quaternion();

/** Whether `eye` is within `LENS_CLEAR` of the body of a car on screen, or in it: its body as crushed (`planBox`), turned as the car lies, from its wheels to its roof. */
export function nearMetal(cars: readonly DeformableCar[], eye: THREE.Vector3): boolean {
  for (let i = 0; i < cars.length; i++) {
    const car = cars[i]!;
    if (car.vaporized || !car.group.visible) continue;
    _local.copy(eye).sub(car.group.position).applyQuaternion(_turn.copy(car.group.quaternion).conjugate());
    const plan = car.cage.fields.planBox;
    const across = Math.max(plan[0]! - _local.x, 0, _local.x - plan[1]!);
    const along = Math.max(plan[2]! - _local.z, 0, _local.z - plan[3]!);
    const over = Math.max(-_local.y, 0, _local.y - 2 * car.frame.half.y);
    if (across * across + along * along + over * over < LENS_CLEAR * LENS_CLEAR) return true;
  }
  return false;
}
