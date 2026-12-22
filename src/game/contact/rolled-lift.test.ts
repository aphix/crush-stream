import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { makeCar } from "../vehicle/ground-probe.test-util.ts";
import { energyOf } from "../vehicle/energy.test-util.ts";
import { bandsMeet } from "./cage-outline.ts";
import { makeWorld, tickWorld } from "./crash-scenarios.test-util.ts";

/** `car` at the origin, heading +z, rolled `roll` rad about its heading, its origin `y` m up. */
function rolled(car: DeformableCar, roll: number, y: number): void {
  car.spawnFacing(0, 0, 0, 0);
  car.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll);
  car.group.position.y = y;
  car.group.updateMatrixWorld(true);
  car.refreshBasis();
}

/** The world heights (m) of the lowest and highest points of `car`'s drawn body: its cage's vertices, its lift on. */
function drawnSpan(car: DeformableCar): { low: number; high: number } {
  const { pos } = car.cage.fields;
  const lift = cageLift(car);
  const at = new THREE.Vector3();
  let low = Infinity;
  let high = -Infinity;
  for (let k = 0; k < car.cage.style.vertexCount; k++) {
    at.set(pos[k * 3]!, pos[k * 3 + 1]! + lift, pos[k * 3 + 2]!).applyMatrix4(car.group.matrixWorld);
    low = Math.min(low, at.y);
    high = Math.max(high, at.y);
  }
  return { low, high };
}

/** A monster truck lying on its roof, the lowest point of its drawn body `low` m up. */
function truckOnRoof(low: number): DeformableCar {
  const truck = makeCar("monster");
  rolled(truck, Math.PI, 0);
  rolled(truck, Math.PI, low - drawnSpan(truck).low);
  return truck;
}

/** How far (m) the two bodies share height, or stand clear of each other, in the rows below: well under the truck's 0.87 m lift. */
const SHARED = 0.3;

describe("given a monster truck lying on its roof and a level sedan", () => {
  it("when the sedan's underside stands 0.3 m under the truck's highest point, then their heights meet; 0.3 m over it, they do not", () => {
    const truck = truckOnRoof(0);
    const sedan = makeCar("sedan");
    rolled(sedan, 0, 0);
    const keel = drawnSpan(sedan).low;
    const top = drawnSpan(truck).high;
    for (const [under, meets] of [[SHARED, true], [-SHARED, false]] as const) {
      rolled(sedan, 0, top - under - keel);
      expect(bandsMeet(truck, sedan), `truck asked first, the sedan's keel ${under} m under its top`).toBe(meets);
      expect(bandsMeet(sedan, truck), `sedan asked first, its keel ${under} m under the truck's top (m)`).toBe(meets);
    }
  });

  it("when the truck lies 3 m up and the sedan's roof stands 0.3 m under its lowest point, then their heights do not meet; 0.3 m into it, they do", () => {
    const truck = truckOnRoof(3);
    const sedan = makeCar("sedan");
    rolled(sedan, 0, 0);
    const crown = drawnSpan(sedan).high;
    for (const [into, meets] of [[-SHARED, false], [SHARED, true]] as const) {
      rolled(sedan, 0, 3 + into - crown);
      expect(bandsMeet(truck, sedan), `the sedan's roof ${into} m into the truck's lowest point`).toBe(meets);
    }
  });
});

/** How fast (m/s) the sedan falls past the truck, the step (m) between the heights it is stood at, and the slice (s) each is stepped for. */
const FALLING = 7;
const HEIGHT_STEP = 0.01;
const SLICE_S = 0.002;

describe("given a monster truck at rest on its roof and a sedan that falls through its place, roof to belly", () => {
  it("when the truck is stepped with the sedan at any height from the road to a metre up, then it is not thrown: it leaves no step at a metre a second", () => {
    const truck = makeCar("monster");
    const sedan = makeCar("sedan");
    const thrown: string[] = [];
    for (let up = 0; up < 1; up += HEIGHT_STEP) {
      rolled(truck, Math.PI, 0);
      rolled(truck, Math.PI, -drawnSpan(truck).low);
      truck.velocity.set(0, 0, 0);
      truck.angular.set(0, 0, 0);
      sedan.spawnFacing(0, 0, Math.PI / 2, 0);
      sedan.group.position.y = up;
      sedan.group.updateMatrixWorld(true);
      sedan.refreshBasis();
      sedan.velocity.set(0, -FALLING, 0);
      tickWorld(makeWorld([truck, sedan], false, false), SLICE_S);
      if (truck.velocity.length() > 1) thrown.push(`sedan ${up.toFixed(2)} m up: truck at ${truck.velocity.length().toFixed(1)} m/s`);
    }
    expect(thrown).toEqual([]);
  });
});

/** Seconds a dropped car is followed, a frame (s), and the share of the energy at the start its sum may read over it (the two bodies' centres shift as they crush). */
const FOLLOWED_S = 2;
const FRAME_S = 1 / FRAME_HZ;
const READING = 0.05;

describe("given a car dropped onto a monster truck that lies on its roof", () => {
  for (const cls of ["sedan", "monster"] as const) {
    for (const drop of [0.5, 2]) {
      it(`when a ${cls} falls on it from ${drop} m, then the two never have more energy than the fall brought`, () => {
        const truck = truckOnRoof(0);
        const car = makeCar(cls);
        car.spawnFacing(0, 0, Math.PI / 2, 0);
        car.group.position.y += drawnSpan(truck).high + drop - drawnSpan(car).low;
        const from = car.group.position.y;
        car.group.updateMatrixWorld(true);
        car.refreshBasis();
        const energy = (): number => [truck, car].reduce((sum, one) => sum + one.deform.totalMass * energyOf(one), 0);
        const world = makeWorld([truck, car], false, false);
        const start = energy();
        let most = start;
        for (let f = 0; f < FOLLOWED_S / FRAME_S; f++) {
          tickWorld(world, FRAME_S);
          most = Math.max(most, energy());
        }
        expect(car.group.position.y, "control: it fell").toBeLessThan(from - drop / 2);
        expect(most / start, "the most energy over the start's").toBeLessThan(1 + READING);
      });
    }
  }
});

describe("given a monster truck lying on its roof on the road, a quarter panel folded open", () => {
  it("when its panel is asked whether it scrapes the road, then it does not: the panel stands over it, as it is drawn", () => {
    const truck = truckOnRoof(0);
    const panel = truck.quarterPanel(1);
    panel.hingeMax = 1;
    panel.hingeT = 0.45;
    expect(truck["scrapes"](panel), "lying on the road").toBe(false);
    truck.group.position.y -= 2;
    truck.group.updateMatrixWorld(true);
    expect(truck["scrapes"](panel), "control: 2 m into the road").toBe(true);
  });
});

/** The body's up is this far up (its cosine) at the roll below: under the 0.5 a car is upright from, the truck's lift still nine tenths of itself. */
const LEANING_UP_Y = 0.45;

describe("given a monster truck rolled 63 degrees over, its left mirror the lower one", () => {
  it("when the drawn mirror stands 5 cm over the road, then it is not in the ground; 5 cm lower than the road, it is", () => {
    const truck = makeCar("monster");
    const roll = Math.acos(LEANING_UP_Y);
    rolled(truck, roll, 0);
    const box = truck["mirrorRestBox"](0).clone();
    const lift = cageLift(truck);
    expect(lift, "control: the lift at this roll (m)").toBeGreaterThan(0.7);
    let low = Infinity;
    for (let corner = 0; corner < 8; corner++) {
      const at = new THREE.Vector3(corner & 1 ? box.max.x : box.min.x, (corner & 2 ? box.max.y : box.min.y) + lift, corner & 4 ? box.max.z : box.min.z);
      low = Math.min(low, at.applyMatrix4(truck.group.matrixWorld).y);
    }
    rolled(truck, roll, 0.05 - low);
    expect(truck["mirrorUnderGround"](0), "5 cm over the road").toBe(false);
    rolled(truck, roll, -0.05 - low);
    expect(truck["mirrorUnderGround"](0), "5 cm in the road").toBe(true);
  });
});
