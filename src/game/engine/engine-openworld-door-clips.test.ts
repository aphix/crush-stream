import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpenness } from "../ai/civilians/civilian-car-door.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { blankAtDoor, copAtDoor, PAIR_SECONDS } from "../ai/openworld-crime/car-boarding.ts";
import { launch, pooledCar } from "../contact/crash-scenarios.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { OpenWorldClientDoors } from "./engine-openworld-door-clips.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";

/** The clip's clock (s) a quarter of the way into the door's opening and a moment past its shutting. */
const HALF_OPEN_S = 0.5;
const SHUT_S = 3;
/** A frame (s) long enough for a door to come to where it is wanted, however far. */
const LONG_FRAME_S = 1;
const RESIDENTS = 4;
const ELSEWHERE_M = 40;

/** A car at the origin facing +z, its driver's door's spot and a crowd of `RESIDENTS` with resident 0 in `activity` `clock` seconds in, standing at that spot. */
function atTheDoor(activity: number, clock: number, at = new THREE.Vector3()) {
  const car = pooledCar(0);
  launch(car, 0, 0, 0, 0, 0);
  car.group.updateMatrixWorld(true);
  const spot = doorSpot(car, new THREE.Vector3());
  const poses = createCrowdPoses(RESIDENTS);
  poses.shown[0] = 1;
  poses.activity[0] = activity;
  poses.activityClock[0] = clock;
  poses.x[0] = spot.x + at.x;
  poses.z[0] = spot.z + at.z;
  return { car, poses };
}

describe("given a client whose civilian is getting into or out of a car", () => {
  it("when she is half way through getting out, then the car's driver door stands open at the angle that poses her hand, and when the clip is over it is shut", () => {
    const { car, poses } = atTheDoor(ACTIVITY.carOut, HALF_OPEN_S);
    const doors = new OpenWorldClientDoors();
    doors.frame(poses, null, [car], LONG_FRAME_S);
    expect(car.doorHinge(DRIVER_SIDE).theta, "door angle mid-clip (rad)").toBeCloseTo(carDoorOpenness(ACTIVITY.carOut, HALF_OPEN_S) * CAR_DOOR.openRad, 6);
    expect(car.doorHinge(DRIVER_SIDE).theta, "open at all").toBeGreaterThan(0.1);
    poses.activityClock[0] = SHUT_S;
    doors.frame(poses, null, [car], LONG_FRAME_S);
    expect(car.doorHinge(DRIVER_SIDE).theta, "door angle after the clip").toBe(0);
  });

  it("when she gets into a car, then the same door follows her clip's clock", () => {
    const { car, poses } = atTheDoor(ACTIVITY.carIn, HALF_OPEN_S);
    new OpenWorldClientDoors().frame(poses, null, [car], LONG_FRAME_S);
    expect(car.doorHinge(DRIVER_SIDE).theta, "door angle mid-clip (rad)").toBeCloseTo(carDoorOpenness(ACTIVITY.carIn, HALF_OPEN_S) * CAR_DOOR.openRad, 6);
  });

  it.each([
    ["in", true, 1.1, 3],
    ["out", false, 0.9, 3],
  ] as const)("when a cop lets his suspect %s and this machine has his pose from the host 15 times a second, his clock in tenths, then the door goes without a jump, stands wide open from %d to %d s in while she passes, and is shut at the end", (_way, boarding, wideFrom, wideTo) => {
    const HOST_HZ = 15;
    /** The most a door goes in a frame (rad): a clip in jumps of a tenth of a second took it 0.2. */
    const MOST_IN_A_FRAME = 0.051;
    const { car, poses: cops } = atTheDoor(ACTIVITY.none, 0);
    const { poses } = atTheDoor(ACTIVITY.cuffed, HALF_OPEN_S);
    const [spotX, spotZ] = [cops.x[0]!, cops.z[0]!];
    const faces = car.yaw - DRIVER_SIDE * (Math.PI / 2);
    const doors = new OpenWorldClientDoors();
    const at = blankAtDoor();
    const seconds = PAIR_SECONDS[boarding ? "boarding" : "alighting"];
    let [last, longest] = [0, 0];
    for (let frame = 0; frame <= Math.round((seconds + 0.4) * FRAME_HZ); frame++) {
      const clock = frame / FRAME_HZ;
      if (frame % (FRAME_HZ / HOST_HZ) === 0) {
        copAtDoor(boarding, clock, at);
        cops.shown[0] = clock < seconds ? 1 : 0;
        cops.activity[0] = at.activity;
        cops.activityClock[0] = Math.round(at.clock * 10) / 10;
        cops.x[0] = spotX - at.back * detSin(faces);
        cops.z[0] = spotZ - at.back * detCos(faces);
        poses.activity[0] = boarding ? ACTIVITY.carInLed : ACTIVITY.carOutLed;
      }
      doors.frame(poses, cops, [car], 1 / FRAME_HZ);
      const angle = car.doorHinge(DRIVER_SIDE).theta;
      longest = Math.max(longest, Math.abs(angle - last));
      last = angle;
      if (clock > wideFrom && clock < wideTo) expect(Math.abs(angle), `wide open at ${clock.toFixed(2)} s (rad)`).toBeCloseTo(CAR_DOOR.openRad, 6);
    }
    expect(longest, "the furthest it went in a frame (rad)").toBeLessThan(MOST_IN_A_FRAME);
    expect(last, "shut at the end (rad)").toBe(0);
  });

  it("when she walks a street away from every car, then no car's door opens", () => {
    const { car, poses } = atTheDoor(ACTIVITY.carOut, HALF_OPEN_S, new THREE.Vector3(ELSEWHERE_M, 0, 0));
    new OpenWorldClientDoors().frame(poses, null, [car], LONG_FRAME_S);
    expect(car.doorHinge(DRIVER_SIDE).theta, "door angle with nobody at it (rad)").toBe(0);
  });

  it("when she is not shown or is doing something else, then the door stays shut", () => {
    const hidden = atTheDoor(ACTIVITY.carOut, HALF_OPEN_S);
    hidden.poses.shown[0] = 0;
    new OpenWorldClientDoors().frame(hidden.poses, null, [hidden.car], LONG_FRAME_S);
    expect(hidden.car.doorHinge(DRIVER_SIDE).theta, "door angle, civilian hidden (rad)").toBe(0);
    const talking = atTheDoor(ACTIVITY.talk, HALF_OPEN_S);
    new OpenWorldClientDoors().frame(talking.poses, null, [talking.car], LONG_FRAME_S);
    expect(talking.car.doorHinge(DRIVER_SIDE).theta, "door angle, civilian talking (rad)").toBe(0);
  });

  it("when the open world is left with a door open, then it is shut", () => {
    const { car, poses } = atTheDoor(ACTIVITY.carOut, HALF_OPEN_S);
    const doors = new OpenWorldClientDoors();
    doors.frame(poses, null, [car], LONG_FRAME_S);
    doors.release([car]);
    expect(car.doorHinge(DRIVER_SIDE).theta, "door angle after release (rad)").toBe(0);
  });
});
