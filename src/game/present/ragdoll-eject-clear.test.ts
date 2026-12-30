import { describe, expect, it } from "vitest";
import { HITS } from "../vehicle/ejection-direction.test-util.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { apartAsProxyReturns, apartUnstepped, atWall, clearanceOf, joinTimeOf, lateProxyOf, seatingOf } from "./ragdoll-eject-clear.test-util.ts";
import { GRACE } from "./ragdoll-pool.ts";

const CLASSES: readonly VehicleClassId[] = ["sedan", "truck"];
/** Longest (s) his torso, head and arms may be in the held car's boxes (measured at most 0.15 s, a truck's windshield exit: his chest in the cowl as he starts at the pane's plane). */
const ARMS_INSIDE_S = 0.2;
/** The windshield exit is head first as ever (80 degrees and more from upright): the door exits' tilt bounds are not its. */
/** By when (s) a door exit's driver collides with his own car again, the striker driving on (measured 0.07-0.12 s): the geometric rule joins him, not the fallback. */
const JOINS_BY_S = 0.25;
/** The most his speed may change (m/s) in one step while he leaves a car hit at this speed: under it he is seen to leave smoothly (owner, 30 Dec). */
const SMOOTH_MPS = 1.15;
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
    it(`when a ${cls}'s driver leaves by a door with the striker driving on, then he collides with his own car again within ${JOINS_BY_S} s: the car he has cleared is not ignored to the 0.35 s fallback`, async () => {
      for (const hit of DOORS) {
        const joined = await joinTimeOf(hit, cls);
        expect(joined, `${hit.name}: thrown`).not.toBeNull();
        expect(joined!, `${hit.name}: s until he collides with his own car`).toBeLessThan(JOINS_BY_S);
      }
    });
  }

  it("when his car's proxy is back in the dummies' world on a frame too short for a step, then he still passes through his car: he does not count as clear of boxes not yet put there", async () => {
    for (const hit of DOORS) expect(await apartAsProxyReturns(hit, "truck"), `${hit.name}: he passes through his car`).toBe(true);
  });

  it("when a truck's driver leaves by a door while his car's proxy is not in the dummies' world for 0.06 s, then he does not collide with his own car before it is, and once it is he leaves smoothly: no jump in his speed that reads as a teleport (hit on the front left corner, it ran him down at 7.0 m/s when he joined at once)", async () => {
    const absentS = 0.06;
    for (const name of ["left", "right", "front-left"]) {
      const late = await lateProxyOf(DOORS.find((h) => h.name === name)!, "truck", absentS);
      expect(late, `${name}: thrown`).not.toBeNull();
      expect(late!.joinedAt, `${name}: s until he collides with his own car`).toBeGreaterThanOrEqual(absentS);
      expect(late!.maxJump, `${name}: largest speed change (m/s) in a step once the proxy is back`).toBeLessThan(SMOOTH_MPS);
    }
  });

  it("when a driver is thrown through the windshield with the car driving on, then he collides with his own car no earlier than GRACE", async () => {
    for (const cls of CLASSES) {
      const joined = await joinTimeOf(HITS.find((h) => h.name === "front")!, cls);
      expect(joined, `${cls}: thrown`).not.toBeNull();
      expect(joined!, `${cls}: s until he collides with his own car`).toBeGreaterThanOrEqual(GRACE);
    }
  });

  it("when a hit on the right of a sedan or a truck throws him out of that door over the car that hit it, then no step changes his speed by 10 m/s: a refitted leaf of that car never stands where another stood", async () => {
    for (const [cls, name] of [["sedan", "rear-right"], ["sedan", "front-right"], ["truck", "right"]] as const) {
      const flight = await lateProxyOf(DOORS.find((h) => h.name === name)!, cls, 0);
      expect(flight, `${cls} ${name}: thrown`).not.toBeNull();
      expect(flight!.maxJump, `${cls} ${name}: largest speed change (m/s) in a step`).toBeLessThan(10);
    }
  });

  it("when a driver leaves by a door on a frame too short to step the world (slow motion), then he still passes through his own car: nothing has been placed against him yet", async () => {
    for (const cls of CLASSES) for (const hit of DOORS) expect(await apartUnstepped(hit, cls), `${cls} ${hit.name}`).toBe(true);
  });

  it("when a wall stands 0.3 m out of the door he leaves by, then no part of him gets 0.1 m into it, he ends on the car's side of it and nothing throws him over 1 m/s faster than he left", async () => {
    for (const cls of CLASSES) {
      for (const name of ["left", "right"]) {
        const w = await atWall(DOORS.find((h) => h.name === name)!, cls, 0.3);
        expect(w, `${cls} ${name}: thrown`).not.toBeNull();
        expect(w!.past, `${cls} ${name}: farthest past the wall's face (m)`).toBeLessThan(0.1);
        expect(w!.ends, `${cls} ${name}: torso from the wall's face after 1 s (m)`).toBeLessThan(0);
        expect(w!.faster, `${cls} ${name}: top speed over the one he left at (m/s)`).toBeLessThan(1);
      }
    }
  });

  it("when the player on foot takes over his own throw out of a door, then he starts as seated as any driver: hips bent over 20 degrees, knees over 45", async () => {
    for (const hit of DOORS) {
      const s = await seatingOf(hit, "sedan", true);
      expect(s, `${hit.name}: thrown`).not.toBeNull();
      expect(s!.hip, `${hit.name}: hip bend (deg)`).toBeGreaterThan(20);
      expect(s!.knee, `${hit.name}: knee bend (deg)`).toBeGreaterThan(45);
    }
  });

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
