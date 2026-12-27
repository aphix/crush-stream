import * as THREE from "three";
import { CAR_DOOR, carDoorOpenness } from "../ai/civilians/civilian-car-door.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { copDoorOpenness } from "../ai/openworld-crime/car-boarding.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { doorSpot, inPlay } from "./onfoot-doors.ts";

/** A civilian in a clip at a car stands within this far (m) of its driver door's spot; the nearest car's door within it is hers. */
const DOOR_MATCH_M = 1.8;
/** Cars farther than this (m) from a civilian cannot have her door in reach: they are not asked for their door's spot. */
const CAR_PRECHECK_M = 5;
/** A door angle (rad) closer than this to what it was set to is not set again. */
const ANGLE_STEP_RAD = 0.005;
/** A door goes to where the clip has it at this rate (rad/s) at most, over the clips' own 2.2: a cop's clock comes from the host 15 times a second in tenths of a second, and the door went in jumps of a quarter of its swing. */
const SWING_RATE = 3;

const _spot = new THREE.Vector3();

/**
 * The driver's doors of the cars that civilians get into and out of, swung on a client: a door a clip swings (`setClipDoor`) is the one open door the host's snapshots leave out. Here it is opened by the clip
 * the client sees: the car whose driver door the civilian stands at, at the clip's angle (`carDoorOpenness`, the same one that poses her hand; a cop's, with a suspect to let in or out, `copDoorOpenness`), and shut
 * once nobody is at it. Local drawing; nothing the sim reads.
 */
export class OpenWorldClientDoors {
  private readonly set = new Float64Array(MAX_CARS);
  private readonly wanted = new Float64Array(MAX_CARS);

  /** Once a frame of `wallDt` s on a client: `cars` are the live cars, `poses` the crowd as drawn and `cops` the foot cops (null: none). A door two are at stands as far open as either's clip has it. */
  frame(poses: CrowdPoses, cops: CrowdPoses | null, cars: readonly DeformableCar[], wallDt: number): void {
    const known = Math.min(cars.length, MAX_CARS);
    const most = SWING_RATE * wallDt;
    this.wanted.fill(0, 0, known);
    this.want(poses, false, cars, known);
    if (cops !== null) this.want(cops, true, cars, known);
    for (let car = 0; car < known; car++) {
      const want = this.wanted[car]!;
      const gap = want - this.set[car]!;
      if (gap === 0 || (Math.abs(gap) < ANGLE_STEP_RAD && want !== 0)) continue;
      this.set[car] = Math.abs(gap) <= most ? want : this.set[car]! + Math.sign(gap) * most;
      cars[car]!.setClipDoor(DRIVER_SIDE, this.set[car]!);
    }
  }

  /** The angles the clips of `poses` (`areCops`: the foot cops') want of the doors they are at. */
  private want(poses: CrowdPoses, areCops: boolean, cars: readonly DeformableCar[], known: number): void {
    for (let person = 0; person < poses.count; person++) {
      if (poses.shown[person] === 0) continue;
      const activity = poses.activity[person]!;
      const clock = poses.activityClock[person]!;
      const openness = areCops ? copDoorOpenness(activity, clock) : carDoorOpenness(activity, clock);
      if (openness === 0) continue;
      const car = this.carAt(poses.x[person]!, poses.z[person]!, cars, known);
      if (car >= 0) this.wanted[car] = Math.max(this.wanted[car]!, openness * CAR_DOOR.openRad);
    }
  }

  /** The car in play whose driver door's spot is nearest (x, z) and within `DOOR_MATCH_M`; -1 for none. */
  private carAt(x: number, z: number, cars: readonly DeformableCar[], known: number): number {
    let best = -1;
    let bestGap = DOOR_MATCH_M;
    for (let at = 0; at < known; at++) {
      const car = cars[at]!;
      if (!inPlay(car) || hypot2(car.group.position.x - x, car.group.position.z - z) > CAR_PRECHECK_M) continue;
      doorSpot(car, _spot);
      const gap = hypot2(_spot.x - x, _spot.z - z);
      if (gap >= bestGap) continue;
      bestGap = gap;
      best = at;
    }
    return best;
  }

  /** The open world is left: the doors this opened are shut. */
  release(cars: readonly DeformableCar[]): void {
    const known = Math.min(cars.length, MAX_CARS);
    for (let car = 0; car < known; car++) {
      if (this.set[car] === 0) continue;
      cars[car]!.setClipDoor(DRIVER_SIDE, 0);
      this.set[car] = 0;
    }
  }
}
