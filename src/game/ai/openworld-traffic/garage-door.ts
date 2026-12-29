import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { GARAGE_DOOR } from "../../world/openworld/garage-bay.ts";
import type { TrafficCar } from "./traffic-ports.ts";

/** How far into the room (m, past the door) the truck's middle stands once it is in, a car on its hook behind it. */
export const BAY_DEEP = 10.5;
/** The door goes up for a truck this far (m) up the lane before it, and stays up until it is this far on. */
const COMES_FROM = 30;
const GONE_BY = 9;
/** The lane and the sidewalk before the door (m from it). */
const STREET_DEEP = 9.8;
/** A car whose middle is this near (m) the doorway is in it. */
const IN_DOORWAY = 3.6;
/** Up or down in this long (s). */
const ROLL_SECONDS = 3;

/** The garage's roller door. Each machine rolls its own by where the tow truck is, which every machine sees alike, so nothing is sent and one who joins late finds it as it is. */
export class GarageDoor {
  /** 0 down, 1 up. */
  open = 0;

  /** Once a step of `dt` s: `truck` the tow truck, undefined while none is out. */
  step(truck: TrafficCar | undefined, cars: readonly TrafficCar[], dt: number): void {
    const goesUp = truck !== undefined && !truck.stored && isWantedUp(truck);
    if (!goesUp && this.open > 0 && isDoorwayTaken(cars)) return;
    this.open = Math.max(0, Math.min(1, this.open + ((goesUp ? 1 : -1) * dt) / ROLL_SECONDS));
  }
}

function isWantedUp(truck: TrafficCar): boolean {
  const { x, z } = truck.group.position;
  const past = x - GARAGE_DOOR.x;
  const deep = z - GARAGE_DOOR.z;
  if (deep > 0) return Math.abs(past) < GARAGE_DOOR.width && (detCos(truck.yaw) < 0 || deep < BAY_DEEP - 1);
  return deep > -STREET_DEEP && past > -COMES_FROM && past < GONE_BY && detSin(truck.yaw) > -0.5;
}

function isDoorwayTaken(cars: readonly TrafficCar[]): boolean {
  for (let id = 0; id < cars.length; id++) {
    const car = cars[id]!;
    if (!car.stored && hypot2(car.group.position.x - GARAGE_DOOR.x, car.group.position.z - GARAGE_DOOR.z) < IN_DOORWAY) return true;
  }
  return false;
}
