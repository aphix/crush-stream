import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { looseOnCamera, PartSeat } from "../vehicle/part-geometry.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { provideNodePatches } from "./node-patches.ts";
import { installNodePatches } from "./webgpu-boot.ts";

stubBrowser();

/** Every object under `car`, its torn parts' own meshes among them. */
function objectsOf(car: DeformableCar): ReadonlySet<THREE.Object3D> {
  const objects = new Set<THREE.Object3D>();
  car.group.traverse((object) => objects.add(object));
  return objects;
}

/** Two sedans drawn once by three's WebGPU renderer with every part torn, whose parts are then put back on their seats; `recordsOf` counts the draws three keeps a record of. */
async function drawnCars() {
  const { renderer } = await standInRenderer();
  provideNodePatches();
  installNodePatches(renderer.library);
  const scene = new THREE.Scene();
  const cars = [0, 1].map(() => {
    const car = new DeformableCar({ body: 0x808080, accent: 0, name: "drawn" }, scene, null, "sedan");
    scene.add(car.group);
    looseOnCamera(car.group);
    car.group.traverse((object) => void (object.frustumCulled = false));
    return { car, objects: objectsOf(car) };
  });
  drawNextFrame(renderer, scene, new THREE.PerspectiveCamera());
  for (const { objects } of cars) for (const object of objects) if (object instanceof PartSeat) object.fasten();
  const kept: ReadonlySet<{ object: THREE.Object3D }> = Reflect.get(Reflect.get(renderer, "_objects"), "_renderObjects");
  const recordsOf = (objects: ReadonlySet<THREE.Object3D>): number => [...kept].filter(({ object }) => objects.has(object)).length;
  return { scene, thrown: cars[0]!, stays: cars[1]!, recordsOf };
}

describe("given two sedans drawn by WebGPU, whose glass, trim and torn parts wear materials every car shares", () => {
  it("when one is thrown away, then three keeps no record of its draws, through which it would hold the whole car, and keeps all of the other's", async () => {
    const { scene, thrown, stays, recordsOf } = await drawnCars();
    const drawn = recordsOf(thrown.objects);
    expect(drawn, "control: draws of it on record").toBeGreaterThan(0);
    expect(recordsOf(stays.objects), "control: draws of the other").toBe(drawn);
    scene.remove(thrown.car.group);
    thrown.car.dispose();
    expect(recordsOf(thrown.objects), "draws of the car thrown away").toBe(0);
    expect(recordsOf(stays.objects), "draws of the car that stays").toBe(drawn);
  });
});
