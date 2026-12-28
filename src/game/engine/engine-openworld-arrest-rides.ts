import { carDoorSpot, type DoorSpot } from "../ai/civilians/civilian-car-door.ts";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { CAR_STANDING_SPEED } from "../ai/openworld-crime/crime-constants.ts";
import { type Arrests, CAR_AWAITED } from "../ai/openworld-crime/arrests.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { CAR_STYLES } from "../vehicle/car-variants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { groundUnderCars } from "./engine-openworld-doors.ts";

/**
 * A client's patrol cars for the law's arrests: the host's cars are the engine's own, so a "slot" here is the car's index in the engine's list. `hear` seats and unseats the pairs the host's log says
 * boarded and left a car.
 */
export class ArrestRides {
  private readonly cars: () => readonly DeformableCar[];
  /** The newest crowd second a pair was handled at, and how many pairs of that second were. */
  private newestSeconds = -Infinity;
  private handledAtNewest = 0;

  constructor(cars: () => readonly DeformableCar[]) {
    this.cars = cars;
  }

  /** A client's law has no patrol car of its own to send: the two wait for the host's word. */
  carForArrest(): number {
    return CAR_AWAITED;
  }

  carIndexOf(car: number): number {
    return car;
  }

  doorSpot(car: number, out: DoorSpot): boolean {
    const live = this.cars()[car];
    if (live === undefined || live.stored) return false;
    const { x, z } = live.group.position;
    carDoorSpot(x, z, live.yaw, groundUnderCars(x, z), CAR_STYLES[live.style.id], out);
    out.feetY = groundUnderCars(out.x, out.z);
    return true;
  }

  isStill(car: number): boolean {
    const live = this.cars()[car];
    return live !== undefined && hypot2(live.velocity.x, live.velocity.z) < CAR_STANDING_SPEED;
  }

  /** The door is drawn by what the cop at it is seen to do, the host's or this law's (`OpenWorldClientDoors`): two who set it had it flap. */
  openDoor(): void {}

  /** The host's car drives itself: there is nothing to tell it. */
  convey(): boolean {
    return true;
  }

  finishRide(): void {}

  /** Once a frame on a client, with the law's own crowd second `seconds`: the host's words of the cars that come, are boarded, crash and are left, by the door or in a break, that it has reached and not yet handled. A car this peer lacks, or an arrest its law is not leading (a player's by `playerSubject` included), moves nobody. */
  hear(log: Float64Array, arrests: Arrests, seconds: number): void {
    let sameSecond = 0;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      const kind = log[at]!;
      const when = log[at + 2]!;
      const namesCar = kind === EVENT_KIND.arrestCar || kind === EVENT_KIND.arrestRide || kind === EVENT_KIND.arrestAlight || kind === EVENT_KIND.arrestWreck;
      if (kind !== EVENT_KIND.brokeOut && (!namesCar || log[at + EVENT_TRIPLE] !== kind || log[at + EVENT_TRIPLE + 2] !== when)) continue;
      const resident = log[at + 1]!;
      const car = namesCar ? log[at + EVENT_TRIPLE + 1]! : -1;
      if (namesCar) at += EVENT_TRIPLE;
      if (when < this.newestSeconds) continue;
      if (when > seconds) return;
      if (when > this.newestSeconds) {
        this.newestSeconds = when;
        this.handledAtNewest = 0;
        sameSecond = 0;
      }
      sameSecond++;
      if (sameSecond <= this.handledAtNewest) continue;
      this.handledAtNewest = sameSecond;
      if (kind === EVENT_KIND.arrestCar) arrests.carHeard(resident, car, when, seconds);
      else if (kind === EVENT_KIND.arrestRide) arrests.rideHeard(resident, car, when, seconds);
      else if (kind === EVENT_KIND.arrestWreck) arrests.wreckHeard(resident, when);
      else if (kind === EVENT_KIND.brokeOut) arrests.breakHeard(resident, when);
      else arrests.alight(car, when);
    }
  }
}
