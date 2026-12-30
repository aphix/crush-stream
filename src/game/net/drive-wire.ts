import type { DeformableCar } from "../vehicle/car.ts";
import type { Reader, Writer } from "./codec.ts";

/** How a car is driven, as the host tells his guests behind every snapshot: this many bytes a car. */
export const DRIVE_BYTES = 4;

/** The first byte's bits; the four wheels that stand on something lie above them, a bit each (`DeformableCar.wheelsDown`). */
const BRAKES = 1;
const BOOSTS = 2;
const FLIES = 4;
const DRIFTS = 8;
const WHEELS_AT = 4;
/** Drift past which the driver holds a slide (`applyDrive`). */
const DRIFT_HELD = 0.05;
/** Steps of a pedal either way, and of a share that takes half a byte. */
const PEDAL_STEPS = 127;
const SHARE_STEPS = 15;

/** What of a car the four bytes hold. */
type Driven = Pick<DeformableCar, "drive" | "airborne" | "wheelsDown">;
type Moving = Pick<DeformableCar, "drive" | "velocity" | "angular">;

/** `share` (0-1) in half a byte. */
const packShare = (share: number): number => Math.round(Math.max(0, Math.min(1, share)) * SHARE_STEPS);

/**
 * `car`'s driving behind the snapshot. Not in it: the recorder writes a clip's keyframes with the same `writeSnapshot`, and a clip works this out by itself.
 */
export function writeDrive(w: Writer, car: Driven): void {
  const { drive } = car;
  w.u8((drive.brake > 0 ? BRAKES : 0) | (drive.boostK > 0 ? BOOSTS : 0) | (car.airborne ? FLIES : 0) | (drive.drift > DRIFT_HELD ? DRIFTS : 0) | ((car.wheelsDown & 15) << WHEELS_AT));
  w.u8(Math.round(Math.max(-1, Math.min(1, drive.throttle)) * PEDAL_STEPS) & 255);
  w.u8(packShare(drive.slide) | (packShare(drive.lock) << 4));
  w.u8(packShare(drive.spin) | (packShare(drive.ebrakeK) << 4));
}

/** Car `index`'s driving off the wire into `out`, as it came. */
export function readDrive(r: Reader, out: Uint8Array, index: number): void {
  for (let at = index * DRIVE_BYTES; at < (index + 1) * DRIVE_BYTES; at++) out[at] = r.u8();
}

/** `car` with nobody's foot on a pedal and its tires still: the last word of how it was driven is too old to go on by. Its fall stays: a jump of that is heard as a slam. */
export function showRest({ drive, velocity, angular }: Moving): void {
  drive.brake = 0;
  drive.boostK = 0;
  drive.drift = 0;
  drive.throttle = 0;
  drive.slide = 0;
  drive.lock = 0;
  drive.spin = 0;
  drive.spinSpeed = 0;
  drive.ebrakeK = 0;
  velocity.x = 0;
  velocity.z = 0;
  angular.set(0, 0, 0);
}

/** `car` driven as car `index` of `from` is: its lamps, sounds, marks and landing, and its player's bottle, read it as they do on the host. */
export function showDrive(from: Uint8Array, index: number, car: Driven): void {
  const at = index * DRIVE_BYTES;
  const { drive } = car;
  const flags = from[at]!;
  drive.brake = (flags & BRAKES) !== 0 ? 1 : 0;
  drive.boostK = (flags & BOOSTS) !== 0 ? 1 : 0;
  car.airborne = (flags & FLIES) !== 0;
  drive.drift = (flags & DRIFTS) !== 0 ? 1 : 0;
  car.wheelsDown = flags >> WHEELS_AT;
  drive.throttle = ((from[at + 1]! << 24) >> 24) / PEDAL_STEPS;
  drive.slide = (from[at + 2]! & 15) / SHARE_STEPS;
  drive.lock = (from[at + 2]! >> 4) / SHARE_STEPS;
  drive.spin = (from[at + 3]! & 15) / SHARE_STEPS;
  drive.ebrakeK = (from[at + 3]! >> 4) / SHARE_STEPS;
}
