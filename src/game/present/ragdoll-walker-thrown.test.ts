import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { blankStrike, type FigureStrike } from "../scenes/figure-strike.ts";
import { driverLook } from "./driver-look.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";

/** Seconds till he lies still. */
const TILL_STILL = 6;

/** The player is thrown north at (x, z), 6 m/s fast, before he has set a foot down, as out of a car: how far (m) he goes sideways and ahead, on open level ground. */
async function thrownAt(x: number, z: number): Promise<{ aside: number; ahead: number }> {
  const sys = await flatSystem();
  sys.startWalker(new THREE.Vector3(x, 0, z), 0, { cop: false, look: driverLook(0, 0) });
  sys.knockWalker(Object.assign(blankStrike(), { car: -1, x, z, vx: 0, vy: 3, vz: 6 }));
  for (let frame = 0; frame < TILL_STILL * FRAME_HZ; frame++) sys.update(1 / FRAME_HZ, [], true, true, null);
  const lies = new THREE.Vector3();
  expect(sys.walkerTorso(lies), "control: he is there").toBe(true);
  sys.dispose();
  return { aside: lies.x - x, ahead: lies.z - z };
}

/** Thrown `speed` m/s fast out of a car at the middle of the map, on the road: how far (m) the player gets till he lies still, and a driver thrown the same way, on the average of three directions. */
async function slides(speed: number): Promise<{ player: number; driver: number }> {
  const sys = await flatSystem();
  const thrown = (yaw: number): FigureStrike => Object.assign(blankStrike(), { guard: -1, car: -1, x: 0, z: 0, faceX: 0, faceZ: 1, vx: speed * Math.sin(yaw), vy: 3, vz: speed * Math.cos(yaw) });
  const settle = (slot?: number): number => {
    for (let frame = 0; frame < TILL_STILL * FRAME_HZ; frame++) sys.update(1 / FRAME_HZ, [], true, true, null);
    const lies = new THREE.Vector3();
    sys.walkerTorso(lies, slot);
    return Math.hypot(lies.x, lies.z);
  };
  let driver = 0;
  for (const yaw of [0.7, 1.9, 3.3]) {
    driver += settle(sys.throwFigure(thrown(yaw), [], driverLook(0, 0), 60)) / 3;
    sys.reset();
  }
  sys.startWalker(new THREE.Vector3(0, 0, 0), 0, { cop: false, look: driverLook(0, 0) });
  sys.knockWalker(thrown(0));
  const player = settle();
  sys.dispose();
  return { player, driver };
}

describe("given the player thrown out of his car somewhere in the city", () => {
  it("when it is far from the middle of the map, then he flies and slides as he does at the middle: straight on, and drawn nowhere", async () => {
    const middle = await thrownAt(0, 0);
    expect(middle.ahead, "control: he flies (m)").toBeGreaterThan(3);
    for (const [x, z] of [[200, 0], [-200, 0], [0, 200], [0, -200]] as const) {
      const there = await thrownAt(x, z);
      expect(Math.abs(there.aside - middle.aside), `sideways at ${x}, ${z}, against the middle (m)`).toBeLessThan(1);
      expect(Math.abs(there.ahead - middle.ahead), `ahead at ${x}, ${z}, against the middle (m)`).toBeLessThan(1);
    }
  });

  it("when he comes down on the road at 25 m/s, then he slides about as far as any driver thrown the same way, not half as far again", async () => {
    const { player, driver } = await slides(25);
    expect(driver, "control: a driver gets well away (m)").toBeGreaterThan(20);
    expect(player / driver, "his way against a driver's").toBeGreaterThan(0.7);
    expect(player / driver, "his way against a driver's").toBeLessThan(1.2);
  });
});
