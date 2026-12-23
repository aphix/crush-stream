import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { makeCar, runWall } from "../contact/crash-scenarios.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { drawSnapshots } from "../net/net-view.ts";
import { NO_GAME, sentAll } from "../net/sent-snapshot.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

/** Wrecks that wait off screen, and the one the camera cuts to. */
const WRECKS = 6;
const CUT_TO = 5;
/** Cars drawn whole in the frame of the cut (`SKINS_A_FRAME`). */
const WHOLE = 4;
/** How near (m) the host's skin a guest's stands: the wire's quantization. */
const WIRE_M = 0.002;

const drawnBody = (car: DeformableCar): ArrayLike<number> => car.body.geometry.getAttribute("position").array;

/** A car's body skin with nothing of it sunk under its panels and lamps, as the skin a tyre hold starts from is. */
function unsunkBody(car: DeformableCar): ArrayLike<number> {
  let skin = new Float32Array(0);
  car.readSkins((body) => {
    skin = Float32Array.from(body.geometry.getAttribute("position").array);
  });
  return skin;
}

/** The most (m) any coordinate of two skins differs. */
function apart(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let most = 0;
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i]! - b[i]!));
  return most;
}

describe("given the real engine as a guest in a room, six cars crashed behind its camera", () => {
  let engine: CrashEngine;
  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine();
    Object.defineProperty(engine["net"], "role", { value: "client", configurable: true, writable: true });
  });
  afterAll(() => {
    vi.restoreAllMocks();
    engine.dispose();
    setGround(null);
  });

  /** The camera 10 m from `at`, looking `toward` it or away from it. */
  function look(at: THREE.Vector3, toward: boolean): void {
    const camera = engine["camera"];
    engine["renderer"].domElement.height = 600;
    camera.clearViewOffset();
    camera.aspect = 4 / 3;
    camera.updateProjectionMatrix();
    camera.position.set(at.x + 10, at.y + 3, at.z);
    camera.lookAt(at.x + (toward ? 0 : 20), at.y, at.z);
    camera.updateMatrixWorld(true);
  }

  it("when the camera cuts to them, then in that very frame every body is drawn as crushed as the host's, the car cut to and three more held off their tyres, and the other two are held at their turn", () => {
    const host = makeCar();
    runWall(50, 1, "front", { car: host, after: 4 });
    host.updateSkin();
    const written = host["bodyTyres"]!["written"];
    const cars = Array.from({ length: WRECKS }, () => makeCar());
    vi.spyOn(engine as unknown as { live(): DeformableCar[] }, "live").mockReturnValue(cars);
    const followed = vi.spyOn(engine as unknown as { followedCar(): DeformableCar | null }, "followedCar").mockReturnValue(null);
    const ring = [sentAll(host, WRECKS, 5)];
    const applied: number[] = [];
    const at = host.group.position;
    look(at, false);
    for (let f = 0; f < FRAME_HZ; f++) {
      engine["scheduleSkins"](cars);
      drawSnapshots(ring, [1], applied, cars, 5, 1 / FRAME_HZ, NO_GAME, -1);
      engine["flushVisibleSkins"]();
    }
    const rest = cars[0]!.deform.restSkin;
    expect(apart(written, rest), "the control: the host's crush moved its skin (m)").toBeGreaterThan(0.1);
    expect(apart(written, drawnBody(host)), "the control: the host's tyre hold moved its skin (m)").toBeGreaterThan(2 * WIRE_M);
    for (const [i, car] of cars.entries()) expect([car.crashed, apart(drawnBody(car), rest)], `car ${i}, unseen: crashed, its body not written yet`).toEqual([true, 0]);

    followed.mockReturnValue(cars[CUT_TO]!);
    look(at, true);
    engine["flushVisibleSkins"]();
    const held = cars.map((car) => apart(drawnBody(car), drawnBody(host)) <= WIRE_M);
    for (const [i, car] of cars.entries()) if (!held[i]) expect(apart(unsunkBody(car), written), `car ${i}: crushed as the host's, before its hold (m)`).toBeLessThanOrEqual(WIRE_M);
    expect(held.filter(Boolean).length, "cars drawn whole in the cut's frame").toBe(WHOLE);
    expect(held[CUT_TO], "the car the camera cut to is one of them").toBe(true);

    engine["scheduleSkins"](cars);
    drawSnapshots(ring, [1], applied, cars, 5, 1 / FRAME_HZ, NO_GAME, -1, CUT_TO);
    for (const [i, car] of cars.entries()) expect(apart(drawnBody(car), drawnBody(host)), `car ${i}, a frame later (m)`).toBeLessThanOrEqual(WIRE_M);
  });
});
