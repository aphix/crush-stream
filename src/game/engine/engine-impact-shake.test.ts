import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { CHASE } from "../present/drive-cam.ts";
import type { ContactHit } from "../scenes/engine-props.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

const FRAME = 1 / FRAME_HZ;

/** The parts of the engine this file reaches: the private rules it drives are the ones under test. */
type Reach = {
  seat: { mode: string; carIndex: number; view: string };
  view: { trauma: number; camera: THREE.PerspectiveCamera };
  clock: { phase: string };
  cine: { update(wallDt: number, simDt: number, cars: unknown[], followed: unknown, driving: boolean, velocityHits: boolean, zoomCar: null, watched: unknown): void };
  pairHit(a: number, b: number, hit: ContactHit): void;
  race: { grid: number[]; propHits: { wall(index: number, car: number, closing: number, x: number, z: number, nx: number, nz: number): void } };
  derbyHits: { wall(index: number, car: number, closing: number, x: number, z: number, nx: number, nz: number): void };
  derbyMode: boolean;
  live(): { group: THREE.Object3D; velocity: THREE.Vector3; speed: number; spawnFacing(x: number, z: number, yaw: number, speed: number): void; spawnSpeed: number }[];
};

describe("given the real engine and a hit on the car the camera follows", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let engine: CrashEngine;
  let e: Reach;
  const hit = (impulse: number): ContactHit => ({ impulse, contact: new THREE.Vector3(), normal: new THREE.Vector3(1, 0, 0) });
  /** One frame after `act`: the trauma it left (less the frame's own decay). */
  const after1 = (act: () => void): number => {
    e.view.trauma = 0;
    act();
    engine.advance(FRAME, { frameDt: FRAME });
    return e.view.trauma;
  };
  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine();
    e = engine as unknown as Reach;
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  it("when two cars meet head-on in the sandbox after its first crash, then the followed car's view shakes by the hit, and a view that follows nobody does not", () => {
    // Past the approach: the first crash's own kick (`beginCinematic`) is out of this, so what shakes is the later-hit rule alone.
    e.clock.phase = "aftermath";
    e.seat.mode = "drive";
    e.seat.carIndex = 0;
    e.seat.view = "third";
    engine["looping"] = false;
    const cars = e.live();
    for (const [k, car] of cars.entries()) {
      if (k < 2) {
        const dir = k === 0 ? 1 : -1;
        car.spawnFacing(-dir * 6, -dir * 0.3, (dir * Math.PI) / 2, 0);
        car.velocity.set(dir * 12, 0, 0);
        car.speed = 12;
      } else {
        car.spawnFacing(0, 30 + 4 * k, 0, 0);
        car.speed = 0;
      }
      car.spawnSpeed = car.speed;
    }
    let peak = 0;
    // 2.5 s: the hit's own slow-mo eases in before it (`laterImpact`), so the cars meet about 1.5 s in.
    for (let f = 0; f < 150; f++) {
      engine.advance(FRAME, { frameDt: FRAME });
      peak = Math.max(peak, e.view.trauma);
    }
    expect(peak, `a 24 m/s head-on shook the followed car's view to ${peak.toFixed(2)}`).toBeGreaterThan(0.3);
    e.seat.mode = "global";
    expect(after1(() => e.pairHit(0, 1, hit(24))), "no car followed").toBe(0);
    e.seat.mode = "drive";
  });

  it("when the race's followed car is hit by another car at 15 m/s, 1 m/s, or two others are, then it shakes by the hit, hardly at all, and not at all", () => {
    engine.toggleRace();
    engine.raceCommand({ type: "start" });
    for (let f = 0; f < 60 * 12; f++) engine.advance(FRAME, { frameDt: FRAME });
    const [a, b, c] = e.race.grid as [number, number, number];
    e.seat.mode = "drive";
    e.seat.carIndex = a;
    for (const view of ["third", "far", "first"]) {
      e.seat.view = view;
      const t = after1(() => e.pairHit(b, a, hit(15)));
      expect(t > 0.6 && t < 0.75, `${view}: a 15 m/s hit leaves trauma ${t.toFixed(2)}`).toBeTruthy();
    }
    expect(after1(() => e.pairHit(a, b, hit(1))), "a 1 m/s nudge").toBeLessThan(0.01);
    expect(after1(() => e.pairHit(b, c, hit(25))), "a hit between two other cars").toBe(0);
  });

  it("when the race's followed car meets a wall or prop at 15 m/s, then its view shakes, and when the strength knob is 0, it does not", () => {
    const [a, b] = e.race.grid as [number, number];
    e.seat.carIndex = a;
    e.seat.view = "third";
    const t = after1(() => e.race.propHits.wall(0, a, 15, 0, 0, 1, 0));
    expect(t, `wall hit leaves trauma ${t.toFixed(2)}`).toBeGreaterThan(0.6);
    expect(after1(() => e.race.propHits.wall(0, b, 15, 0, 0, 1, 0)), "another car's wall hit").toBe(0);
    engine.setKnob("cam.shake", 0);
    try {
      expect(after1(() => e.race.propHits.wall(0, a, 15, 0, 0, 1, 0)), "strength 0").toBe(0);
      expect(after1(() => e.pairHit(a, b, hit(15))), "strength 0, pair hit").toBe(0);
    } finally {
      engine.resetSetting("cam.shake");
    }
    expect(CHASE.shake).toBe(1);
  });

  it("when the derby's followed car hits a car or the arena wall at 15 m/s, then its view shakes", () => {
    engine.toggleDerby();
    for (let f = 0; f < 60 * 2; f++) engine.advance(FRAME, { frameDt: FRAME });
    expect(e.derbyMode, "the derby is on").toBeTruthy();
    e.seat.mode = "drive";
    e.seat.carIndex = 0;
    e.seat.view = "third";
    const pair = after1(() => e.pairHit(0, 1, hit(15)));
    const wall = after1(() => e.derbyHits.wall(0, 0, 15, 0, 0, 1, 0));
    expect(pair > 0.6 && wall > 0.6, `pair hit ${pair.toFixed(2)}, wall hit ${wall.toFixed(2)}`).toBeTruthy();
  });

  it("when the followed car's velocity jumps 12 m/s in a frame with the world's contacts not running (a netplay client), then its view shakes, and with them running the jump alone does not", () => {
    const cars = e.live();
    const followed = cars[0]!;
    const jump = (velocityHits: boolean): number => {
      e.view.trauma = 0;
      // Past the last hit's 0.3 s cool-down.
      for (let f = 0; f < 25; f++) e.cine.update(FRAME, FRAME, cars, followed, false, velocityHits, null, followed);
      followed.velocity.x += 12;
      e.cine.update(FRAME, FRAME, cars, followed, false, velocityHits, null, followed);
      return e.view.trauma;
    };
    expect(jump(false), "contacts running: the contact hooks own the shake").toBe(0);
    expect(jump(true), `client: trauma ${e.view.trauma.toFixed(2)}`).toBeGreaterThan(0.3);
  });

  it("when no car is followed, then the lens opens for a car that loses 12 m/s in a frame 10 m from the camera, and not for the same one 200 m off, nor for one that brakes beside it from 9.65 m/s within a frame of a whole second (time at 10)", () => {
    const cars = e.live();
    const car = cars[0]!;
    const { camera } = e.view;
    const opened = (metres: number, speed: number, simDt: number): number => {
      car.group.position.set(camera.position.x + metres, 0, camera.position.z);
      car.velocity.set(speed, 0, 0);
      for (let f = 0; f < 25; f++) e.cine.update(FRAME, simDt, cars, null, false, false, null, null);
      const before = camera.fov;
      car.velocity.set(0, 0, 0);
      e.cine.update(FRAME, simDt, cars, null, false, false, null, null);
      return camera.fov - before;
    };
    expect(opened(10, 12, FRAME), "a crash before the camera").toBeGreaterThan(0.5);
    expect(opened(200, 12, FRAME), "a crash across town").toBe(0);
    expect(opened(10, 9.65, 1), "a patrol car that brakes, time at 10").toBe(0);
  });
});
