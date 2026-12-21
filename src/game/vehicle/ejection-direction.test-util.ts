import * as THREE from "three";
import type { Ejection } from "./ejection.ts";
import { dressAsClass } from "./ejection.test-util.ts";
import type { DeformableCar } from "./car.ts";
import { pooled } from "./ground-probe.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { launch, makeWorld, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { setGround } from "../world/ground.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { VehicleClassId } from "./vehicle-classes.ts";

/** A hit that throws a parked car's driver out: the striker's start (x, z, m from the struck car's middle, in its frame) and the point it aims at. */
export type HitFrom = { name: string; x: number; z: number; aimX: number; aimZ: number };

/** How far the striker starts (m) and its speed (m/s): lethal for any class, so the struck driver is always thrown. */
const START = 9;
const STRIKER_MPS = 50;
const SQ = Math.SQRT1_2;

/** The eight compass hits at the struck car's middle, and a front-corner T-bone from each side (the striker square on the door, level with its front end). */
export const HITS: readonly HitFrom[] = [
  { name: "front", x: 0, z: START, aimX: 0, aimZ: 0 },
  { name: "front-left", x: -START * SQ, z: START * SQ, aimX: 0, aimZ: 0 },
  { name: "left", x: -START, z: 0, aimX: 0, aimZ: 0 },
  { name: "rear-left", x: -START * SQ, z: -START * SQ, aimX: 0, aimZ: 0 },
  { name: "rear-right", x: START * SQ, z: -START * SQ, aimX: 0, aimZ: 0 },
  { name: "right", x: START, z: 0, aimX: 0, aimZ: 0 },
  { name: "front-right", x: START * SQ, z: START * SQ, aimX: 0, aimZ: 0 },
  { name: "tbone-front-left", x: -START, z: 1.5, aimX: -0.9, aimZ: 1.5 },
  { name: "tbone-front-right", x: START, z: 1.5, aimX: 0.9, aimZ: 1.5 },
];

/** What one staged hit threw: the event, and the push the hit gave the car and the car's turn, both as the sim had them that step. */
export type Struck = { e: Ejection; push: THREE.Vector3; turn: THREE.Quaternion };

/** What a ragdoll world needs of a staged hit: it takes the thrown event and the cars once, then is stepped once a frame with the sim seconds that frame was. */
export type Staged = { thrown?: (cars: DeformableCar[], e: Ejection) => void; frame?: (cars: DeformableCar[], simDt: number) => void };

/** Frames a hit is run at most to find the throw. */
const FRAMES = 180;
const FRAME = 1 / FRAME_HZ;

/** Stages `hit` on a parked car of class `cls` (at the origin, nose along +z) and runs it until the driver is thrown, then `afterS` sim s more; null when nobody is thrown. */
export function stage(hit: HitFrom, cls: VehicleClassId, staged: Staged = {}, afterS = 0): Struck | null {
  setGround(null);
  const struck = dressAsClass(pooled(cls, 0), cls);
  const striker = dressAsClass(pooled(cls, 1), cls);
  launch(struck, 0, 0, 0, 0, 0);
  const dx = hit.aimX - hit.x;
  const dz = hit.aimZ - hit.z;
  const reach = hypot2(dx, dz);
  launch(striker, hit.x, hit.z, Math.atan2(dx, dz), (dx / reach) * STRIKER_MPS, (dz / reach) * STRIKER_MPS);
  const cars = [struck, striker];
  const w = makeWorld(cars, false, false, null);
  let out: Struck | null = null;
  w.onEject = (e) => {
    if (e.car !== 0 || out !== null) return;
    out = { e, push: struck.deform.impactInward.clone(), turn: struck.group.quaternion.clone() };
    staged.thrown?.(cars, e);
  };
  let after = 0;
  for (let f = 0; f < FRAMES && (out === null || after < afterS); f++) {
    tickWorld(w);
    staged.frame?.(cars, FRAME * w.clock.timeScale);
    if (out !== null) after += FRAME * w.clock.timeScale;
  }
  return out;
}
