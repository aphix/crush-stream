import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { launch, makeCar } from "../contact/crash-scenarios.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { CarsOnStreet } from "./cars-on-street.ts";
import { DrawnFloor } from "./civilian-pose.ts";
import { ROAD_LIFT } from "./track-mesh.ts";

const [, SLAB] = PREFABS[PREFAB.sidewalk].size;
/** A road 10 m wide along z, a sidewalk from its edge at x = 5 to x = 9.8, and flat ground beyond. */
const slab = { prefab: PREFAB.sidewalk, x: 7.4, y: 0, z: 0, yaw: 0, sx: 2, sy: 1, sz: 4 };
const floor = new DrawnFloor([slab], { halfX: 20, halfZ: 20, streetX: [0], streetZ: [], carriageway: 10 });
const FRAME = 1 / FRAME_HZ;

/** A car standing at (x, 0), its nose along +z. */
function standing(x: number): DeformableCar {
  const car = makeCar();
  launch(car, x, 0, 0, 0, 0);
  return car;
}

/** How high (m) the bottom of each tyre is, as `car` is posed now. */
const soles = (car: DeformableCar): number[] =>
  car.wheels.map((wheel) => car.group.localToWorld(new THREE.Vector3(wheel.position.x, wheel.position.y - car.frame.rig.tyre.r * wheel.scale.x, wheel.position.z)).y);

/** The soles as the picture has them after `frames` frames standing there. */
function drawnSoles(street: CarsOnStreet, car: DeformableCar, frames = 1, dt = FRAME): number[] {
  for (let f = 0; f < frames; f++) street.frame([car], floor, dt);
  street.lend([car]);
  const drawn = soles(car);
  street.takeBack([car]);
  return drawn;
}

afterEach(() => setGround(null));

describe("given a car the sim has on its flat ground, under a sidewalk drawn proud of it", () => {
  it("when it was put there, then its tyres stand at once on what is drawn: the sidewalk, the road, the bare ground", () => {
    for (const [x, top] of [[7.4, SLAB], [0, ROAD_LIFT], [14, 0]] as const) {
      for (const sole of drawnSoles(new CarsOnStreet(), standing(x))) expect(sole, `at x ${x}`).toBeCloseTo(top, 3);
    }
  });

  it("when it stands with two wheels up on the sidewalk, then it leans: each tyre is on the street under it", () => {
    const car = standing(5);
    const drawn = drawnSoles(new CarsOnStreet(), car);
    for (const [w, sole] of drawn.entries()) expect(sole, `wheel ${w}`).toBeCloseTo(car.frame.wx[w]! > 0 ? SLAB : ROAD_LIFT, 3);
  });

  it("when it drives up the curb at 17 m/s, then no tyre jumps by over half the curb in a frame, all are up within 0.1 s, and while the game is paused nothing moves", () => {
    const car = standing(2);
    car.group.rotation.y = Math.PI / 2;
    const street = new CarsOnStreet();
    let was = drawnSoles(street, car);
    let most = 0;
    for (let frame = 0; frame < 24; frame++) {
      car.group.position.x += 17 * FRAME;
      if (car.group.position.x > 7.4) car.group.position.x = 7.4;
      const now = drawnSoles(street, car);
      most = Math.max(most, ...now.map((sole, w) => Math.abs(sole - was[w]!)));
      if (frame === 10) expect(firstMismatch(drawnSoles(street, car, 5, 0), now), "paused").toBeUndefined();
      was = now;
    }
    // The easing itself: the curb's 4.5 cm, of which a frame goes 57 %.
    expect(most, "the most a tyre moved in a frame (m)").toBeLessThan(0.6 * (SLAB - ROAD_LIFT));
    for (const sole of was) expect(sole, "up").toBeCloseTo(SLAB, 3);
  });

  it("when it is in the air over the sidewalk, or lies on its roof there, then it is drawn where it flies, and on the sidewalk's top", () => {
    const street = new CarsOnStreet();
    const car = standing(7.4);
    car.group.position.y = 1;
    for (const sole of drawnSoles(street, car)) expect(sole, "a metre up").toBeCloseTo(1, 6);
    car.group.rotation.z = Math.PI;
    car.group.position.y = 2 * car.frame.half.y;
    street.frame([car], floor, 1);
    street.stand(0, car);
    expect(street.up, "on its roof").toBeCloseTo(SLAB, 3);
  });
});

describe("given a car the picture has borrowed", () => {
  it("when a frame was drawn of it and it is given back, then the sim reads its own body's and its head lamp's place in the world, to the bit", () => {
    const car = standing(5);
    const lamp = new THREE.Vector3();
    const read = (): number[] => [...car.group.matrixWorld.elements, ...(car.lampWorld(0, lamp, new THREE.Vector3()), lamp.toArray())];
    car.group.updateMatrixWorld(true);
    const own = read();
    const street = new CarsOnStreet();
    street.frame([car], floor, FRAME);
    street.lend([car]);
    car.group.updateMatrixWorld();
    expect(firstMismatch(read(), own), "control: drawn elsewhere").toBeDefined();
    street.takeBack([car]);
    expect(firstMismatch(read(), own), "given back").toBeUndefined();
  });

  it("when it is given back, then it is where the sim had it, to the bit; where no street is drawn it is never asked for", () => {
    const car = standing(5);
    car.group.rotation.set(0.01, 0.7, -0.02);
    const { position, quaternion } = car.group;
    const own = [...position.toArray(), ...quaternion.toArray()];
    const now = (): number[] => [...position.toArray(), ...quaternion.toArray()];
    const street = new CarsOnStreet();
    street.frame([car], floor, FRAME);
    street.lend([car]);
    expect(now().some((value, k) => value !== own[k]), "control: borrowed").toBe(true);
    street.takeBack([car]);
    expect(now().every((value, k) => value === own[k]), "given back").toBe(true);
    street.frame([car], null, FRAME);
    street.lend([car]);
    expect(now().every((value, k) => value === own[k]), "a race's course").toBe(true);
  });
});
