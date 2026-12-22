import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { SAMPLE, sampleAt } from "./car-cage.ts";
import { cageLift } from "./car-cage-rig.ts";
import type { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { buildCar, carInState, flattenRoof } from "./drawn-body.test-util.ts";
import { PART_KIND, type PartSeat } from "./part-geometry.ts";
import { STYLE_CLASS } from "./vehicle-classes.ts";

const FOLDING: readonly number[] = [PART_KIND.seatFront, PART_KIND.seatRear, PART_KIND.wheel];
/** How far (m) a seat may stand over the roof another car stands on before a player sees it come through. */
const THROUGH_MAX = 0.02;
/** The depth (m) a load packs a roof at. */
const PACKED_M = 0.45;
/** A roof sunk this far (m) has not reached any seat. */
const SHALLOW_M = 0.005;

const _at = new THREE.Vector3();
const _seatToCar = new THREE.Matrix4();

function wholeCar(id: CarStyleId): DeformableCar {
  const car = buildCar(id, STYLE_CLASS[id]);
  car.spawnFacing(0, 0, 0, 0);
  return car;
}

function foldingSeats(car: DeformableCar): PartSeat[] {
  return car.partSeats.filter((seat) => FOLDING.includes(seat.kind) && seat.parent !== null);
}

/** The most (m) any point of `car`'s seats and wheel under its roof (not under its glass) stands over the top other cars rest on, and how many points were read. */
function seatsThroughRoof(car: DeformableCar): { most: number; points: number } {
  car.refitCage();
  car.group.updateMatrixWorld(true);
  const toCar = car.group.matrixWorld.clone().invert();
  const [rear, front] = car.style.roofZ;
  let most = -Infinity;
  let points = 0;
  for (const seat of foldingSeats(car)) {
    const pos = seat.drawn.getAttribute("position");
    _seatToCar.multiplyMatrices(toCar, seat.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      _at.fromBufferAttribute(pos, i).applyMatrix4(_seatToCar);
      if (_at.z < rear || _at.z > front) continue;
      SAMPLE[0] = _at.x;
      SAMPLE[1] = _at.z;
      sampleAt(car.cage.fields.top, car.cage.style);
      const top = SAMPLE[2]! + cageLift(car);
      if (!Number.isFinite(top)) continue;
      points++;
      most = Math.max(most, _at.y - top);
    }
  }
  return { most, points };
}

/** The highest point (m, seat's parent's frame) of `seat`. */
function seatTop(seat: PartSeat): number {
  const pos = seat.drawn.getAttribute("position");
  let top = -Infinity;
  for (let i = 0; i < pos.count; i++) top = Math.max(top, _at.fromBufferAttribute(pos, i).applyMatrix4(seat.matrix).y);
  return top;
}

/** How much (m per m) the slanted bellies rise: 6 degrees, more than any car's own pan, so the low end of the plane is what the seats must clear. */
const SLANT = 0.1;
const bellies = [
  { it: "a level belly", alongX: 0, alongZ: 0 },
  { it: "a belly that rises to its front, set down along it", alongX: 0, alongZ: SLANT },
  { it: "a belly that rises to its front, set down across it", alongX: SLANT, alongZ: 0 },
] as const;

for (const id of CAR_STYLE_IDS) {
  describe(`given a ${id} whose roof is packed down ${PACKED_M} m`, () => {
    for (const belly of bellies) {
      it(`when ${belly.it} flattened it, then no seat, bench or steering wheel comes over 2 cm through the roof`, () => {
        const car = wholeCar(id);
        flattenRoof(car, PACKED_M, belly.alongX, belly.alongZ);
        const { most, points } = seatsThroughRoof(car);
        expect(points, "seat points under the roof").toBeGreaterThan(0);
        expect(most, `a seat stands ${(most * 1000).toFixed(0)} mm through the roof`).toBeLessThan(THROUGH_MAX);
      });
    }

    it("when it is made whole again, then its seats stand as built", () => {
      const car = wholeCar(id);
      const built = foldingSeats(car).map(seatTop);
      flattenRoof(car, PACKED_M);
      const folded = foldingSeats(car).map(seatTop);
      expect(Math.max(...built.map((top, k) => top - folded[k]!)), "the control: a seat folded").toBeGreaterThan(0.1);
      car.resetVisual();
      for (const [k, seat] of foldingSeats(car).entries()) expect(seatTop(seat), `seat ${k}`).toBeCloseTo(built[k]!, 6);
    });

    it("when its roof has only begun to sink, then no seat has dropped further than the roof", () => {
      const car = wholeCar(id);
      const built = foldingSeats(car).map(seatTop);
      expect(built.length, "seats read").toBeGreaterThan(2);
      car.deform.massLocal("roof").y -= SHALLOW_M;
      car.cabin.squeezeUnderRoof(car.deform);
      for (const [k, seat] of foldingSeats(car).entries()) expect(built[k]! - seatTop(seat), `seat ${k} dropped`).toBeLessThanOrEqual(SHALLOW_M + 1e-6);
    });
  });
}

describe("given a car that dropped onto its own roof", () => {
  for (const id of ["sedan", "hatchback"] as const) {
    it(`when the ${id} has come to rest, then no seat, bench or steering wheel comes over 2 cm through the roof`, () => {
      const car = carInState("rolled", id, STYLE_CLASS[id]);
      car.flushDeferredSkin();
      car.updateSkin();
      const { most, points } = seatsThroughRoof(car);
      expect(points, "seat points under the roof").toBeGreaterThan(0);
      expect(most, `a seat stands ${(most * 1000).toFixed(0)} mm through the roof`).toBeLessThan(THROUGH_MAX);
    });
  }
});
