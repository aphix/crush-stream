import * as THREE from "three";
import { LYING_SHOT } from "../ai/openworld-auto/auto-constants.ts";
import { type AutoPose, FILM, newAutoPose } from "../ai/openworld-auto/auto-scan.ts";
import { detAtan2, hypot2 } from "../kernel/physics-core.js";
import { CityFilmCam } from "../present/city-film-cam.ts";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { nearMetal } from "../present/lens-metal.ts";
import type { Sight } from "../present/spectate-cam.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";

export type ThrownFilmHost = {
  ragdolls: Pick<RagdollSystem, "dollMotion" | "spawnOf">;
  cars(): readonly DeformableCar[];
  /** The city's solids and every car, for this frame. */
  solids(): Sight;
  isSomebodyNear(x: number, z: number, within: number): boolean;
  /** The view's own lens (deg). */
  lens(): number;
};

/** The city camera's shots of a thrown driver start at the first of their list, the low one, with this seed. */
const LOW_FIRST = 0;
/** Faster than this (m/s) he would fly through an eye held ahead of him: a camera that goes with him stays behind. By feel. */
const FLIES_MPS = 3;
/** A car within this far (m) that closes on the body at no less than this (m/s) is coming at it. By feel. */
const COMING_WITHIN = 60;
const COMING_MPS = 2;

const _motion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

/** The city's film camera on a driver a crash threw out: the eye near him, on his far side from what comes at him next, so that is behind him in the picture. */
export class ThrownFilm {
  /** Where his body is. */
  readonly at = new THREE.Vector3();
  private readonly host: ThrownFilmHost;
  private readonly cam: CityFilmCam;
  private readonly pose: AutoPose = { ...newAutoPose(), back: LYING_SHOT.back, height: LYING_SHOT.height, doing: FILM.run };
  private slot = -1;
  private spawn = 0;
  private car = -1;

  constructor(host: ThrownFilmHost) {
    this.host = host;
    this.cam = new CityFilmCam(LOW_FIRST, (x, z, within) => host.isSomebodyNear(x, z, within), undefined, true);
  }

  /** The body in `slot`, thrown from car `car`, is the subject from the next frame on, and no other one is. */
  begin(slot: number, car: number): void {
    this.slot = slot;
    this.spawn = this.host.ragdolls.spawnOf(slot);
    this.car = car;
    this.pose.back = LYING_SHOT.back;
    this.cam.cut(0);
  }

  /** Frames him in `camera`; false once he is gone, or no eye clear of the cars' metal sees him. */
  frame(camera: THREE.PerspectiveCamera, dt: number): boolean {
    const { ragdolls } = this.host;
    if (ragdolls.spawnOf(this.slot) !== this.spawn || !ragdolls.dollMotion(this.slot, _motion)) return false;
    this.followBody();
    const cars = this.host.cars();
    const sight = this.host.solids();
    this.cam.update(camera, this.pose, sight, dt, this.host.lens());
    if (!nearMetal(cars, camera.position)) return true;
    this.cam.cut(0);
    this.cam.update(camera, this.pose, sight, 0, this.host.lens());
    return !nearMetal(cars, camera.position);
  }

  private followBody(): void {
    const { pose } = this;
    this.at.set(_motion.x, _motion.y, _motion.z);
    const ground = activeGround().heightAt(_motion.x, _motion.z, _motion.y);
    pose.x = _motion.x;
    pose.y = ground === NO_FLOOR ? _motion.y : Math.min(ground, _motion.y);
    pose.z = _motion.z;
    pose.aimUp = _motion.y - pose.y;
    pose.vx = _motion.vx;
    pose.vz = _motion.vz;
    this.turnFromComer();
    if (pose.back > 0 && hypot2(pose.vx, pose.vz) < FLIES_MPS) this.faceComer();
  }

  /** From here on the camera that goes with him stands beyond him too, and looks back over him. */
  private faceComer(): void {
    this.pose.back = -LYING_SHOT.back;
    if (this.cam.rig === "follow") this.cam.cut(0);
  }

  /** His back is to the car that will be at him first, or to his own when none comes. */
  private turnFromComer(): void {
    const cars = this.host.cars();
    let comer = this.car;
    let soonest = Infinity;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      if (i === this.car || !car.group.visible) continue;
      const dx = this.at.x - car.group.position.x;
      const dz = this.at.z - car.group.position.z;
      const away = hypot2(dx, dz);
      if (away > COMING_WITHIN || away === 0) continue;
      const closing = (car.velocity.x * dx + car.velocity.z * dz) / away;
      if (closing < COMING_MPS || away / closing >= soonest) continue;
      soonest = away / closing;
      comer = i;
    }
    const from = cars[comer];
    if (from !== undefined) this.pose.yaw = detAtan2(this.at.x - from.group.position.x, this.at.z - from.group.position.z);
  }
}
