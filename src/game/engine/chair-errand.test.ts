import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { carDoorSpot, type DoorSpot } from "../ai/civilians/civilian-car-door.ts";
import { NO_PLACE } from "../ai/civilians/civilian-constants.ts";
import { FRAME_SECONDS, newCrowd, shownResident, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { TRIP } from "../ai/openworld-traffic/traffic-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { CAR_STYLES } from "../vehicle/car-variants.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { ChairErrand } from "./chair-errand.ts";

const MAP = buildFixtureMap();
const CAR = 3;
/** The space is this far (m) ahead of where his car waits, and this far to its right. */
const SPACE = { ahead: 8, right: 2.4 };

/** Somebody whose car waits short of the space his chair is in: `isRowOut` whether his own row has him on his feet, where the crowd has him. */
function homecoming(isRowOut: boolean) {
  const crowd = newCrowd(MAP);
  let seconds = stepUntilShown(crowd);
  const owner = shownResident(crowd);
  const { poses } = crowd;
  const car = { group: { position: new THREE.Vector3(poses.x[owner]! + 9, 0, poses.z[owner]! + 4) } as THREE.Group, style: CAR_STYLES.sedan, yaw: 0 };
  if (!isRowOut) poses.shown[owner] = 0;
  const chair = { x: car.group.position.x - SPACE.right, z: car.group.position.z + SPACE.ahead, stands: true, dropped: null as { x: number; z: number } | null };
  const said = { haltsFor: NO_PLACE, driverOut: -1, trip: TRIP.driving as number, abandoned: -1, widestDoor: 0, door: 0 };
  const errand = new ChairErrand(crowd, {
    haltFor: (resident) => void (said.haltsFor = resident),
    haltedCar: () => (said.haltsFor === owner ? CAR : -1),
    driverOut: (id) => void (said.driverOut = id),
    tripOf: () => said.trip,
    abandon: (id) => void (said.abandoned = id),
    car: () => car,
    doorSpot: (_: number, out: DoorSpot) => {
      carDoorSpot(car.group.position.x, car.group.position.z, car.yaw, 0, CAR_STYLES.sedan, out);
      return true;
    },
    openDoor: (_, radians) => {
      said.door = radians;
      said.widestDoor = Math.max(said.widestDoor, radians);
    },
  });
  const inHand = {
    isThere: () => chair.stands,
    take: () => void (chair.stands = false),
    drop: (x: number, z: number) => void (chair.dropped = { x, z }),
  };
  /** One frame; what he is drawn doing after it. */
  const frame = (): void => {
    seconds += FRAME_SECONDS;
    crowd.step(seconds, [], true);
    if (!isRowOut) poses.shown[owner] = 0;
    errand.step(FRAME_SECONDS);
  };
  const run = (until: () => boolean, most = 90): boolean => {
    for (let spent = 0; spent < most; spent += FRAME_SECONDS) {
      frame();
      if (until()) return true;
    }
    return false;
  };
  return { crowd, poses, owner, car, chair, said, errand, inHand, run, frame };
}

describe("given somebody whose own chair stands in the space he comes home to, with others looking on", () => {
  it("when his car waits short of it, then he gets out by its door, walks round its front to the chair, takes it and gets in with it, and is out of sight while it parks", () => {
    const s = homecoming(false);
    s.errand.expect(s.owner, s.chair.x, s.chair.z, s.inHand);
    expect(s.said.haltsFor, "whose car stops short").toBe(s.owner);
    expect(s.said.driverOut, "the car with nobody in it").toBe(CAR);
    let nearest = Infinity;
    let through = 0;
    const { dims } = s.car.style;
    expect(
      s.run(() => {
        const across = Math.abs(s.poses.x[s.owner]! - s.car.group.position.x);
        const along = Math.abs(s.poses.z[s.owner]! - s.car.group.position.z);
        if (s.poses.shown[s.owner] === 1 && s.poses.activity[s.owner] === ACTIVITY.none && across < dims.width / 2 && along < dims.wheelbase / 2) through++;
        nearest = Math.min(nearest, hypot2(s.poses.x[s.owner]! - s.chair.x, s.poses.z[s.owner]! - s.chair.z));
        return !s.chair.stands;
      }),
      "he takes it",
    ).toBe(true);
    expect(nearest, "he stood at it (m)").toBeLessThan(0.7);
    expect(s.poses.held[s.owner], "in his hand").toBe(HELD.lawnChair);
    expect(s.run(() => s.said.driverOut === -1), "he is in again").toBe(true);
    expect(through, "steps on which he walked through his car").toBe(0);
    expect(s.said.widestDoor, "the door swung (rad)").toBeGreaterThan(0.7);
    expect(s.said.door, "and is shut").toBe(0);
    expect(s.said.haltsFor, "his car goes on").toBe(NO_PLACE);
    s.frame();
    expect(s.poses.shown[s.owner], "while it parks").toBe(0);
    s.said.trip = TRIP.parked;
    s.frame();
    expect(s.errand.isOut, "his row has him again").toBe(false);
  });

  it("when his row has him on his feet nearby before the car is there, then he fetches it on foot and brings it to where his row has him, without a jump", () => {
    const s = homecoming(true);
    s.errand.expect(s.owner, s.chair.x, s.chair.z, s.inHand);
    expect(s.said.driverOut, "nobody gets out of a car").toBe(-1);
    let x = s.poses.x[s.owner]!;
    let z = s.poses.z[s.owner]!;
    let farthest = 0;
    expect(
      s.run(() => {
        farthest = Math.max(farthest, hypot2(s.poses.x[s.owner]! - x, s.poses.z[s.owner]! - z));
        x = s.poses.x[s.owner]!;
        z = s.poses.z[s.owner]!;
        return !s.errand.isOut;
      }),
      "he is back",
    ).toBe(true);
    expect(s.chair.stands, "the chair is his").toBe(false);
    expect(farthest, "the farthest he was moved in a frame (m)").toBeLessThan(0.25);
  });

  it("when he is hit on his way back with it, then he is put out there, the chair falls there and his car is nobody's", () => {
    const s = homecoming(false);
    s.errand.expect(s.owner, s.chair.x, s.chair.z, s.inHand);
    s.run(() => !s.chair.stands);
    s.run(() => s.poses.activity[s.owner] === ACTIVITY.none);
    const { x, z } = { x: s.poses.x[s.owner]!, z: s.poses.z[s.owner]! };
    s.crowd.befell!(s.owner, OUT_HOW.work);
    expect(s.errand.isOut).toBe(false);
    expect(s.said.abandoned, "his car").toBe(CAR);
    expect(hypot2(s.chair.dropped!.x - x, s.chair.dropped!.z - z), "the chair, from where he was (m)").toBeLessThan(0.1);
    expect(hypot2(s.poses.x[s.owner]! - x, s.poses.z[s.owner]! - z), "he, from where he was (m)").toBeLessThan(0.1);
  });

  it("when a player drives off in his car meanwhile, then he is left on his feet there", () => {
    const s = homecoming(false);
    s.errand.expect(s.owner, s.chair.x, s.chair.z, s.inHand);
    s.run(() => s.poses.activity[s.owner] === ACTIVITY.none);
    s.said.trip = TRIP.over;
    s.frame();
    expect(s.errand.isOut).toBe(false);
    expect(s.poses.shown[s.owner]).toBe(1);
    expect(s.said.abandoned, "the car is the player's").toBe(-1);
  });
});
