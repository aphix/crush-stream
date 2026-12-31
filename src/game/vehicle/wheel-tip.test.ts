import { describe, expect, it } from "vitest";
import { launch, makeWorld } from "../contact/crash-scenarios.test-util.ts";
import { stepWorld } from "../engine/world-step.ts";
import { FINE_HZ } from "../kernel/constants.ts";
import { armedCar } from "../world/solid-parity.test-util.ts";
import { applyDrive, idleDrive } from "./car-drive.ts";
import type { VehicleClassId } from "./vehicle-classes.ts";

const SLICE = 1 / FINE_HZ;
const PEDALS = {
  "the gas": { ...idleDrive(), throttle: 1 },
  "no pedal": idleDrive(),
  "the brake": { ...idleDrive(), brake: 1 },
};
type Pedal = keyof typeof PEDALS;
/** Which tyres still stand, and how far the car leans off the others (rad). */
type Stance = { pitch: number; roll: number };
const ON_FRONT: Stance = { pitch: 0.35, roll: 0 };
const ON_REAR: Stance = { pitch: -0.35, roll: 0 };
const ON_LEFT: Stance = { pitch: 0, roll: 0.44 };
const ON_ALL: Stance = { pitch: 0, roll: 0 };

const degrees = (sine: number): number => (Math.asin(Math.max(-1, Math.min(1, sine))) * 180) / Math.PI;

/** A car of `cls` at 10 m/s stands as `stance` says, whole or a wreck whose engine runs, and its driver holds `pedal`: its nose's angle (degrees, up positive) after `seconds`. */
function noseAfter(cls: VehicleClassId, { pitch, roll }: Stance, pedal: Pedal, seconds: number, wreck = false): number {
  const car = armedCar(cls);
  launch(car, 0, 0, 0, 0, 10);
  const { world } = makeWorld([car], false, false);
  world.fine = SLICE;
  world.beforeSlice = null;
  const step = (input: (typeof PEDALS)[Pedal]): void => {
    applyDrive(car, input, SLICE);
    stepWorld(world, SLICE);
  };
  for (let slice = 0; slice < 24; slice++) step(PEDALS["no pedal"]);
  const { halfBase, wx } = car.frame;
  car.pitch = pitch;
  car.roll = roll;
  car.group.rotation.set(pitch, 0, roll, "YXZ");
  car.group.position.y += Math.abs(Math.sin(pitch) * halfBase) + Math.abs(Math.sin(roll) * wx[0]!);
  car.group.updateMatrixWorld(true);
  car.refreshBasis();
  if (wreck) car.deform.armMasses(car.group, car.velocity, car.angular);
  for (let slice = 0; slice < seconds * FINE_HZ; slice++) step(PEDALS[pedal]);
  return degrees(car.forward.y);
}

describe("given a monster truck at 10 m/s that stands on some of its tyres only", () => {
  const stances = [
    { name: "its front axle, the tail up", stance: ON_FRONT },
    { name: "its rear axle, the nose up", stance: ON_REAR },
    { name: "its two left tyres", stance: ON_LEFT },
  ];
  for (const { name, stance } of stances) {
    for (const wreck of [false, true]) {
      it(`when ${wreck ? "it is crashed, its engine still running, and" : "it"} stands on ${name}, then the gas brings the nose up and the brake takes it down against a foot off both`, () => {
        const nose = (pedal: Pedal): number => noseAfter("monster", stance, pedal, 0.3, wreck);
        const free = nose("no pedal");
        expect(nose("the gas") - free, "the gas (degrees up)").toBeGreaterThan(3);
        expect(nose("the brake") - free, "the brake (degrees up)").toBeLessThan(-3);
      });
    }
  }
});

describe("given a car on all four of its tyres", () => {
  for (const cls of ["sedan", "monster"] as const) {
    it(`when a ${cls}'s driver holds the gas or the brake, then its body stays level: nothing tips a car that stands`, () => {
      for (const pedal of ["the gas", "the brake"] as const) expect(Math.abs(noseAfter(cls, ON_ALL, pedal, 1)), pedal).toBeLessThan(0.1);
    });
  }
});

describe("given an ordinary car thrown onto its front axle or onto two side tyres", () => {
  for (const cls of ["sedan", "hatch", "truck"] as const) {
    it(`when a ${cls}'s driver holds any pedal, then it is back on its wheels within two seconds`, () => {
      for (const stance of [ON_FRONT, ON_LEFT]) for (const pedal of ["the gas", "no pedal", "the brake"] as const) expect(Math.abs(noseAfter(cls, stance, pedal, 2)), pedal).toBeLessThan(3);
    });
  }
});
