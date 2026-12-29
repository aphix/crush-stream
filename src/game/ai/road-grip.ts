import { clamp } from "../kernel/scalar.ts";
import { DRIVE, type DriveInput } from "../vehicle/car-drive.ts";
import { GRIP_YAW_CAP } from "../vehicle/constants.ts";
import type { ClassStats } from "../vehicle/vehicle-classes.ts";
import { SURFACES, type Surface } from "../world/catalog.ts";
import { activeGround } from "../world/ground.ts";
import { turnRate, tyreHold } from "./race-ai.ts";

/** Of the turns, the braking and the slow work by the kerb of a dry road this much goes with the whole of the grip: on sheer ice (`Ground.slick` 0.25) a driver does all of it at half the pace. */
const EASES_OFF = 2 / 3;
const _iced: Surface = { ...SURFACES.asphalt };

/** `surf` as a driver finds it now: ice or snow on it (`Ground.slick`) leaves it no more grip than that. `surf` itself in the dry, else one object for all, good until the next call. */
export function roadNow(surf: Surface): Surface {
  const { slick } = activeGround();
  if (slick >= surf.grip) return surf;
  _iced.grip = slick;
  _iced.roll = surf.roll;
  _iced.paved = surf.paved;
  return _iced;
}

/** What a driver leaves of his dry road's pace in a turn, of his braking and of his pace by the kerb, for the ice there is now: 1 in the dry. */
export function easeNow(): number {
  return 1 - EASES_OFF * (1 - activeGround().slick);
}

/** The most (m/s²) the whole brake takes off a car on the road there is now: on ice it falls about as the square of a driver's ease. */
export function brakeNow(): number {
  const ease = easeNow();
  return DRIVE.brake * ease * ease;
}

/** On ice `out` turns the wheel no farther than the tires follow at `speed` m/s on `surf` (`roadNow`): past that the nose comes round no faster. Nothing in the dry. */
export function easeWheel(cls: ClassStats, speed: number, surf: Surface, out: DriveInput): void {
  if (activeGround().slick === 1) return;
  const most = (tyreHold(cls, surf) * GRIP_YAW_CAP) / (Math.max(1, speed) * turnRate(cls, speed, surf));
  if (most < 1) out.steer = clamp(out.steer, -most, most);
}
