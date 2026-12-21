import { describe, expect, it } from "vitest";
import { HITS } from "../vehicle/ejection-direction.test-util.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { clearanceOf, joinTimeOf, seatingOf } from "./ragdoll-eject-clear.test-util.ts";

const CLASSES: readonly VehicleClassId[] = ["sedan", "truck"];
/** Longest (s) his torso, head and arms may be in the held car's boxes (measured at most 0.15 s, a truck's windshield exit: his chest in the cowl as he starts at the pane's plane). */
const ARMS_INSIDE_S = 0.2;
/** The windshield exit is head first as ever (80 degrees and more from upright): the door exits' tilt bounds are not its. */
/** By when (s) a door exit's driver collides with his own car again, the striker driving on (measured 0.07-0.22 s, a truck's square side hits excepted: they join at the 0.35 s fallback): the geometric rule joins him, not the fallback. */
const JOINS_BY_S = 0.25;
const DOORS = HITS.filter((h) => h.name !== "front");

describe("given a driver thrown from a parked car hit hard from each direction", () => {
  for (const cls of CLASSES) {
    it(`when a ${cls} is hit from any side that throws him, then his torso, head and arms are inside its boxes under ${ARMS_INSIDE_S} s, and out of a door he has tipped under 45 degrees by 0.1 s and under 80 by 0.2 s with the car held still`, async () => {
      for (const name of HITS.map((h) => h.name)) {
        const c = await clearanceOf(HITS.find((h) => h.name === name)!, cls);
        expect(c, `${name}: thrown`).not.toBeNull();
        expect(c!.upperInside, `${name}: s his torso, head or arms are inside`).toBeLessThan(ARMS_INSIDE_S);
        if (name === "front") continue;
        expect(c!.tilt[0], `${name}: tilt at 0.1 s (deg)`).toBeLessThan(45);
        expect(c!.tilt[1], `${name}: tilt at 0.2 s (deg)`).toBeLessThan(80);
      }
    });
  }

  for (const cls of CLASSES) {
    it(`when a ${cls}'s driver leaves by a door with the striker driving on, then he collides with his own car again within ${JOINS_BY_S} s: the car he has cleared is not ignored to the 0.35 s fallback (a truck's square side hits excepted)`, async () => {
      for (const hit of DOORS) {
        if (cls === "truck" && (hit.name === "left" || hit.name === "right")) continue;
        const joined = await joinTimeOf(hit, cls);
        expect(joined, `${hit.name}: thrown`).not.toBeNull();
        expect(joined!, `${hit.name}: s until he collides with his own car`).toBeLessThan(JOINS_BY_S);
      }
    });
  }

  it("when a sedan's driver is thrown out of a door, then he starts seated (hips bent over 20 degrees, knees over 45) and is tipped under 45 degrees from upright 0.1 s later", async () => {
    for (const hit of DOORS) {
      const s = await seatingOf(hit, "sedan");
      expect(s, `${hit.name}: thrown`).not.toBeNull();
      expect(s!.hip, `${hit.name}: hip bend (deg)`).toBeGreaterThan(20);
      expect(s!.knee, `${hit.name}: knee bend (deg)`).toBeGreaterThan(45);
      expect(s!.tilt, `${hit.name}: tilt at 0.1 s (deg)`).toBeLessThan(45);
    }
  });
});
