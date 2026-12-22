import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CrashEngine } from "./engine.ts";
import { benchRaceEngine } from "./engine-bench-headless.test-util.ts";
import { runSeconds } from "./engine-headless.test-util.ts";

describe("given a race on the real engine, its cars at many distances from the camera", () => {
  let engine: CrashEngine;
  beforeAll(async () => {
    engine = await benchRaceEngine();
    runSeconds(engine, 2);
  });
  afterAll(() => engine.dispose());

  it("when a frame is drawn, then the followed car's tyre hold reads every wheel move, and another car's may drift by 0.15 of a pixel at its distance, at most 8 mm", () => {
    const followed = engine["followedCar"]();
    expect(followed, "a car is followed").not.toBeNull();
    expect(followed!["holdDrift"], "the followed car's drift (m)").toBe(0);
    const pixels = engine["live"]().filter((car) => car !== followed).map((car) => ({ px: engine["skinPixels"](car), drift: car["holdDrift"] }));
    const seen = pixels.filter(({ px }) => px > 0 && px < Infinity);
    expect(seen.length, "other cars on screen").toBeGreaterThan(3);
    // The camera moves on after the frame's drifts are set, so the two agree to a twentieth of a millimetre.
    for (const { px, drift } of seen) expect(drift, `a car drawn ${px.toFixed(0)} px in radius`).toBeCloseTo(Math.min(0.008, (0.15 * 3.5) / px), 4);
  });
});
