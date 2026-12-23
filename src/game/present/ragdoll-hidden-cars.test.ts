import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { makeCar } from "../contact/crash-scenarios.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { setGround } from "../world/ground.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";

const FRAME = 1 / FRAME_HZ;
const FLIGHT_S = 0.6;
/** The car that is not drawn stands this far (m) down his line of flight, or far off it. */
const IN_HIS_WAY = 4;
const FAR_OFF = 400;

/** Every part's pose `FLIGHT_S` after a dummy leaves car 0 at 10 m/s along +z, in a world of its own, with a car that is not drawn standing at z = `at`; `drawnOnly` as the engine sets it while a reel plays. */
async function flownPast(at: number, drawnOnly: boolean): Promise<number[]> {
  setGround(null);
  const cars = [makeCar(), makeCar()];
  cars[0]!.spawnFacing(0, -20, 0, 0);
  cars[1]!.spawnFacing(0, at, Math.PI / 2, 0);
  cars[1]!.group.visible = false;
  const sys = await loadedRagdolls();
  sys.drawnOnly = drawnOnly;
  sys["spawn"]({ car: 0, p: new THREE.Vector3(0, 1, 0), q: new THREE.Quaternion(), v: new THREE.Vector3(0, 1, 10), w: new THREE.Vector3(), age: 0, cop: false, rides: true });
  for (let f = 0; f < Math.round(FLIGHT_S / FRAME); f++) sys.update(FRAME, cars, false, false, null);
  const poses = [...sys["dolls"][0]!.cur];
  sys.dispose();
  for (const car of cars) car.dispose();
  return poses;
}

afterEach(() => setGround(null));

describe("given a dummy thrown at a car that is standing but not drawn", () => {
  // mutation: sed -i 's/(car.group.visible || !this.drawnOnly)/true/' src/game/present/ragdoll-step.ts
  it("when a reel plays, then he flies as he does with that car 400 m away, bit for bit", async () => {
    const past = await flownPast(IN_HIS_WAY, true);
    expect(firstMismatch(past, await flownPast(FAR_OFF, true)), "his parts' poses").toBeUndefined();
  });

  // mutation: sed -i 's/(car.group.visible || !this.drawnOnly)/car.group.visible/' src/game/present/ragdoll-step.ts
  it("when no reel plays, then the car still stops him: the open world does not draw a car no eye sees", async () => {
    const torsoZ = 2;
    const stopped = await flownPast(IN_HIS_WAY, false);
    const free = await flownPast(FAR_OFF, false);
    expect(free[torsoZ]! - stopped[torsoZ]!, "how much shorter he flies (m)").toBeGreaterThan(1);
  });
});
