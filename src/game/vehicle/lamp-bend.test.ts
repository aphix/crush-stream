import { describe, expect, it, vi } from "vitest";
import type { DeformableCar } from "./car.ts";
import { carInFitState } from "./fit-states.test-util.ts";

const bentLamps = (car: DeformableCar): number => car.lamps.filter(({ bend }) => bend.bent !== null).length;

/** The sedan after the hit, drawn once. */
function drawnWreck(): DeformableCar {
  const car = carInFitState("sedan", "corner hard");
  car.flushDeferredSkin();
  car.updateSkin();
  expect(bentLamps(car), "the control: the dent bent a lamp").toBeGreaterThan(0);
  return car;
}

describe("given a sedan whose left front corner a wall has crushed at 20 km/h", () => {
  // mutation: sed -i '/^    if (drawn === this.bentAt) return;/d' src/game/vehicle/car.ts
  it("when it is drawn again at rest, then no lamp is asked to follow the skin again", () => {
    const car = drawnWreck();
    const follows = car.lamps.map(({ bend }) => vi.spyOn(bend, "follow"));
    for (let frame = 0; frame < 3; frame++) car.updateSkin();
    expect(follows.map((follow) => follow.mock.calls.length)).toEqual([0, 0, 0, 0]);
  });

  // mutation: sed -i 's/^    } else if (this.standsAsBuilt()) {/    } else if (false) {/' src/game/vehicle/lamp-bend.ts
  it("when it is put back whole, then every lamp is its style's shared unit again", () => {
    const car = drawnWreck();
    car.resetVisual();
    car.updateSkin();
    expect(bentLamps(car)).toBe(0);
  });
});
