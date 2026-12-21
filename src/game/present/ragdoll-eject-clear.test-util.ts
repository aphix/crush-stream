import "../kernel/rapier-node.test-util.ts";
import * as THREE from "three";
import { type HitFrom, stage } from "../vehicle/ejection-direction.test-util.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { STEP } from "./ragdoll-config.ts";
import type { Doll } from "./ragdoll-body.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { Ejection } from "../vehicle/ejection.ts";

/** How long (sim s) the dummy is watched after the throw. */
const WATCH_S = 0.6;
/** A part is inside the car's proxy when it is deeper than this (m) in one of its leaves or pane slabs. */
export const INSIDE_M = 0.01;

/** What a thrown driver did against his own car's proxy over the first `WATCH_S` s, one reading a world step. */
export type Clearance = {
  /** Sim s until he first collides with his own car (every part clear of its proxy, or `GRACE`). */
  joinedAt: number;
  /** Sim s with any part deeper than `INSIDE_M` in the car's proxy, before and after he joined it. */
  insideBefore: number;
  insideAfter: number;
  /** His torso's tilt from upright (deg), with the striker present, 0.1 s and 0.2 s after the throw. */
  tilt: [number, number];
};

const DEG = 180 / Math.PI;
const BARRIER = new THREE.Group();
const _up = new THREE.Vector3();
const _tq = new THREE.Quaternion();

/** The torso's angle from upright (deg). */
function tiltOf(doll: Doll): number {
  const q = doll.bodies[0]!.rotation();
  return Math.acos(Math.min(1, _up.set(0, 1, 0).applyQuaternion(_tq.set(q.x, q.y, q.z, q.w)).y)) * DEG;
}

/** Throws the driver of a parked car of class `cls` hit as `hit` says into a ragdoll world and reads him against the car's proxy; null when nobody is thrown. */
export async function clearanceOf(hit: HitFrom, cls: VehicleClassId): Promise<Clearance | null> {
  const sys = await loadedRagdolls();
  const out: Clearance = { joinedAt: NaN, insideBefore: 0, insideAfter: 0, tilt: [NaN, NaN] };
  let steps = 0;
  const watch = (): void => {
    const doll: Doll | undefined = sys["dolls"].find((d: Doll) => d.live);
    if (!doll) return;
    steps++;
    for (const [at, s] of [0.1, 0.2].entries()) if (steps === Math.round(s / STEP)) out.tilt[at] = tiltOf(doll);
    if (doll.ownOn && Number.isNaN(out.joinedAt)) out.joinedAt = steps * STEP;
    const body = sys["proxies"].carBodies[0]!;
    let inside = false;
    for (const part of doll.bodies) {
      for (let k = 0; k < body.numColliders() && !inside; k++) {
        const other = body.collider(k);
        const contact = other.isEnabled() ? part.collider(0).contactCollider(other, 0) : null;
        inside = contact !== null && contact.distance < -INSIDE_M;
      }
    }
    if (!inside) return;
    if (Number.isNaN(out.joinedAt)) out.insideBefore += STEP;
    else out.insideAfter += STEP;
  };
  const thrown = stage(
    hit,
    cls,
    {
      thrown: (cars, e) => {
        sys.launch(e, cars);
        const world = sys["world"]!;
        const step = world.step.bind(world);
        world.step = (...args) => {
          step(...args);
          if (steps * STEP < WATCH_S) watch();
        };
      },
      frame: (cars, simDt) => sys.update(simDt, cars, true, true, BARRIER),
    },
    WATCH_S,
  );
  return thrown === null ? null : out;
}

/** His start as the ragdoll world has it, on the car alone (nothing else hits him): the thigh's and shin's bend from the part above (deg), and the torso's tilt from upright (deg) 0.1 s after the throw. */
export type Seating = { hip: number; knee: number; tilt: number };

const _a = new THREE.Quaternion();
const _b = new THREE.Quaternion();
const TILT_AT_S = 0.1;

/** Throws the driver of a parked car hit as `hit` says into a ragdoll world with the car held still, and reads how he sits at launch and how far he has tipped by `TILT_AT_S`; null when nobody is thrown. */
export async function seatingOf(hit: HitFrom, cls: VehicleClassId): Promise<Seating | null> {
  const sys = await loadedRagdolls();
  let held: { car: DeformableCar; e: Ejection } | null = null;
  stage(hit, cls, { thrown: (cars, e) => { held = { car: cars[0]!, e }; } });
  if (held === null) return null;
  const { car, e } = held as { car: DeformableCar; e: Ejection };
  car.velocity.set(0, 0, 0);
  sys.launch(e, [car]);
  const doll: Doll = sys["dolls"].find((d: Doll) => d.live)!;
  const bend = (parent: number, child: number): number => {
    const p = doll.bodies[parent]!.rotation();
    const c = doll.bodies[child]!.rotation();
    return _a.set(p.x, p.y, p.z, p.w).invert().multiply(_b.set(c.x, c.y, c.z, c.w)).angleTo(_b.identity()) * DEG;
  };
  const out: Seating = { hip: bend(0, 6), knee: bend(6, 7), tilt: NaN };
  for (let f = 0; f < Math.round(TILT_AT_S / STEP); f++) sys["world"]!.step();
  out.tilt = tiltOf(doll);
  return out;
}
