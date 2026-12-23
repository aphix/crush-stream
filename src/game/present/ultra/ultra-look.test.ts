import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { envYaw, LOOK } from "./ultra-look.ts";

/** Smallest signed turn (rad) from azimuth `a` to `b`. */
const turn = (a: number, b: number): number => Math.atan2(Math.sin(b - a), Math.cos(b - a));

describe("given the picture of the sky Ultra's cars reflect", () => {
  it("when its texels are read, then none is a plant's green, so chrome in a street mirrors no meadow, and the sky above is still blue", async () => {
    const file = await readFile(new URL("../../../../public/ultra/sky.hdr", import.meta.url));
    const { data } = new HDRLoader().parse(new Uint8Array(file).buffer);
    if (!(data instanceof Uint16Array)) throw new Error("HDRLoader answered no half-float pixels");
    let green = 0;
    let blue = 0;
    for (let at = 0; at < data.length; at += 4) {
      const g = THREE.DataUtils.fromHalfFloat(data[at + 1]!);
      const b = THREE.DataUtils.fromHalfFloat(data[at + 2]!);
      if (b * 2 < g) green++;
      if (b > g * 1.2) blue++;
    }
    expect(blue, "control: texels of blue sky").toBeGreaterThan(data.length / 4 / 10);
    expect(green, "texels of plant green").toBe(0);
  });
});

describe("given the sky's sun disc and a sun light (the stage's, a course's) at any azimuth", () => {
  const lights = [new THREE.Vector3(-10, 22, 9), new THREE.Vector3(1, 5, 0), new THREE.Vector3(0.3, 1, -4), new THREE.Vector3(0, 3, 0.01), new THREE.Vector3(7, 2, -7)];
  for (const sun of lights) {
    it(`when the environment is turned to face a light at (${sun.x}, ${sun.y}, ${sun.z}), then three's environment rotation takes the sky's sun to the light's azimuth`, () => {
      const el = THREE.MathUtils.degToRad(45);
      const skySun = new THREE.Vector3(Math.cos(el) * Math.cos(LOOK.skySunAzimuth), Math.sin(el), Math.cos(el) * Math.sin(LOOK.skySunAzimuth));
      // A material samples the environment at the inverse of this rotation, so the world direction of the sky's sun is the rotation applied to it.
      const world = skySun.clone().applyEuler(new THREE.Euler(0, envYaw(sun), 0));
      expect(Math.abs(turn(Math.atan2(sun.z, sun.x), Math.atan2(world.z, world.x))), `azimuth off by ${turn(Math.atan2(sun.z, sun.x), Math.atan2(world.z, world.x))} rad`).toBeLessThan(1e-9);
      expect(Math.abs(world.y - skySun.y), "the rotation moved the sun's height").toBeLessThan(1e-12);
    });
  }
});
