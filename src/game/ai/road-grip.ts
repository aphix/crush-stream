import { clamp } from "../kernel/scalar.ts";
import { DRIVE, type DriveInput } from "../vehicle/car-drive.ts";
import { GRIP_YAW_CAP } from "../vehicle/constants.ts";
import { assists, HANDLING, tyreGrip, type Assists, type ClassStats } from "../vehicle/vehicle-classes.ts";
import { SURFACE_IDS, SURFACES, type Surface } from "../world/catalog.ts";
import { activeGround } from "../world/ground.ts";

/** Of the turns, the braking and the slow work by the kerb of a dry road this much goes with the whole of the grip: on sheer ice (`Ground.slick` 0.25) a driver does all of it at half the pace. */
const EASES_OFF = 2 / 3;
/** Of the brake that ice or snow leaves a racer he counts on this much. */
const WARY = 0.7;
/** The assists' scratch (`assists` fills it): the guard reads the tyres' share of grip from it. */
const _assist: Assists = { grip: 1, slipCap: 0, catchRate: 0, scrub: 0, selfRight: 0 };
const _iced = new Map<Surface, Surface>(SURFACE_IDS.map((id) => [SURFACES[id], { ...SURFACES[id] }]));

/** `surf` as a driver finds it now: ice or snow on it (`Ground.slick`) leaves it no more grip than that. `surf` itself in the dry, else one object a surface, whose grip the next call may write. */
export function roadNow(surf: Surface): Surface {
  const { slick } = activeGround();
  if (slick >= surf.grip) return surf;
  const iced = _iced.get(surf)!;
  iced.grip = slick;
  return iced;
}

/** Steering authority on a surface: `applyDrive` scales the yaw rate by this (front-axle grip). */
function steerGrip(grip: number): number {
  return 0.45 + 0.55 * grip;
}

/** A class's full-lock yaw rate (rad/s) at `speed` on `surf` under its tyres, as `applyDrive` turns the car: less below 8 m/s, and scaled by the grip there (`steerGrip`). */
export function turnRate(cls: ClassStats, speed: number, surf: Surface): number {
  return cls.turn * (0.35 + 0.65 * Math.min(1, speed / 8)) * steerGrip(tyreGrip(cls.tyre, surf));
}

/** The sideways grip (m/s²) a class's tyres hold on `surf` with the assists on (`GUARD_GRIP_IDX`): what caps its yaw rate at a speed (`GRIP_YAW_CAP`). */
export function tyreHold(cls: ClassStats, surf: Surface): number {
  return cls.grip * tyreGrip(cls.tyre, surf) * assists(HANDLING.realism, _assist).grip;
}

/** What a driver leaves of his dry road's pace in a turn, of his braking and of his pace by the kerb, for the ice there is now: 1 in the dry. */
export function easeNow(): number {
  return 1 - EASES_OFF * (1 - activeGround().slick);
}

/** The share of a car's own brake that the road there is now lets it use (`DRIVE.iceBrake`): 1 in the dry. */
export function brakesLeft(): number {
  return 1 - DRIVE.iceBrake * (1 - activeGround().slick);
}

/** What of it a racer plans his stops by: 1 in the dry. Counting on all of it, a field on snow ran into one another's tails. */
export function brakesTrusted(): number {
  return activeGround().slick === 1 ? 1 : WARY * brakesLeft();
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
