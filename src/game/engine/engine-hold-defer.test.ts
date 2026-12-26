import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { setGround } from "../world/ground.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

describe("given the real engine and a car drawn small, skinned every second frame", () => {
  let engine: CrashEngine;
  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine();
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  /** Radius on screen by car: `small` 30 px (skinned every second frame), every other 400 (every frame); no car followed but car 0; nothing hidden behind a solid. */
  function drawn(small: DeformableCar): void {
    const cars = engine["live"]();
    vi.spyOn(engine as unknown as { followedCar(): unknown }, "followedCar").mockReturnValue(cars[0]);
    vi.spyOn(engine["cover"], "hidden").mockReturnValue(false);
    vi.spyOn(engine as unknown as { skinPixels(car: unknown): number }, "skinPixels").mockImplementation((car) => (car === small ? 30 : 400));
  }

  /** What `car.setHoldDeferred` is told while `run` goes. */
  function told(car: DeformableCar, run: () => void): boolean[] {
    const waits: boolean[] = [];
    vi.spyOn(car, "setHoldDeferred").mockImplementation((waiting) => void waits.push(waiting));
    run();
    return waits;
  }

  it("when the skins are scheduled over two frames, then its tyre hold waits on the frame its skin is not written and runs on the other; a car skinned every frame never waits", () => {
    const cars = engine["live"]();
    drawn(cars[1]!);
    const small = told(cars[1]!, () => undefined);
    const near = told(cars[2]!, () => undefined);
    engine["scheduleSkins"](cars);
    engine["scheduleSkins"](cars);
    vi.restoreAllMocks();
    expect(small.filter(Boolean).length, "of two frames, one waits").toBe(1);
    expect(near, "a car skinned every frame").toEqual([false, false]);
  });

  it("when the camera has moved and a hold is owed, then a small car whose skin is deferred keeps it owed, and a car that came to full rate has it laid", () => {
    const cars = engine["live"]();
    const small = cars[1]!;
    const grown = cars[2]!;
    drawn(small);
    for (const car of [small, grown]) {
      Object.defineProperty(car, "holdOwed", { value: true, configurable: true });
      car.deform.skinDeferred = true;
    }
    const smallWaits = told(small, () => undefined);
    const grownWaits = told(grown, () => undefined);
    const settled = vi.spyOn(grown, "settleHold").mockImplementation(() => undefined);
    engine["flushVisibleSkins"]();
    vi.restoreAllMocks();
    for (const car of [small, grown]) delete (car as { holdOwed?: boolean }).holdOwed;
    expect(smallWaits, "a small car with its skin deferred: its hold stays owed").toEqual([true]);
    expect(grownWaits, "a car at full rate: its hold is laid").toEqual([false]);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  // mutation: sed -i 's/car !== followed \&\& this.lodStride\[i\] !== 0 \&\& holdWaits/car !== followed \&\& holdWaits/' src/game/engine/engine.ts
  it("when the camera's move has just brought a small car into view whose skin is deferred and whose hold is owed, then the hold is laid before it is drawn", () => {
    const cars = engine["live"]();
    const small = cars[1]!;
    drawn(small);
    vi.spyOn(small, "holdOwed", "get").mockReturnValue(true);
    // Off camera as the frame was scheduled.
    engine["lodStride"][1] = 0;
    small.deform.skinDeferred = true;
    const waits = told(small, () => undefined);
    engine["flushVisibleSkins"]();
    vi.restoreAllMocks();
    expect(waits, "whether its hold still waits").toEqual([false]);
  });

  it("when the camera has moved and a car's parts are owed, then a car no camera sees is told so and keeps them owed, and a seen one is told so and has them settled", () => {
    const cars = engine["live"]();
    const away = cars[1]!;
    const seen = cars[2]!;
    vi.spyOn(engine as unknown as { followedCar(): unknown }, "followedCar").mockReturnValue(cars[0]);
    vi.spyOn(engine["cover"], "hidden").mockReturnValue(false);
    vi.spyOn(engine as unknown as { skinPixels(car: unknown): number }, "skinPixels").mockImplementation((car) => (car === away ? 0 : 400));
    const told: [DeformableCar, boolean][] = [];
    const settled: DeformableCar[] = [];
    for (const car of [away, seen]) {
      vi.spyOn(car, "partsOwed", "get").mockReturnValue(true);
      vi.spyOn(car, "setHoldDeferred").mockImplementation((_waiting, unseen) => void told.push([car, unseen === true]));
      vi.spyOn(car, "settleParts").mockImplementation(() => void settled.push(car));
    }
    for (const car of [away, seen]) {
      expect(car.deform.skinOwed, "control: no skin owed").toBe(false);
      expect(car.holdOwed, "control: no hold owed").toBe(false);
    }
    engine["flushVisibleSkins"]();
    vi.restoreAllMocks();
    expect(told.find(([car]) => car === away)?.[1], "no camera sees it").toBe(true);
    expect(told.find(([car]) => car === seen)?.[1], "a camera sees it").toBe(false);
    expect(settled, "both are asked to settle; the unseen one waits inside").toContain(seen);
  });
});
