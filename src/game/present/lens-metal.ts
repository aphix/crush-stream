import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";

/** A camera's eye this near (m) to a car's body is in its metal: the shot is over. */
export const LENS_CLEAR = 0.5;

/** A body that a lens shows no more than this much (m) of, from top to bottom, fills its picture. */
const BODY_TALL = 1.7;
/** A body reaches this far (m) from its torso's middle. */
const BODY_REACH = 0.5;

const _local = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _way = new THREE.Vector3();

/** Whether `eye` is within `LENS_CLEAR` of the body of a car on screen but `except`, or in it: its body as crushed (`planBox`), turned as the car lies, from its wheels to its roof. */
export function nearMetal(cars: readonly DeformableCar[], eye: THREE.Vector3, except: DeformableCar | null = null): boolean {
  for (let i = 0; i < cars.length; i++) {
    const car = cars[i]!;
    if (car === except || car.vaporized || !car.group.visible) continue;
    _local.copy(eye).sub(car.group.position).applyQuaternion(_turn.copy(car.group.quaternion).conjugate());
    const plan = car.cage.fields.planBox;
    const across = Math.max(plan[0]! - _local.x, 0, _local.x - plan[1]!);
    const along = Math.max(plan[2]! - _local.z, 0, _local.z - plan[3]!);
    const over = Math.max(-_local.y, 0, _local.y - 2 * car.frame.half.y);
    if (across * across + along * along + over * over < LENS_CLEAR * LENS_CLEAR) return true;
  }
  return false;
}

/** Whether a body whose torso is at `torso` fills the picture of a lens of `fov` deg at `eye`, looking at `aim`: in the picture, and nearer than where the lens shows `BODY_TALL` m. */
export function fillsPicture(torso: THREE.Vector3, eye: THREE.Vector3, aim: THREE.Vector3, fov: number): boolean {
  const spread = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  _way.copy(aim).sub(eye).normalize();
  _local.copy(torso).sub(eye);
  const depth = _local.dot(_way);
  if (depth <= 0 || 2 * depth * spread >= BODY_TALL) return false;
  return _local.lengthSq() - depth * depth < (depth * spread + BODY_REACH) ** 2;
}
