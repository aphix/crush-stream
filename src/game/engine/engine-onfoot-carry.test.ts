import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HELD } from "../world/openworld/held-items.ts";
import { fieldOff } from "../kernel/compare-arrays.test-util.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { ACT } from "../net/act-codec.ts";
import { MOVED } from "../net/moved-props.ts";
import { driverLook } from "../present/driver-look.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { activeGround } from "../world/ground.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { LET_GO } from "./openworld-loads.ts";

const LINK = "#scene=openworld&seed=beef";
/** He stands this far (m) from the bin, on each side of it in turn until he is offered it. */
const AWAY_M = 0.95;
const SIDES = 8;
/** Longer than it takes to lift or to lower (s). */
const LIFT_S = 0.6;
/** A bin's middle over the ground as it stands (m). */
const BIN_MIDDLE = 0.475;
/** Half its width (m). */
const BIN_HALF = 0.26;
/** He stands this far (m) from the middle of what is in the bin's way; held, its middle is about half that from there. */
const STANDS_OFF_M = 0.95;
/** A pool slot no body of the open world's stands in at the start of a row. */
const MAN = 0;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;

const interact = () => rig.engine["onFoot"].interact;
const hands = () => rig.engine["onFoot"].hands;
const hud = () => rig.engine["onFoot"].hud()!;

function prompt(): string | undefined {
  interact()["look"]();
  return hud().act?.text;
}

function fire(): void {
  rig.engine["onFoot"].arms.press();
  rig.engine["onFoot"].arms.release();
}

/** This machine is a guest's from here on, his car 0 as a host assigned it, until the function returned is called. */
function beGuest(): () => void {
  const net = rig.engine["net"];
  const { role } = net;
  const car = net["car"];
  const say = (value: typeof role): void => void Object.defineProperty(net, "role", { value, configurable: true, writable: true });
  say("client");
  net["car"] = 0;
  return () => {
    say(role);
    net["car"] = car;
  };
}

/** He stands before a litter bin that is offered to him: its placement. */
function standByBin(): number {
  const placed = rig.engine["onFoot"]["host"].props();
  for (const [index, { prefab, x, z }] of placed.entries()) {
    if (prefab !== PREFAB.litterBin || rig.engine["race"].propKnocked(index)) continue;
    for (let side = 0; side < SIDES; side++) {
      const yaw = (side * 2 * Math.PI) / SIDES;
      rig.standAt(x - AWAY_M * detSin(yaw), z - AWAY_M * detCos(yaw), yaw);
      if (prompt() === "Pick up the trash can" && interact()["index"] === index) return index;
    }
  }
  throw new Error("no bin was offered");
}

/** A `load` still on its spot comes into his hands: its placement. */
function takeLoad(load: PrefabId): number {
  const index = rig.engine["onFoot"]["host"].props().findIndex(({ prefab }, at) => prefab === load && !rig.engine["race"].propKnocked(at));
  hands().load.take(index);
  rig.run(LIFT_S);
  expect(hands().load.index, "in his hands").toBe(index);
  return index;
}

/** He stands `STANDS_OFF_M` from a `prefab` on its spot, on one of its `sides` (rad off its own yaw), facing it: the way to it and where it is. */
function standBefore(prefab: PrefabId, sides: readonly number[]): { x: number; z: number; yaw: number } {
  const heightAt = (x: number, z: number): number => activeGround().heightAt(x, z);
  for (const [index, prop] of rig.engine["onFoot"]["host"].props().entries()) {
    if (prop.prefab !== prefab || rig.engine["race"].propKnocked(index)) continue;
    for (const side of sides) {
      const yaw = prop.yaw + side;
      const x = prop.x + STANDS_OFF_M * detSin(yaw);
      const z = prop.z + STANDS_OFF_M * detCos(yaw);
      if (Math.abs(heightAt(x, z) - heightAt(prop.x, prop.z)) > 0.02) continue;
      rig.standAt(x, z, yaw + Math.PI);
      const at = rig.torso();
      if (rig.walker().state === "stand" && hypot2(at.x - x, at.z - z) < 0.05 && !rig.engine["openWorld"].wallBetween(at.x, at.y, at.z, prop.x, at.y, prop.z)) return { x: prop.x, z: prop.z, yaw };
    }
  }
  throw new Error(`nowhere to stand before a ${prefab}`);
}

/** He stands on the road by his car, its nose's way before him, with a `load` in his hands. */
function carrying(load: PrefabId = PREFAB.litterBin): number {
  const car = rig.cars()[0]!.group;
  const ahead = car.getWorldDirection(new THREE.Vector3());
  const yaw = Math.atan2(ahead.x, ahead.z);
  rig.getOut();
  rig.standAt(car.position.x + 5 * detSin(yaw), car.position.z + 5 * detCos(yaw), yaw);
  return takeLoad(load);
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

/** Where his car stood as the city opened, out in the street. */
const stood = { x: 0, z: 0, yaw: 0 };

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(1);
  const car = rig.cars()[0]!;
  Object.assign(stood, { x: car.group.position.x, z: car.group.position.z, yaw: car.yaw });
});
beforeEach(() => {
  hands().load.drop();
  // The bins of the rows before stand where he let go of them, on the road before his car: the next one would land on them.
  rig.engine["race"].resetProps();
  rig.engine["ragdolls"].clearProps();
  // And his car has been driven: beside a house front there is no room for a bin.
  rig.cars()[0]!.spawnFacing(stood.x, stood.z, stood.yaw, 0);
  rig.freshAtWheel();
});
afterAll(() => rig.dispose());

describe("given him on foot before a litter bin", () => {
  it("when E is pressed, then he holds it before his chest and E has nothing more to do; when G is pressed, it stands on the ground before him and stays", () => {
    const index = standByBin();
    rig.press("KeyE");
    rig.run(LIFT_S);
    const held = propFromHim(index);
    expect(held.up, "its middle over the ground (m)").toBeGreaterThan(0.8);
    expect(held.ahead, "ahead of him (m)").toBeGreaterThan(0.25);
    expect(held.ahead, "ahead of him (m)").toBeLessThan(0.7);
    expect(Math.abs(held.aside), "off to a side (m)").toBeLessThan(0.15);
    expect(hud().act, "what E does").toBeNull();
    expect(hud().thing?.name, "what the HUD says he holds").toBe("Trash can");
    rig.press("KeyE");
    rig.run(LIFT_S);
    expect(hands().load.index, "in his hands after E").toBe(index);
    rig.press("KeyG");
    rig.run(2);
    const down = propFromHim(index);
    expect(hands().load.index, "in his hands").toBe(-1);
    expect(down.up, "its middle over the ground, upright (m)").toBeCloseTo(BIN_MIDDLE, 1);
    expect(down.ahead, "ahead of him (m)").toBeGreaterThan(0.45);
    expect(down.ahead, "ahead of him (m)").toBeLessThan(0.95);
    expect(rig.walker().state, "him").toBe("stand");
    expect(prompt(), "the prompt at one that was moved").toBe("Pick up the trash can");
  });

  it("when he is a guest in a room, then E asks the host for it, his hands lift once the host's table has it in them, and G says he puts it down", () => {
    const index = standByBin();
    const net = rig.engine["net"];
    const race = rig.engine["race"];
    const { moved } = race;
    const sent = vi.spyOn(net, "sendAct").mockImplementation(() => {});
    const beHost = beGuest();
    try {
      rig.press("KeyE");
      rig.run(2 * FRAME);
      const [asked, , , , named] = sent.mock.calls[0]!;
      expect(fieldOff({ act: asked, prop: named?.id }, { act: ACT.grab, prop: index }), "what he asked, and for which").toBeUndefined();
      expect(hands().load.index, "in his hands before the answer").toBe(-1);
      race.takeProp(index);
      moved.who[moved.add(index)] = rig.engine["ownCar"]();
      rig.run(LIFT_S);
      expect(hands().load.index, "in his hands").toBe(index);
      expect(propFromHim(index).up, "its middle over the ground (m)").toBeGreaterThan(0.8);
      rig.press("KeyG");
      rig.run(LIFT_S);
      const [act, how] = sent.mock.calls[1] ?? [];
      expect(fieldOff({ acts: sent.mock.calls.length, act, how }, { acts: 2, act: ACT.letGo, how: LET_GO.stand }), "what he told the host").toBeUndefined();
      expect(hands().load.index, "in his hands").toBe(-1);
    } finally {
      beHost();
      sent.mockRestore();
    }
  });

  it("when another player has it in his hands, then he is not offered it", () => {
    const index = standByBin();
    const taken = vi.spyOn(rig.engine["loads"], "taken").mockImplementation((asked) => asked === index);
    try {
      prompt();
      expect(interact()["kind"] === "prop" && interact()["index"] === index, "offered that bin").toBe(false);
    } finally {
      taken.mockRestore();
    }
  });

  it("when what he can lift is listed, then it is bins, news boxes and the lawn chair only", () => {
    const placed = rig.engine["onFoot"]["host"].props();
    const kinds = new Set(hands().load.liftable().map((index) => placed[index]!.prefab));
    expect(kinds.has(PREFAB.litterBin), "litter bins").toBe(true);
    expect(kinds.has(PREFAB.newsBox), "news boxes").toBe(true);
    expect(kinds.has(PREFAB.lawnChair), "the lawn chair").toBe(true);
    expect(kinds.size, "kinds of thing in all").toBe(3);
  });
});

describe("given a guest in a room who reached for a bin and is arrested before the host answers", () => {
  it("when the host gives it to him, then he says once that he lets go of it before him, and it never comes into his hands", () => {
    const index = standByBin();
    const net = rig.engine["net"];
    const race = rig.engine["race"];
    const sent = vi.spyOn(net, "sendAct").mockImplementation(() => {});
    const beHost = beGuest();
    try {
      rig.press("KeyE");
      rig.run(2 * FRAME);
      rig.engine["onFoot"].arrest();
      race.takeProp(index);
      race.moved.who[race.moved.add(index)] = rig.engine["ownCar"]();
      const { x, z } = rig.torso();
      sent.mockClear();
      rig.run(0.5);
      const said = sent.mock.calls.filter(([kind]) => kind === ACT.letGo);
      expect(said.length, "times he said it").toBe(1);
      const [, how, at] = said[0]!;
      expect(how, "how").toBe(LET_GO.drop);
      expect(hypot2(at.x - x, at.z - z), "from him (m)").toBeLessThan(1);
      expect(hands().load.index, "in his hands").toBe(-1);
    } finally {
      beHost();
      sent.mockRestore();
    }
  });
});

describe("given him on foot with a litter bin in his hands", () => {
  it("when it was still on its spot, then a room's guests are told that a prop has moved", () => {
    const told = rig.engine["race"].propsSerial;
    carrying();
    expect(rig.engine["race"].propsSerial, "what the host sends its props on").toBeGreaterThan(told);
  });

  for (const { how, act } of [
    { how: "his car is brought to him with R", act: () => rig.holdReset() },
    { how: "he is arrested", act: () => rig.engine["openWorld"]["ports"].law!.footArrest.busted(0) },
    { how: "a cop lays hands on him", act: () => rig.engine["onFoot"].held(true) },
  ]) {
    // mutation: sed -i 's/^    this.setLoadDown();/    void 0;/' src/game/engine/engine-onfoot-interact.ts
    it(`when ${how}, then it leaves his hands for the ground, and a room hears that nobody holds it`, () => {
      const index = carrying();
      act();
      // Long enough to fall and lie still.
      rig.run(4);
      const at = new THREE.Vector3();
      expect(rig.engine["ragdolls"].propAt(index, at, new THREE.Vector3()), "it is off its spot").toBe(true);
      expect(at.y - activeGround().heightAt(at.x, at.z), "its middle over the ground (m)").toBeLessThan(0.6);
      expect(hands().load.index, "in his hands").toBe(-1);
      const { moved } = rig.engine["race"];
      expect(moved.who[moved.find(index)], "who has it, by the host's table").toBe(MOVED.rest);
    });
  }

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
    const { facing } = rig.walker();
    fire();
    expect(hands().load.index, "in his hands").toBe(-1);
    expect(rig.walker()["punchFor"], "no punch began").toBeGreaterThanOrEqual(0.45);
    rig.run(2.5);
    const at = new THREE.Vector3();
    rig.engine["ragdolls"].propAt(index, at, new THREE.Vector3());
    expect((at.x - from.x) * detSin(facing) + (at.z - from.z) * detCos(facing), "how far ahead of where he stood (m)").toBeGreaterThan(4);
    expect(rig.walker().state, "him").toBe("stand");
  });

  it.each([PREFAB.litterBin, PREFAB.newsBox])("when he throws a %s at a man standing 2.5 m ahead, then the man goes down and he keeps his feet", (load) => {
    carrying(load);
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
    expect(rig.walker().state, "him").toBe("stand");
  });

  it("when a car knocks him down, then it falls out of his hands to the ground", () => {
    const index = carrying();
    rig.walker().struck();
    rig.run(2 * FRAME);
    expect(hands().load.index, "in his hands").toBe(-1);
    rig.run(2);
    const at = new THREE.Vector3();
    rig.engine["ragdolls"].propAt(index, at, new THREE.Vector3());
    expect(at.y - activeGround().heightAt(at.x, at.z), "its middle over the ground (m)").toBeLessThan(0.6);
  });

  for (const { what, prefab, sides } of [
    { what: "a lamp post", prefab: PREFAB.acornLamp, sides: [0, Math.PI / 2, Math.PI, -Math.PI / 2] },
    { what: "a bench", prefab: PREFAB.bench, sides: [Math.PI / 2] },
  ]) {
    it(`when he presses G before ${what}, then it falls between them and is never put inside it`, () => {
      const { x, z, yaw } = standBefore(prefab, sides);
      const index = takeLoad(PREFAB.litterBin);
      const at = new THREE.Vector3();
      let nearest = Infinity;
      rig.press("KeyG");
      for (let frame = 0; frame < 0.5 / FRAME; frame++) {
        rig.run(FRAME);
        rig.engine["ragdolls"].propAt(index, at, new THREE.Vector3());
        nearest = Math.min(nearest, (at.x - x) * detSin(yaw) + (at.z - z) * detCos(yaw));
      }
      expect(hands().load.index, "in his hands").toBe(-1);
      expect(nearest, `its middle's nearest to the middle of ${what}, on his side (m)`).toBeGreaterThan(0.36);
    });
  }

  it("when he presses G before a bench with a cup in his hand, then the cup is stood on the bench", () => {
    const { x, z } = standBefore(PREFAB.bench, [Math.PI / 2]);
    hands().take(HELD.cup);
    rig.run(1);
    const stood = vi.spyOn(rig.engine["things"], "stand");
    rig.press("KeyG");
    expect(stood, "times it was stood somewhere").toHaveBeenCalledTimes(1);
    const to = stood.mock.calls[0]![3];
    stood.mockRestore();
    const over = to.y - activeGround().heightAt(to.x, to.z);
    expect(over > 0.3 && over < 1, `it stands on the bench, ${over.toFixed(2)} m over the ground`).toBe(true);
    expect(hypot2(to.x - x, to.z - z), "how far from the bench's middle (m)").toBeLessThan(0.6);
  });

  it("when he gets into his car facing its door, then it is set down beside the door, never in the car's body, and still stands there once he is at the wheel and the door is shut", () => {
    const car = rig.cars()[0]!;
    rig.getOut();
    const door = doorSpot(car, new THREE.Vector3());
    const inward = new THREE.Vector3(-DRIVER_SIDE, 0, 0).applyQuaternion(car.group.quaternion);
    rig.standAt(door.x, door.z, Math.atan2(inward.x, inward.z));
    const index = takeLoad(PREFAB.litterBin);
    const at = new THREE.Vector3();
    const inCar = new THREE.Vector3();
    const body = Math.max(-car.cage.fields.planBox[0]!, car.cage.fields.planBox[1]!);
    let nearest = Infinity;
    rig.press("Enter");
    for (let frame = 0; frame < 2.5 / FRAME; frame++) {
      rig.run(FRAME);
      rig.engine["ragdolls"].propAt(index, at, new THREE.Vector3());
      nearest = Math.min(nearest, Math.abs(car.group.worldToLocal(inCar.copy(at)).x));
    }
    expect(hands().load.index, "in his hands").toBe(-1);
    expect(nearest, "its middle's nearest to the car's middle line (m), against the body's side and half the bin").toBeGreaterThan(body + BIN_HALF - 0.01);
    expect(rig.phase(), "him").toBe("inCar");
    expect(Math.abs(car.doorAngle(DRIVER_SIDE)), "his door, shut again (rad)").toBeLessThan(0.02);
    expect(at.y - activeGround().heightAt(at.x, at.z), "its middle over the ground, still upright (m)").toBeCloseTo(BIN_MIDDLE, 1);
    expect(hypot2(at.x - door.x, at.z - door.z), "how far it stands from where he got in (m)").toBeLessThan(1.2);
  });

  it("when he takes the pistol, then it is put down and the pistol is in his hand", () => {
    const index = carrying();
    rig.press("Digit2");
    rig.run(LIFT_S);
    expect(hands().load.index, "in his hands").toBe(-1);
    expect(propFromHim(index).up, "its middle over the ground (m)").toBeLessThan(0.6);
    expect(rig.engine["onFoot"].arms.weapon, "his weapon").toBe("pistol");
  });
});
