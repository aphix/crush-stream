import * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { PUT_M } from "./car-fades.ts";
import type { DrawnFloor } from "./civilian-pose.ts";
import { BODY_FLOATS, readBody, writeBody } from "./pose-blend.ts";
import { askStreet, LIFTED, POINT } from "./street-lift.ts";

/** A wheel follows the street as drawn with this time constant (s): at speed it is up a curb in about 60 ms, at a walking pace the drawn edge's own slope leads. */
const EASE = 0.02;
/** Leaning more than this (its up axis' height), it lies on its body, not on its wheels. */
const ON_WHEELS = 0.7;
const WHEELS = 4;
const _at = new THREE.Vector3();
const _tilt = new THREE.Quaternion();
const _axis = new THREE.Vector3();

/**
 * The cars, drawn on a city's street as that is drawn: the sim drives them on the flat ground, under the sidewalks' slabs. Each wheel goes up by what it lacks there, eased, and the car
 * with them, tilted as they are. The picture and the lamps' light borrow that pose (`lend`) and give the sim's back to the bit (`takeBack`); the driver's eye asks for it (`stand`).
 */
export class CarsOnStreet {
  /** How far (m) up each wheel is drawn, `frame.wheels` order. */
  private readonly lifts = new Float64Array(MAX_CARS * WHEELS);
  private readonly was: (DeformableCar | null)[] = new Array<DeformableCar | null>(MAX_CARS).fill(null);
  private readonly placed = new Int32Array(MAX_CARS);
  private readonly wasAt = new Float64Array(MAX_CARS * 2);
  private readonly own = new Float64Array(MAX_CARS * BODY_FLOATS);
  private readonly lent = new Uint8Array(MAX_CARS);
  /** The car `stand` was last asked about: how far (m) up its own origin is, and how much more a metre toward its nose and toward its +x side. */
  up = 0;
  noseUp = 0;
  sideUp = 0;

  /** The wheels' way since the last frame, `dt` s of the cars' own time (0 holds them). `floor`: null where the street is drawn as it is driven on, and no car is asked. */
  frame(cars: readonly DeformableCar[], floor: DrawnFloor | null, dt: number): void {
    const share = 1 - Math.exp(-dt / EASE);
    for (let i = 0; i < MAX_CARS; i++) {
      const car = floor === null ? undefined : cars[i];
      if (floor === null || car === undefined || !car.group.visible) {
        this.was[i] = null;
        continue;
      }
      this.follow(i, car, floor, this.isPut(i, car) ? 1 : share);
    }
  }

  /** Car `i`'s pose on its wheels as they are drawn, into `up`, `noseUp` and `sideUp`. */
  stand(i: number, car: DeformableCar): void {
    this.up = this.noseUp = this.sideUp = 0;
    if (this.was[i] !== car) return;
    const { wx, wz } = car.frame;
    const mid = (wz[0]! + wz[1]! + wz[2]! + wz[3]!) / WHEELS;
    let alongs = 0;
    let acrosses = 0;
    for (let w = 0; w < WHEELS; w++) {
      const lift = this.lifts[i * WHEELS + w]!;
      const along = wz[w]! - mid;
      this.up += lift / WHEELS;
      this.noseUp += lift * along;
      this.sideUp += lift * wx[w]!;
      alongs += along * along;
      acrosses += wx[w]! * wx[w]!;
    }
    this.noseUp /= alongs;
    this.sideUp /= acrosses;
    this.up -= this.noseUp * mid;
  }

  lend(cars: readonly DeformableCar[]): void {
    for (let i = 0; i < cars.length && i < MAX_CARS; i++) {
      const car = cars[i]!;
      this.stand(i, car);
      if (this.up === 0 && this.noseUp === 0 && this.sideUp === 0) continue;
      const { group } = car;
      readBody(group, this.own, i);
      this.lent[i] = 1;
      group.position.y += this.up;
      group.quaternion.multiply(_tilt.setFromAxisAngle(_axis.set(1, 0, 0), -this.noseUp)).multiply(_tilt.setFromAxisAngle(_axis.set(0, 0, 1), this.sideUp));
    }
  }

  takeBack(cars: readonly DeformableCar[]): void {
    for (let i = 0; i < cars.length && i < MAX_CARS; i++) {
      if (this.lent[i] === 0) continue;
      this.lent[i] = 0;
      const { group } = cars[i]!;
      writeBody(group, this.own, i, group.rotation.order);
      // The root alone, as `PoseBlend.restore`: the sim refreshes any part of a car it reads, and the picture all of them.
      group.updateWorldMatrix(false, false);
    }
  }

  private isPut(i: number, car: DeformableCar): boolean {
    const { x, z } = car.group.position;
    const isPut = this.was[i] !== car || this.placed[i] !== car.placements || hypot2(x - this.wasAt[i * 2]!, z - this.wasAt[i * 2 + 1]!) > PUT_M;
    this.was[i] = car;
    this.placed[i] = car.placements;
    this.wasAt[i * 2] = x;
    this.wasAt[i * 2 + 1] = z;
    return isPut;
  }

  /** Each wheel of car `i` goes `share` of the way to where the street under it is drawn. */
  private follow(i: number, car: DeformableCar, floor: DrawnFloor, share: number): void {
    const { quaternion: q } = car.group;
    const isOnWheels = 1 - 2 * (q.x * q.x + q.z * q.z) > ON_WHEELS;
    if (!isOnWheels) this.askBody(car, floor);
    for (let w = 0; w < WHEELS; w++) {
      if (isOnWheels) this.askWheel(car, w, floor);
      const at = i * WHEELS + w;
      this.lifts[at] = this.lifts[at]! + (POINT[LIFTED]! - this.lifts[at]!) * share;
    }
  }

  /** The street under where wheel `w`'s tyre stands; one that is off left its corner on the ground. */
  private askWheel(car: DeformableCar, w: number, floor: DrawnFloor): void {
    const { frame, wheels, wheelList } = car;
    const wheel = wheels[w]!;
    const sole = wheelList[w]!.loose ? 0 : wheel.position.y - frame.rig.tyre.r * wheel.scale.x;
    POINT[LIFTED] = 0;
    this.askAt(car, floor, frame.wx[w]!, sole, frame.wz[w]!);
  }

  /** The street under the corners of its body, on its side or its roof. */
  private askBody(car: DeformableCar, floor: DrawnFloor): void {
    const { half } = car.frame;
    POINT[LIFTED] = 0;
    for (let corner = 0; corner < 8; corner++) {
      this.askAt(car, floor, corner & 1 ? half.x : -half.x, corner & 2 ? 2 * half.y : 0, corner & 4 ? half.z : -half.z);
    }
  }

  private askAt({ group }: DeformableCar, floor: DrawnFloor, x: number, y: number, z: number): void {
    _at.set(x, y, z).applyQuaternion(group.quaternion).add(group.position);
    POINT[0] = _at.x;
    POINT[1] = _at.y;
    POINT[2] = _at.z;
    askStreet(floor);
  }
}
