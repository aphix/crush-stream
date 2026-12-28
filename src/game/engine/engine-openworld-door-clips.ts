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

/** The doors of a car, by x sign: its driver's, and the one across from it. */
const SIDES = [DRIVER_SIDE, -DRIVER_SIDE] as const;

const _spot = new THREE.Vector3();

/**
 * The doors of the cars that civilians get into and out of, swung on a client: a door a clip swings (`setClipDoor`) is the one open door the host's snapshots leave out. Here it is opened by the clip
 * the client sees: the car whose door, on the side she uses (`farDoor`), the civilian stands at, at the clip's angle (`carDoorOpenness`, the same one that poses her hand; a cop's, with a suspect to let in or out, `copDoorOpenness`), and shut
 * once nobody is at it. Local drawing; nothing the sim reads.
 */
export class OpenWorldClientDoors {
  private readonly set = new Float64Array(MAX_CARS * SIDES.length);
  private readonly wanted = new Float64Array(MAX_CARS * SIDES.length);

  /** Once a frame of `wallDt` s on a client: `cars` are the live cars, `poses` the crowd as drawn and `cops` the foot cops (null: none). A door two are at stands as far open as either's clip has it. */
  frame(poses: CrowdPoses, cops: CrowdPoses | null, cars: readonly DeformableCar[], wallDt: number): void {
    const known = Math.min(cars.length, MAX_CARS);
    const most = SWING_RATE * wallDt;
    this.wanted.fill(0);
    this.want(poses, false, cars, known);
    if (cops !== null) this.want(cops, true, cars, known);
    for (let door = 0; door < known * SIDES.length; door++) {
      const want = this.wanted[door]!;
      const gap = want - this.set[door]!;
      if (gap === 0 || (Math.abs(gap) < ANGLE_STEP_RAD && want !== 0)) continue;
      this.set[door] = Math.abs(gap) <= most ? want : this.set[door]! + Math.sign(gap) * most;
      cars[Math.floor(door / SIDES.length)]!.setClipDoor(SIDES[door % SIDES.length]!, this.set[door]!);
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
      const far = areCops ? 0 : poses.farDoor[person]!;
      const car = this.carAt(poses.x[person]!, poses.z[person]!, SIDES[far]!, cars, known);
      const door = car * SIDES.length + far;
      if (car >= 0) this.wanted[door] = Math.max(this.wanted[door]!, openness * CAR_DOOR.openRad);
    }
  }

  /** The car in play whose door's spot on side `side` is nearest (x, z) and within `DOOR_MATCH_M`; -1 for none. */
  private carAt(x: number, z: number, side: number, cars: readonly DeformableCar[], known: number): number {
    let best = -1;
    let bestGap = DOOR_MATCH_M;
    for (let at = 0; at < known; at++) {
      const car = cars[at]!;
      if (!inPlay(car) || hypot2(car.group.position.x - x, car.group.position.z - z) > CAR_PRECHECK_M) continue;
      doorSpot(car, _spot, side);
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
    for (let door = 0; door < known * SIDES.length; door++) {
      if (this.set[door] === 0) continue;
      cars[Math.floor(door / SIDES.length)]!.setClipDoor(SIDES[door % SIDES.length]!, 0);
      this.set[door] = 0;
    }
  }
}
