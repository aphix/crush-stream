import "../kernel/rapier-node.test-util.ts";
import * as THREE from "three";
import { type HitFrom, stage } from "../vehicle/ejection-direction.test-util.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { STEP } from "./ragdoll-config.ts";
import type { Doll } from "./ragdoll-body.ts";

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
};

const BARRIER = new THREE.Group();

/** Throws the driver of a parked car of class `cls` hit as `hit` says into a ragdoll world and reads him against the car's proxy; null when nobody is thrown. */
export async function clearanceOf(hit: HitFrom, cls: VehicleClassId): Promise<Clearance | null> {
  const sys = await loadedRagdolls();
  const out: Clearance = { joinedAt: NaN, insideBefore: 0, insideAfter: 0 };
  let steps = 0;
  const watch = (): void => {
    const doll: Doll | undefined = sys["dolls"].find((d: Doll) => d.live);
    if (!doll) return;
    steps++;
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
