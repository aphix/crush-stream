import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { bootEngine, stubBrowser } from "../engine/engine-headless.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { carInState } from "../vehicle/drawn-body.test-util.ts";
import { setGround } from "../world/ground.ts";
import { mulberry32 } from "../world/placements.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import type { Doll } from "./ragdoll-body.ts";
import { BOX_FLOATS, PROXY_BOXES } from "./ragdoll-proxy.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";

/** Nearer than this (m) a part and a box count as touching: Rapier's own contacts begin at 2 mm. */
const TOUCHING_M = 0.01;
/** The longest frame the dummies' world is given whole. */
const SLOW_HZ = 20;
const FALL_S = 1.5;
/** A car's nose is this far (m) ahead of its middle, and a little more. */
const NOSE_M = 2.4;

type Seen = { pairs: number; missed: number };

const _car = new THREE.Quaternion();
const _box = new THREE.Quaternion();
const _at = new THREE.Vector3();

/** Counts into `seen`, by Rapier's own shape test, the boxes of every fitted car that part `k` of `d` touches, and those of them the world does not hold. The car he passes through is not asked. */
function countPart(sys: RagdollSystem, d: Doll, k: number, seen: Seen): void {
  const proxies = sys["proxies"];
  const part = d.bodies[k]!;
  const shape = part.collider(0).shape;
  const place = part.translation();
  const h = part.collider(0).halfExtents();
  const fits = proxies["leafFits"];
  for (const [i, body] of proxies.carBodies.entries()) {
    if (d.apart === i) continue;
    const { position, quaternion } = proxies.frames[i]!;
    const on = proxies.on[i] === 1;
    const from = on ? body.translation() : position;
    const turn = on ? body.rotation() : quaternion;
    _car.set(turn.x, turn.y, turn.z, turn.w);
    for (let n = i * PROXY_BOXES; n < i * PROXY_BOXES + proxies["shapeN"][i]!; n++) {
      const box = fits.subarray(n * BOX_FLOATS, (n + 1) * BOX_FLOATS);
      _at.fromArray(box).applyQuaternion(_car).add(from);
      const near = Math.hypot(h.x, h.y, h.z) + Math.hypot(box[3]!, box[4]!, box[5]!) + TOUCHING_M;
      if (_at.distanceTo(place) > near) continue;
      _box.fromArray(box, 6).premultiply(_car);
      if (shape.contactShape(place, part.rotation(), new (sys["R"]!.Cuboid)(box[3]!, box[4]!, box[5]!), _at, _box, TOUCHING_M) === null) continue;
      seen.pairs++;
      if (proxies["shapes"][n] === null) seen.missed++;
    }
  }
}

/** From here on every step of `sys` is preceded by the count of what the thrown dummies touch. */
function watch(sys: RagdollSystem): Seen {
  const seen = { pairs: 0, missed: 0 };
  const untangle = sys["untangle"];
  const step = untangle.step.bind(untangle);
  untangle.step = (world) => {
    for (const d of sys["dolls"]) for (let k = 0; d.live && !d.driven && k < d.bodies.length; k++) countPart(sys, d, k, seen);
    step(world);
  };
  return seen;
}

function put(car: DeformableCar, x: number, z: number, yaw: number, speed: number): void {
  car.group.position.set(x, 0, z);
  car.group.rotation.set(0, yaw, 0);
  car.group.updateMatrixWorld(true);
  car.velocity.set(speed, 0, 0);
}

function throwAt(sys: RagdollSystem, x: number, z: number, speed: number, up: number, turns: THREE.Vector3): void {
  sys["spawn"]({ car: 2, p: new THREE.Vector3(x, 1.3, z), q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turns.x), v: new THREE.Vector3(speed, up, 0), w: turns, age: 0, cop: false, rides: true, purse: false });
}

/** `falls` seeded ones of a man thrown at a wrecked car. */
function thrown(sys: RagdollSystem, cars: DeformableCar[], hz: number, falls: number): void {
  const draw = mulberry32(7);
  for (let n = 0; n < falls; n++) {
    sys.reset();
    put(cars[0]!, 0, 0, draw() * 2 * Math.PI, 0);
    put(cars[1]!, 40, 40, 0, 0);
    throwAt(sys, -5, draw() - 0.5, 6 + 24 * draw(), 5 * draw(), new THREE.Vector3(4 * draw(), 4 * draw(), 4 * draw()));
    for (let f = 0; f < FALL_S * hz; f++) sys.update(1 / hz, cars, true, false, null);
  }
}

/** `falls` seeded ones of a man in the air a step from a wrecked car, whom another car drives into it at any point of a frame. */
function struck(sys: RagdollSystem, cars: DeformableCar[], hz: number, falls: number): void {
  const draw = mulberry32(7);
  for (let n = 0; n < falls; n++) {
    sys.reset();
    put(cars[0]!, 0, 0, 0, 0);
    const speed = 15 + 30 * draw();
    const hangs = -1.9 - 0.4 * draw();
    let x = hangs - NOSE_M - speed * (0.1 + draw() / hz);
    const z = 0.3 * (draw() - 0.5);
    throwAt(sys, hangs, z, 0, 1, new THREE.Vector3(4 * draw(), 4 * draw(), 4 * draw()));
    for (let f = 0; f < FALL_S * hz; f++) {
      const drives = x < hangs + 0.2;
      if (drives) x += speed / hz;
      put(cars[1]!, x, z, Math.PI / 2, drives ? speed : 0);
      sys.update(1 / hz, cars, true, false, null);
    }
  }
}

describe("given men thrown among wrecked cars, whose boxes are in the dummies' world only while one of them can touch them", () => {
  let cars: DeformableCar[] = [];
  beforeAll(() => {
    cars = [carInState("headon", "sedan", "sedan"), carInState("untouched", "sedan", "sedan"), carInState("untouched", "sedan", "sedan")];
    put(cars[2]!, -40, -40, 0, 0);
  });
  afterAll(() => setGround(null));

  it.each([
    { how: "a man is thrown at a wreck", play: thrown, hz: FRAME_HZ, falls: 12 },
    { how: "a man is thrown at a wreck in slow frames", play: thrown, hz: SLOW_HZ, falls: 12 },
    { how: "a car drives a man into a wreck", play: struck, hz: FRAME_HZ, falls: 8 },
    { how: "a car drives a man into a wreck in slow frames", play: struck, hz: SLOW_HZ, falls: 16 },
  ])("when $how, then in every step the world holds every box a part of him touches, of all the cars have", async ({ play, hz, falls }) => {
    const sys = await flatSystem();
    try {
      const seen = watch(sys);
      play(sys, cars, hz, falls);
      expect(seen.pairs, "control: parts and boxes that touched").toBeGreaterThan(1000);
      expect(seen.missed, "of them with a box the world did not hold").toBe(0);
    } finally {
      sys.dispose();
    }
  });
});

describe("given the fleet's six cars in a pileup", () => {
  it.each([22, 33])("when its drivers are thrown about in run %i, then in every step the world holds every box they touch, and a small part of all the cars have", async (seed) => {
    stubBrowser();
    globalThis.location.hash = "#cars=6&smin=26&smax=32";
    const engine = await bootEngine({ pacer: true });
    try {
      const ragdolls = engine["ragdolls"];
      await ragdolls.preload();
      engine["pinnedSeed"] = seed;
      engine.reset();
      const seen = watch(ragdolls);
      let most = 0;
      for (let f = 0; f < 4 * FRAME_HZ; f++) {
        engine.advance(1 / FRAME_HZ, { frameDt: 1 / FRAME_HZ });
        most = Math.max(most, ragdolls["proxies"]["shapes"].filter((box) => box !== null).length);
      }
      expect(seen.pairs, "control: parts and boxes that touched").toBeGreaterThan(20);
      expect(seen.missed, "of them with a box the world did not hold").toBe(0);
      expect(most, "the most boxes in the world at once, of some 750").toBeLessThan(375);
    } finally {
      engine.dispose();
      setGround(null);
    }
  });
});
