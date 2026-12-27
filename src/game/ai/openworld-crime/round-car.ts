import { detCos, detSin } from "../../kernel/physics-core.js";
import { CAR_STYLES } from "../../vehicle/car-variants.ts";
import { DRIVER_SIDE } from "../../vehicle/constants.ts";
import { PARKING_SPACE } from "../../world/openworld/openworld-parking.ts";
import { CAR_DOOR } from "../civilians/civilian-car-door.ts";

/**
 * On foot between the sidewalk and the driver's door of a car parked at the kerb: the car stands between the two, so the way is round its nose, by the gap to the car in the next space. In the door spot's frame (m):
 * `ahead` toward the car's nose, `beyond` over the car toward the sidewalk.
 */
const [SEAT_X, , SEAT_Z] = CAR_STYLES.police.seats.front;
/** The car's middle line, and how far to each side of it its sides are, with a hand's width to spare. */
const MIDDLE = CAR_DOOR.outFromSeat + SEAT_X;
const HALF_WIDTH = 0.85;
/** The middle of the gap ahead of the car: half a kerb space ahead of the car's own middle. */
const GAP = CAR_DOOR.behindSeat - SEAT_Z + PARKING_SPACE / 2;
/** He is in the gap within this far (m) of its middle, and walks along the kerb and along the car's street side this far beyond the car's middle and out from the door spot. */
const IN_GAP = 0.2;
const KERB_LINE = MIDDLE + 1.5;
const STREET_LINE = -0.3;

/** Into `out`: where somebody at (`x`, `z`) walks next, `toDoor` or from it to the sidewalk, past the car whose door spot is (`doorX`, `doorZ`, `doorYaw`); false, `out` untouched, once the car is no longer in the way. */
export function roundCar(doorX: number, doorZ: number, doorYaw: number, x: number, z: number, toDoor: boolean, out: { x: number; z: number }): boolean {
  const cos = detCos(doorYaw);
  const sin = detSin(doorYaw);
  const ahead = DRIVER_SIDE * ((x - doorX) * cos - (z - doorZ) * sin);
  const beyond = (x - doorX) * sin + (z - doorZ) * cos;
  const isPast = toDoor ? beyond < 0 || (beyond < MIDDLE - HALF_WIDTH && ahead < GAP - IN_GAP) : beyond > KERB_LINE - IN_GAP;
  if (isPast) return false;
  const line = Math.abs(ahead - GAP) < IN_GAP === toDoor ? STREET_LINE : KERB_LINE;
  out.x = doorX + DRIVER_SIDE * GAP * cos + line * sin;
  out.z = doorZ - DRIVER_SIDE * GAP * sin + line * cos;
  return true;
}
