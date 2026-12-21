import { describe, expect, it } from "vitest";
import { HITS } from "../vehicle/ejection-direction.test-util.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { clearanceOf, seatingOf } from "./ragdoll-eject-clear.test-util.ts";

const CLASSES: readonly VehicleClassId[] = ["sedan", "truck"];
/** Seconds after the throw by which he must collide with his own car: well under the fixed 0.35 s there was. */
const JOIN_BY_S = 0.25;
/** Longest (s) his legs may be in the car's boxes as he leaves through the opening, trailing out of the cabin. */
const LEGS_INSIDE_S = 0.1;
/** Longest (s) his forward arms may brush the door or cowl boxes. */
const ARMS_INSIDE_S = 0.06;

describe("given a driver thrown from a parked car hit hard from each direction", () => {
  for (const cls of CLASSES) {
    it(`when a ${cls} is hit from any side that throws him, then he collides with his own car within ${JOIN_BY_S} s of the throw, his torso, head and arms are inside its boxes under ${ARMS_INSIDE_S} s, his legs under ${LEGS_INSIDE_S} s, and he has tipped under 45 degrees by 0.1 s and under 80 by 0.2 s`, async () => {
      for (const name of HITS.map((h) => h.name)) {
        const c = await clearanceOf(HITS.find((h) => h.name === name)!, cls);
        expect(c, `${name}: thrown`).not.toBeNull();
        expect(c!.joinedAt, `${name}: s until he collides with the car`).toBeLessThan(JOIN_BY_S);
        expect(c!.upperInside, `${name}: s his torso, head or arms are inside`).toBeLessThan(ARMS_INSIDE_S);
        expect(c!.legsInside, `${name}: s his legs are inside`).toBeLessThan(LEGS_INSIDE_S);
        expect(c!.tilt[0], `${name}: tilt at 0.1 s with the striker present (deg)`).toBeLessThan(45);
        expect(c!.tilt[1], `${name}: tilt at 0.2 s (deg)`).toBeLessThan(80);
      }
    });
  }

  it("when a sedan's driver is thrown from each direction, then he starts seated (hips bent over 20 degrees, knees over 45) and is tipped under 45 degrees from upright 0.1 s later", async () => {
    for (const hit of HITS) {
      const s = await seatingOf(hit, "sedan");
      expect(s, `${hit.name}: thrown`).not.toBeNull();
      expect(s!.hip, `${hit.name}: hip bend (deg)`).toBeGreaterThan(20);
      expect(s!.knee, `${hit.name}: knee bend (deg)`).toBeGreaterThan(45);
      expect(s!.tilt, `${hit.name}: tilt at 0.1 s (deg)`).toBeLessThan(45);
    }
  });
});
