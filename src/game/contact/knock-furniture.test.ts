import { afterEach, describe, expect, it } from "vitest";
import { FINE_HZ, FRAME_HZ } from "../kernel/constants.ts";
import { PREFABS, type PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { propColliders, solidsOf, type Placed } from "../world/placements.ts";
import { HOOP_FENCE, KNOCKABLE } from "../world/street-kit.ts";
import { armSolids } from "../world/surfaces.ts";
import { launch, makeCar, makeWorld, tickWorld } from "./crash-scenarios.test-util.ts";
import { propContact, type PropHits } from "./prop-contact.ts";

/** The prop's distance (m) ahead of the car's origin, and how long (s) a car takes to reach it and settle at the speeds below. */
const TARGET_Z = 14;
const RUN_S = 8;
/** How far (m/s) either side of the knock speed a car closes. */
const MARGIN = 0.5;
/** A car's speed (m/s) past the bale, its drift toward it (m/s) when it only brushes it, and how far (m) in it they meet. */
const FAST = 40;
const DRIFT = 0.1;
const BITE = 0.01;
/** The furniture a car knocks over, with the closing speed (m/s) at or under which it holds. */
const KNOCKABLES: readonly { prefab: PrefabId; knockSpeed: number }[] = [
  { prefab: PREFAB.hoopFence, knockSpeed: HOOP_FENCE.knockSpeed },
  { prefab: PREFAB.litterBin, knockSpeed: KNOCKABLE.litterBin.knockSpeed },
  { prefab: PREFAB.bench, knockSpeed: KNOCKABLE.bench.knockSpeed },
  { prefab: PREFAB.newsBox, knockSpeed: KNOCKABLE.newsBox.knockSpeed },
  { prefab: PREFAB.bikeRack, knockSpeed: KNOCKABLE.bikeRack.knockSpeed },
  { prefab: PREFAB.cafeSet, knockSpeed: KNOCKABLE.cafeSet.knockSpeed },
];

/** A car at the origin launched along +z at `speed` m/s at `prefab` lying across its way, over `RUN_S` s through `propContact`: the props knocked loose, and how far the car got. */
function drive(prefab: PrefabId, speed: number): { knocks: number[]; z: number; met: number } {
  const car = makeCar("shape");
  // No drive input: the default one (idle) brakes the launched car to a stop within its first metre.
  const world = makeWorld([car], false, false, null);
  const prop: Placed = { prefab, x: 0, y: 0, z: TARGET_Z, yaw: Math.PI / 2, sx: 1, sy: 1, sz: 1 };
  const solids = solidsOf([], propColliders([prop]));
  const knocked = new Uint8Array(1);
  const knocks: number[] = [];
  let met = 0;
  const hits: PropHits = { knock: (index) => knocks.push(index), fx: () => {}, wall: () => met++ };
  armSolids(solids);
  world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, hits, h);
  launch(car, 0, 0, 0, 0, speed);
  for (let i = 0; i < RUN_S * FRAME_HZ; i++) tickWorld(world);
  return { knocks, z: car.group.position.z, met };
}

/** What (m/s) knocking a 180 kg hay bale over costs a car doing 40 m/s, whole or a wreck: met square on its nose, or brushed by its flank as it drifts at 0.1 m/s toward it. */
function baleCost(how: "square" | "brushed", wreck: boolean): { knocked: number; cost: number } {
  const car = makeCar("shape");
  launch(car, 0, 0, 0, how === "brushed" ? DRIFT : 0, FAST);
  if (wreck) {
    car.deform.armMasses(car.group, car.velocity, car.angular);
    car.crashed = true;
  }
  const { hx, hz } = PREFABS["hay-bale"].collider[0]! as { hx: number; hz: number };
  const [, right, , nose] = car.cage.fields.planBox;
  const at = how === "square" ? { x: 0, z: nose! + hz - BITE } : { x: right! + hx - BITE, z: 0 };
  const solids = solidsOf([], propColliders([{ prefab: "hay-bale", ...at, y: 0, yaw: 0, sx: 1, sy: 1, sz: 1 }]));
  armSolids(solids);
  let knocked = 0;
  const before = car.velocity.length();
  propContact(car, 0, solids, new Uint8Array(1), { knock: () => void knocked++, fx: () => {}, wall: () => {} }, 1 / FINE_HZ);
  return { knocked, cost: before - car.velocity.length() };
}

describe("given a hay bale beside or before a car doing 40 m/s", () => {
  afterEach(() => armSolids(null));

  for (const wreck of [false, true]) {
    const name = wreck ? "a wreck" : "a whole car";
    // mutation: in prop-contact.ts `payKnock`, mass * closing -> mass * hypot2(car.velocity.x, car.velocity.z)
    it(`when ${name} brushes it, drifting at it at 0.1 m/s, then it is knocked away and costs the car under 0.1 m/s${wreck ? " (guard)" : ""}`, () => {
      const { knocked, cost } = baleCost("brushed", wreck);
      expect(knocked, "bales knocked").toBe(1);
      expect(cost, "the speed lost (m/s)").toBeLessThan(0.1);
      expect(cost, "the speed lost (m/s): a brush gives none").toBeGreaterThan(-0.01);
    });

    // mutation: in prop-contact.ts, const KNOCK_CAR_MASS = 1400 -> 2800
    it(`when ${name} hits it square on its nose, then the bale's share of the momentum is lost: 4.56 m/s`, () => {
      const { knocked, cost } = baleCost("square", wreck);
      expect(knocked, "bales knocked").toBe(1);
      expect(Math.abs(cost - 4.56), `the speed lost, ${cost.toFixed(2)} m/s, off 4.56 m/s`).toBeLessThan(0.05);
    });
  }
});

describe("given street furniture a car knocks over, lying across its way", () => {
  afterEach(() => armSolids(null));

  for (const { prefab, knockSpeed } of KNOCKABLES) {
    it(`when the car closes on the ${prefab} MARGIN under its knock speed, then it stands and the car does not pass it`, () => {
      const { knocks, z, met } = drive(prefab, knockSpeed - MARGIN);
      expect(met, `the car met the ${prefab} as a solid`).toBeGreaterThan(0);
      expect(knocks.length, `${prefab}s knocked loose by a nudge`).toBe(0);
      expect(z, `the car's origin passed the ${prefab} (z ${z.toFixed(2)} m)`).toBeLessThan(TARGET_Z);
    });

    it(`when the car closes on the ${prefab} MARGIN over its knock speed, then it breaks loose, once`, () => {
      const { knocks } = drive(prefab, knockSpeed + MARGIN);
      expect(knocks.length, `${prefab}s knocked loose by a hard hit`).toBe(1);
      expect(knocks[0], "the prop's index").toBe(0);
    });
  }
});
