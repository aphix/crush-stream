import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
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

  it("when the effects tier changes in the middle of a slide, then the wheels keep their slip, and the first frame after it still reads the slide: a tier change wipes the marks, not what the tyre voices hear", () => {
    engine.setFxTier("high");
    engine.audioOn = true;
    try {
      shoved();
      const marks = engine["cine"].marks;
      expect(marks.wheels.slip[2], "control: the rear wheel was sliding").toBeGreaterThan(MARK_SLIP);
      const slid = marks.wheels.slip[2]!;
      engine.setFxTier("low");
      expect(marks.wheels.slip[2], "its slip after the tier change").toBe(slid);
      expect(marks.describes(engine["live"]()), "the wheel state still describes the cars").toBe(true);
      const car = engine["live"]()[0]!;
      car.velocity.set(-car.fwdFlat.z * SHOVE, car.velocity.y, car.fwdFlat.x * SHOVE);
      engine.advance(FRAME, { frameDt: FRAME });
      expect(marks.wheels.slip[2], "its slip a frame later").toBeGreaterThan(MARK_SLIP);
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

/** Frame lengths (s) of 0.12 to 1.1 display frames: they run none to four slices each, the time owed on one frame stepped on the next. */
const UNEVEN = [1, 0.3, 0.65, 0.12, 0.85, 0.12, 0.5, 1.1].map((share) => share * FRAME);
/** Sideways creep (m/s) under a rear wheel's mark threshold (`SLIDE_START` 2.3 at grip 1): a straight cruise's, not a slide. */
const CREEP = 1.2;

/** Car 0 cruising at 20 m/s along its heading with `CREEP` sideways, frames of `UNEVEN` lengths for 2 s; the greatest slip its four wheels read on any frame. */
function cruised(): number {
  const car = engine["live"]()[0]!;
  engine.pace.pin = false;
  let slip = 0;
  for (let f = 0; f < 2 * FRAME_HZ; f++) {
    const dt = UNEVEN[f % UNEVEN.length]!;
    car.velocity.set(car.fwdFlat.x * 20 - car.fwdFlat.z * CREEP, car.velocity.y, car.fwdFlat.z * 20 + car.fwdFlat.x * CREEP);
    engine.advance(dt, { frameDt: dt });
    const wheels = engine["cine"].marks.wheels;
    for (let k = 0; k < 4; k++) slip = Math.max(slip, wheels.slip[k]!);
  }
  engine.pace.pin = null;
  return slip;
}

describe("given a car cruising with a small sideways creep and frames that run unequal slice counts", () => {
  it("when the effects tier is high, then no wheel reads slip over the skid marks' threshold: marks, smoke and squeal all read the same slip", () => {
    engine.setFxTier("high");
    expect(cruised(), "the greatest slip of its four wheels").toBeLessThanOrEqual(MARK_SLIP);
  });
});

/** The wheel whose mark is followed: the rear left. */
const REAR_LEFT = 2;
/** Frames this much shorter than `UNEVEN`'s: most fall inside the sim's last step. */
const FAST_SCREEN = 8;
/** Frames before the reading, and read. */
const SETTLE_FRAMES = 20;
const READ_FRAMES = 80;
/** The speed (m/s) the car rolls straight ahead at: a tenth of a second of it stays on the disc. */
const ROLL = 20;

/** The time scales the rows run at: full speed, and a crash's slow motion (`IMPACT_SCALE`), in which the shortest frames are too short to read a wheel on. */
const PLAYED = [
  { at: "at full speed", scale: 1, unread: 0 },
  { at: "in a crash's slow motion", scale: 0.032, unread: 20 },
] as const;

/** Car 0 rolling straight at time scale `scale` on a screen far faster than the sim: over the frames read, the farthest (m) the place a mark ends at and smoke is born at stood from its rear left wheel as drawn, the frames that place moved on, those that ran no sim step, and the slowest and fastest that wheel read (m/s). */
function rolledOnFastScreen(scale: number): { off: number; moved: number; idle: number; slowest: number; fastest: number } {
  engine.setFxTier("high");
  Object.assign(engine["clock"], { timeScale: scale, targetScale: scale, userTimeScale: scale });
  const car = engine["live"]()[0]!;
  car.spawnFacing(0, 30, 0, 0);
  const wheels = engine["cine"].marks.wheels;
  const drawn = new THREE.Vector3();
  const render = vi.spyOn(engine["cine"], "render").mockImplementation(() => void drawn.copy(car.wheels[REAR_LEFT]!.position).applyQuaternion(car.group.quaternion).add(car.group.position));
  const read = { off: 0, moved: 0, idle: 0, slowest: Infinity, fastest: 0 };
  try {
    for (let f = -SETTLE_FRAMES; f < READ_FRAMES; f++) {
      const x = wheels.px[REAR_LEFT]!;
      const z = wheels.pz[REAR_LEFT]!;
      const dt = UNEVEN[(f + SETTLE_FRAMES) % UNEVEN.length]! / FAST_SCREEN;
      car.velocity.set(car.fwdFlat.x * ROLL, car.velocity.y, car.fwdFlat.z * ROLL);
      engine.advance(dt, { frameDt: dt });
      if (f < 0) continue;
      read.off = Math.max(read.off, hypot2(wheels.px[REAR_LEFT]! - drawn.x, wheels.pz[REAR_LEFT]! - drawn.z));
      if (wheels.px[REAR_LEFT] !== x || wheels.pz[REAR_LEFT] !== z) read.moved++;
      if (engine.pace.stepped === 0) read.idle++;
      const speed = hypot2(wheels.vx[REAR_LEFT]!, wheels.vz[REAR_LEFT]!);
      read.slowest = Math.min(read.slowest, speed);
      read.fastest = Math.max(read.fastest, speed);
    }
  } finally {
    render.mockRestore();
    Object.assign(engine["clock"], { timeScale: 1, targetScale: 1, userTimeScale: null });
  }
  return read;
}

describe("given a car rolling on a screen that draws several frames to a sim step", () => {
  for (const { at, scale, unread } of PLAYED) {
    it(`when each frame is drawn ${at}, then a mark ends under the tyre as drawn, never a step ahead, and moves on with it every frame long enough to read`, () => {
      const read = rolledOnFastScreen(scale);
      expect(read.idle, "control: frames that ran no sim step").toBeGreaterThan(READ_FRAMES / 4);
      expect(read.off, "the mark's end off the drawn wheel (m)").toBeLessThan(0.002);
      expect(read.moved, "frames the mark's end moved on").toBe(READ_FRAMES - unread);
    });

    it(`when frames of uneven length are drawn ${at}, then the wheel reads the speed the car rolls at on every one of them`, () => {
      const read = rolledOnFastScreen(scale);
      expect(read.slowest, "the slowest it read (m/s)").toBeGreaterThan(ROLL - 2);
      expect(read.fastest, "the fastest it read (m/s)").toBeLessThan(ROLL + 2);
    });
  }
});
