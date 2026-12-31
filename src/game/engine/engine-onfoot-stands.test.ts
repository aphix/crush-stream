import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { driverLook } from "../present/driver-look.ts";
import { posedOf } from "../present/dummy-posed.test-util.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { WALK_SPEED } from "../present/walker-locomotion.ts";
import { homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** Open grass in the park, and how long (s) he is given to come to stand. */
const GRASS = { x: 14, z: 14, floor: 0 };
const SETTLE_S = 2;
/** A shoe stands this near (m) the floor at most, over it or in it, and his heels this near each other: hip wide. */
const SOLE_M = 0.015;
const HEELS_M = 0.26;
const FEET = [10, 11] as const;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;
const ragdolls = () => rig.engine["ragdolls"];
const pit = () => rig.engine["openWorld"].city!.state.map.places.find((place) => place.interior === "club")!;

/** The lowest points (m over `floor`) of his left and right shoe as they are drawn. */
function drawnSoles(floor: number): number[] {
  const mesh = ragdolls().pickMesh;
  const { position, drawn } = posedOf({ mesh, slot: WALKER_SLOT });
  const { x, z } = ragdolls()["dolls"][WALKER_SLOT]!.bodies[0]!.translation();
  const yaw = rig.walker().facing;
  const lowest = [Infinity, Infinity];
  for (let v = 0; v < drawn.length; v++) {
    if (drawn[v] === 0) continue;
    const side = (position[v * 3]! - x) * Math.cos(yaw) - (position[v * 3 + 2]! - z) * Math.sin(yaw) > 0 ? 0 : 1;
    lowest[side] = Math.min(lowest[side]!, position[v * 3 + 1]!);
  }
  return lowest.map((y) => y + mesh.raised(WALKER_SLOT) - floor);
}

/** How far apart (m) the middles of his two feet are. */
function feetApart(): number {
  const [left, right] = FEET.map((part) => ragdolls()["dolls"][WALKER_SLOT]!.bodies[part]!.translation());
  return Math.hypot(left!.x - right!.x, left!.z - right!.z);
}

/** He stands on both feet, side by side, on `floor`, and keeps still. */
function expectStands(floor: number, what: string): void {
  const gait = rig.walker()["gait"];
  expect(rig.walker().state, what).toBe("stand");
  for (const sole of drawnSoles(floor)) expect(Math.abs(sole), `${what}: a sole off the floor (m)`).toBeLessThan(SOLE_M);
  expect(feetApart(), `${what}: his feet apart (m)`).toBeLessThan(HEELS_M);
  const steps = gait["touchdowns"][0]! + gait["touchdowns"][1]!;
  rig.run(1);
  expect(gait["touchdowns"][0]! + gait["touchdowns"][1]!, `${what}: steps taken standing`).toBe(steps);
}

function standOn({ x, z, floor }: typeof GRASS): void {
  rig.standAt(x, z, 0.4, floor + 0.5);
  rig.run(0.5);
  ragdolls().stopWalker();
  ragdolls().startWalker(new THREE.Vector3(x, floor, z), 0.4, { cop: false, look: driverLook(1, 0) });
  rig.run(1);
}

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(0.5);
});
beforeEach(() => rig.freshAtWheel());
afterAll(() => rig.dispose());

describe("given the player on foot", () => {
  it("when he walks for any time and lets go, then he comes to stand with both shoes on the grass side by side", () => {
    for (const seconds of [0.55, 0.7, 0.85, 1.1]) {
      standOn(GRASS);
      rig.engine["keys"].add("KeyW");
      rig.run(seconds);
      rig.engine["keys"].clear();
      rig.run(SETTLE_S);
      expectStands(0, `after ${seconds} s of walking`);
    }
  });

  it("when he walks at a house's wall aslant and lets go, so that the wall keeps a foot from its place, then he has settled within 2 s and steps no more", () => {
    const steps = (): number => rig.walker()["gait"]["touchdowns"].reduce((sum, count) => sum + count, 0);
    const { steer } = rig.engine["onFoot"];
    const { walk } = steer;
    for (const house of homeFrontages(rig.engine["openWorld"].city!.state.map.places).slice(0, 3)) {
      const [sin, cos] = [Math.sin(house.yaw), Math.cos(house.yaw)];
      // 1.8 m before the wall, beside its steps.
      const [out, across] = [1.8, -3.4];
      for (const aslant of [0.61, 1.22]) {
        standOn({ x: house.x + cos * out + sin * across, z: house.z - sin * out + cos * across, floor: 0 });
        const before = steps();
        steer.walk = () => {
          const walker = rig.walker();
          walker.heading = Math.atan2(-cos, sin) + aslant;
          walker.command = WALK_SPEED;
          walker.ask();
        };
        rig.run(2.1);
        steer.walk = walk;
        expect(steps() - before, "control: he walks").toBeGreaterThan(2);
        rig.run(SETTLE_S);
        const settled = steps();
        rig.run(5);
        expect(steps() - settled, `${house.x.toFixed(0)}, ${house.z.toFixed(0)}, ${aslant} rad aslant: steps in 5 s`).toBe(0);
      }
    }
  });

  it("when he has lain and got up, on the grass or on The Pit's dance floor under the street, then he rises no higher than he stands and stands on that floor", () => {
    for (const spot of [GRASS, { x: pit().x, z: pit().z, floor: -4 }]) {
      standOn(spot);
      rig.walker().drop();
      rig.run(SETTLE_S);
      let highest = -Infinity;
      for (let frame = 0; frame < 600 && rig.walker().state !== "stand"; frame++) {
        rig.walker().ask();
        rig.run(FRAME);
        highest = Math.max(highest, ragdolls()["dolls"][WALKER_SLOT]!.bodies[0]!.translation().y - spot.floor);
      }
      rig.run(SETTLE_S);
      expect(highest, `floor ${spot.floor}: his torso's highest (m)`).toBeLessThan(1.35);
      expectStands(spot.floor, `up from floor ${spot.floor}`);
    }
  });
});
