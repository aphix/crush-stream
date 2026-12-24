import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { solidsOf, type PropCollider } from "./placements.ts";
import { type CrashWorld, launch, makeWorld, PARKED, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { sampleField } from "../contact/cage-outline.ts";
import { propContact, type PropHits } from "../contact/prop-contact.ts";
import { physicsSlice, sliceSpeed } from "../contact/sat.ts";
import { newWorld, settleStep, stepWorld } from "../engine/world-step.ts";
import { parkedStyle } from "../scenes/door-rig.test-util.ts";
import { cageLift } from "../vehicle/car-cage-rig.ts";
import type { LidProfile } from "../vehicle/car-parts.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { CAR_STYLE_IDS, type CarStyleId } from "../vehicle/car-variants.ts";
import { drawnGeometry } from "../vehicle/drawn-body.test-util.ts";
import { FINE_HZ, FRAME_HZ } from "../kernel/constants.ts";

/**
 * An open boot lid, hatch or drop gate against what stands behind the car: a wall shuts it just as far as it must, as it shuts an open door (`wall-door.test.ts`), and
 * it is never drawn into the wall. An open hatch or gate stands 0.25 to 0.5 m behind the bumper, a deck lid on its stop over the deck.
 */

const FRAME = 1 / FRAME_HZ;
/** How far (m) into the wall a lid may be drawn: the contact holds its hinge-to-edge line 3 cm off, and the drawn gate is under 3 cm thick about that line. */
const LID_IN = 0.01;
const NO_HITS: PropHits = { knock: () => {}, fx: () => {}, wall: () => {} };
/** Half the wall's thickness and length (m). */
const HALF_THICK = 0.3;
const HALF_LONG = 3;
/** How far (m) the wall's face stands into the open lid, or clear of it or of the bumper, in the parked rows. */
const OVERLAP = 0.05;

/** A wall across the car's way, the face toward the car at world z `face`, taller than any lid; `x`: how far aside its middle stands. */
function wallAt(face: number, x = 0): PropCollider {
  return { index: 0, prefab: null, body: "solid", x, z: face - HALF_THICK, yaw: Math.PI / 2, kind: "box", r: Math.hypot(HALF_THICK, HALF_LONG), hx: HALF_THICK, hz: HALF_LONG, mass: 0, base: -0.3, top: 3, ends: 3 };
}

/** The lid as it hangs on `car` (car frame). */
function lidOf(car: DeformableCar): LidProfile {
  return car.lidProfile({ hingeY: 0, hingeZ: 0, edgeY: 0, edgeZ: 0, halfWidth: 0 });
}

/** World z of the lid's free edge as the car and the lid stand; the car heads along +z. */
function edgeZ(car: DeformableCar): number {
  return car.group.position.z + lidOf(car).edgeZ;
}

/** World z of the drawn lid's rearmost vertex. */
function drawnRear(car: DeformableCar): number {
  const v = new THREE.Vector3();
  let rear = Infinity;
  car.group.updateMatrixWorld(true);
  car["lidPart"].object.traverse((o) => {
    const geometry = drawnGeometry(o);
    if (geometry === null) return;
    const pos = geometry.getAttribute("position");
    for (let k = 0; k < pos.count; k++) rear = Math.min(rear, v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld).z);
  });
  return rear;
}

/**
 * `car` rolling backward for `seconds` at `speed`, its lid `open` (rad), toward `wall`: how deep (m) the lid was `ever` drawn past the wall's face while it hung on the car, until the
 * car's own tail was at the wall (from there on the tail crumples and moves the lid with it), how deep it is drawn at the `end` (negative: clear of it), and the least angle (rad) it
 * was open on the way.
 */
function rollBack(car: DeformableCar, speed: number, open: number, wall: PropCollider, seconds: number): { ever: number; end: number; least: number } {
  const solids = solidsOf([wall], []);
  const face = wall.z + HALF_THICK;
  launch(car, 0, 0, 0, 0, -speed);
  car.setLidOpen(open);
  const tail = car.cage.fields.planBox[2]!;
  const world = newWorld([car]);
  world.fine = 1 / FINE_HZ;
  world.collide = (c, i, h) => propContact(c, i, solids, new Uint8Array(0), NO_HITS, h);
  let ever = 0;
  let least = Infinity;
  let clear = true;
  for (let left = seconds; left > 1e-5; ) {
    const h = Math.fround(physicsSlice(Math.min(left, FRAME), sliceSpeed(world.cars)));
    stepWorld(world, h);
    settleStep(world.cars, h, false);
    left -= h;
    clear &&= car.group.position.z + tail > face;
    if (clear && !car.lidOff()) ever = Math.max(ever, face - drawnRear(car));
    least = Math.min(least, car.lidAngle());
  }
  return { ever, end: face - drawnRear(car), least };
}

/** `world` run for `seconds`, `each` after every frame. */
function runFor(world: CrashWorld, seconds: number, each: () => void = () => {}): void {
  for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) {
    tickWorld(world, FRAME);
    each();
  }
}

/** A parked `id` a `by` drives into from behind at `speed`, both with a foot on the brake. */
function rearEnd(id: CarStyleId, by: CarStyleId, speed: number): { car: DeformableCar; striker: DeformableCar; world: CrashWorld } {
  const car = parkedStyle(id);
  const striker = parkedStyle(by);
  launch(striker, 0, car.cage.fields.planBox[2]! - 0.3 - striker.cage.fields.planBox[3]!, 0, 0, speed);
  const world = makeWorld([car, striker], false, false, PARKED);
  return { car, striker, world };
}

/** The styles whose lid on its stop stands behind the bumper, and those whose lid stands over the deck there. */
const REACHING: readonly CarStyleId[] = ["hatchback", "wagon", "pickup", "monster"];
const DECK_LIDS = CAR_STYLE_IDS.filter((id) => !REACHING.includes(id));

/** The angle (rad) at which `car`'s lid lies level, its free edge farthest back; 0 for a coupe's, level when shut. */
function levelAngle(car: DeformableCar): number {
  const { uy, uz, dir } = car.lidHinge().spec;
  return -dir * Math.atan2(uy, -uz);
}

describe("given a car with its gate open on its stop, rolling backward at a wall", () => {
  for (const id of REACHING) {
    for (const speed of [4, 9]) {
      it(`when a ${id} backs into it at ${speed} m/s, then the wall shuts the gate only as far as it must, the gate stays on and is never drawn into the wall`, () => {
        const car = parkedStyle(id);
        const { stop } = car.lidHinge().spec;
        const { ever } = rollBack(car, speed, stop, wallAt(-3.4), 2);
        const note = `drawn up to ${ever.toFixed(3)} m into the wall, ${car.lidOff() ? "torn off" : `${car.lidAngle().toFixed(2)} rad open of ${stop.toFixed(2)}`}`;
        expect(car.velocity.z, "control: the wall stopped it (m/s, back is negative)").toBeGreaterThan(-0.1);
        expect(car.lidOff(), note).toBe(false);
        expect(ever, note).toBeLessThanOrEqual(LID_IN);
      });
    }

    it(`when a ${id} rolls back past a wall that stands beside its way, then its gate stays on its stop`, () => {
      const car = parkedStyle(id);
      const { stop } = car.lidHinge().spec;
      rollBack(car, 4, stop, wallAt(-3.4, 2 + HALF_LONG), 1);
      expect(car.group.position.z, "control: it rolled past the wall's face").toBeLessThan(-3);
      expect(car.lidHinge().theta).toBe(stop);
    });
  }
});

describe("given a car with its deck lid shut, backing into a wall fast enough to spring it", () => {
  // The sedan at 11 m/s has its wall 10 cm farther off: whether so hard a hit tears the lid off hangs on the slice that meets the wall, and from 2.7 m it does.
  const hits: { id: CarStyleId; speed: number; face: number }[] = [...DECK_LIDS.map((id) => ({ id, speed: 9, face: -2.7 })), { id: "sedan", speed: 11, face: -2.8 }];
  for (const { id, speed, face } of hits) {
    it(`when a ${id} hits the wall at ${speed} m/s, then its lid ends up on its stop, over the crushed deck, and not in the wall`, () => {
      const car = parkedStyle(id);
      const { end } = rollBack(car, speed, 0, wallAt(face), 2);
      expect(car.lidOff(), "torn off").toBe(false);
      expect(car.lidHinge().theta, `${end.toFixed(3)} m into the wall, open (rad)`).toBe(car.lidHinge().spec.stop);
      expect(end, "how deep it is drawn in the wall at the end (m)").toBeLessThanOrEqual(LID_IN);
    });
  }
});

describe("given a sedan with its lid open on its stop, over the deck", () => {
  it("when it backs into a wall at 9 m/s and its tail crumples, then the lid stays up all the way", () => {
    const car = parkedStyle("sedan");
    const { stop } = car.lidHinge().spec;
    const { end, least } = rollBack(car, 9, stop, wallAt(-2.7), 2);
    expect(car.lidOff(), "torn off").toBe(false);
    expect(least, "the least it was open (rad)").toBeGreaterThan(stop - 0.1);
    expect(end, "how deep it is drawn in the wall at the end (m)").toBeLessThanOrEqual(LID_IN);
  });
});

describe("given a car rear-ended by another that stays against its tail and holds its sprung lid down", () => {
  const cases = [
    { id: "hatchback", by: "sedan", speed: 13 },
    { id: "wagon", by: "sedan", speed: 13 },
    { id: "wagon", by: "pickup", speed: 13 },
    { id: "hatchback", by: "pickup", speed: 18 },
    { id: "wagon", by: "sedan", speed: 18 },
  ] as const;
  for (const { id, by, speed } of cases) {
    it(`when the ${by} that hit the ${id} at ${speed} m/s is taken away after a second, then the gate comes up to its stop`, () => {
      const { car, world } = rearEnd(id, by, speed);
      runFor(world, 1);
      const h = car.lidHinge();
      expect(car.lidOff(), "control: still on the car").toBe(false);
      expect(car.lidAngle(), "control: held down (rad)").toBeLessThan(h.spec.stop / 2);
      runFor(makeWorld([car], false, false, PARKED), 3);
      expect(h.theta).toBe(h.spec.stop);
    });
  }

  it("when a pickup that hit a sedan at 13 m/s stands against its crushed tail, then the deck lid is not up through the pickup's nose", () => {
    const { car, world } = rearEnd("sedan", "pickup", 13);
    runFor(world, 1);
    expect(car.lidOff(), "control: still on the car").toBe(false);
    expect(car.lidHinge().latched, "control: sprung").toBe(false);
    expect(car.lidHangsOnStop(), `${car.lidAngle().toFixed(2)} rad open`).toBe(false);
  });

  const pairs = [
    { id: "hatchback", speed: 9 },
    { id: "sedan", speed: 13 },
    { id: "pickup", speed: 13 },
  ] as const;
  for (const { id, speed } of pairs) {
    it(`when a pickup has hit the ${id} at ${speed} m/s and both have fallen asleep against each other, then the held lid does not move, and it comes up to its stop once the pickup is gone`, () => {
      const { car, striker, world } = rearEnd(id, "pickup", speed);
      runFor(world, 8);
      expect([car.asleep, striker.asleep], "control: asleep").toEqual([true, true]);
      expect(car.lidOff(), "control: still on the car").toBe(false);
      const h = car.lidHinge();
      expect(car.lidAngle(), "control: held down (rad)").toBeLessThan(h.spec.stop / 2);
      let low = Infinity;
      let high = -Infinity;
      runFor(world, 1, () => {
        low = Math.min(low, car.lidAngle());
        high = Math.max(high, car.lidAngle());
      });
      expect(high - low, `the lid's swing over a second (rad), from ${low.toFixed(4)}`).toBeLessThan(1e-3);
      runFor(makeWorld([car], false, false, PARKED), 3);
      expect(h.theta).toBe(h.spec.stop);
    });
  }
});

describe("given a parked car with its lid open", () => {
  for (const id of DECK_LIDS) {
    it(`when a wall stands ${OVERLAP * 100} cm behind the ${id}'s bumper, then its lid stays on its stop, over the deck`, () => {
      const car = parkedStyle(id);
      const { stop } = car.lidHinge().spec;
      car.setLidOpen(stop);
      propContact(car, 0, solidsOf([wallAt(car.cage.fields.planBox[2]! - OVERLAP)], []), new Uint8Array(0), NO_HITS, FRAME);
      expect(car.lidHinge().theta).toBe(stop);
    });
  }
});

describe("given a parked car with its lid held level, where its free edge reaches farthest back", () => {
  for (const id of CAR_STYLE_IDS.filter((style) => levelAngle(parkedStyle(style)) > 0)) {
    it(`when a wall stands ${OVERLAP * 100} cm into the ${id}'s lid, then the lid is shut clear of it and stays on; when it stands ${OVERLAP * 100} cm behind the lid, then the lid does not move`, () => {
      const met = (into: number): { car: DeformableCar; level: number; face: number } => {
        const car = parkedStyle(id);
        const level = levelAngle(car);
        car.setLidOpen(level);
        const face = edgeZ(car) + into;
        propContact(car, 0, solidsOf([wallAt(face)], []), new Uint8Array(0), NO_HITS, FRAME);
        return { car, level, face };
      };
      const shut = met(OVERLAP);
      expect(shut.car.lidAngle(), "open after the wall met it (rad)").toBeLessThan(shut.level);
      expect(edgeZ(shut.car), "the free edge against the wall's face (world z)").toBeGreaterThanOrEqual(shut.face);
      expect(shut.car.lidOff(), "torn off").toBe(false);
      const clear = met(-OVERLAP);
      expect(clear.car.lidAngle(), "open with the wall clear of it (rad)").toBe(clear.level);
    });
  }

  it("when a lamp post stands on the edge of a wagon's gate, then the gate is shut clear of the post", () => {
    const car = parkedStyle("wagon");
    const { stop } = car.lidHinge().spec;
    car.setLidOpen(stop);
    const at = edgeZ(car);
    const r = 0.1;
    // Between two of the places across the gate that the contact asks at.
    const post: PropCollider = { index: 0, prefab: "lamp", body: "solid", x: 0.07, z: at, yaw: 0, kind: "circle", r, hx: r, hz: r, mass: 0, base: -1, top: 3, ends: 3 };
    propContact(car, 0, solidsOf([], [post]), new Uint8Array(0), NO_HITS, FRAME);
    expect(edgeZ(car), "the free edge against the post's near side (world z)").toBeGreaterThanOrEqual(at + r);
    expect(car.lidOff(), "torn off").toBe(false);
  });

  it("when a wagon's gate has left it, then a wall behind it brings nothing back", () => {
    const car = parkedStyle("wagon");
    car.setLidOpen(1);
    car.loadLidStop(1e4, new THREE.Vector3());
    const { theta, latched } = car.lidHinge();
    propContact(car, 0, solidsOf([wallAt(-2.3)], []), new Uint8Array(0), NO_HITS, FRAME);
    expect(car.lidOff(), "off the car").toBe(true);
    expect(car.lidHinge().theta).toBe(theta);
    expect(car.lidHinge().latched).toBe(latched);
  });
});

describe("given a pickup with a sedan's nose 0.2 m behind its bumper", () => {
  it("when the pickup's gate falls open, then it comes to rest lying on the sedan's hood: not through it, and not on the air over it", () => {
    const pickup = parkedStyle("pickup");
    const sedan = parkedStyle("sedan");
    sedan.group.position.z = pickup.cage.fields.planBox[2]! - 0.2 - sedan.cage.fields.planBox[3]!;
    for (const car of [pickup, sedan]) car.parked = true;
    pickup.setLidOpen(0.15);
    const world = makeWorld([pickup, sedan], false, false);
    for (let t = 0; t < 2; t += FRAME) tickWorld(world, FRAME);
    const { theta, spec } = pickup.lidHinge();
    const hood = sampleField(sedan.cage.fields.top, sedan.cage.style, 0, edgeZ(pickup) - sedan.group.position.z) + sedan.group.position.y + cageLift(sedan);
    const edge = pickup.group.position.y + cageLift(pickup) + lidOf(pickup).edgeY;
    expect(theta, "how far it fell (rad)").toBeGreaterThan(Math.PI / 3);
    expect(theta, "short of its cables (rad)").toBeLessThan(spec.stop);
    expect(edge, "its edge against the hood under it (world y)").toBeGreaterThanOrEqual(hood - LID_IN);
    expect(pickup.lidOff(), "torn off").toBe(false);
  });
});
