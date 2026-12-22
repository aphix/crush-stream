import * as THREE from "three";
import { PART_SLOTS } from "../vehicle/part-state.ts";
import type { EffectCar, EffectPart, EffectWheel } from "./engine-audio-effects.ts";

export function makePart(): EffectPart {
  return { detached: false, folding: false, held: false, hingeT: 0, mirror: false, swing: null, velocity: new THREE.Vector3(), shape: { airborne: true, asleep: false }, object: { matrixWorld: new THREE.Matrix4().setPosition(3, 1, 4) } };
}

export function makeWheel(): EffectWheel {
  return { loose: false, velocity: new THREE.Vector3(), shape: { airborne: true, asleep: false }, object: { matrixWorld: new THREE.Matrix4().setPosition(2, 0.3, 5) } };
}

/** A car the feed reads with the fields a test sets: `severity` is its newest stroke's. */
export interface TestCar extends EffectCar {
  severity: number;
  partList: EffectPart[];
  wheelList: EffectWheel[];
  suspension: { offset: Float64Array; room: number };
}

/** A car at rest and whole: its springs at 6 cm of bump room. */
export function makeCar(): TestCar {
  const car: TestCar = {
    velocity: new THREE.Vector3(),
    stored: false,
    group: { position: new THREE.Vector3(), visible: true },
    severity: 0,
    scratches: { count: 0, version: 0, newestSeverity: () => car.severity },
    deform: { crushAmount: 0 },
    partList: Array.from({ length: PART_SLOTS }, makePart),
    wheelList: Array.from({ length: 4 }, makeWheel),
    suspension: { offset: new Float64Array(4), room: 0.06 },
    wheels: Array.from({ length: 4 }, () => ({ matrixWorld: new THREE.Matrix4().setPosition(1, 0.3, 1.5) })),
    flapSpeed: 0,
  };
  return car;
}

/** The marks' wheel slots of two cars: four a car, no hub scraping. */
export function makeWheels() {
  return { scrape: new Uint8Array(8), surface: new Uint8Array(8).fill(255), px: new Float32Array(8), py: new Float32Array(8), pz: new Float32Array(8), vx: new Float32Array(8), vz: new Float32Array(8) };
}
