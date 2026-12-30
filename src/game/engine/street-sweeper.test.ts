import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { LITTER, LitterTable, PIECE, PIECE_INTS } from "../ai/civilians/litter-table.ts";
import { makeCar, launch, makeWorld, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { carLayout } from "../net/car-pose.ts";
import { makeCarFrame } from "../net/codec.ts";
import { sentAll } from "../net/sent-snapshot.test-util.ts";
import { ParkingScene } from "../present/parking-scene.ts";
import { HUBS } from "../vehicle/car-air-body.ts";
import { paint } from "../vehicle/test-support.ts";
import { DeformableCar } from "../vehicle/car.ts";
import type { LooseBody } from "../vehicle/car-core.ts";
import { LOOSE_BODIES } from "../vehicle/part-state.ts";
import { assignClass } from "../vehicle/vehicle-classes.ts";
import { StreetSweeper, takeAlong } from "./street-sweeper.ts";

const FRAME = 1 / FRAME_HZ;
/** The sweeper's way in the rows: up z along x = 0 at its speed (m/s), from here to there (m). */
const SPEED = 7;
const FROM = -12;
const TO = 32;
const NOBODY = { count: 0, x: [], z: [] };

/** `count` cars far off the way whose parts and one wheel each have all come off. */
function tornCars(count: number): DeformableCar[] {
  return Array.from({ length: count }, (_, at) => {
    const car = makeCar();
    launch(car, 40, at * 12, 0, 0, 0);
    for (const part of car["parts"]) if (part.region === undefined || part.region === null) car["detachPart"](part, 0);
    car["dropWheel"](3, "hubRR");
    return car;
  });
}

function looseOf(cars: readonly DeformableCar[]): LooseBody[] {
  return cars.flatMap((car) => Array.from({ length: LOOSE_BODIES }, (_, body) => car.looseBody(body)).filter((body) => body !== null));
}

/** Lays `bodies` in the street, `off(index)` m to the side of the sweeper's way, one behind the other. */
function lay(bodies: readonly LooseBody[], off: (index: number) => number): void {
  for (const [index, { object, velocity, angular, shape }] of bodies.entries()) {
    object.position.set(off(index), 0.5, index);
    object.quaternion.identity();
    velocity.set(0, 0, 0);
    angular.set(0, 0, 0);
    shape.asleep = false;
  }
}

function pickup(): DeformableCar {
  const car = new DeformableCar(paint(), new THREE.Scene(), null, "pickup");
  launch(car, 0, FROM, 0, 0, 0);
  return car;
}

/** The street with `cars`' parts in it, a sweeper that waits, and one pass of it, `each` frame. */
function street(cars: DeformableCar[], walkers: { count: number; x: number[]; z: number[] } = NOBODY) {
  const truck = pickup();
  const all = [...cars, truck];
  const world = makeWorld(all, false, false, null);
  const mouth = new StreetSweeper();
  const run = (seconds: number, speed: number, each?: () => void): void => {
    for (let frame = 0; frame < seconds * FRAME_HZ; frame++) {
      truck.velocity.set(0, truck.velocity.y, speed);
      if (speed > 0) mouth.step(truck, all, walkers, FRAME);
      tickWorld(world, FRAME);
      each?.();
    }
  };
  return { truck, run, pass: (each?: () => void) => run((TO - FROM) / SPEED, SPEED, each) };
}

/** Which of the loose bodies of `car` its part state says are gone from the street. */
function goneOf(car: DeformableCar): string {
  const { parts } = makeCarFrame(carLayout(car));
  car.readPartNetState(parts);
  return `${Array.from(parts.flags, (flags) => (flags & 9) === 9 ? 1 : 0).join("")} ${parts.wheelLoose >> 4}`;
}

describe("given a street with some twenty car parts and wheels lying in it, and two more on the far sidewalk", () => {
  // mutation: sed -i 's/^const DRAWN_IN = 6;/const DRAWN_IN = 0.2;/' src/game/engine/street-sweeper.ts
  // mutation: sed -i 's/if (gap > SWEEP_REACH || Math.abs/if (gap > 9 || Math.abs/' src/game/engine/street-sweeper.ts
  it("when the street sweeper has gone by once, then every one in its reach is gone, and the two outside it have not moved", () => {
    const cars = tornCars(3);
    const bodies = looseOf(cars);
    const isFar = (index: number): boolean => index === 5 || index === 11;
    lay(bodies, (index) => (isFar(index) ? 6.5 : -3 + ((index * 7) % 13) / 2));
    const { run, pass } = street(cars);
    run(2, 0);
    const far = bodies.filter((_, index) => isFar(index));
    const lay6 = far.map(({ object }) => object.position.clone());
    expect(bodies.length - far.length, "parts in its reach").toBeGreaterThanOrEqual(20);
    pass();
    expect(bodies.filter((body, index) => !isFar(index) && body.object.visible).length, "of them left").toBe(0);
    for (const [index, { object }] of far.entries()) {
      expect(object.visible, "outside its reach: it lies there").toBe(true);
      expect(object.position.distanceTo(lay6[index]!), "and has not moved (m)").toBeLessThan(0.01);
    }
  });

  // mutation: sed -i 's/ || isUnderfoot(walkers, _middle.x, _middle.z, body.shape.reach)) return;/) return;/' src/game/engine/street-sweeper.ts
  it("when somebody stands on one of them, then that one stays", () => {
    const cars = tornCars(1);
    const bodies = looseOf(cars);
    lay(bodies, () => 1);
    const { run, pass } = street(cars, { count: 1, x: [1], z: [3] });
    run(2, 0);
    pass();
    expect(bodies[3]!.object.visible, "the one he stands on").toBe(true);
    expect(bodies.at(-1)!.object.visible, "control: the last one").toBe(false);
  });

  // mutation: sed -i 's/car.stored || isWreck(car) || dt/car.stored || dt/' src/game/engine/street-sweeper.ts
  it("when the sweeper is a wreck that is pushed along, then nothing goes into it", () => {
    const cars = tornCars(1);
    const bodies = looseOf(cars);
    lay(bodies, () => 3);
    const { truck, run, pass } = street(cars);
    run(2, 0);
    truck.deform.drivetrainAlive = false;
    pass();
    expect(bodies.every(({ object }) => object.visible)).toBe(true);
  });

  // mutation: sed -i 's/ | (p.detached \&\& !p.object.visible .* ? PART_GONE : 0);/;/' src/game/vehicle/car-parts.ts
  // mutation: sed -i 's/^      if (loose \&\& (f \& PART_GONE) !== 0) p.object.visible = false;$//' src/game/vehicle/car.ts
  // mutation: sed -i 's/w.visible = ((parts.wheelLoose >> (i + WHEEL_GONE)) \& 1) === 0;/w.visible = true;/' src/game/vehicle/car.ts
  it("when the host's sweeper has gone by, then a guest who had copies of the parts of his own, elsewhere, has the same ones gone, and one who joins after it too; the car made whole has all of them on again", () => {
    const [host] = tornCars(1);
    const guest = makeCar();
    const stood = sentAll(host!, 1, 1).cars[0]!;
    guest.takeNetState(stood.deform, stood.parts);
    const bodies = looseOf([host!]);
    // The first two lie out of its reach; the last is a wheel.
    lay(bodies, (index) => (index < 2 ? 7 : 1));
    const { run, pass } = street([host!]);
    run(2, 0);
    pass();
    const gone = goneOf(host!);
    expect(gone, "control: seven parts and a wheel are gone").toMatch(/1{5,}.* 8$/);
    expect(looseOf([host!]).length, "control: two are left").toBe(2);
    const swept = sentAll(host!, 1, 2).cars[0]!;
    const joiner = makeCar();
    for (const machine of [guest, joiner]) {
      machine.takeNetState(swept.deform, swept.parts);
      expect(goneOf(machine)).toBe(gone);
      expect(machine.freeObjects([], 0), "drawn in the street").toBe(2);
    }
    host!.resetVisual();
    const whole = sentAll(host!, 1, 3).cars[0]!;
    guest.takeNetState(whole.deform, whole.parts);
    expect(guest["parts"].every(({ object, detached }) => object.visible && !detached), "every part on the guest's car").toBe(true);
  });

  // mutation: sed -i 's/^      body.object.visible = false;/      body.velocity.set(this.velocityX, 0, this.velocityZ);/' src/game/engine/street-sweeper.ts
  it("when a guest's own copies lie in its way and the host's lie elsewhere, then the copies are gone too, and none goes along under the bumper however often the host tells of his", () => {
    const [host] = tornCars(1);
    const told = sentAll(host!, 1, 1).cars[0]!;
    const guest = makeCar();
    launch(guest, 40, 0, 0, 0, 0);
    guest.takeNetState(told.deform, told.parts);
    const copies = looseOf([guest]).slice(0, -1);
    expect(copies.length, "control: copies").toBeGreaterThan(5);
    lay(copies, () => 1);
    const { run, pass } = street([guest]);
    run(2, 0);
    let frame = 0;
    pass(() => {
      if (++frame % FRAME_HZ === 0) guest.takeNetState(told.deform, told.parts);
    });
    expect(copies.filter(({ object }) => object.visible).length, "copies drawn").toBe(0);
    expect(goneOf(host!), "the host's own are not gone").not.toContain("1");
  });
});

describe("given a car four of whose panels came off in the reverse of their order", () => {
  /** The panels of `car` that lie drawn in the street. */
  const drawnOf = (car: DeformableCar): string => car["parts"].filter(({ region, detached, object }) => region && detached && object.visible).map(({ name }) => name).join();
  const torn = (count: number): DeformableCar => {
    const car = makeCar();
    launch(car, 40, 0, 0, 0, 0);
    for (const panel of car["parts"].filter(({ region }) => region).slice(0, count).reverse()) car["detachPart"](panel, 0);
    return car;
  };
  const joinerOf = (host: DeformableCar): DeformableCar => {
    const joiner = makeCar();
    const { deform, parts } = sentAll(host, 1, 1).cars[0]!;
    joiner.takeNetState(deform, parts);
    return joiner;
  };

  // mutation: sed -i 's/ \&\& (!p.region || this.liveShells.includes(p)) ? PART_GONE/ ? PART_GONE/' src/game/vehicle/car-parts.ts
  it("when somebody joins, with no sweeper anywhere, then two of them are drawn on his machine as on the host's", () => {
    const host = torn(4);
    expect(drawnOf(host).split(",").length, "the host's").toBe(2);
    expect(goneOf(host), "none is told as swept").not.toContain("1");
    expect(drawnOf(joinerOf(host)).split(",").length, "who joins").toBe(2);
  });

  // mutation: sed -i 's/^    if (drawn <= LIVE_SHELLS) return;/    if (this.liveShells.length <= LIVE_SHELLS) return;/' src/game/vehicle/car-parts.ts
  it("when the sweeper took one of two and another comes off, then the two left are drawn on both machines", () => {
    const host = torn(2);
    const [taken, , next] = host["parts"].filter(({ region }) => region);
    taken!.object.visible = false;
    host["detachPart"](next!, 0);
    expect(drawnOf(host).split(",").length, "the host's").toBe(2);
    expect(drawnOf(joinerOf(host)), "who joins").toBe(drawnOf(host));
  });
});

describe("given a wreck in the game's scene, one of its wheels off and far down the street", () => {
  /** The wreck's body as drawn once wheel `wheel` lies there, or once the sweeper `took` it. */
  function drawnWithout(wheel: number, took: boolean): number[] {
    const scene = new ParkingScene();
    const car = new DeformableCar(paint(), scene, null, "sedan");
    assignClass(car, "sedan");
    scene.add(car.group);
    launch(car, 0, 0, 0, 0, 0);
    car.applyImpact(new THREE.Vector3(0.6, 0.6, 2), new THREE.Vector3(0, 0, -1), 14, 14);
    for (let frame = 0; frame < 30; frame++) {
      car.step(FRAME);
      car.updateSkin();
    }
    car["dropWheel"](wheel, HUBS[wheel]!);
    const { object } = car["looseWheels"][wheel]!;
    object.position.set(40, 0.3, 0);
    object.visible = !took;
    scene.sync(true);
    car.updateSkin();
    return Array.from(car["body"].geometry.getAttribute("position").array);
  }

  it("when the sweeper takes the wheel, whichever it is, then the wreck is drawn on as if it still lay there", () => {
    for (const wheel of HUBS.keys()) {
      const lying = drawnWithout(wheel, false);
      const apart = drawnWithout(wheel, true).reduce((most, at, axis) => Math.max(most, Math.abs(at - lying[axis]!)), 0);
      expect(apart, `wheel ${wheel}: how far (m) any point of the body is drawn elsewhere`).toBe(0);
    }
  });
});

describe("given hours skipped by hand in which the sweeper went up the street", () => {
  // mutation: sed -i 's/ \&\& isBesideWay(way, _middle.x, _middle.z)//' src/game/engine/street-sweeper.ts
  it("when the parts beside its way are looked for, then they are gone and one 5 m off is not", () => {
    const cars = tornCars(1);
    const bodies = looseOf(cars);
    lay(bodies, (index) => (index === 2 ? 6 : 3));
    takeAlong(cars, Float32Array.of(0, FROM, 0, 4, 0, TO), NOBODY);
    expect(bodies.map(({ object }) => (object.visible ? 1 : 0)).join(""), "still there").toBe(bodies.map((_, index) => (index === 2 ? 1 : 0)).join(""));
  });
});

describe("given a cup, a can on a bench and a bottle across the street", () => {
  const table = new LitterTable(new Float32Array(0), new Float32Array(0));
  const drop = (slot: number, kind: number, x: number, z: number, y = 0): void => table.ints.set([kind, x * 100, z * 100, y * 100, 40 + slot], table.pieceBase + slot * PIECE_INTS);

  // mutation: sed -i 's/ || ints\[base + PIECE.y\]! > 0) continue;/) continue;/' src/game/engine/street-sweeper.ts
  it("when the sweeper goes by, then on any machine the cup slides to its mouth, nearer each frame, and is gone; the can and the bottle stay", () => {
    drop(0, LITTER.cup, 3, 2);
    drop(1, LITTER.can, 2, 3, 0.46);
    drop(2, LITTER.bottle, 7, 2);
    const truck = pickup();
    const mouth = new StreetSweeper();
    const slid: { slot: number; gap: number }[] = [];
    const gone: string[] = [];
    let lifted = false;
    for (let z = FROM; z < TO; z += SPEED * FRAME) {
      truck.group.position.z = z;
      mouth.step(truck, [], NOBODY, FRAME);
      mouth.drawLitter(truck, table, NOBODY, FRAME, () => lifted, (slot, x, at) => void slid.push({ slot, gap: hypot2(x, at - z - 1.9) }), (x, at) => {
        lifted = true;
        gone.push(`${x},${at}`);
      });
    }
    expect(gone.join(" "), "gone, by where the city has them").toBe("3,2");
    expect(slid.length, "frames it slid").toBeGreaterThan(10);
    expect(slid.every(({ slot }) => slot === 0), "nothing else slid").toBe(true);
    expect(slid.every(({ gap }, at) => at === 0 || gap < slid[at - 1]!.gap), "nearer each frame").toBe(true);
    expect(table.ints[table.pieceBase + PIECE.kind], "the city's own row is its own to change").toBe(LITTER.cup);
  });
});
