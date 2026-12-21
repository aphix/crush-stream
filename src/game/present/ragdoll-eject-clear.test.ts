import { describe, expect, it } from "vitest";
import { HITS } from "../vehicle/ejection-direction.test-util.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { clearanceOf } from "./ragdoll-eject-clear.test-util.ts";

const CLASSES: readonly VehicleClassId[] = ["sedan", "truck"];
/** Hits whose throw starts wholly outside the body: out of a door, away from the corners. */
const SIDE_ON = ["left", "right", "rear-left", "rear-right", "tbone-front-left", "tbone-front-right"];
/** Seconds after the throw by which he must collide with his own car: well under the old fixed 0.35 s. */
const JOIN_BY_S = 0.12;

describe("given a driver thrown from a parked car hit hard from each direction", () => {
  for (const cls of CLASSES) {
    it(`when he leaves a ${cls} out of a door, then no part of him is inside its proxy at any step, and he collides with it from the first frame`, async () => {
      for (const name of SIDE_ON) {
        const c = await clearanceOf(HITS.find((h) => h.name === name)!, cls);
        expect(c, `${name}: thrown`).not.toBeNull();
        expect(c!.insideBefore, `${name}: s inside before he collides with the car`).toBe(0);
        expect(c!.insideAfter, `${name}: s inside after`).toBe(0);
        expect(c!.joinedAt, `${name}: s until he collides with the car`).toBeLessThan(0.05);
      }
    });

    it(`when he leaves a ${cls} through the windshield or a front corner's door, then he collides with it as soon as he is clear of it (by ${JOIN_BY_S} s) and no part is inside it from then on`, async () => {
      for (const name of ["front", "front-left", "front-right"]) {
        const c = await clearanceOf(HITS.find((h) => h.name === name)!, cls);
        expect(c, `${name}: thrown`).not.toBeNull();
        expect(c!.joinedAt, `${name}: s until he collides with the car`).toBeLessThan(JOIN_BY_S);
        expect(c!.insideAfter, `${name}: s inside after he collides with the car`).toBe(0);
      }
    });
  }
});
