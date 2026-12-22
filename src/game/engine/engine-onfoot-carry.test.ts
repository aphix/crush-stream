import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { driverLook } from "../present/driver-look.ts";
import { PREFAB } from "../world/constants.ts";
import { activeGround } from "../world/ground.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** He stands this far (m) from the bin, on each side of it in turn until he is offered it. */
const AWAY_M = 0.95;
const SIDES = 8;
/** Longer than it takes to lift or to lower (s). */
const LIFT_S = 0.6;
/** A bin's middle over the ground as it stands (m). */
const BIN_MIDDLE = 0.475;
/** A pool slot no body of the open world's stands in at the start of a row. */
const MAN = 0;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

const interact = () => rig.engine["onFoot"].interact;
const hud = () => rig.engine["onFoot"].hud()!;

function prompt(): string | undefined {
  interact()["look"]();
  return hud().act?.text;
}

function fire(): void {
  rig.engine["onFoot"].arms.press();
  rig.engine["onFoot"].arms.release();
}

/** He stands before a litter bin that is offered to him: its placement. */
function standByBin(): number {
  const placed = rig.engine["onFoot"]["host"].props();
  for (const [index, { prefab, x, z }] of placed.entries()) {
    if (prefab !== PREFAB.litterBin || rig.engine["race"].propKnocked(index)) continue;
    for (let side = 0; side < SIDES; side++) {
      const yaw = (side * 2 * Math.PI) / SIDES;
      rig.standAt(x - AWAY_M * detSin(yaw), z - AWAY_M * detCos(yaw), yaw);
      if (prompt() === "Pick up the bin" && interact()["index"] === index) return index;
    }
  }
  throw new Error("no bin was offered");
}

/** He stands on the road by his car, its nose's way before him, with a bin in his hands. */
function carrying(): number {
  const car = rig.cars()[0]!.group;
  const ahead = car.getWorldDirection(new THREE.Vector3());
  const yaw = Math.atan2(ahead.x, ahead.z);
  rig.getOut();
  rig.standAt(car.position.x + 5 * detSin(yaw), car.position.z + 5 * detCos(yaw), yaw);
  const placed = rig.engine["onFoot"]["host"].props();
  const index = placed.findIndex(({ prefab }, at) => prefab === PREFAB.litterBin && !rig.engine["race"].propKnocked(at));
  interact().carry.take(index);
  rig.run(LIFT_S);
  expect(interact().carry.index, "in his hands").toBe(index);
  return index;
}

/** Where prop `index`'s middle is: ahead of him and to his side (m), and over the ground there. */
function propFromHim(index: number): { ahead: number; aside: number; up: number } {
  const at = new THREE.Vector3();
  expect(rig.engine["ragdolls"].propAt(index, at, new THREE.Vector3()), "it is off its spot").toBe(true);
  const { x, z } = rig.torso();
  const { facing } = rig.walker();
  const dx = at.x - x;
  const dz = at.z - z;
  return { ahead: dx * detSin(facing) + dz * detCos(facing), aside: dx * detCos(facing) - dz * detSin(facing), up: at.y - activeGround().heightAt(at.x, at.z) };
}

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(1);
});
beforeEach(() => {
  interact().carry.drop();
  rig.freshAtWheel();
});
afterAll(() => rig.dispose());

describe("given him on foot before a litter bin", () => {
  it("when E is pressed, then he holds it before his chest and is offered to put it down; pressed again, it stands on the ground before him and stays", () => {
    const index = standByBin();
    rig.press("KeyE");
    rig.run(LIFT_S);
    const held = propFromHim(index);
    expect(held.up, "its middle over the ground (m)").toBeGreaterThan(0.8);
    expect(held.ahead, "ahead of him (m)").toBeGreaterThan(0.25);
    expect(held.ahead, "ahead of him (m)").toBeLessThan(0.7);
    expect(Math.abs(held.aside), "off to a side (m)").toBeLessThan(0.15);
    expect(hud().act?.text, "the prompt").toBe("Put it down");
    rig.press("KeyE");
    rig.run(2);
    const down = propFromHim(index);
    expect(interact().carry.index, "in his hands").toBe(-1);
    expect(down.up, "its middle over the ground, upright (m)").toBeCloseTo(BIN_MIDDLE, 1);
    expect(down.ahead, "ahead of him (m)").toBeGreaterThan(0.45);
    expect(down.ahead, "ahead of him (m)").toBeLessThan(0.95);
    expect(rig.walker().state, "him").toBe("stand");
    expect(prompt(), "the prompt at one that was moved").toBe("Pick up the bin");
  });

  it("when he is a guest in a room, then he is not offered it", () => {
    standByBin();
    const host = rig.engine["onFoot"]["host"];
    const { guest } = host;
    host.guest = () => true;
    try {
      expect(prompt(), "the prompt").not.toBe("Pick up the bin");
    } finally {
      host.guest = guest;
    }
  });

  it("when what he can lift is listed, then it is bins and news boxes only", () => {
    const placed = rig.engine["onFoot"]["host"].props();
    const kinds = new Set(interact().carry.liftable().map((index) => placed[index]!.prefab));
    expect([...kinds].sort()).toEqual([PREFAB.litterBin, PREFAB.newsBox].sort());
  });
});

describe("given him on foot with a litter bin in his hands", () => {
  it("when he walks with the sprint key down, then he goes no faster than a walk and it stays in his hands", () => {
    const index = carrying();
    const from = rig.torso();
    rig.engine["keys"].add("ShiftLeft");
    rig.hold("KeyW", 2);
    rig.engine["keys"].delete("ShiftLeft");
    const to = rig.torso();
    const walked = hypot2(to.x - from.x, to.z - from.z);
    expect(walked, "how far in 2 s (m)").toBeGreaterThan(1.5);
    expect(walked, "how far in 2 s (m)").toBeLessThan(3.4);
    const held = propFromHim(index);
    expect(held.ahead, "ahead of him (m)").toBeLessThan(0.7);
    expect(held.up, "its middle over the ground (m)").toBeGreaterThan(0.8);
  });

  it("when fire is pressed, then it flies at least 4 m ahead and he does not swing his fist", () => {
    const index = carrying();
    const from = rig.torso();
    fire();
    expect(interact().carry.index, "in his hands").toBe(-1);
    expect(rig.walker()["punchFor"], "no punch began").toBeGreaterThanOrEqual(0.45);
    rig.run(2.5);
    const at = new THREE.Vector3();
    rig.engine["ragdolls"].propAt(index, at, new THREE.Vector3());
    expect(hypot2(at.x - from.x, at.z - from.z), "how far from where he stood (m)").toBeGreaterThan(4);
    expect(rig.walker().state, "him").toBe("stand");
  });

  it("when he throws it at a man standing 2.5 m ahead, then the man goes down", () => {
    carrying();
    const me = rig.torso();
    const { facing } = rig.walker();
    const x = me.x + 2.5 * detSin(facing);
    const z = me.z + 2.5 * detCos(facing);
    const ragdolls = rig.engine["ragdolls"];
    const slot = ragdolls.startWalker(new THREE.Vector3(x, activeGround().heightAt(x, z), z), facing, { cop: false, look: driverLook(1, 0) }, MAN);
    rig.run(0.5);
    expect(ragdolls.walkers[slot]!.state, "control: he stands").toBe("stand");
    fire();
    let down = false;
    for (let frame = 0; frame < 1 / FRAME; frame++) {
      rig.run(FRAME);
      down ||= ragdolls.walkers[slot]!.state !== "stand";
    }
    expect(down, "the man went down").toBe(true);
  });

  it("when a car knocks him down, then it falls out of his hands to the ground", () => {
    const index = carrying();
    rig.walker().struck();
    rig.run(2 * FRAME);
    expect(interact().carry.index, "in his hands").toBe(-1);
    rig.run(2);
    const at = new THREE.Vector3();
    rig.engine["ragdolls"].propAt(index, at, new THREE.Vector3());
    expect(at.y - activeGround().heightAt(at.x, at.z), "its middle over the ground (m)").toBeLessThan(0.6);
  });

  it("when he takes the pistol, then it is put down and the pistol is in his hand", () => {
    const index = carrying();
    rig.press("Digit2");
    rig.run(LIFT_S);
    expect(interact().carry.index, "in his hands").toBe(-1);
    expect(propFromHim(index).up, "its middle over the ground (m)").toBeLessThan(0.6);
    expect(rig.engine["onFoot"].arms.weapon, "his weapon").toBe("pistol");
  });
});
