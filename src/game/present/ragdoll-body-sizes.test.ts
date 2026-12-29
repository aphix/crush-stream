import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { FREEWHEEL, launch, makeCar, makeWorld, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { blankStrike, fell, felled } from "../scenes/figure-strike.ts";
import { type DriverLook, driverLook, statureOf } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { type Doll, jointIn, JOINTS, lowestPoint, PARTS, TOTAL_MASS } from "./ragdoll-body.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";

/** Everybody's body in the dummies' world is as big as she is: a small child's, a school child's, a teenager's, a grown-up's, a very old person's. */

const FRAME = 1 / FRAME_HZ;
const AGES = [3, 7, 14, 30, 95] as const;
const look = (age: number): DriverLook => ({ ...driverLook(1, 0), age });

let sys: RagdollSystem;
beforeAll(async () => {
  sys = await flatSystem();
});
beforeEach(() => {
  sys.stopWalker();
  sys.reset();
});
afterAll(() => sys.dispose());

function run(seconds: number, each: (frame: number) => void = () => {}): void {
  for (let frame = 0; frame < Math.round(seconds * FRAME_HZ); frame++) {
    each(frame);
    sys.update(FRAME, [], true, true, null);
  }
}

/** Every number of body `doll` that its size decides: each part's box, mass, inertia and centre of mass, then each joint's points. */
function numbersOf(doll: Doll): number[] {
  const parts = doll.bodies.flatMap((body) => {
    const half = body.collider(0).halfExtents();
    const inertia = body.principalInertia();
    const com = body.localCom();
    return [half.x, half.y, half.z, body.mass(), inertia.x, inertia.y, inertia.z, com.x, com.y, com.z];
  });
  return [...parts, ...doll.joints.flatMap((joint) => [joint.anchor1(), joint.anchor2()].flatMap((at) => [at.x, at.y, at.z]))];
}

/** How far (m) the widest open joint of `doll` stands apart, read as a body `size` times a grown-up's. */
function stretchOf(doll: Doll, size: number): number {
  const ends = [new THREE.Vector3(), new THREE.Vector3()];
  let widest = 0;
  for (const [j, [a, b]] of JOINTS.entries()) {
    for (const [end, part] of [a, b].entries()) {
      const at = jointIn(j, part, size, { x: 0, y: 0, z: 0 });
      const turn = doll.bodies[part]!.rotation();
      const centre = doll.bodies[part]!.translation();
      ends[end]!.set(at.x, at.y, at.z).applyQuaternion(new THREE.Quaternion(turn.x, turn.y, turn.z, turn.w));
      ends[end]!.x += centre.x;
      ends[end]!.y += centre.y;
      ends[end]!.z += centre.z;
    }
    widest = Math.max(widest, ends[0]!.distanceTo(ends[1]!));
  }
  return widest;
}

const fastestOf = (doll: Doll): number => Math.max(...doll.bodies.map((body) => Math.hypot(body.linvel().x, body.linvel().y, body.linvel().z)));
const lowestOf = (doll: Doll): number => {
  const at = new THREE.Vector3();
  lowestPoint(doll.cur, at, doll.size);
  return at.y;
};

describe("given people of 3, 7, 14, 30 and 95 run down where they stand by the same sedan at 15 m/s", () => {
  // mutation: sed -i 's/^    d.joints\[j\]!.setAnchor1(jointIn(j, a, size, _joint, rig));/    void a;/' src/game/present/ragdoll-body.ts
  it.each(AGES)("when it hits somebody of %i, then she is flung and comes to lie on the street, no part faster than 25 m/s and no joint pulled 1 cm apart on the way", (age) => {
    const car = makeCar();
    launch(car, 0, 0, 0, 0, 15);
    const world = makeWorld([car], false, false, FREEWHEEL);
    const at = new THREE.Vector3(0.3, 0, 8);
    let slot = -1;
    let fastest = 0;
    let widest = 0;
    for (let frame = 0; frame < 6 * FRAME_HZ; frame++) {
      tickWorld(world);
      if (slot < 0 && car.group.position.z > at.z - 2.6) slot = sys.throwFigure(fell(car, 0, -1, at.x, 0, at.z, 0, -1, blankStrike()), [car], look(age), 30);
      sys.update(FRAME, [car], true, true, null);
      if (slot < 0) continue;
      const doll = sys["dolls"][slot]!;
      fastest = Math.max(fastest, fastestOf(doll));
      widest = Math.max(widest, stretchOf(doll, doll.size));
    }
    const doll = sys["dolls"][slot]!;
    expect(doll.size, "her body's size").toBe(statureOf(look(age)));
    expect(Math.hypot(doll.cur[0]! - at.x, doll.cur[2]! - at.z), "how far she was flung (m)").toBeGreaterThan(5);
    expect(fastest, "the fastest part (m/s)").toBeLessThan(25);
    expect(widest, "the widest open joint (m)").toBeLessThan(0.01);
    expect(stretchOf(doll, doll.size * 0.9), "control: read as a body a tenth smaller, a joint stands open (m)").toBeGreaterThan(0.01);
    expect(doll.cur[1]!, "her torso's height as she lies (m)").toBeLessThan(0.2);
  });
});

describe("given people of 3, 7, 14, 30 and 95 felled on the flat street", () => {
  // mutation: sed -i 's/^    d.bodies\[k\]!.collider(0).setHalfExtents(.*/    void half;/' src/game/present/ragdoll-body.ts
  it.each(AGES)("when somebody of %i has lain for 4 s, then every part of her is on the street, none under it, and nothing of her moves any more", (age) => {
    const slot = sys.throwFigure(felled(-1, 0, 0, 0, 0, 1, blankStrike()), [], look(age), 60);
    run(4);
    const doll = sys["dolls"][slot]!;
    const lain = doll.cur.slice();
    expect(lowestOf(doll), "her lowest point (m)").toBeGreaterThan(-0.005);
    expect(lowestOf(doll), "her lowest point (m)").toBeLessThan(0.005);
    expect(lain[1]!, "her torso lies as low as half its depth or breadth (m)").toBeLessThan(0.2 * doll.size);
    for (let part = 0; part < PARTS.length; part++) expect(lain[7 * part + 1]!, `part ${part}'s middle over the street (m)`).toBeGreaterThan(0);
    run(2);
    expect(Math.max(...doll.cur.map((value, i) => Math.abs(value - lain[i]!))), "the most any part moved or turned in 2 s more").toBeLessThan(1e-3);
  });
});

describe("given a pool slot a small child had", () => {
  // mutation: sed -i 's/^    if (d.size !== size || d.rig !== rig) resize(d, size, rig);/    if (size < 1) resize(d, size, rig);/' src/game/present/ragdoll-pool.ts
  it("when a grown-up takes it, then every box, mass, inertia and joint point of his body is the number the slot was built with, and he falls as he does in a slot no child had", () => {
    const fall = (age: number): number[] => {
      const slot = sys.throwFigure(felled(-1, 0, 0, 0, 0, 1, blankStrike()), [], look(age), 60);
      const path: number[] = [];
      run(1.5, () => path.push(...sys["dolls"][slot]!.cur));
      sys.reset();
      return path;
    };
    const doll = sys["dolls"][0]!;
    fall(30);
    const built = numbersOf(doll);
    const before = fall(30);
    fall(3);
    const mass = (numbers: readonly number[]): number => PARTS.reduce((sum, _, part) => sum + numbers[10 * part + 3]!, 0);
    expect(mass(numbersOf(doll)) / mass(built), "control: the child's share of his mass").toBeCloseTo(statureOf(look(3)) ** 3, 4);
    const after = fall(30);
    expect(firstMismatch(numbersOf(doll), built), "his numbers").toBeUndefined();
    expect(firstMismatch(after, before), "his fall").toBeUndefined();
    expect(mass(built), "his mass (kg)").toBeCloseTo(TOTAL_MASS, 2);
  });
});

describe("given the body of somebody near a player, held up and walked", () => {
  // mutation: sed -i 's/^    this.size = this.gait.size = this.floor.size = this.leap.size = doll.size;/    this.size = 1;/' src/game/present/ragdoll-walker.ts
  it.each(AGES)("when somebody of %i stands, walks at 1.1 m/s, is knocked down and is asked to get up, then she stands as high as she is tall, keeps the pace and is on her feet again", (age) => {
    const size = statureOf(look(age));
    sys.startWalker(new THREE.Vector3(0, 0, 0), 0, { cop: false, look: look(age) });
    run(1.5);
    const doll = sys["dolls"][WALKER_SLOT]!;
    const { walker } = sys;
    const standing = PARTS[0].c[1] * size;
    expect(Math.abs(doll.cur[1]! - standing), "her torso off its standing height (m)").toBeLessThan(0.05 * size);
    let up = true;
    run(3, () => {
      walker.heading = 0;
      walker.command = 1.1;
      walker.ask();
      up &&= walker.state === "stand";
    });
    expect(up, "on her feet all the way").toBe(true);
    expect(doll.cur[2]!, "how far she walked in 3 s (m)").toBeGreaterThan(2.9);
    walker.command = 0;
    sys.strikeWalker(WALKER_SLOT, new THREE.Vector3(doll.cur[0], doll.cur[1], doll.cur[2]), new THREE.Vector3(0, 0.3, 1).normalize(), 4);
    run(2);
    expect(walker.state, "control: she is down").toBe("down");
    run(5, () => walker.ask());
    expect(walker.state, "asked to get up").toBe("stand");
    expect(Math.abs(doll.cur[1]! - standing), "her torso off its standing height again (m)").toBeLessThan(0.05 * size);
  });
});
