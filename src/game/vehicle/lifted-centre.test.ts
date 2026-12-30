import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { BODY_SIZE, BODY_VX, BODY_VZ, BODY_X, BODY_Z } from "../contact/body-contact.ts";
import { carRow, moveAsOneBody } from "../contact/external-contact.ts";
import { propContact, type PropHits } from "../contact/prop-contact.ts";
import { FINE_HZ } from "../kernel/constants.ts";
import { Ground, setGround } from "../world/ground.ts";
import { solidsOf, type PropCollider } from "../world/placements.ts";
import { layOnGround } from "./car-air-points.ts";
import { centreInto } from "./car-cage-rig.ts";
import { applyDrive, idleDrive } from "./car-drive.ts";
import type { DeformableCar } from "./car.ts";
import { DEG, makeCar } from "./ground-probe.test-util.ts";

/** Where `car`'s centre of mass stands in the world: what its velocity is the velocity of (`centreInto`). */
function centreOf(car: DeformableCar): THREE.Vector3 {
  car.group.updateMatrixWorld(true);
  return centreInto(car, new THREE.Vector3()).applyMatrix4(car.group.matrixWorld);
}

/** The world x (m) of the mean of `car`'s masses, its lift left out. */
function massesX(car: DeformableCar): number {
  let mass = 0;
  let x = 0;
  for (const m of car.deform.masses) {
    if (!m.dynamic) continue;
    mass += m.mass;
    x += m.mass * m.world.x;
  }
  return x / mass;
}

/** The wreck's heading and how far it leans (degrees), and its yaw spin (rad/s). */
const YAW_DEG = 45;
const LEAN_DEG = 30;
const SPIN = 1.5;

/** A monster truck's wreck heading 45 degrees off +z and leaning 30 degrees to its left, a metre up, turning at `spin` rad/s about its origin, and at `spinX` and `spinZ` about the level axes. */
function leaningWreck(spin: number, spinX = 0, spinZ = 0): DeformableCar {
  const car = makeCar("monster");
  car.spawnFacing(0, 0, 0, 0);
  car.group.quaternion.setFromEuler(new THREE.Euler(0, YAW_DEG / DEG, LEAN_DEG / DEG, "YXZ"));
  car.group.position.y = 1;
  car.group.updateMatrixWorld(true);
  car.refreshBasis();
  car.crashed = true;
  car.angular.set(spinX, spin, spinZ);
  car.deform.armMasses(car.group, car.velocity, car.angular);
  return car;
}

describe("given a monster truck's wreck leaning 30 degrees, its body lifted 0.87 m over its masses", () => {
  it("when a contact reads it as one body, then the body stands at the wreck's centre of mass with the speed it has there", () => {
    const car = leaningWreck(SPIN);
    const centre = centreOf(car);
    expect(Math.abs(centre.x - massesX(car)), "control: how far the lift carries the centre off the masses' along x (m)").toBeGreaterThan(0.2);
    const rows = new Float64Array(BODY_SIZE);
    carRow(rows, 0, car, 1, 0, Infinity);
    expect(rows[BODY_X], "x (m)").toBeCloseTo(centre.x, 6);
    expect(rows[BODY_Z], "z (m)").toBeCloseTo(centre.z, 6);
    expect(Math.hypot(car.velocity.x, car.velocity.z), "control: its centre's speed off the axis it turns about (m/s)").toBeGreaterThan(0.3);
    expect(rows[BODY_VX], "speed along x (m/s)").toBeCloseTo(car.velocity.x, 6);
    expect(rows[BODY_VZ], "speed along z (m/s)").toBeCloseTo(car.velocity.z, 6);
  });

  // mutation: sed -i 's/^  car.velocity.z = vz + wx \* lift;/  car.velocity.z = vz;/' src/game/contact/external-contact.ts
  it("when it also pitches and rolls and a rigid contact hands it back the motion it has, then its speed does not change", () => {
    const car = leaningWreck(SPIN, 1.2, 0.7);
    const { x, z } = car.velocity;
    const rows = new Float64Array(BODY_SIZE);
    carRow(rows, 0, car, 1, 0, Infinity);
    moveAsOneBody(car, rows, 0);
    expect(car.velocity.x, "speed along x (m/s)").toBeCloseTo(x, 6);
    expect(car.velocity.z, "speed along z (m/s)").toBeCloseTo(z, 6);
  });

  it("when a contact turns it, then its velocity stays the velocity of its centre of mass, as its masses move", () => {
    const car = leaningWreck(0);
    const centre = centreOf(car);
    const turn = 2;
    car.deform.shiftBody(car.velocity, car.angular, 0, 0, turn, centre.x, centre.z, 1, 0, Infinity);
    expect(car.angular.y, "control: the turn it took (rad/s)").toBeCloseTo(turn, 6);
    expect(car.velocity.x, "its centre's speed along x (m/s)").toBeCloseTo(0, 6);
    expect(car.velocity.z, "its centre's speed along z (m/s)").toBeCloseTo(0, 6);
  });

  it("when a long thin wall 45 degrees to it stands between its masses' middle and its centre of mass, then the wall pushes it to the side its centre is on", () => {
    const car = leaningWreck(0);
    const centre = centreOf(car).x;
    const masses = massesX(car);
    const wall: PropCollider = { index: 0, prefab: null, body: "solid", x: (centre + masses) / 2, z: 0, yaw: 0, kind: "box", r: 20, hx: 0.04, hz: 20, mass: 0, base: -3, top: 9, ends: 3 };
    let nx = NaN;
    const hits: PropHits = { knock: () => {}, fx: () => {}, wall: (_id, _car, _closing, _x, _z, hitNx) => (nx = hitNx) };
    propContact(car, 0, solidsOf([], [wall]), new Uint8Array(1), hits, 1 / FINE_HZ);
    expect(nx).toBe(Math.sign(centre - masses));
  });
});

/** The slope (degrees) the wreck stands across, and its speed along it (m/s). */
const SLOPE_DEG = 20;
const ROLLING = 10;

/** Ground rising along +x at `SLOPE_DEG`. */
class Slope extends Ground {
  constructor() {
    super();
    const e = 1e3;
    const rise = e * Math.tan(SLOPE_DEG / DEG);
    this.addGrid({ nu: 2, nv: 2, step: 2 * e, stepV: 2 * e, u0: -e, v0: -e, heights: new Float32Array([-rise, rise, -rise, rise]), ox: 0, oy: 0, oz: 0, reach: Infinity });
  }
}

describe("given a monster truck's wreck that still runs, rolling across a 20 degree slope", () => {
  afterEach(() => setGround(null));

  it("when it is steered for a slice, then it turns about its centre of mass, which stays where it is", () => {
    setGround(new Slope());
    const car = makeCar("monster");
    car.spawnFacing(0, 0, 0, 0);
    layOnGround(car);
    car.group.updateMatrixWorld(true);
    car.refreshBasis();
    car.velocity.copy(car.forward).multiplyScalar(ROLLING);
    car.crashed = true;
    car.deform.armMasses(car.group, car.velocity, car.angular);
    const before = centreOf(car);
    const lever = Math.abs(before.x - massesX(car));
    expect(lever, "control: how far the centre stands off the masses' (m)").toBeGreaterThan(0.15);
    const heading = car.group.quaternion.clone();
    applyDrive(car, { ...idleDrive(), throttle: 0.3, steer: 1 }, 1 / FINE_HZ);
    const turned = heading.angleTo(car.group.quaternion);
    expect(turned, "control: how far it turned (rad)").toBeGreaterThan(1e-4);
    const after = centreOf(car);
    expect(Math.hypot(after.x - before.x, after.z - before.z), `the centre moved (m); about the masses' middle it would by ${lever * turned}`).toBeLessThan(0.01 * lever * turned);
  });
});
