import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { QUIET_HZ } from "../kernel/constants.ts";
import { DeformableCar } from "./car.ts";
import type { DetachPart } from "./car-core.ts";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { partMass, stepLoose } from "./loose-step.ts";
import { LIES_FLAT, lowest, plateUp } from "./loose-step.test-util.ts";
import { paint } from "./test-support.ts";
import { carClass } from "./vehicle-classes.ts";

const H = 1 / QUIET_HZ;
/** A torn part at rest on a flat road stands no deeper in it and no higher over it than this (m), by its drawn vertices. */
const RESTS_WITHIN = 0.02;
/** How long (s) a part let down has to fall asleep: a hood stood on its edge topples first. */
const SETTLES_S = 12;
/** The six ways a part is let down from 1 m, as turns (rad) about x and z. */
const LAYS = [["as built", 0, 0], ["upside down", Math.PI, 0], ["nose down", Math.PI / 2, 0], ["nose up", -Math.PI / 2, 0], ["left side down", 0, Math.PI / 2], ["right side down", 0, -Math.PI / 2]] as const;

const parked = (id: CarStyleId): DeformableCar => {
  const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
  car.spawnFacing(0, -30, 0, 0);
  return car;
};

/** The height (m) of the lowest drawn vertex of `object`, itself and all it carries. */
function drawnLow(object: THREE.Object3D): number {
  object.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  let low = Infinity;
  object.traverseVisible((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const at = (o.geometry as THREE.BufferGeometry).getAttribute("position");
    for (let v = 0; v < at.count; v++) low = Math.min(low, p.fromBufferAttribute(at, v).applyMatrix4(o.matrixWorld).y);
  });
  return low;
}

describe("given every part torn off an undented car, let down on a flat road", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when each of the ${id}'s is let down six ways, then it falls asleep with its lowest drawn point within ${RESTS_WITHIN * 100} cm of the road`, () => {
      const car = parked(id);
      const off: string[] = [];
      let lays = 0;
      for (const part of car["parts"]) {
        car["detachPart"](part, 0, new THREE.Vector3());
        for (const [lay, rx, rz] of LAYS) {
          part.object.position.set(0, 1, 0);
          part.object.quaternion.setFromEuler(new THREE.Euler(rx, 0, rz));
          part.velocity.set(0, 0, 0);
          part.angular.set(0, 0, 0);
          Object.assign(part.shape, { asleep: false, airborne: true, restFor: 0 });
          for (let t = 0; t < SETTLES_S && !part.shape.asleep; t += H) stepLoose(part, H, -1);
          const low = drawnLow(part.object);
          lays++;
          if (!part.shape.asleep || !(Math.abs(low) <= RESTS_WITHIN)) off.push(`${part.name} ${lay}: ${(low * 1000).toFixed(0)} mm${part.shape.asleep ? "" : ", awake"}`);
        }
      }
      expect(lays, "lays read").toBeGreaterThanOrEqual(14 * LAYS.length);
      expect(off, `${id}: ${off.length} of ${lays} lays off the road`).toHaveLength(0);
      car.dispose();
    });
  }
});

describe("given a door with its mirror on it", () => {
  it("when the door tears, then the mirror is off too, a part of its own beside it that leaves at the car's velocity, and the door flies without it", () => {
    for (const side of [0, 1] as const) {
      const car = parked("sedan");
      car.velocity.set(3, 0, 12);
      const [door, mirror] = [car["doorParts"][side]!, car["mirrorParts"][side]!];
      car["detachPart"](door, 0, new THREE.Vector3());
      expect(mirror.detached, `${mirror.name} is off`).toBe(true);
      expect(mirror.object.parent, `${mirror.name} is the world's`).toBe(door.object.parent);
      expect(mirror.velocity.distanceTo(car.velocity), `${mirror.name}'s velocity off the car's`).toBeLessThan(1e-9);
      expect(mirror.object.position.distanceTo(door.object.position), `${mirror.name} starts at its door`).toBeLessThan(1);
      let carried = false;
      door.object.traverse((o) => void (carried ||= o === mirror.object));
      expect(carried, `${door.name} carries its mirror`).toBe(false);
      expect(car["mirrorParts"][1 - side]!.detached, "the other door's mirror is still on").toBe(false);
      car.dispose();
    }
  });
});

/** The speed (m/s) a torn door is let slide at: 112 km/h. */
const TORN_AT = 31;
const SLIDES_S = 2.6;

/** Part `name` torn off a parked `id`, lying on its outer face, the one its mirror stood on, 1 mm over the road, sliding along +z. */
function onOuterFace(id: CarStyleId, name: "doorL" | "doorR"): { part: DetachPart; kg: number } {
  const car = parked(id);
  const part = car["parts"].find((p) => p.name === name)!;
  car["detachPart"](part, 0, new THREE.Vector3());
  part.object.quaternion.setFromUnitVectors(new THREE.Vector3(name === "doorL" ? -1 : 1, 0, 0), new THREE.Vector3(0, -1, 0));
  part.object.position.set(0, 0, 0);
  part.object.position.y = 0.001 - lowest(part);
  part.velocity.set(0, 0, TORN_AT);
  part.angular.set(0, 0, 0);
  Object.assign(part.shape, { asleep: false, airborne: false, restFor: 0 });
  return { part, kg: partMass(part, carClass(car)) };
}

describe("given a torn door on the road on its outer face", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when each of the ${id}'s slides at ${TORN_AT} m/s, then it stays flat and slows by the road alone, with nothing of it in the road`, () => {
      for (const name of ["doorL", "doorR"] as const) {
        const { part, kg } = onOuterFace(id, name);
        expect(Math.abs(drawnLow(part.object)), `${name}: its lowest drawn point as laid (m)`).toBeLessThanOrEqual(RESTS_WITHIN);
        let least = 1;
        for (let k = 1; k * H <= SLIDES_S; k++) {
          stepLoose(part, H, -1, undefined, undefined, kg);
          least = Math.min(least, plateUp(part));
        }
        expect(least, `${name}: the least of its plate's normal up`).toBeGreaterThan(LIES_FLAT);
        expect(part.velocity.length(), `${name}: its speed (m/s) after ${SLIDES_S} s`).toBeGreaterThan(TORN_AT / 2);
      }
    });
  }
});
