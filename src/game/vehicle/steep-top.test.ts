import { afterEach, describe, expect, it } from "vitest";
import { launch, makeWorld, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { setGround } from "../world/ground.ts";
import { mulberry32 } from "../world/placements.ts";
import { armedCar } from "../world/solid-parity.test-util.ts";
import { C_H, C_NX, C_NY, C_NZ, C_OWNER } from "../world/surfaces.ts";
import { slipsOffTop } from "./car-air-points.ts";
import { idleDrive } from "./car-drive.ts";
import type { VehicleClassId } from "./vehicle-classes.ts";

const ORDINARY = ["sedan", "hatch", "muscle", "police", "suv", "truck"] as const satisfies readonly VehicleClassId[];

/** Seeds of six piles without a monster truck; in the last a police car's tyre met the edge of a wreck's cabin and threw it up at 23 m/s. */
const PILES = [70, 128, 186, 244, 302, 360];

/** The fastest any car goes up (m/s) in the 3 s after `count` ordinary cars drive at each other from a ring, foot down. */
function fastestUp(count: number, seed: number): number {
  const random = mulberry32(seed);
  const cars = Array.from({ length: count }, (_, i) => {
    const car = armedCar(ORDINARY[Math.floor(random() * ORDINARY.length)]!);
    const angle = (2 * Math.PI * i) / count + (random() - 0.5) * 0.2;
    const out = 12 + 14 * random();
    const speed = 14 + 16 * random();
    launch(car, Math.sin(angle) * out, Math.cos(angle) * out, angle + Math.PI, -Math.sin(angle) * speed, -Math.cos(angle) * speed);
    return car;
  });
  const world = makeWorld(cars, false, false);
  for (const car of cars) world.pedals.set(car, { ...idleDrive(), throttle: 1 });
  let up = 0;
  for (let frame = 0; frame < 3 * FRAME_HZ; frame++) {
    tickWorld(world);
    for (const car of cars) up = Math.max(up, car.velocity.y);
  }
  return up;
}

describe("given twelve ordinary cars driven at each other from a ring, foot down", () => {
  afterEach(() => setGround(null));

  it("when they pile up, then none of them is thrown up: over six piles the fastest goes up at under 3 m/s", () => {
    for (const seed of PILES) expect(fastestUp(12, seed), `pile ${seed}: fastest upward speed (m/s)`).toBeLessThan(3);
  });
});

describe("given a car whose front left tyre is 3 cm in another car's top", () => {
  /** Whether that tyre stands on nothing, on a face whose normal looks up by `up` (1: flat). */
  function slips(cls: VehicleClassId, up: number, wrecks: boolean): boolean {
    const cars = [armedCar(cls), armedCar("sedan")];
    if (wrecks) for (const car of cars) car.deform.armMasses(car.group, car.velocity, car.angular);
    const hit = cars[0]!.wheelHit;
    hit[C_H] = 0.03;
    hit[C_NX] = Math.sqrt(1 - up * up);
    hit[C_NY] = up;
    hit[C_NZ] = 0;
    hit[C_OWNER] = 1;
    return slipsOffTop(cars[0]!, cars, 0);
  }

  it("when both are wrecks, then a sedan's tyre slips off a face as steep as a cabin's edge and stands on a flat one; a monster truck's holds on both", () => {
    expect(slips("sedan", 0.0002, true), "sedan, steep").toBe(true);
    expect(slips("sedan", 1, true), "sedan, flat").toBe(false);
    expect(slips("monster", 0.0002, true), "monster truck, steep").toBe(false);
    expect(slips("monster", 1, true), "monster truck, flat").toBe(false);
  });

  it("when both are whole, then a sedan's tyre holds on both: a car dropped on another passes it its sideways push", () => {
    expect(slips("sedan", 0.0002, false), "sedan, steep").toBe(false);
    expect(slips("sedan", 1, false), "sedan, flat").toBe(false);
  });
});
