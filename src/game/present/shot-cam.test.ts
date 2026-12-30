import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DeformableCar } from "../vehicle/car.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { type Shot, ShotCam } from "./shot-cam.ts";
import { type Occluder, occluder, type Sight } from "./spectate-cam.ts";

const TRACKSIDE: Shot = { kind: "cine", mount: 0, angle: 0, seed: 3 };
const WHEEL: Shot = { kind: "dutch", mount: 0, angle: 0, seed: 0 };
const SPEED = 20;

const field = (occ: Occluder[] = []): Sight => ({ ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ });
/** A tall post 1.6 m square at (x, z). */
const postAt = (x: number, z: number): Occluder => occluder(x, z, 0, 0.8, 0.8, false, 0, 9);

function carAt(x: number, z: number): DeformableCar {
  const car = new DeformableCar({ body: 0x808080, accent: 0x404040, name: "car" }, new THREE.Scene());
  car.group.position.set(x, 0, z);
  car.refreshBasis();
  car.group.updateMatrixWorld(true);
  return car;
}

/** `shot` found in the open field on a car at the origin, and the eye it is held from. */
function held(shot: Shot, car: DeformableCar, cars: readonly DeformableCar[]): { cam: ShotCam; lens: THREE.PerspectiveCamera } {
  const cam = new ShotCam();
  const lens = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 900);
  cam.frame(shot, car, field(), 0, 0, cars);
  expect(cam.found, "control: the shot found its spot").toBe(true);
  cam.pose(lens, car, shot, { x: 0, y: 1 });
  return { cam, lens };
}

describe("given a trackside shot held on a car that runs along +z", () => {
  // mutation: sed -i 's/pos.z), car.velocity, 0)) return "blocked";/pos.z), car.velocity, SHOT_AHEAD)) return "blocked";/' src/game/present/shot-cam.ts
  it("when a post will hide him a second and a half from now, then the shot goes on; when it hides him now, then it is over", () => {
    const car = carAt(0, 0);
    car.velocity.set(0, 0, SPEED);
    const { cam, lens } = held(TRACKSIDE, car, [car]);
    const { x, z } = lens.position;
    const later = 1.5 * SPEED;
    expect(cam.usable(field([postAt(0.2 * x, later + 0.2 * (z - later))]), car), "hidden later").toBe("clear");
    expect(cam.usable(field([postAt(0.4 * x, 0.4 * z)]), car), "hidden now").toBe("blocked");
  });
});

describe("given a shot from a wheel of a car with another one in view", () => {
  // mutation: sed -i '/^    if (sight !== null \&\& !this.looksOut(sight, this.probe)) return false;/d' src/game/present/shot-cam.ts
  it("when a post comes to stand 4 m before the lens, then the shot is over", () => {
    const [car, rival] = [carAt(0, 0), carAt(3, 14)];
    const { cam, lens } = held(WHEEL, car, [car, rival]);
    const ahead = lens.getWorldDirection(new THREE.Vector3()).multiplyScalar(4).add(lens.position);
    expect(cam.usable(field(), car), "control: nothing before it").toBe("clear");
    expect(cam.usable(field([postAt(ahead.x, ahead.z)]), car)).toBe("blocked");
  });

  // mutation: sed -i 's/^const ASKS_ALONE = 2;/const ASKS_ALONE = 200;/' src/game/present/shot-cam.ts
  it("when the other one is gone, then the shot is over at the second ask, and not at the first", () => {
    const [car, rival] = [carAt(0, 0), carAt(3, 14)];
    const { cam } = held(WHEEL, car, [car, rival]);
    rival.group.position.set(0, 0, 500);
    expect([cam.usable(field(), car), cam.usable(field(), car)]).toEqual(["clear", "blocked"]);
  });
});
