import { afterEach, describe, expect, it } from "vitest";
import { makeWorld, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { SURFACE_IDS, SURFACES, type SurfaceId } from "../world/catalog.ts";
import { setGround } from "../world/ground.ts";
import { MU_TYRE } from "../world/surfaces.ts";
import { layOnGround } from "./car-air-points.ts";
import { Bank, DEG, FRAME, makeCar } from "./ground-probe.test-util.ts";

/** The steepest hill (degrees) a car's parking brake must hold it on: 20 % (UN ECE R13-H). */
const PARKING_BRAKE_DEG = Math.atan(0.2) * DEG;
/** Seconds a parked car settles on its springs, and seconds it is then watched. */
const SETTLE_S = 1;
const WATCH_S = 2;
/** A car that stands moves less than this (m) while it is watched, one that slides more than `SLID_M`. */
const HELD_M = 0.005;
const SLID_M = 0.5;
/** How far (degrees) either side of the slope its grip ends at a car is stood. */
const EITHER_SIDE_DEG = 2;

/**
 * The slope (degrees) a held tyre lets go at, by Coulomb friction `mu`: the springs push G·cos² of the weight straight up, the tyre holds `mu` of that push,
 * and gravity pulls G·sin along the face.
 */
const letsGoAt = (mu: number): number => Math.asin((Math.sqrt(1 + 4 * mu * mu) - 1) / (2 * mu)) * DEG;

/** Metres an undamaged sedan parked nose up on a bank of `surface` at `deg` moves while it is watched. */
function drift(surface: SurfaceId, deg: number): number {
  setGround(new Bank(deg, surface));
  const car = makeCar("sedan");
  car.spawnFacing(0, 0, Math.PI / 2, 0);
  layOnGround(car);
  car.group.updateMatrixWorld(true);
  car.parked = true;
  const world = makeWorld([car], false, false);
  for (let t = 0; t < SETTLE_S; t += FRAME) tickWorld(world, FRAME);
  const from = car.group.position.clone();
  for (let t = 0; t < WATCH_S; t += FRAME) tickWorld(world, FRAME);
  expect(car.crashed, "fixture: undamaged").toBe(false);
  return car.group.position.distanceTo(from);
}

describe("given an undamaged sedan parked on each surface", () => {
  afterEach(() => setGround(null));

  for (const id of SURFACE_IDS) {
    const limit = letsGoAt(MU_TYRE * SURFACES[id].grip);

    it(`when the ${id} is level or as steep as a parking brake must hold, then it stands where it was parked`, () => {
      for (const deg of [0, PARKING_BRAKE_DEG]) expect(drift(id, deg), `metres moved at ${deg.toFixed(1)}°`).toBeLessThan(HELD_M);
    });

    it(`when the ${id} is ${EITHER_SIDE_DEG}° flatter than the ${limit.toFixed(1)}° its grip ends at, then it stands; when ${EITHER_SIDE_DEG}° steeper, then it slides down`, () => {
      expect(drift(id, limit - EITHER_SIDE_DEG), "metres moved on the flatter bank").toBeLessThan(HELD_M);
      expect(drift(id, limit + EITHER_SIDE_DEG), "metres moved on the steeper bank").toBeGreaterThan(SLID_M);
    });
  }
});
