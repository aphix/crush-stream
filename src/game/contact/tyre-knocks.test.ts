import { afterEach, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { applyDrive, idleDrive } from "../vehicle/car-drive.ts";
import { makeCar } from "../vehicle/ground-probe.test-util.ts";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { propColliders, solidsOf } from "../world/placements.ts";
import { armSolids } from "../world/surfaces.ts";
import { launch, makeWorld, tickWorld } from "./crash-scenarios.test-util.ts";
import { propContact } from "./prop-contact.ts";

/** A speed (m/s) no post here breaks at under a truck, and one every one breaks at. */
const HOLDS = 6;
const BREAKS = 18;
/** Where the thing stands ahead of the truck, and past which the truck is over it with both axles (m). */
const AHEAD = 5;
const PAST = 9;
/** A walking pace and a town's (m/s). */
const WALK = 1.2;
const TOWN = 10;
const THINGS: readonly { name: string; prefab: PrefabId; yaw?: number }[] = [
  { name: "park fence", prefab: PREFAB.hoopFence, yaw: Math.PI / 2 },
  { name: "bench", prefab: PREFAB.bench },
  { name: "trash can", prefab: PREFAB.litterBin },
  { name: "newspaper box", prefab: PREFAB.newsBox },
  { name: "lawn chair", prefab: PREFAB.lawnChair },
];

afterEach(() => armSolids(null));

/** A monster truck rolled at `speed` m/s over `prefab` standing `across` m to its right until both axles are past it: how often the thing was knocked. */
function rollOver(prefab: PrefabId, across: number, speed: number, yaw = 0): number {
  const car = makeCar("monster");
  const world = makeWorld([car], false, false, null);
  const solids = solidsOf([], propColliders([{ prefab, x: across, y: 0, z: AHEAD, yaw, sx: 1, sy: 1, sz: 1 }]));
  const knocked = new Uint8Array(1);
  let knocks = 0;
  world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, { knock: () => void knocks++, fx: () => {}, wall: () => {} }, h);
  launch(car, 0, 0, 0, 0, speed);
  armSolids(solids);
  for (let f = 0; f < 10 * FRAME_HZ && car.group.position.z < PAST; f++) {
    // The engine's part: no pedal is pressed, and an idle car would brake itself to a stop.
    car.velocity.z = Math.max(car.velocity.z, speed);
    tickWorld(world);
  }
  expect(car.group.position.z, "the truck is past it (m)").toBeGreaterThanOrEqual(PAST);
  return knocks;
}

const TYRE_LINE = makeCar("monster").frame.wx[0]!;

describe("given a monster truck, whose body clears whatever stands lower than its belly", () => {
  for (const { name, prefab, yaw } of THINGS) {
    for (const speed of [WALK, TOWN]) {
      it(`when a tyre rolls over a ${name} at ${speed} m/s, then it is knocked off its spot once`, () => {
        expect(rollOver(prefab, TYRE_LINE, speed, yaw)).toBe(1);
      });
    }
  }

  for (const { name, prefab } of THINGS.filter((thing) => thing.name === "trash can" || thing.name === "lawn chair")) {
    it(`when a ${name} passes between its wheels, then it stands (guard)`, () => {
      expect(rollOver(prefab, 0, TOWN)).toBe(0);
    });
  }

  for (const prefab of [PREFAB.hydrant, PREFAB.bollard]) {
    it(`when a tyre meets a ${prefab} at ${BREAKS} m/s, then it breaks off; between the wheels it stands`, () => {
      expect(rollOver(prefab, TYRE_LINE, BREAKS), "under a tyre").toBe(1);
      expect(rollOver(prefab, 0, BREAKS), "between the wheels").toBe(0);
    });
  }

  for (const prefab of [PREFAB.hydrant, PREFAB.bollard, PREFAB.flagpole, PREFAB.utilityPole]) {
    it(`when it rolls at a ${prefab} standing before the middle of a tyre at ${HOLDS} m/s, then the post takes most of its speed`, () => {
      const car = makeCar("monster");
      const world = makeWorld([car], false, false, null);
      const solids = solidsOf([], propColliders([{ prefab, x: TYRE_LINE, y: 0, z: AHEAD, yaw: 0, sx: 1, sy: 1, sz: 1 }]));
      const knocked = new Uint8Array(1);
      world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, { knock: () => {}, fx: () => {}, wall: () => {} }, h);
      launch(car, 0, 0, 0, 0, HOLDS);
      armSolids(solids);
      for (let f = 0; f < 1.5 * FRAME_HZ; f++) {
        applyDrive(car, { ...idleDrive(), neutral: true }, 1 / FRAME_HZ);
        tickWorld(world);
      }
      expect(car.velocity.z, "the truck's speed (m/s)").toBeLessThan(HOLDS / 2);
    });
  }
});
