import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DeformableCar } from "./car.ts";
import { applyDrive, idleDrive, type DriveInput } from "./car-drive.ts";
import { assignClass, CLASSES, enginePull, HANDLING, type VehicleClassId } from "./vehicle-classes.ts";
import { DT, paint } from "./test-support.ts";
import { makeWorld, tickWorld, type CrashWorld } from "../contact/crash-scenarios.test-util.ts";
import { C_OWNER, HIT_SIZE } from "../world/surfaces.ts";
import { FINE_HZ } from "../kernel/constants.ts";

const SLICE = 1 / FINE_HZ;
/** The truck's height (m) it is let down from: its belly settles on the roof, its tyres on the hood and the trunk. */
const LET_DOWN = 0.8;
const SETTLE_S = 5;

type Pair = { world: CrashWorld; sedan: DeformableCar; truck: DeformableCar };

function parkedCar(cls: VehicleClassId, y: number): DeformableCar {
  const car = new DeformableCar(paint(), new THREE.Scene());
  assignClass(car, cls);
  car.spawnFacing(0, 0, 0, 0);
  car.group.position.y = y;
  car.parked = true;
  return car;
}

function run(world: CrashWorld, seconds: number): void {
  for (let frame = 0; frame < seconds / DT; frame++) tickWorld(world, DT);
}

/** A monster truck at rest with all four tyres on a parked sedan's hood and trunk. */
function truckOnSedan(): Pair {
  const sedan = parkedCar("sedan", 0);
  const truck = parkedCar("monster", LET_DOWN);
  const world = makeWorld([sedan, truck], false, false);
  run(world, SETTLE_S);
  return { world, sedan, truck };
}

function pedals(given: Partial<DriveInput>): DriveInput {
  return { ...idleDrive(), ...given };
}

/** One slice of the truck's pedals from a dead stop: the momentum (kg m/s) along its nose it gained, and the sedan's. */
function pushOf({ sedan, truck }: Pair, given: Partial<DriveInput>): { truck: number; sedan: number } {
  sedan.velocity.set(0, 0, 0);
  truck.velocity.set(0, 0, 0);
  applyDrive(truck, pedals(given), SLICE);
  return { truck: truck.velocity.z * truck.deform.totalMass, sedan: sedan.velocity.z * sedan.deform.totalMass };
}

function planSpeed(car: DeformableCar): number {
  return Math.hypot(car.velocity.x, car.velocity.z);
}

describe("given a monster truck standing with all four tyres on a sedan's hood and trunk", () => {
  const gears = [
    { it: "when it gives gas for a slice, then it goes forward and the sedan takes the same push backward", throttle: 1, truckSign: 1 },
    { it: "when it gives gas in reverse for a slice, then it goes backward and the sedan takes the same push forward", throttle: -1, truckSign: -1 },
  ] as const;

  for (const gear of gears) {
    // mutation: sed -i '/^    pushCarriers(car);/d' src/game/vehicle/car-drive.ts
    it(gear.it, () => {
      const push = pushOf(truckOnSedan(), { throttle: gear.throttle });
      expect(push.truck * gear.truckSign, "the truck's momentum along its gear").toBeGreaterThan(50);
      expect(push.sedan, "the sedan's momentum against the truck's").toBeCloseTo(-push.truck, 6);
    });
  }

  // mutation: sed -i 's/^    const gainLon = .*/    const gainLon = 0.1;/' src/game/vehicle/car-drive.ts
  it("when its wheels are still, then neither car is pushed (guard)", () => {
    const push = pushOf(truckOnSedan(), {});
    expect(Math.abs(push.truck), "the truck's momentum").toBeLessThan(1e-3);
    expect(Math.abs(push.sedan), "the sedan's momentum").toBeLessThan(1e-3);
  });

  // mutation: sed -i 's/^  const vz = carried ? .*/  const vz = car.velocity.z;/' src/game/vehicle/car-drive.ts
  it("when the sedan is carried along at the truck's own speed, then a truck that brakes takes no speed off itself or the sedan: its tyres do not slip on it", () => {
    const { sedan, truck } = truckOnSedan();
    for (const car of [sedan, truck]) car.velocity.set(0, 0, 5);
    applyDrive(truck, pedals({ brake: 1 }), SLICE);
    expect(truck.velocity.z, "the truck's speed").toBeCloseTo(5, 6);
    expect(sedan.velocity.z, "the sedan's speed").toBeCloseTo(5, 6);
  });
});

describe("given a monster truck with its front tyres on a sedan and its rear tyres on the road", () => {
  // mutation: sed -i 's/^  for (let i = 0; i < WHEELS; i++) engineShare\[i\] = engine > 0 .*/  engineShare.fill(1);/' src/game/vehicle/wheel-push.ts
  it("when it gives gas for a slice, then the sedan takes only the front tyres' share of the push and the road the rest", () => {
    const pair = truckOnSedan();
    for (const rear of [2, 3]) pair.truck.wheelHit[rear * HIT_SIZE + C_OWNER] = -1;
    const push = pushOf(pair, { throttle: 1 });
    const share = -push.sedan / push.truck;
    expect(share, "the sedan's share of the push").toBeGreaterThan(0.1);
    expect(share, "the sedan's share of the push").toBeLessThan(0.9);
  });
});

/** Both cars' plan kinetic energy (J). */
function planEnergy({ sedan, truck }: Pair): number {
  return [sedan, truck].reduce((sum, car) => sum + 0.5 * car.deform.totalMass * planSpeed(car) ** 2, 0);
}

describe("given a monster truck at full throttle on a sedan's hood and trunk", () => {
  // mutation: sed -i 's/^  const mass = car.deform.totalMass;$/  const mass = 4 * car.deform.totalMass;/' src/game/vehicle/wheel-push.ts
  it("when each slice's drive is weighed, then the two cars gain no more energy than the engine put in at the tread (guard)", () => {
    const pair = truckOnSedan();
    const { sedan, truck } = pair;
    const pull = enginePull(CLASSES.monster, 0, HANDLING.realism) * truck.deform.totalMass;
    let slices = 0;
    for (; slices < 60; slices++) {
      const before = planEnergy(pair);
      const slipBefore = truck.velocity.z - sedan.velocity.z;
      applyDrive(truck, pedals({ throttle: 1 }), SLICE);
      const slip = (slipBefore + truck.velocity.z - sedan.velocity.z) / 2;
      expect(planEnergy(pair) - before, `slice ${slices}: energy gained (J)`).toBeLessThanOrEqual(pull * slip * SLICE * 1.05);
    }
    expect(planSpeed(truck), "the truck did drive").toBeGreaterThan(1);
  });
});

describe("given a monster truck parked on a sedan", () => {
  // mutation: sed -i 's/^  CARRIED\[CARRIED_STOP\] = .*/  CARRIED[CARRIED_STOP] = 3;/' src/game/vehicle/wheel-push.ts
  it("when its driver stands on the brake for 10 s, then neither car walks or shakes", () => {
    const pair = truckOnSedan();
    const { world, sedan, truck } = pair;
    world.pedals.set(truck, pedals({ brake: 1 }));
    run(world, 1);
    const from = { truck: truck.group.position.clone(), sedan: sedan.group.position.clone() };
    let fastest = 0;
    for (let frame = 0; frame < 10 / DT; frame++) {
      tickWorld(world, DT);
      fastest = Math.max(fastest, planSpeed(truck), planSpeed(sedan));
    }
    expect(fastest, "the fastest either moved (m/s)").toBeLessThan(0.05);
    expect(truck.group.position.distanceTo(from.truck), "how far the truck moved (m)").toBeLessThan(0.02);
    expect(sedan.group.position.distanceTo(from.sedan), "how far the sedan moved (m)").toBeLessThan(0.02);
  });
});
