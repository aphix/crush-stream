import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { launch, makeCar, runWall } from "../contact/crash-scenarios.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import { ServiceShells } from "./service-shells.ts";

const FRAME = 1 / FRAME_HZ;
const BALL = 0.05;
/** Beside the tank, clear of it. */
const SIDE_M = 2.5;
/** Out of every car's reach. */
const FAR_OFF_M = -40;
const NOBODY = Int32Array.of(-1, -1, -1, -1, -1);
const TRUCK = Int32Array.of(-1, 0, -1, -1, -1);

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

  /** `car` as the services dress it (`wears`), a man beside its bed: what nobody is near is not in the dummies' world. */
  function stands(car: DeformableCar, wears: Int32Array): void {
    shells.update([car], wears);
    car.group.updateMatrixWorld(true);
    const beside = car.group.localToWorld(new THREE.Vector3(SIDE_M, 0, -1.5)).setY(0);
    system.stopWalker();
    system.startWalker(beside, 0, { cop: false, look: driverLook(0, 0) });
    for (let f = 0; f < 5; f++) system.update(FRAME, [car], true, true, null);
  }

  /** From `from` toward `to` (car frame): how far a ball goes in the dummies' world, and how far it is to the body as drawn; Infinity where nothing is met. */
  function met(car: DeformableCar, from: THREE.Vector3, to: THREE.Vector3): { solid: number; drawn: number } {
    const [a, b] = [from, to].map((point) => car.group.localToWorld(point.clone()));
    const way = b!.clone().sub(a!);
    const length = way.length();
    way.normalize();
    const clear = system.sightClear(a!.x, a!.y, a!.z, way.x, way.y, way.z, length, BALL);
    const hit = new THREE.Raycaster(a, way, 0, length).intersectObject(shells["shells"][1]!, true)[0];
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

  /** He stands on the truck's tank for a second, then `drive` moves the truck, told the seconds since, for `lasts` s: whether he kept his feet, how far he was taken along it (m), and how deep his torso or head ever was in the tank as drawn (m). */
  function rides(lasts: number, drive: (car: DeformableCar, seconds: number) => void): { stands: boolean; taken: number; rose: number; deepest: number } {
    const car = makeCar();
    launch(car, 0, 0, Math.PI / 2, 0, 0);
    stands(car, TRUCK);
    const { solids, position } = shells["hung"][1]!;
    const size = new THREE.Vector3();
    const volume = (box: THREE.Box3): number => box.getSize(size).x * size.y * size.z;
    // The biggest thing on it.
    const tank = solids.map((solid) => new THREE.Box3().setFromPoints(Array.from(solid, (vertex) => new THREE.Vector3().fromArray(position, vertex * 3)))).reduce((a, b) => (volume(b) > volume(a) ? b : a));
    const on = car.group.localToWorld(new THREE.Vector3(0.3, tank.max.y, (tank.min.z + tank.max.z) / 2));
    system.stopWalker();
    system.startWalker(on.setY(on.y + 0.05), 0, { cop: false, look: driverLook(0, 0) });
    const { bodies } = system["dolls"][WALKER_SLOT]!;
    const at = (part: number): THREE.Vector3 => {
      const { x, y, z } = bodies[part]!.translation();
      return new THREE.Vector3(x, y, z);
    };
    for (let f = 0; f < FRAME_HZ; f++) system.update(FRAME, [car], true, true, null);
    expect(system.walker.state, "control: he stands up there").toBe("stand");
    const { x: from, y: high } = at(0);
    let stood = true;
    let deepest = 0;
    for (let f = 1; f <= lasts * FRAME_HZ; f++) {
      drive(car, f * FRAME);
      system.update(FRAME, [car], true, true, null);
      car.group.updateMatrixWorld(true);
      stood &&= system.walker.state === "stand";
      for (const part of [0, 1]) {
        const { x, y, z } = car.group.worldToLocal(at(part));
        deepest = Math.max(deepest, Math.min(x - tank.min.x, tank.max.x - x, y - tank.min.y, tank.max.y - y, z - tank.min.z, tank.max.z - z));
      }
    }
    return { stands: stood, taken: at(0).x - from, rose: at(0).y - high, deepest };
  }

  /** The truck goes along x at `speed` (m/s). */
  const goes = (car: DeformableCar, speed: number): void => launch(car, car.group.position.x + speed * FRAME, 0, Math.PI / 2, speed, 0);

  it("when the truck under him creeps off and stops, then he goes with it and keeps his feet; when it drives off, or tips over, he loses them, and is never in the tank", () => {
    const creeps = rides(2, (car, seconds) => goes(car, seconds < 1 ? 1.5 : 0));
    expect(creeps.stands, "creeping: on his feet").toBe(true);
    expect(creeps.taken, "creeping: how far it took him (m)").toBeCloseTo(1.5, 0);
    const drives = rides(2.5, (car, seconds) => goes(car, seconds < 1.2 ? 8 : 0));
    expect(drives.stands, "driving off and braking: on his feet").toBe(false);
    const tips = rides(2.5, (car, seconds) => {
      const lean = Math.min(1, seconds / 1.5) * (Math.PI / 2);
      car.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), lean));
      car.group.position.y = 0.5 * Math.sin(lean);
    });
    expect(tips.stands, "tipping over: on his feet").toBe(false);
    expect(Math.max(creeps.deepest, drives.deepest, tips.deepest), `his middle in the tank (m): creeping ${creeps.deepest.toFixed(2)}, driving ${drives.deepest.toFixed(2)}, tipping ${tips.deepest.toFixed(2)}`).toBeLessThan(0.1);
  });

  it("when the truck under him is lowered 0.4 m in a second, then he goes down with it and does not stand on the air where its top was", () => {
    const { stands: stood, rose } = rides(1.5, (car, seconds) => {
      car.group.position.y -= seconds <= 1 ? 0.4 * FRAME : 0;
    });
    expect(stood, "on his feet").toBe(true);
    expect(rose, "how far he rose (m)").toBeCloseTo(-0.4, 1);
  });

  it("when he goes away, the truck drives off and both come together again somewhere else, then the tank is solid there too", () => {
    const car = makeCar();
    const [over, across] = [new THREE.Vector3(SIDE_M, 1.8, -1.5), new THREE.Vector3(-SIDE_M, 1.8, -1.5)];
    stands(car, TRUCK);
    const first = met(car, over, across);
    expect(first.solid, "at first").toBeCloseTo(first.drawn, 1);
    system.stopWalker();
    system.startWalker(new THREE.Vector3(FAR_OFF_M, 0, 0), 0, { cop: false, look: driverLook(0, 0) });
    for (let f = 0; f < 5; f++) system.update(FRAME, [car], true, true, null);
    expect(system["proxies"]["on"][0], "control: with nobody near, the truck is not in the dummies' world").toBe(0);
    launch(car, 10, 5, 1, 0, 0);
    stands(car, TRUCK);
    expect(met(car, over, across).solid, "back").toBeCloseTo(first.drawn, 1);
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
