import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { markInk } from "../present/audio-mix.ts";
import { MARK_SLIP } from "../present/engine-marks.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

const FRAME = 1 / FRAME_HZ;
/** The speed (m/s) the sliding car is moved sideways at: well over a rear wheel's mark threshold at full grip. */
const SLIDE_SPEED = 10;
/** Where car 0 stands in the live phase (z, m), the sideways step (m) car 1 is put from it as the reel starts, and the frames a reel runs to let a slip last two voice ticks. */
const STAND_Z = 40;
const BESIDE = 0.8;
const SLIDE_FRAMES = 40;

/** What the audio was handed on the last frame: the cars, the one with the priority, and whether their wheel state is current. */
type Heard = { cars: readonly DeformableCar[]; priority: DeformableCar | null; wheelsRead: boolean };

let engine: CrashEngine;
let cars: readonly DeformableCar[];

beforeAll(async () => {
  stubBrowser();
  engine = await bootEngine();
  engine.setFxTier("high");
  cars = engine["live"]();
});
afterAll(() => engine.dispose());

/** Live play for 0.3 s with car 0 standing at (0, STAND_Z) and car 1 20 m off, both facing the same way: the wheel pass has read the field's cars. */
function standLive(): void {
  cars[0]!.spawnFacing(0, STAND_Z, 0, 0);
  cars[1]!.spawnFacing(20, STAND_Z, 0, 0);
  for (let f = 0; f < 0.3 * FRAME_HZ; f++) engine.advance(FRAME, { frameDt: FRAME });
}

/**
 * The engine's frames with the reel stubbed as playing `reelCars` (the first is its focus), each step `step` clip seconds long: the cars stay as `each` leaves them (the reel runs no live sim).
 * The audio's frame is recorded, not run: headless it has no context. Returns what it was handed last.
 */
function playReel(reelCars: readonly DeformableCar[], frames: number, step: number, each: () => void): Heard {
  const reel = engine["highlights"];
  const audio = engine["audio"];
  const heard: Heard = { cars: [], priority: null, wheelsRead: false };
  const { frame, focus, aim, cars: reelsCars } = reel;
  reel.frame = () => ((reel.playing = true), step);
  reel.focus = () => reelCars[0]!;
  reel.cars = () => reelCars;
  reel.aim = () => {};
  audio.frame = (_dt, heardCars, priority, _rate, _live, _scene, _firstPerson, wheelsRead = false) => Object.assign(heard, { cars: heardCars, priority, wheelsRead });
  engine.audioOn = true;
  try {
    for (let f = 0; f < frames; f++) {
      each();
      engine.advance(FRAME, { frameDt: FRAME });
    }
  } finally {
    engine.audioOn = false;
    Reflect.deleteProperty(audio, "frame");
    reel.frame = frame;
    reel.focus = focus;
    reel.cars = reelsCars;
    reel.aim = aim;
    reel.playing = false;
  }
  return heard;
}

/** Car `car` moved sideways at `SLIDE_SPEED` for one frame. */
function slideSideways(car: DeformableCar): void {
  const dx = -car.fwdFlat.z;
  const dz = car.fwdFlat.x;
  car.velocity.set(dx * SLIDE_SPEED, car.velocity.y, dz * SLIDE_SPEED);
  car.group.position.x += dx * SLIDE_SPEED * FRAME;
  car.group.position.z += dz * SLIDE_SPEED * FRAME;
}

/** The squeal ink the four wheels of the car at `index` among the cars the audio hears carry, as the tyre voices read them, and how many of those wheels stand on a surface. */
function inkOf(index: number): { ink: number; grounded: number } {
  const wheels = engine["cine"].marks.wheels;
  let ink = 0;
  let grounded = 0;
  for (let k = 0; k < 4; k++) {
    ink += markInk(wheels.slip[index * 4 + k]!);
    if (wheels.surface[index * 4 + k] !== 255) grounded++;
  }
  return { ink, grounded };
}

describe("given a reel playing a car that slides sideways, its cars in the clip's order and not the field's", () => {
  it("when the reel runs, then the tyres of its focus car squeal: the audio is told the wheel state is of the cars it hears, and the focus car's four wheels carry ink", () => {
    standLive();
    const focus = cars[1]!;
    const heard = playReel([focus, cars[0]!], SLIDE_FRAMES, FRAME, () => slideSideways(focus));
    expect(heard.priority, "the reel's focus car is the one with the priority").toBe(focus);
    expect(heard.wheelsRead, "the wheel state is the heard cars'").toBe(true);
    const mine = inkOf(heard.cars.indexOf(focus));
    expect(mine.grounded, "its wheels stand on a surface").toBeGreaterThan(0);
    expect(mine.ink, "over one wheel at full ink, as a slide on all four reads").toBeGreaterThan(1);
    expect(inkOf(heard.cars.indexOf(cars[0]!)).ink, "the car standing still carries none").toBe(0);
  });

  it("when the reel stands still (a hold, a flight) after it slid, then the audio is told there is no wheel state to read and no wheel carries slip", () => {
    standLive();
    const focus = cars[1]!;
    const reelCars = [focus, cars[0]!];
    playReel(reelCars, SLIDE_FRAMES, FRAME, () => slideSideways(focus));
    const held = playReel(reelCars, 3, 0, () => {});
    expect(held.wheelsRead, "nothing current to read").toBe(false);
    expect(Math.max(inkOf(0).ink, inkOf(1).ink), "no ink is held").toBe(0);
  });
});

describe("given the wheel pass has read the field's cars and a reel then starts with another car in a slot", () => {
  it("when the reel's first frames run, then no wheel of its car reads slip from where the field's car stood: the slot's history is forgotten", () => {
    standLive();
    const standing = cars[0]!;
    const arrived = cars[1]!;
    // Car 1 comes to stand a step to the side of where car 0's wheels were read, as the reel's car takes slot 0.
    arrived.spawnFacing(-standing.fwdFlat.z * BESIDE, STAND_Z + standing.fwdFlat.x * BESIDE, 0, 0);
    const wheels = engine["cine"].marks.wheels;
    let worst = 0;
    playReel([arrived], 3, FRAME, () => {
      for (let k = 0; k < 4; k++) worst = Math.max(worst, wheels.slip[k]!);
    });
    for (let k = 0; k < 4; k++) worst = Math.max(worst, wheels.slip[k]!);
    expect(worst, "the greatest slip of slot 0's four wheels over the reel's first frames").toBeLessThanOrEqual(MARK_SLIP);
  });
});
