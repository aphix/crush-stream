import { describe, expect, it } from "vitest";
import { launch, makeCar } from "../contact/crash-scenarios.test-util.ts";
import { blankStrike, fell, runsDown, type FigureStrike } from "./figure-strike.ts";

/** A man standing at (x, z) as a sedan at the origin, its nose to +z, drives at `mps` and turns at `spin` rad/s: whether it runs him down, and his launch. */
function runDown(mps: number, spin: number, x: number, z: number): { down: boolean; strike: FigureStrike } {
  const car = makeCar("shape");
  launch(car, 0, 0, 0, 0, mps);
  car.angular.y = spin;
  return { down: runsDown(car, x, z, 0), strike: fell(car, 0, 0, x, 0, z, 0, 1, blankStrike()) };
}

/** Beside the tail, on the car's -x flank: a turn to +y sweeps the tail over him. */
const TAIL = { x: -1.05, z: -2 };
const NOSE = { x: 0.4, z: 2.2 };

describe("given a man standing beside a car", () => {
  // mutation: in figure-strike.ts `fell`, car.pointVelocity(_at.set(x, groundY, z), _v) -> _v.copy(car.velocity)
  it("when the car spins on the spot at 4 rad/s and its tail runs him down, then he is thrown away from it at 5 m/s or more, up and tumbling", () => {
    const { down, strike } = runDown(0, 4, TAIL.x, TAIL.z);
    expect(down, "run down").toBe(true);
    expect(Math.hypot(strike.vx, strike.vz), "his speed over the ground (m/s)").toBeGreaterThanOrEqual(5);
    expect(strike.vx, "away from the flank he stood at (m/s along x)").toBeLessThan(-5);
    expect(strike.vy, "his lift (m/s)").toBeGreaterThan(1);
    expect(Math.hypot(strike.wx, strike.wz), "his tumble (rad/s)").toBeGreaterThan(1);
  });

  // mutation: in figure-strike.ts `fell`, dx * dx + dz * dz <= CAR_REACH_SQUARED -> true
  it("when a guest throws him from the nearest car it knows, 15 m off and spinning at 4 rad/s as it drives at 5 m/s, then he leaves at the car's speed, not its spin's times the distance", () => {
    const { strike } = runDown(5, 4, -15, 0);
    expect(strike.vz, "along the car's way (m/s)").toBeCloseTo(5, 5);
    expect(Math.hypot(strike.vx, strike.vz), "his speed over the ground, its kick aside counted (m/s)").toBeLessThan(6);
  });

  // mutation: in figure-strike.ts, const LIFT_PER_MPS = 0.2 -> 0.1
  it("when the car drives straight into him at 12 m/s, then he leaves at its speed along its way, kicked off its centre line and lifted (guard)", () => {
    const { down, strike } = runDown(12, 0, NOSE.x, NOSE.z);
    expect(down, "run down").toBe(true);
    expect(strike.vx, "kicked aside (m/s)").toBeCloseTo(3.6, 5);
    expect(strike.vy, "lifted (m/s)").toBeCloseTo(2.4, 5);
    expect(strike.vz, "along the car's way (m/s)").toBeCloseTo(12, 5);
  });
});
