import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FREEWHEEL, launch, makeCar, makeWorld, PARKED, runWall, tickWorld } from "./crash-scenarios.test-util.ts";
import { outlineOf } from "./cage-outline.ts";
import { BARRIER_HALF } from "./sat.ts";
import { classCar } from "../vehicle/ejection.test-util.ts";
import { wreckCentre } from "../vehicle/car-air.ts";
import { carrier, centreOfMass, bindBody, N, OWN, pointVel, R, SURF_V } from "../vehicle/car-air-body.ts";
import { layOnGround } from "../vehicle/car-air-points.ts";
import { CarSurfaces } from "../vehicle/car-surfaces.ts";
import { DT } from "../vehicle/test-support.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { DriveInput } from "../vehicle/car-drive.ts";

/** Metres between the two cars' outlines when a run starts, and how far (m) the car behind stands to one side, so its nose meets the other's rear quarter. */
const START_GAP = 1;
const QUARTER_OFFSET = 0.7;
/** Seconds a run is stepped at the most: the touch comes within half a second of it. */
const RUN_SECONDS = 1.5;
/** Seconds the run goes on after the touch it waits for (`until`): the car behind drives on into the wreck it made, which a real push is followed by a brake for. */
const TOUCH_SETTLE = 0.1;
/** The speed (m/s) of a car the cop pushes, and the closings (m/s) a push and a crash are staged at. */
const TARGET_SPEED = 25;
const PUSH_CLOSING = 2;
/** A push closing (m/s) between the rigid step's graze (`CRASH.grazeMps`, 1.8) and `PUSH_MAX`: only the rows' arming meets it once the pushed car is armed. */
const BRUSH_CLOSING = 2.8;
/** The equivalent barrier speed (m/s) of the hit that arms a car before the push, and the speed (m/s) a wreck's nose moves at. */
const ARMING_EBS = 2.8;
const WRECK_SPEED = 6;
/** The speed (m/s) a car slides along a parked car's flank, pressing in at `PRESS_SPEED`. */
const SLIDE_SPEED = 8;
const PRESS_SPEED = 1;
/** A target sliding back at this speed (m/s) and a cop creeping into it at the same speed. */
const ARMED_SLIDE_BACK = 1;
/** The PIT: the cop's yaw into the target (rad, 6°), its centre's z (m, so the target's whole tail is beside the cop's flank) and the gap (m) between their sides at the start. */
const PIT_YAW = (6 * Math.PI) / 180;
const PIT_Z = -0.5;
const PIT_GAP = 0.3;
const CRASH_CLOSING = 4;
/** The speed (m/s) a monster drives at, heading -x, with its nose on an armed car's rear while a front tyre meets the range's slab: the same closing for both, under `PUSH_MAX`, over the graze. */
const KERB_SPEED = 2.8;
/** Metres between the front tyre and the slab's face at the start, and how far (m) the target's rear is from the nose beyond that gap: the two touches fall in the same slice for some of them. */
const KERB_TYRE_GAP = 0.5;
const KERB_NOSE_OFFSETS = [-0.1, 0, 0.1, 0.2, 0.3];
/** How far (m) inside the slab's end the pusher's near tyre stands: its other tyre and half its nose are past the end, on the target. */
const KERB_TYRE_IN = 0.46;
/** A nudge closing under the rigid step's graze (`CRASH.grazeMps`): only the pair contact reads it. */
const CREEP_CLOSING = 1;
/** The most (m/s) the car behind may still be faster than the car ahead after the touch: the touch took the closing, it did not pass through. */
const PASS_THROUGH_SLACK = 0.3;

/** Steps `cars` through the engine's own step, each on its pedals, for `RUN_SECONDS`, or until `TOUCH_SETTLE` after `until` is first true. */
function step(cars: DeformableCar[], pedals: DriveInput[], until: () => boolean = () => false, barrier = false): void {
  for (const car of cars) layOnGround(car);
  const world = makeWorld(cars, barrier, false);
  for (const [i, car] of cars.entries()) world.pedals.set(car, pedals[i]!);
  let settled = 0;
  for (let frame = 0; frame < RUN_SECONDS / DT && settled < TOUCH_SETTLE; frame++) {
    tickWorld(world);
    if (until()) settled += DT;
  }
}

/** A car driving `closing` m/s faster than the car ahead, which is at `targetSpeed`, its nose set on the ahead car's rear quarter. */
function pushRun(targetSpeed: number, closing: number): { pusher: DeformableCar; pushed: DeformableCar } {
  const pushed = makeCar();
  const pusher = makeCar();
  launch(pushed, 0, 0, 0, 0, targetSpeed);
  launch(pusher, -QUARTER_OFFSET, outlineOf(pushed).zLo - outlineOf(pusher).zHi - START_GAP, 0, 0, targetSpeed + closing);
  step([pushed, pusher], [targetSpeed === 0 ? PARKED : FREEWHEEL, FREEWHEEL], () => pushed.crashed);
  return { pusher, pushed };
}

/** Arms `car`'s masses with a hit at `local` (car frame) along `inward` (car frame), then sets every mass and the car to `vz` along z: the hit's own impulse taken back. */
function arm(car: DeformableCar, local: THREE.Vector3, inward: THREE.Vector3, vz: number): void {
  car.group.updateMatrixWorld(true);
  car.applyImpact(car.group.localToWorld(local.clone()), inward.clone().transformDirection(car.group.matrixWorld), ARMING_EBS, ARMING_EBS);
  for (const m of car.deform.masses) m.vel.set(0, 0, vz);
  car.velocity.set(0, 0, vz);
  car.angular.set(0, 0, 0);
}

/** A car driving `closing` m/s faster than a car ahead at `targetSpeed` whose rear took an arming hit just before the push: it is a car whose masses run, so the push's rows meet it as a car without a reaction. */
function armedPushRun(targetSpeed: number, closing: number): { pusher: DeformableCar; pushed: DeformableCar } {
  const pushed = makeCar();
  const pusher = makeCar();
  launch(pushed, 0, 0, 0, 0, targetSpeed);
  launch(pusher, -QUARTER_OFFSET, outlineOf(pushed).zLo - outlineOf(pusher).zHi - START_GAP, 0, 0, targetSpeed + closing);
  arm(pushed, new THREE.Vector3(0, 0.5, outlineOf(pushed).zLo), new THREE.Vector3(0, 0, 1), targetSpeed);
  step([pushed, pusher], [FREEWHEEL, FREEWHEEL]);
  return { pusher, pushed };
}

/** The closing (m/s) the rigid step reads for a body moving `bodySpeed` m/s along z in front of the nose of an armed wreck moving `noseSpeed` m/s along z. */
function closingOnNose(noseSpeed: number, bodySpeed: number): number {
  const wreck = makeCar();
  launch(wreck, 0, 0, 0, 0, noseSpeed);
  arm(wreck, new THREE.Vector3(0, 0.5, outlineOf(wreck).zHi), new THREE.Vector3(0, 0, -1), noseSpeed);
  const surfaces = new CarSurfaces();
  surfaces.cars = [wreck];
  const standing = makeCar();
  const v = new THREE.Vector3(0, 0, bodySpeed);
  const w = new THREE.Vector3();
  bindBody(standing.group, v, w, new THREE.Vector3(), new THREE.Vector3(1, 1, 1), -1, false, DT);
  centreOfMass.set(0, 0.5, outlineOf(wreck).zHi + 0.5);
  R[0]!.set(0, 0, -0.5);
  N[0]!.set(0, 0, 1);
  OWN[0] = 0;
  carrier(surfaces, 0, 0, 1);
  return -pointVel(0, v, w, new THREE.Vector3()).dot(N[0]!);
}

describe("given an armed wreck spinning on the spot at 3 rad/s, a car's tyre on its top over its cabin", () => {
  // mutation: sed -i 's/sub(centreInto(o, _r).applyQuaternion/sub(_r.copy(o.frame.centre).applyQuaternion/' src/game/vehicle/car-air-body.ts
  it("when the rigid step reads how the top moves under the tyre, then it is the wreck's spin about its masses' centre", () => {
    const wreck = makeCar();
    launch(wreck, 0, 0, 0, 0, 0);
    wreck.crashed = true;
    wreck.deform.armMasses(wreck.group, wreck.velocity, wreck.angular);
    wreck.angular.set(0, 3, 0);
    const surfaces = new CarSurfaces();
    surfaces.cars = [wreck];
    bindBody(makeCar().group, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(1, 1, 1), -1, false, DT);
    centreOfMass.set(0.4, 1.4, -0.3);
    R[0]!.set(0, 0, 0);
    N[0]!.set(0, 1, 0);
    OWN[0] = 0;
    carrier(surfaces, 0, 0, 1);
    const centre = wreckCentre(wreck).clone();
    expect(Math.hypot(centre.x, centre.z), "control: the masses' centre stands off the stock one in plan (m)").toBeGreaterThan(0.1);
    const moves = new THREE.Vector3().crossVectors(wreck.angular, centreOfMass.clone().sub(wreck.group.position).sub(centre.applyQuaternion(wreck.group.quaternion)));
    expect(SURF_V[0]!.distanceTo(moves), `the top moves at (${moves.x.toFixed(2)}, ${moves.z.toFixed(2)}) m/s, the step reads (${SURF_V[0]!.x.toFixed(2)}, ${SURF_V[0]!.z.toFixed(2)})`).toBeLessThan(1e-9);
  });
});

/** Two cars nose to nose, each driving `eachSpeed` m/s at the other. */
function headOn(eachSpeed: number): DeformableCar[] {
  const a = makeCar();
  const b = makeCar();
  launch(a, 0, 0, 0, 0, eachSpeed);
  launch(b, 0, outlineOf(a).zHi + outlineOf(b).zHi + START_GAP, Math.PI, 0, -eachSpeed);
  step([a, b], [FREEWHEEL, FREEWHEEL]);
  return [a, b];
}

describe("given a car driving 2 m/s faster than the car ahead, its nose on the ahead car's rear quarter", () => {
  it("when the car ahead drives at 25 m/s, then the car behind keeps driving and the car ahead crashes", () => {
    const { pusher, pushed } = pushRun(TARGET_SPEED, PUSH_CLOSING);
    expect(pusher.crashed, "the pusher crashed on a 2 m/s push").toBe(false);
    expect(pushed.crashed, "the pushed car took no hit").toBe(true);
    expect(pusher.velocity.z - pushed.velocity.z, "the pusher went through the pushed car").toBeLessThan(PASS_THROUGH_SLACK);
  });

  it("when the car ahead is parked, then the car nudging it keeps driving and the parked car crashes", () => {
    const { pusher, pushed } = pushRun(0, PUSH_CLOSING);
    expect(pusher.crashed, "the nudger crashed on a 2 m/s nudge").toBe(false);
    expect(pushed.crashed, "the nudged car took no hit").toBe(true);
    expect(pusher.velocity.z - pushed.velocity.z, "the nudger went through the parked car").toBeLessThan(PASS_THROUGH_SLACK);
  });

  it("when the car ahead is parked and the car behind closes at 1 m/s, then the car behind keeps driving and the parked car crashes", () => {
    const { pusher, pushed } = pushRun(0, CREEP_CLOSING);
    expect(pusher.crashed, "the nudger crashed on a 1 m/s nudge").toBe(false);
    expect(pushed.crashed, "the nudged car took no hit").toBe(true);
  });
});

describe("given a car driving 4 m/s faster than the car ahead, its nose on the ahead car's rear quarter", () => {
  it("when the car ahead drives at 25 m/s, then both cars crash", () => {
    const { pusher, pushed } = pushRun(TARGET_SPEED, CRASH_CLOSING);
    expect(pusher.crashed, "a 4 m/s hit is no push").toBe(true);
    expect(pushed.crashed).toBe(true);
  });

  it("when the car ahead is parked, then both cars crash", () => {
    const { pusher, pushed } = pushRun(0, CRASH_CLOSING);
    expect(pusher.crashed, "a 4 m/s hit is no nudge").toBe(true);
    expect(pushed.crashed).toBe(true);
  });
});

describe("given two cars each driving at the other", () => {
  it("when they close at 2.4 m/s, then each is pushing and neither crashes nor passes through the other", () => {
    const [a, b] = headOn(1.2);
    expect(a.crashed || b.crashed, "a car crashed on a 2.4 m/s push").toBe(false);
    expect(a.group.position.z, "the cars passed through each other").toBeLessThan(b.group.position.z);
  });

  it("when they close at 4.8 m/s, then both crash", () => {
    const cars = headOn(2.4);
    expect(cars.map((car) => car.crashed)).toEqual([true, true]);
  });
});

describe("given a car driving into a wall, which is no car to push", () => {
  it("when it meets the wall at 2 m/s, then it crashes", () => {
    const car = makeCar();
    runWall(2 * 3.6, 1, "front", { car });
    expect(car.crashed).toBe(true);
  });

  it("when it meets the wall at 3 m/s, then it crashes", () => {
    const car = makeCar();
    runWall(3 * 3.6, 1, "front", { car });
    expect(car.crashed).toBe(true);
  });
});

describe("given a car driving 2.8 m/s faster than the car ahead, a closing the rigid step's graze (1.8 m/s) would crash it at", () => {
  it("when the car ahead drives at 25 m/s, then the car behind keeps driving and the car ahead crashes", () => {
    const { pusher, pushed } = pushRun(TARGET_SPEED, BRUSH_CLOSING);
    expect(pusher.crashed, "the pusher crashed on a 2.8 m/s push").toBe(false);
    expect(pushed.crashed, "the pushed car took no hit").toBe(true);
  });
});

describe("given a car ahead already armed (an earlier hit made its masses run), a car driving faster than it with its nose on its rear quarter", () => {
  it("when the car behind closes at 2.8 m/s, then it keeps driving: a push on a car is a push whether the car is armed or not", () => {
    const { pusher, pushed } = armedPushRun(TARGET_SPEED, BRUSH_CLOSING);
    expect(pusher.crashed, "the pusher crashed on a 2.8 m/s push against an armed car").toBe(false);
    expect(pusher.velocity.z - pushed.velocity.z, "the pusher went through the armed car").toBeLessThan(PASS_THROUGH_SLACK);
  });

  it("when the car behind closes at 4 m/s, then both crash", () => {
    const { pusher } = armedPushRun(TARGET_SPEED, CRASH_CLOSING);
    expect(pusher.crashed, "a 4 m/s hit on an armed car is no push").toBe(true);
  });
});

describe("given a car ahead already armed and sliding back at 1 m/s, a car creeping into it at 1 m/s", () => {
  it("when they touch, then the car creeping keeps driving: the rows' stop of its approach does not make the armed car the pusher", () => {
    const { pusher } = armedPushRun(-ARMED_SLIDE_BACK, 2 * ARMED_SLIDE_BACK);
    expect(pusher.crashed, "the creeper crashed on a 2 m/s push against an armed car sliding back").toBe(false);
  });
});

describe("given a cop yawed 6° into a target at the same 25 m/s, the target's rear corner on the cop's flank", () => {
  it("when they touch, then the cop pushes and drives on, and the target is armed", () => {
    const target = makeCar();
    const cop = makeCar();
    launch(target, 0, 0, 0, 0, TARGET_SPEED);
    launch(cop, outlineOf(target).xLo - outlineOf(cop).xHi - PIT_GAP, PIT_Z, PIT_YAW, TARGET_SPEED * Math.sin(PIT_YAW), TARGET_SPEED * Math.cos(PIT_YAW));
    step([target, cop], [FREEWHEEL, FREEWHEEL], () => target.crashed || cop.crashed);
    expect(target.crashed, "the control: the touch armed the target").toBe(true);
    expect(cop.crashed, "the PIT's flank contact made the cop the pushed car").toBe(false);
  });
});

describe("given a car sliding 8 m/s along a parked car's flank, pressing in at 1 m/s", () => {
  it("when they touch, then the slide is no push: both cars crash as they would on any 1 m/s contact", () => {
    const parked = makeCar();
    const slider = makeCar();
    launch(parked, 0, 0, 0, 0, 0);
    launch(slider, outlineOf(parked).xLo - outlineOf(slider).xHi - 0.01, -2, 0, PRESS_SPEED, SLIDE_SPEED);
    step([parked, slider], [PARKED, FREEWHEEL], () => slider.crashed);
    expect(slider.crashed, "the slider took a push's exemption on a flank scrape").toBe(true);
    expect(parked.crashed).toBe(true);
  });

  it("when the parked car is already armed and the slider presses in at 2.8 m/s, then the slider crashes: a slide is no push against an armed car either", () => {
    const parked = makeCar();
    const slider = makeCar();
    launch(parked, 0, 0, 0, 0, 0);
    arm(parked, new THREE.Vector3(outlineOf(parked).xLo, 0.5, 0), new THREE.Vector3(1, 0, 0), 0);
    launch(slider, outlineOf(parked).xLo - outlineOf(slider).xHi - 0.01, -2, 0, BRUSH_CLOSING, SLIDE_SPEED);
    step([parked, slider], [PARKED, FREEWHEEL], () => slider.crashed);
    expect(slider.crashed, "the slider took a push's exemption on a scrape of an armed car").toBe(true);
  });
});

describe("given the nose of an armed wreck, which the rigid step reads as a surface moving with it, and a body in front of it", () => {
  it("when the nose moves into the body at 6 m/s, then the body reads no closing: the wreck takes no reaction, so its speed is no impulse for the body", () => {
    expect(closingOnNose(WRECK_SPEED, 0)).toBeCloseTo(0, 6);
  });

  it("when the nose moves away from a body driving at it at 5 m/s (backing at 3 m/s), then the body reads the 2 m/s it closes at", () => {
    expect(closingOnNose(-3, -5)).toBeCloseTo(2, 6);
  });
});

describe("given a monster driving at 2.8 m/s with its nose on an armed monster's rear while its front tyre meets the range's slab", () => {
  it("when the nose's push and the tyre's hit come in the same slice, then the pusher is armed by the slab: a push on an armed car does not swallow a solid's hit", () => {
    const heading = -Math.PI / 2;
    for (const offset of KERB_NOSE_OFFSETS) {
      const pusher = classCar("monster");
      const target = classCar("monster");
      launch(pusher, 5, 0, heading, -KERB_SPEED, 0);
      pusher.group.updateMatrixWorld(true);
      const tyres = pusher.wheels.map((wheel) => ({ at: wheel.getWorldPosition(new THREE.Vector3()), r: pusher.frame.rig.tyre.r * wheel.scale.x }));
      const z = BARRIER_HALF.z - KERB_TYRE_IN - Math.min(...tyres.map((t) => t.at.z));
      const x = BARRIER_HALF.x + KERB_TYRE_GAP - Math.min(...tyres.map((t) => t.at.x - 5 - t.r));
      launch(pusher, x, z, heading, -KERB_SPEED, 0);
      const farTyre = z + Math.max(...tyres.map((t) => t.at.z));
      launch(target, x - outlineOf(pusher).zHi - KERB_TYRE_GAP - offset - Math.abs(outlineOf(target).zLo), farTyre, heading, 0, 0);
      arm(target, new THREE.Vector3(0, 0.5, outlineOf(target).zLo), new THREE.Vector3(0, 0, 1), 0);
      step([target, pusher], [FREEWHEEL, FREEWHEEL], () => pusher.crashed, true);
      expect(pusher.crashed, `the slab's hit was swallowed with the target's rear ${offset} m off the tyre's gap`).toBe(true);
    }
  });
});
