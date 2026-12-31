import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FINE_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { FLAT_GROUND, setGround } from "../world/ground.ts";
import { applyDrive, idleDrive, type DriveInput } from "./car-drive.ts";
import type { DeformableCar } from "./car.ts";
import { makeCar } from "./ground-probe.test-util.ts";
import { HANDLING, type VehicleClassId } from "./vehicle-classes.ts";

const H = 1 / FINE_HZ;
/** The owner's snow and his realism slider. */
const SNOW = 0.35;
const REALISM = 0.25;
/** The truck of his report when he let go: how fast (m/s) it glided square to its nose, and its wheels turned past the road; and the speed under which a car stands. */
const GLIDE = 2.34;
const HIS_SPIN = 22;
const STANDS = 0.1;
const realism = HANDLING.realism;

beforeEach(() => {
  setGround(null);
  FLAT_GROUND.setSlick(SNOW);
  HANDLING.realism = REALISM;
});

afterEach(() => {
  FLAT_GROUND.setSlick(1);
  HANDLING.realism = realism;
});

function run(car: DeformableCar, seconds: number, input: Partial<DriveInput>, until: () => boolean = () => false): number {
  let slice = 0;
  for (; slice < seconds / H && !until(); slice++) {
    applyDrive(car, { ...idleDrive(), ...input }, H);
    car.integrate(H);
  }
  return slice * H;
}

/** A `cls` on snow, its foot down from a stand until its wheels spin freely. */
function spinning(cls: VehicleClassId): DeformableCar {
  const car = makeCar(cls);
  car.spawnFacing(0, 0, 0, 0);
  run(car, 1.5, { throttle: 1 });
  expect(car.drive.spinSpeed, "the wheels turn faster than the car goes (m/s)").toBeGreaterThan(3);
  return car;
}

const speedOf = (car: DeformableCar): number => hypot2(car.velocity.x, car.velocity.z);

describe("given a car on snow whose wheels still spin from the gas", () => {
  for (const cls of ["monster", "truck"] as const) {
    it(`when a ${cls} glides square to its nose with every pedal let go, as in the owner's report, then it stands within a second and a half`, () => {
      const car = makeCar(cls);
      car.spawnFacing(0, 0, 0, 0);
      run(car, 0.25, {});
      car.refreshBasis();
      car.velocity.copy(car.rightFlat).multiplyScalar(GLIDE);
      car.drive.spinSpeed = HIS_SPIN;
      const took = run(car, 3, {}, () => speedOf(car) < STANDS);
      expect(took, "seconds until it stands").toBeLessThanOrEqual(1.5);
    });
  }

  for (const cls of ["monster", "truck", "sedan", "muscle"] as const) {
    it(`when a ${cls}'s brake is pressed, then its wheels stop spinning within a third of a second`, () => {
      const car = spinning(cls);
      run(car, 1 / 3, { brake: 1 });
      expect(car.drive.spinSpeed, "the wheels' speed over the car's (m/s)").toBeLessThan(0.2);
    });
  }
});
