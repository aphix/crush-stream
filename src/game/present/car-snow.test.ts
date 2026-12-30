import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { CarSnow } from "./car-snow.ts";

const DT = 1 / 20;
/** Frames a second of the fastest screens it is played on. */
const FAST_SCREEN = 240;

beforeEach(() => {
  MATERIAL_SNOW.value = 1;
  MATERIAL_SNOW.falls = false;
});
afterEach(() => {
  MATERIAL_SNOW.value = 0;
  MATERIAL_SNOW.falls = false;
});

/** One car that goes at `speed` m/s along x, and what `run` leaves on it. */
function oneCar(speed: number) {
  const car = Object.assign(Object.create(null) as DeformableCar, {
    stored: false,
    group: new THREE.Group(),
    velocity: new THREE.Vector3(speed, 0, 0),
    standingSnow: { value: 0 },
    setStandingSnow(share: number) {
      this.standingSnow.value = share;
    },
  });
  const snow = new CarSnow(1);
  const step = (dt: number): void => {
    car.group.position.addScaledVector(car.velocity, dt);
    snow.frame([car], dt);
  };
  const run = (seconds: number): number => {
    for (let frame = 0; frame < Math.round(seconds / DT); frame++) step(DT);
    return car.standingSnow.value;
  };
  return { car, run, step };
}

describe("given a city that lies in snow", () => {
  // mutation: sed -i 's/snow = speed < STANDS ? full : dusting;/snow = dusting;/' src/game/present/car-snow.ts
  it("when a car is first seen standing and another driving, then the one carries most of a cap and the other a dusting", () => {
    expect(oneCar(0).run(DT), "stood there").toBeGreaterThan(0.7);
    const driven = oneCar(12).run(DT);
    expect(driven, "driven").toBeGreaterThan(0.1);
    expect(driven, "driven").toBeLessThan(0.3);
  });

  // mutation: sed -i 's/ else snow -= (snow - dusting) .*/ else snow -= 0;/' src/game/present/car-snow.ts
  it("when a capped car drives off, then the wind takes the cap in half a minute and leaves the dusting", () => {
    const { car, run } = oneCar(0);
    run(1);
    car.velocity.x = 2;
    run(DT);
    car.velocity.x = 4;
    run(DT);
    expect(run(1), "a second off").toBeGreaterThan(0.6);
    car.velocity.x = 6;
    run(1);
    car.velocity.x = 8;
    expect(run(40)).toBeCloseTo(0.24, 1);
  });

  // mutation: sed -i 's/if (jolt > JOLT \* dt) snow -= jolt \* SHAKEN;/void jolt;/' src/game/present/car-snow.ts
  it("when a standing car is hit at 12 m/s, then its cap is gone at once", () => {
    const { car, run } = oneCar(0);
    run(1);
    car.velocity.x = 12;
    expect(run(DT)).toBeLessThan(0.05);
  });

  // mutation: sed -i 's/if (jolt > JOLT \* dt)/if (jolt > 2.5)/' src/game/present/car-snow.ts
  it("when it is hit so at 240 frames a second and in the slowest of slow motion, then as much is shaken off", () => {
    /** A blow of 5 m/s over 0.03 s of play, in frames of `dt` s of it: what is left of the cap. */
    const left = (dt: number): number => {
      const { car, run, step } = oneCar(0);
      run(1);
      const frames = Math.round(0.03 / dt);
      for (let frame = 0; frame < frames; frame++) {
        car.velocity.x += 5 / frames;
        step(dt);
      }
      return car.standingSnow.value;
    };
    const atOnce = left(0.03);
    expect(atOnce, "half a cap").toBeLessThan(0.5);
    expect(left(1 / FAST_SCREEN), "at 240 a second").toBeCloseTo(atOnce, 1);
    expect(left(0.032 / 60), "at 0.032 of the time").toBeCloseTo(atOnce, 1);
  });

  // mutation: sed -i 's/^        if (car !== undefined \&\& car.standingSnow.value !== 0) car.setStandingSnow(0);/        void 0;/' src/game/present/car-snow.ts
  it("when a capped car is in the store while the snow melts, then it comes out bare", () => {
    const { car, run } = oneCar(0);
    expect(run(1), "control: capped").toBeGreaterThan(0.7);
    car.stored = true;
    run(1);
    MATERIAL_SNOW.value = 0;
    run(1);
    car.stored = false;
    expect(run(1)).toBe(0);
  });

  // mutation: sed -i 's/ < TIPPED) snow -= dt \/ SLIDES;/ < TIPPED) void 0;/' src/game/present/car-snow.ts
  it("when it lies on its side, then the snow has slid off it within a second", () => {
    const { car, run } = oneCar(0);
    run(1);
    car.group.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    expect(run(1)).toBe(0);
  });

  // mutation: sed -i 's/(MATERIAL_SNOW.falls ? dt \/ GATHERS : 0)/0/' src/game/present/car-snow.ts
  it("when it was swept bare and stands, then it stays bare under a dry sky and gathers a cap while it snows", () => {
    const { car, run } = oneCar(0);
    run(1);
    car.velocity.x = 12;
    run(DT);
    car.velocity.x = 0;
    run(DT);
    expect(run(10), "a dry sky").toBe(0);
    MATERIAL_SNOW.falls = true;
    expect(run(60), "a minute of snowfall").toBeCloseTo(60 / 180, 1);
    expect(run(180), "and three more").toBeGreaterThan(0.7);
  });

  // mutation: sed -i 's/if (lies === 0 \&\& this.lay === 0) return;/if (lies === 0) return;/' src/game/present/car-snow.ts
  it("when the snow melts, then none is left on it", () => {
    const { run } = oneCar(0);
    run(1);
    MATERIAL_SNOW.value = 0;
    expect(run(DT)).toBe(0);
  });
});
