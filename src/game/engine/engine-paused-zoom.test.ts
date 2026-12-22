import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { makeCar, runWall } from "../contact/crash-scenarios.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

/** How far (m) the wheel moves under the far car: less than the 8 mm its hold lets pass. */
const MOVE_M = 0.005;
const FAR_M = 60;
/** Inside the car's sphere, where no move passes. */
const NEAR_M = 3;

const drawnBody = (car: DeformableCar): Float32Array => Float32Array.from(car.body.geometry.getAttribute("position").array);

/** The most (m) any coordinate of two skins differs. */
function apart(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let most = 0;
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i]! - b[i]!));
  return most;
}

/** A sedan at rest 4 s after its nose hit a wall at 50 km/h, its skin held off its tyres. */
function wreck(): DeformableCar {
  const car = makeCar();
  runWall(50, 1, "front", { car, after: 4 });
  car.updateSkin();
  return car;
}

describe("given the real engine and a wreck drawn far off, one front wheel moved 5 mm since its skin was held over it", () => {
  let engine: CrashEngine;
  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine();
  });
  afterAll(() => {
    vi.restoreAllMocks();
    engine.dispose();
    setGround(null);
  });

  /** The camera `metres` off `at`, looking at it. */
  function lookFrom(at: THREE.Vector3, metres: number): void {
    const camera = engine["camera"];
    engine["renderer"].domElement.height = 600;
    camera.clearViewOffset();
    camera.aspect = 4 / 3;
    camera.updateProjectionMatrix();
    camera.position.set(at.x + metres, at.y + 0.6, at.z);
    camera.lookAt(at.x, at.y + 0.6, at.z);
    camera.updateMatrixWorld(true);
  }

  it("when the game is paused and the camera comes near, then the skin is held over the wheel where it stands now, and from far off it is left as it was", () => {
    const car = wreck();
    const twin = wreck();
    vi.spyOn(engine as unknown as { live(): DeformableCar[] }, "live").mockReturnValue([car]);
    vi.spyOn(engine as unknown as { followedCar(): DeformableCar | null }, "followedCar").mockReturnValue(null);
    const at = car.group.position;
    const before = drawnBody(car);
    lookFrom(at, FAR_M);
    engine["scheduleSkins"]([car]);
    for (const each of [car, twin]) each.wheels[0]!.position.y += MOVE_M;
    car.updateSkin();
    twin.updateSkin();
    const want = drawnBody(twin);
    expect(apart(want, before), "the control: the move lifts a skin held close up (m)").toBeGreaterThan(1e-3);
    engine["flushVisibleSkins"]();
    expect(apart(drawnBody(car), before), "from far off (m)").toBe(0);

    lookFrom(at, NEAR_M);
    engine["flushVisibleSkins"]();
    expect(apart(drawnBody(car), want), "off the skin held close up (m)").toBeLessThan(1e-6);
    expect(car.holdOwed, "nothing left owed").toBe(false);
  });
});
