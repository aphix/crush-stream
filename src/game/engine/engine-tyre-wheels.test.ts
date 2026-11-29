import { beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { MARK_SLIP } from "../present/engine-marks.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

const FRAME = 1 / FRAME_HZ;
/** The speed (m/s) a car is shoved sideways at: well over a rear wheel's mark threshold at full grip. */
const SHOVE = 10;

let engine: CrashEngine;

beforeAll(async () => {
  stubBrowser();
  engine = await bootEngine();
});

/** Car 0 shoved sideways every frame for half a second; the greatest slip any of its four wheels read, and whether one stood on a surface. */
function shoved(): { slip: number; grounded: boolean } {
  const car = engine["live"]()[0]!;
  let slip = 0;
  let grounded = false;
  for (let f = 0; f < FRAME_HZ / 2; f++) {
    car.velocity.set(-car.fwdFlat.z * SHOVE, car.velocity.y, car.fwdFlat.x * SHOVE);
    engine.advance(FRAME, { frameDt: FRAME });
    const wheels = engine["cine"].marks.wheels;
    for (let k = 0; k < 4; k++) {
      slip = Math.max(slip, wheels.slip[k]!);
      grounded ||= wheels.surface[k] !== 255;
    }
  }
  return { slip, grounded };
}

describe("given a car shoved sideways in the open", () => {
  it("when the effects tier is high, then its wheels read slip over the skid marks' threshold", () => {
    engine.setFxTier("high");
    const read = shoved();
    expect(read.grounded, "a wheel stands on a surface").toBe(true);
    expect(read.slip, "the slip its wheels read").toBeGreaterThan(MARK_SLIP);
  });

  it("when the effects tier is off and audio is on, then the tyre voices still read the same slip: the marks' wheel state is not a graphics setting", () => {
    engine.setFxTier("off");
    engine.audioOn = true;
    try {
      const read = shoved();
      expect(read.grounded, "a wheel stands on a surface").toBe(true);
      expect(read.slip, "the slip its wheels read").toBeGreaterThan(MARK_SLIP);
    } finally {
      engine.audioOn = false;
    }
  });

  it("when the effects tier is off and audio is off, then no wheel is read: that tier costs nothing for the tyre voices nobody hears", () => {
    engine.setFxTier("off");
    engine.audioOn = false;
    shoved();
    expect(engine["cine"].marks.describes(engine["live"]()), "the wheel state describes the cars").toBe(false);
  });
});
