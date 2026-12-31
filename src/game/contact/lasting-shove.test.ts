import { afterEach, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { PREFAB } from "../world/constants.ts";
import { propColliders, solidsOf } from "../world/placements.ts";
import { armedCar } from "../world/solid-parity.test-util.ts";
import { armSolids } from "../world/surfaces.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { launch, makeWorld, tickWorld } from "./crash-scenarios.test-util.ts";
import { propContact } from "./prop-contact.ts";

/** A house wall 5 m ahead, as wide as two houses. */
const WALL = { prefab: PREFAB.invisibleWall, x: 0, y: 0, z: 8, yaw: 0, sx: 14, sy: 6, sz: 6 } as const;
/** The car's nose off square (rad), its speed at the wall (m/s), and how long (s) it is shoved on. */
const TURN = 0.35;
const SPEED = 14;
const SHOVED_S = 6;

/** The fastest (m/s) and the quickest spin (rad/s) of a `cls` that has crashed into the wall and is shoved on at it with `push` m/s². */
function shovedOn(cls: VehicleClassId, push: number): { fastest: number; spin: number } {
  const solids = solidsOf([], propColliders([WALL]));
  const knocked = new Uint8Array(1);
  const car = armedCar(cls);
  const world = makeWorld([car], false, false, null);
  world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, { knock: () => {}, fx: () => {}, wall: () => {} }, h);
  launch(car, 0, 0, TURN, 0, SPEED);
  armSolids(solids);
  let fastest = 0;
  let spin = 0;
  for (let f = 0; f < SHOVED_S * FRAME_HZ; f++) {
    car.shove(0, 0, push / FRAME_HZ);
    tickWorld(world);
    if (f < FRAME_HZ) continue;
    fastest = Math.max(fastest, car.velocity.length());
    spin = Math.max(spin, car.angular.length());
  }
  return { fastest, spin };
}

describe("given a car that crashed into a house wall and is shoved on at it for 6 s", () => {
  afterEach(() => armSolids(null));

  for (const cls of ["sedan", "truck"] as const) {
    for (const push of [10, 20, 40]) {
      it(`when a ${cls} is shoved at ${push} m/s², then the wall holds it: never over 8 m/s nor 8 rad/s`, () => {
        const { fastest, spin } = shovedOn(cls, push);
        expect(fastest, "fastest (m/s)").toBeLessThan(8);
        expect(spin, "quickest spin (rad/s)").toBeLessThan(8);
      });
    }
  }
});
