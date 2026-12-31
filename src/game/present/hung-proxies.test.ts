import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { makeCar, runWall } from "../contact/crash-scenarios.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import { ServiceShells } from "./service-shells.ts";

const FRAME = 1 / FRAME_HZ;
const BALL = 0.05;
/** Beside the tank, clear of it. */
const SIDE_M = 2.5;
const NOBODY = Int32Array.of(-1, -1, -1, -1);
const TRUCK = Int32Array.of(-1, 0, -1, -1);

describe("given a car with the rubbish truck's body on it and somebody standing beside it", () => {
  let system: RagdollSystem;
  let shells: ServiceShells;

  beforeEach(async () => {
    system = await flatSystem();
    shells = new ServiceShells();
  });
  afterEach(() => {
    shells.dispose();
    system.dispose();
  });

  /** `car` as the services dress it (`wears`), a man beside its bed. */
  function stands(car: DeformableCar, wears: Int32Array): void {
    shells.update([car], wears);
    car.group.updateMatrixWorld(true);
    const beside = car.group.localToWorld(new THREE.Vector3(SIDE_M, 0, -1.5)).setY(0);
    system.stopWalker();
    system.startWalker(beside, 0, { cop: false, look: driverLook(0, 0) });
    for (let f = 0; f < 5; f++) system.update(FRAME, [car], true, true, null);
  }

  /** From `from` toward `to` (car frame): how far a ball goes in the dummies' world, and how far it is to `body` as drawn; Infinity where nothing is met. */
  function met(car: DeformableCar, from: THREE.Vector3, to: THREE.Vector3, body: THREE.Object3D = shells["shells"][1]!): { solid: number; drawn: number } {
    const [a, b] = [from, to].map((point) => car.group.localToWorld(point.clone()));
    const way = b!.clone().sub(a!);
    const length = way.length();
    way.normalize();
    const clear = system.sightClear(a!.x, a!.y, a!.z, way.x, way.y, way.z, length, BALL);
    const hit = new THREE.Raycaster(a, way, 0, length).intersectObject(body, true)[0];
    return { solid: clear < length ? clear + BALL : Infinity, drawn: hit?.distance ?? Infinity };
  }

  it("when the service gives the car up, then nothing of the body is left in its way, and a car that never had one has none", () => {
    const car = makeCar();
    const [over, across] = [new THREE.Vector3(SIDE_M, 1.8, -1.5), new THREE.Vector3(-SIDE_M, 1.8, -1.5)];
    stands(car, NOBODY);
    expect(system["proxies"]["hung"].balls(0), "a plain car").toBeNull();
    expect(met(car, over, across).solid, "over a plain car's back").toBe(Infinity);
    stands(car, TRUCK);
    expect(met(car, over, across).solid, "the tank's side").toBeCloseTo(met(car, over, across).drawn, 1);
    stands(car, NOBODY);
    expect(met(car, over, across).solid, "the body is gone").toBe(Infinity);
    expect(system["proxies"]["hung"].balls(0), "and its shapes with it").toBeNull();
  });

  it("when a cruiser's light bar is torn off, then nothing is met where it was; on the roof, and back on it after a reset, it is solid where it is drawn", () => {
    const car = new DeformableCar({ name: "Cruiser", body: 0xf4f4f2, accent: 0x222222 }, new THREE.Scene(), null, "police");
    const bar = car["lightBar"]!;
    const { x, y, z } = car["lightBarOrigin"];
    // Down on it, a little off its middle, where nothing sticks out.
    const down = (): { solid: number; drawn: number } => met(car, new THREE.Vector3(x + 0.3, y + 1, z), new THREE.Vector3(x + 0.3, y, z), bar);
    stands(car, NOBODY);
    const on = down();
    expect(on.drawn, "control: the bar is drawn there").toBeLessThan(1);
    expect(on.solid, "on the roof").toBeCloseTo(on.drawn, 1);
    car["detachPart"](car["lightBarPart"]!, 0);
    stands(car, NOBODY);
    expect(down().solid, "torn off").toBeGreaterThan(on.solid + 0.05);
    car.reset();
    stands(car, NOBODY);
    expect(down().solid, "back on").toBeCloseTo(on.solid, 2);
  });

  it("when the car is crushed from behind and the body bends with it, then the tank is solid where it is now drawn, not where it was", () => {
    const car = makeCar();
    runWall(70, 1, "rear", { car });
    car.group.position.set(0, car.group.position.y, 0);
    stands(car, TRUCK);
    const { rest } = shells["bends"][1]![0]!;
    const { position } = shells["hung"][1]!;
    let bent = 0;
    for (let at = 0; at < rest.length; at++) bent = Math.max(bent, Math.abs(position[at]! - rest[at]!));
    expect(bent, "control: the body bent (m)").toBeGreaterThan(0.1);
    let asked = 0;
    for (const y of [1.2, 1.6]) {
      const { solid, drawn } = met(car, new THREE.Vector3(0, y, -5), new THREE.Vector3(0, y, 0));
      if (drawn === Infinity) continue;
      asked++;
      expect(solid, `the tail at ${y} m`).toBeCloseTo(drawn, 1);
    }
    expect(asked, "control: the tail is met").toBeGreaterThan(0);
  });
});
