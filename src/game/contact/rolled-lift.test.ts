import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { makeCar } from "../vehicle/ground-probe.test-util.ts";
import { bandsMeet } from "./cage-outline.ts";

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
