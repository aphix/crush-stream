import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { newWorld } from "../engine/world-step.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { G, GQ } from "../world/ground-clock.ts";
import { Ground, setGround } from "../world/ground.ts";
import { blankPoint, pointOn } from "../world/track.ts";
import { track } from "./ejection-slope.test-util.ts";
import { frame, makeCar, worldOf } from "./ground-probe.test-util.ts";
import type { VehicleClassId } from "./vehicle-classes.ts";

/**
 * The rigid step skips every body point of a slice when the surfaces under the whole body are lower than its lowest point (`stepFree`'s
 * `allClear`). That bound must clear only what each point's own test would: a wreck's points are armed about its masses' centre, not the car's
 * stock centre, and a gate boxed about the stock one cleared rows the point test asks (a clip's replay, with no neighbour roof near the wreck
 * to switch the gate off, then read different rows from the live sim: 0.1 m of pose in 1.6 s).
 */

const NOSE_HIT_M = 2.05;
const HIT_MPS = 30;
const SECONDS = 4;
/** The attitudes a wreck is dropped in (pitch, yaw, roll about the car's own axes). */
const ATTITUDES: readonly { pitch: number; yaw: number; roll: number }[] = [
  { pitch: 0, yaw: 0, roll: Math.PI },
  { pitch: 0.5, yaw: 0, roll: Math.PI },
  { pitch: -0.5, yaw: 0, roll: Math.PI },
  { pitch: 0, yaw: 0, roll: Math.PI / 2 },
  { pitch: 0, yaw: 0, roll: -Math.PI / 2 },
  { pitch: 0.3, yaw: 0, roll: 0.6 },
];

/** A wreck of `cls` dropped in `attitude` 0.5 m up on the stunt course's start straight and left `SECONDS` s. */
function restedWreck(cls: VehicleClassId, attitude: (typeof ATTITUDES)[number]): void {
  const trk = track("stunt");
  const ground = trk.ground();
  setGround(ground);
  const pt = blankPoint();
  pointOn(trk.path, 0, pt);
  const car = makeCar(cls);
  car.spawnFacing(pt.x, pt.z, Math.atan2(pt.tx, pt.tz), 0);
  car.updateSkin();
  car.applyImpact(car.group.position.clone().addScaledVector(car.forward, NOSE_HIT_M), car.forward.clone().negate(), HIT_MPS, HIT_MPS);
  car.group.rotation.set(attitude.pitch, attitude.yaw, attitude.roll, "YXZ");
  car.group.updateMatrixWorld(true);
  car.group.position.y += ground.heightAt(pt.x, pt.z, pt.y) + 0.5 - new THREE.Box3().setFromObject(car.group).min.y;
  car.airborne = true;
  car.parked = true;
  const world = worldOf(car);
  const st = { acc: 0 };
  for (let f = 0; f < SECONDS * FRAME_HZ; f++) frame(world, null, st);
}

/** How far apart (m) two cars stand side by side: near enough that each asks the other's roof. */
const ABREAST_M = 3;
const ROLL_MPS = 4;

/** What two sedan wrecks standing abreast ask of `ground` in half a second of rolling on, once settled on it: the ground queries' counts (`G`). */
function askedAbreast(ground: Ground): Float64Array {
  setGround(ground);
  const cars = [0, ABREAST_M].map((x) => {
    const car = makeCar("sedan");
    car.spawnFacing(x, 0, 0, 0);
    car.updateSkin();
    car.applyImpact(car.group.position.clone().addScaledVector(car.forward, NOSE_HIT_M), car.forward.clone().negate(), HIT_MPS, HIT_MPS);
    return car;
  });
  const world = newWorld(cars);
  const st = { acc: 0 };
  for (let f = 0; f < FRAME_HZ; f++) frame(world, null, st);
  for (const car of cars) car.velocity.set(0, 0, ROLL_MPS);
  GQ.calls.fill(0);
  GQ.on = true;
  for (let f = 0; f < FRAME_HZ / 2; f++) frame(world, null, st);
  GQ.on = false;
  return GQ.calls.slice();
}

describe("given two sedan wrecks rolling abreast, each within reach of the other's roof", () => {
  afterEach(() => {
    GQ.on = false;
    setGround(null);
  });

  it("when the ground is level and under their whole bodies, then no body point is asked: a wreck takes no row from another wreck's roof", () => {
    const g = new Ground();
    g.addPlane(0, -100, 100, -100, 100, Infinity);
    const asked = askedAbreast(g);
    expect(asked[G.wheelContact], "control: the wrecks were stepped").toBeGreaterThan(0);
    expect(asked[G.topsTop], "control: their roofs were asked").toBeGreaterThan(0);
    expect(asked[G.ptClear]! + asked[G.pointContact]! + asked[G.pointContactNear]!, "body points visited").toBe(0);
  });

  it("when the ground rises 20 degrees across them and no solid is about, then their tyres' sides ask nothing: a wheel asks its hub and its five ring bottoms at most", () => {
    const g = new Ground();
    const rise = 200 * Math.tan(Math.PI / 9);
    g.addFace(-100, -100, 0, 200, 200, -rise / 2, rise / 2, -rise / 2, rise / 2, Infinity);
    const asked = askedAbreast(g);
    const points = asked[G.pointContact]! + asked[G.pointContactNear]! + asked[G.pointContactHeld]!;
    expect(asked[G.wheelContact], "control: the wrecks were stepped").toBeGreaterThan(0);
    expect(asked[G.edgeCross]! + asked[G.ridgeCross]!, "control: no crossing asks").toBe(0);
    expect((asked[G.seek]! - points) / asked[G.wheelContact]!, "ground queries a wheel").toBeLessThanOrEqual(6);
  });
});

describe("given a wreck dropped in six attitudes on the stunt course's start straight and left to rest, with every skipped ground check cross-checked", () => {
  afterEach(() => {
    GQ.on = false;
    GQ.check = false;
    setGround(null);
  });

  for (const cls of ["sedan", "truck", "monster"] as const) {
    it(`when a ${cls} comes to rest, then every slice where the ground check skipped the wreck's body points is one where reading them anyway makes no contact row`, () => {
      GQ.allClear.slices = GQ.allClear.wreckSlices = GQ.allClear.rowSlices = GQ.allClear.rows = GQ.allClear.wreckRowSlices = 0;
      GQ.on = true;
      GQ.check = true;
      for (const attitude of ATTITUDES) restedWreck(cls, attitude);
      const c = GQ.allClear;
      expect(c.wreckSlices, `the gate skipped no slice of a wreck (${c.slices} slices in all): nothing here to check`).toBeGreaterThan(0);
      expect(c.wreckRowSlices, `the gate skipped the points of ${c.wreckRowSlices} of ${c.wreckSlices} wreck slices where reading them made ${c.rows} contact rows`).toBe(0);
    });
  }
});
