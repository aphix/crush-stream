import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import type { LooseBody } from "../vehicle/car-core.ts";
import { LOOSE_BODIES } from "../vehicle/part-state.ts";
import type { DrawnFloor } from "./civilian-pose.ts";

/** A slab's edge is a slope this far (m) to both sides of it in `DrawnFloor`: a point asks this far round itself, so it has the slab's whole height from its edge on and goes down to the road past it. */
const EDGE = 0.125;
/** No street is drawn higher (m) than this over the ground. */
const HIGHEST = 0.1;
const _at = new THREE.Vector3();
/** What `DrawnFloor.raise` reads and writes: arrays, so no number is boxed. */
const _x = new Float32Array(1);
const _z = new Float32Array(1);
const _up = new Float32Array(1);
const _lift = new Float64Array(1);

/**
 * The cars' torn parts and popped wheels, drawn on a city's street as that is drawn: the sim lays them on the flat ground, under the sidewalks' slabs. The picture borrows their heights
 * (`lend`), its shadows and mirrors with it, and gives them back to the bit (`takeBack`): the sim, the snow's prints, the camera's solids and the wire have them where the sim does.
 */
export class PartsOnCurb {
  private readonly lent: THREE.Object3D[] = [];
  /** The sim's own height of each of `lent`, `count` of them now. */
  private heights = new Float64Array(64);
  private count = 0;

  /** `floor`: null where the street is drawn as it is driven on, and nothing is lent. */
  lend(cars: readonly DeformableCar[], floor: DrawnFloor | null): void {
    if (floor === null) return;
    for (let c = 0; c < cars.length; c++) {
      for (let b = 0; b < LOOSE_BODIES; b++) {
        const loose = cars[c]!.looseBody(b);
        if (loose === null) continue;
        this.measure(loose, floor);
        if (_lift[0]! > 0) this.raise(loose.object);
      }
    }
  }

  takeBack(): void {
    for (let k = 0; k < this.count; k++) {
      const object = this.lent[k]!;
      object.position.y = this.heights[k]!;
      object.updateMatrixWorld(true);
    }
    this.count = 0;
  }

  /** How far (m) `loose` must go up for none of the points it rests on to be under the street, into `_lift`: across a curb that is the sidewalk's. */
  private measure({ shape, object }: LooseBody, floor: DrawnFloor): void {
    _lift[0] = 0;
    // Nothing of it comes down to the street.
    if (object.position.y - shape.centre.length() - shape.reach > HIGHEST) return;
    for (let k = 0; k < shape.count * 3; k += 3) {
      _at.set(shape.points[k]!, shape.points[k + 1]!, shape.points[k + 2]!).add(shape.centre).applyQuaternion(object.quaternion).add(object.position);
      if (_at.y > HIGHEST) continue;
      // What the sim has a hair under its ground is as deep in the drawn one.
      const stood = Math.fround(Math.max(0, _at.y));
      for (let corner = 0; corner < 4; corner++) {
        _x[0] = _at.x + (corner & 1 ? EDGE : -EDGE);
        _z[0] = _at.z + (corner & 2 ? EDGE : -EDGE);
        _up[0] = stood;
        floor.raise(_x, _z, 0, _up, 0);
        _lift[0] = Math.max(_lift[0]!, _up[0]! - stood);
      }
    }
  }

  private raise(object: THREE.Object3D): void {
    if (this.count === this.heights.length) {
      const more = new Float64Array(2 * this.count);
      more.set(this.heights);
      this.heights = more;
    }
    this.lent[this.count] = object;
    this.heights[this.count++] = object.position.y;
    object.position.y += _lift[0]!;
  }
}
