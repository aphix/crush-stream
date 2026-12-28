import { hash01 } from "../../kernel/scalar.ts";
import { clearDrive, idleDrive, type DriveInput } from "../../vehicle/car-drive.ts";
import { blankAiCar, type AiCar } from "../derby-ai.ts";

/** How a car is driven when its driver has been shot at: as ever, to a stop, away from the shot, with no hands on the wheel, or so and with his foot stuck on the gas. */
export const WHEEL = { his: 0, stop: 1, flee: 2, limp: 3, stuck: 4 } as const;

/** With nobody steering, the wheel wanders off to one side: by at least and at most this much, over this long (s). */
const DRIFT = { least: 0.06, most: 0.2, seconds: 2.5 } as const;
const STUCK_GAS = 0.7;
const HARD_BRAKE = 0.8;
const DRIFT_SEED = 71;

/** Per traffic slot, who has the wheel after a shot (`WHEEL`) and where the shot came from. */
export class ShotWheels {
  readonly mode: Uint8Array;
  /** Where the shot came from, as the car a fleeing driver runs from. */
  readonly from: AiCar[];
  private readonly held: Float64Array;
  private readonly side: Float32Array;
  private readonly input: DriveInput = idleDrive();

  constructor(size: number) {
    this.mode = new Uint8Array(size);
    this.held = new Float64Array(size);
    this.side = new Float32Array(size);
    this.from = Array.from({ length: size }, (_, slot) => blankAiCar(slot));
  }

  take(slot: number, wheel: number, x: number, z: number, seconds: number): void {
    const from = this.from[slot]!;
    from.x = x;
    from.z = z;
    if (this.mode[slot] === wheel) return;
    // A foot that slides off the gas leaves the wheel where it was.
    const adrift = this.isAdrift(slot);
    this.mode[slot] = wheel;
    if (adrift && this.isAdrift(slot)) return;
    this.held[slot] = 0;
    const draw = hash01(slot + Math.floor(seconds), DRIFT_SEED);
    this.side[slot] = (draw < 0.5 ? -1 : 1) * (DRIFT.least + (DRIFT.most - DRIFT.least) * Math.abs(2 * draw - 1));
  }

  /** Nobody is driving. */
  isAdrift(slot: number): boolean {
    return this.mode[slot] === WHEEL.limp || this.mode[slot] === WHEEL.stuck;
  }

  /** The car waits for its driver or for no one: it is neither towed nor parked meanwhile. */
  holds(slot: number): boolean {
    return this.mode[slot] === WHEEL.stop || this.isAdrift(slot);
  }

  /** The input of a car nobody drives, for `dt` s. */
  adrift(slot: number, dt: number): DriveInput {
    this.held[slot] = this.held[slot]! + dt;
    const input = clearDrive(this.input);
    input.steer = this.side[slot]! * Math.min(1, this.held[slot]! / DRIFT.seconds);
    if (this.mode[slot] === WHEEL.stuck) input.throttle = STUCK_GAS;
    return input;
  }

  /** `drive` with the driver standing on the brakes. */
  braked(drive: DriveInput): DriveInput {
    drive.throttle = 0;
    drive.boost = false;
    drive.brake = Math.max(drive.brake, HARD_BRAKE);
    return drive;
  }

  reset(slot: number): void {
    this.mode[slot] = WHEEL.his;
  }
}
