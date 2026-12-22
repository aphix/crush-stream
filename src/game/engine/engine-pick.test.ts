import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { CivilianArt } from "../present/civilian-art.ts";
import { FRAME_SECONDS, IN_SIGHT, posesAlongStreet } from "../present/civilian-art.test-util.ts";
import { driverLook } from "../present/driver-look.ts";
import { KINDS_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "../present/dummy-rig.ts";
import { DummyMesh } from "../present/ragdoll-mesh.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { activeGround } from "../world/ground.ts";
import { WEAPONS } from "./engine-onfoot-arms.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import type { CarPick, DollPick } from "./engine-openworld.ts";

/** Seeded rays aimed at points scattered round the target: through its middle, its edges and the air beside it. */
const RAYS = 300;
const SCATTER_M = { car: 2.6, doll: 0.9 };
/** Shots a read makes, and the read's bound: three's own raycast made about 270 KB a shot at a car, a shot read raw about 10 KB (its wheels and lamps stay three's); a warm shot through one standing man about 16 KB. */
const SHOTS = 20;
const SHOT_BOUND_BYTES = 32 * 1024;

let rig: OnFootRig;
let eye: THREE.Vector3;
let carMiddle: THREE.Vector3;
let dollMiddle: THREE.Vector3;

/** A seeded linear congruential stream in [0, 1). */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296;
}

/** A ray from `from` toward `to` jittered up to `scatter` m on each axis. */
function rayToward(from: THREE.Vector3, to: THREE.Vector3, scatter: number, next: () => number): LookRay {
  const ray = new LookRay();
  const d = new THREE.Vector3(to.x + (next() * 2 - 1) * scatter, to.y + (next() * 2 - 1) * scatter, to.z + (next() * 2 - 1) * scatter).sub(from).normalize();
  ray.eyeX = from.x;
  ray.eyeY = from.y;
  ray.eyeZ = from.z;
  ray.dirX = d.x;
  ray.dirY = d.y;
  ray.dirZ = d.z;
  return ray;
}

/** The car pick as three's raycaster answers it: every hit sorted, the first under a live car's group. */
function carByThree(ray: LookRay, range: number): CarPick {
  const raycaster = new THREE.Raycaster(new THREE.Vector3(ray.eyeX, ray.eyeY, ray.eyeZ), new THREE.Vector3(ray.dirX, ray.dirY, ray.dirZ), 0, range);
  const cars = rig.engine["live"]();
  for (const hit of raycaster.intersectObjects(cars.map((car) => car.group), true)) {
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      const index: unknown = o.userData.carIndex;
      if (typeof index !== "number" || index < 0 || index >= rig.engine["carCount"]) continue;
      const pane = cars[index]!.glassPanes.find((glass) => glass.mesh === hit.object)?.name ?? null;
      return { car: index, x: hit.point.x, y: hit.point.y, z: hit.point.z, along: hit.distance, pane };
    }
  }
  return { car: -1, x: 0, y: 0, z: 0, along: Infinity, pane: null };
}

/** The dummy pick as three's raycaster answers it: the first sorted hit not on the walker's slot. */
function dollByThree(ray: LookRay, range: number): DollPick {
  const raycaster = new THREE.Raycaster(new THREE.Vector3(ray.eyeX, ray.eyeY, ray.eyeZ), new THREE.Vector3(ray.dirX, ray.dirY, ray.dirZ), 0, range);
  const hit = raycaster.intersectObject(rig.engine["ragdolls"].pickMesh, false).find((each) => each.instanceId !== WALKER_SLOT);
  return hit === undefined ? { slot: -1, x: 0, y: 0, z: 0, along: Infinity } : { slot: hit.instanceId!, x: hit.point.x, y: hit.point.y, z: hit.point.z, along: hit.distance };
}

/** The two picks' points and distances are the same numbers. */
function expectSamePoint(ours: { x: number; y: number; z: number; along: number }, three: { x: number; y: number; z: number; along: number }, shot: number): void {
  expect(ours.x, `shot ${shot}: x`).toBe(three.x);
  expect(ours.y, `shot ${shot}: y`).toBe(three.y);
  expect(ours.z, `shot ${shot}: z`).toBe(three.z);
  expect(ours.along, `shot ${shot}: distance`).toBe(three.along);
}

/** The player out of his car, a kerb car 6 m east of him and a dummy standing 8 m north. */
async function stage(): Promise<void> {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(3);
  rig.getOut();
  const torso = rig.torso();
  rig.place(1, torso.x + 6, torso.z);
  const spot = new THREE.Vector3(torso.x, 0, torso.z + 8);
  spot.y = activeGround().heightAt(spot.x, spot.z);
  rig.engine["ragdolls"].startWalker(spot, 0, { cop: false, look: driverLook(1, 0) }, 0);
  rig.run(1);
  eye = new THREE.Vector3(torso.x, activeGround().heightAt(torso.x, torso.z) + 1.3, torso.z);
  // The rig draws no frame, so the world matrices a pick reads are brought up to date here, as a frame's render does.
  for (const car of rig.engine["live"]()) car.group.updateMatrixWorld(true);
  carMiddle = rig.cars()[1]!.group.position.clone().setY(eye.y - 0.4);
  dollMiddle = spot.clone().setY(spot.y + 1);
}

beforeAll(stage);
afterAll(() => rig.dispose());

describe("given the open world, the player on foot with a kerb car 6 m off and a dummy standing 8 m off", () => {
  // The two first-shot rows stand first: any pick before them would have made what they look for.
  it("when the first shot of the game is picked at the dummy, then it hits him and the body's tables are not made in it", () => {
    const { geometry } = rig.engine["ragdolls"].pickMesh;
    const out: DollPick = { slot: -1, x: 0, y: 0, z: 0, along: Infinity };
    const reads = vi.spyOn(geometry, "getAttribute");
    rig.engine["pickDoll"](rig.engine["drivenCar"](), rayToward(eye, dollMiddle, 0, seeded(1)), WEAPONS.pistol.range, out);
    const names = new Set(reads.mock.calls.map(([name]) => name));
    reads.mockRestore();
    expect(out.slot, "control: he is hit").toBe(0);
    expect(names.has(KINDS_ATTRIBUTE), "control: his body was read").toBe(true);
    expect(names.has(SHAPE_WOMAN_ATTRIBUTE) && names.has(SHAPE_PORTLY_ATTRIBUTE), "every build's shape read, as only the tables' making does").toBe(false);
  });

  it("when the first shot of the game is picked at the cars, then it hits one and no car's bounds are made in it, the put-away cars' included", () => {
    const drawn = new Set<unknown>();
    const cars = rig.engine["live"]();
    for (const car of cars) {
      car.group.traverse((o) => {
        if (o instanceof THREE.Mesh) drawn.add(o.geometry);
      });
    }
    const out: CarPick = { car: -1, x: 0, y: 0, z: 0, along: Infinity, pane: null };
    const bounds = vi.spyOn(THREE.BufferGeometry.prototype, "computeBoundingSphere");
    rig.engine["pickCar"](rayToward(eye, carMiddle, 0, seeded(1)), WEAPONS.shotgun.range, out);
    const made = bounds.mock.contexts.filter((geometry) => drawn.has(geometry)).length;
    bounds.mockRestore();
    expect(out.car, "control: the car is hit").toBe(1);
    expect(cars.some((car) => car.stored), "control: a car is put away").toBe(true);
    expect(drawn.size, "control: car meshes looked at").toBeGreaterThan(cars.length);
    expect(made, "car meshes whose bounds the shot made").toBe(0);
  });

  it("when 300 seeded shots are picked against the cars, then each pick (car, pane, point, distance) is the one three's raycaster sorts first, and some hit the car, its glass and nothing", () => {
    const next = seeded(7);
    const seen = { car: 0, glass: 0, none: 0 };
    const out: CarPick = { car: -1, x: 0, y: 0, z: 0, along: Infinity, pane: null };
    for (let shot = 0; shot < RAYS; shot++) {
      const ray = rayToward(eye, carMiddle, SCATTER_M.car, next);
      rig.engine["pickCar"](ray, WEAPONS.shotgun.range, out);
      const three = carByThree(ray, WEAPONS.shotgun.range);
      expect(out.car, `shot ${shot}: car`).toBe(three.car);
      expect(out.pane, `shot ${shot}: pane`).toBe(three.pane);
      if (three.car >= 0) expectSamePoint(out, three, shot);
      if (out.car < 0) seen.none++;
      else if (out.pane !== null) seen.glass++;
      else seen.car++;
    }
    expect(seen.car && seen.glass && seen.none, `control: body, glass and miss shots ${JSON.stringify(seen)}`).toBeGreaterThan(0);
  });

  it("when 300 seeded shots are picked against the dummies, then each pick (slot, point, distance) is the one three's raycaster sorts first, and some hit him and some miss", () => {
    const next = seeded(11);
    const seen = { hit: 0, none: 0 };
    const out: DollPick = { slot: -1, x: 0, y: 0, z: 0, along: Infinity };
    for (let shot = 0; shot < RAYS; shot++) {
      const ray = rayToward(eye, dollMiddle, SCATTER_M.doll, next);
      rig.engine["pickDoll"](rig.engine["drivenCar"](), ray, WEAPONS.pistol.range, out);
      const three = dollByThree(ray, WEAPONS.pistol.range);
      expect(out.slot, `shot ${shot}: slot`).toBe(three.slot);
      if (three.slot < 0) seen.none++;
      else {
        seen.hit++;
        expectSamePoint(out, three, shot);
      }
    }
    expect(seen.hit && seen.none, `control: hits and misses ${JSON.stringify(seen)}`).toBeGreaterThan(0);
  });

  it("when the hook's sight line is cast through a civilian the city draws, then it passes her drawn body: she is found by her chest", () => {
    const art = rig.engine["openWorld"]["ports"].makeArt(1);
    must(art instanceof CivilianArt, "the city's own art");
    art.update(posesAlongStreet([5]), 0, 0, IN_SIGHT, FRAME_SECONDS);
    const line = new THREE.Raycaster(new THREE.Vector3(5, 1.2, 3), new THREE.Vector3(0, 0, -1));
    const onHerBody: THREE.Intersection[] = [];
    for (const mesh of art.dummies) DummyMesh.prototype.raycast.call(mesh, line, onHerBody);
    const met = line.intersectObjects([...art.dummies]);
    art.dispose();
    expect(onHerBody.length, "control: the line goes through her body").toBeGreaterThan(0);
    expect(met, "hits on her body").toHaveLength(0);
  });

  it("when 20 shots are picked at the car's middle, then all of them together allocate under 32 KB a shot", () => {
    const ray = rayToward(eye, carMiddle, 0, seeded(1));
    const out: CarPick = { car: -1, x: 0, y: 0, z: 0, along: Infinity, pane: null };
    const shoot = (): void => {
      for (let shot = 0; shot < SHOTS; shot++) rig.engine["pickCar"](ray, WEAPONS.shotgun.range, out);
    };
    const bytes = untilQuiet(() => allocatedBytes(shoot), SHOT_BOUND_BYTES * SHOTS);
    expect(out.car, "control: the car is hit").toBe(1);
    expect(bytes / SHOTS, "bytes a shot").toBeLessThanOrEqual(SHOT_BOUND_BYTES);
  });

  it("when 20 warm shots are picked at the dummy's middle, then all of them together allocate under 32 KB a shot and no array buffer", () => {
    const ray = rayToward(eye, dollMiddle, 0, seeded(1));
    const out: DollPick = { slot: -1, x: 0, y: 0, z: 0, along: Infinity };
    const shoot = (): void => {
      for (let shot = 0; shot < SHOTS; shot++) rig.engine["pickDoll"](rig.engine["drivenCar"](), ray, WEAPONS.pistol.range, out);
    };
    const bytes = untilQuiet(() => allocatedBytes(shoot), SHOT_BOUND_BYTES * SHOTS);
    // The heap profiler does not see a typed array's own memory, which is off the heap.
    const buffersBefore = process.memoryUsage().arrayBuffers;
    shoot();
    const buffers = process.memoryUsage().arrayBuffers - buffersBefore;
    expect(out.slot, "control: he is hit").toBe(0);
    expect(bytes / SHOTS, "heap bytes a shot").toBeLessThanOrEqual(SHOT_BOUND_BYTES);
    expect(buffers, "array buffer bytes").toBeLessThanOrEqual(0);
  });
});
