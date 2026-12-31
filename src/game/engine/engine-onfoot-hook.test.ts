import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { RAPIER, THING, thingCode, WORLD } from "../contact/tether.ts";
import { detCos, detSin, hypot2, hypot3 } from "../kernel/physics-core.js";
import { driverLook } from "../present/driver-look.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { PREFAB } from "../world/constants.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** Seconds the traffic needs to stand its first kerb cars (its first passes show every space in reach). */
const SETTLE_S = 3;
/** A towed car: how far (m) behind his it is set, how long (s) he tows it with his foot down, and the least (m) it must come along. */
const BEHIND_M = 7.5;
const TOW_S = 4;
const TOWED_M = 15;
/** The parked car stands this much askew (rad) behind his; towed, it comes no more than this (m) closer than it was tied, and no farther than this (m) out beside his line, half a lane. */
const ASKEW = 0.25;
const CLOSER_M = 0.5;
const BESIDE_M = 1.5;
/** A driver of the city on his way (m/s at least), how far (m) ahead of him the player's car is set in his lane, and how long (s) he has to pull up behind it. */
const DRIVING_MPS = 3;
const AHEAD_M = 9;
const PULL_UP_S = 2;
const ROOM_M = 70;
/** Off the map (m, each way), out of the next row's street. */
const FAR_M = 4000;
/** The pool slot the man he hooks stands in: a base slot no civilian's body takes. */
const MAN = 0;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;
/** A car of the city on its way along a straight street, with the next `ROOM_M` m of it inside the city (at its edge he would tow into the wall) and no other car on them, and no police within them: a patrol rams whoever drives off with somebody's car. The city runs on until there is one. */
function driverWithRoomAhead(): number {
  const { nodeX, nodeZ } = rig.engine["openWorld"].city!.state.map.graph;
  const [farX, farZ] = [nodeX, nodeZ].map((nodes) => nodes.reduce((far, node) => Math.max(far, Math.abs(node)), 0)) as [number, number];
  for (let waited = 0; waited < 60; waited++) {
    const cars = rig.cars();
    const found = cars.findIndex((car, index) => {
      if (index === 0 || car.stored || car.style.id === "police" || rig.engine["openWorld"].canEnter(index) || car.velocity.length() < DRIVING_MPS || Math.abs(detSin(2 * car.yaw)) > 0.05) return false;
      const { x, z } = car.group.position;
      if (Math.abs(x + ROOM_M * detSin(car.yaw)) > farX || Math.abs(z + ROOM_M * detCos(car.yaw)) > farZ) return false;
      return cars.every((other) => {
        const dx = other.group.position.x - car.group.position.x;
        const dz = other.group.position.z - car.group.position.z;
        const ahead = dx * detSin(car.yaw) + dz * detCos(car.yaw);
        if (other.style.id === "police" && !other.stored && hypot2(dx, dz) < ROOM_M) return false;
        return other === car || other.stored || ahead < 0 || ahead > ROOM_M || Math.abs(dx * detCos(car.yaw) - dz * detSin(car.yaw)) > 2.5;
      });
    });
    if (found > 0) return found;
    rig.run(0.5);
  }
  return -1;
}
/** Where his car starts, the street ahead of it clear. */
let start: { x: number; z: number; yaw: number };

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(SETTLE_S);
  const own = rig.cars()[0]!;
  start = { x: own.group.position.x, z: own.group.position.z, yaw: own.yaw };
});
beforeEach(() => {
  rig.engine.pace.reset();
  rig.engine["onFoot"].reset();
  rig.engine["ragdolls"].reset();
  rig.engine["race"].adoptCar(0);
  rig.sit(0);
  rig.run(0.2);
});
afterAll(() => rig.dispose());

describe("given the real engine in the open world, its player on foot", () => {
  it("when 0 is pressed on foot in the open world, then the weapon in hand is the hook, the HUD names it and the tether is on offer; at the wheel it is not", () => {
    rig.getOut();
    rig.press("Digit0");
    rig.run(FRAME);
    expect(rig.engine["onFoot"].hud()!.arms, "the weapon").toEqual({ slot: 4, name: "Hook" });
    expect(rig.engine.tether.hud(), "on offer").not.toBe(null);
    rig.getIn();
    rig.press("Digit0");
    rig.run(FRAME);
    expect(rig.engine.tether.hud(), "at the wheel").toBe(null);
  });

  it("when fire is pressed with the hook in hand, then the tether takes one fire; with the pistol in hand it takes none", () => {
    rig.getOut();
    const fired = vi.spyOn(rig.engine.tether, "fire");
    // The police do not hear it: they would hunt him through the rows after this one, and ram him as he tows.
    const shot = vi.spyOn(rig.engine["openWorld"], "shotFired").mockImplementation(() => {});
    rig.press("Digit0");
    rig.engine["onFoot"].arms.press();
    rig.engine["onFoot"].arms.release();
    expect(fired).toHaveBeenCalledTimes(1);
    rig.press("Digit2");
    rig.engine["onFoot"].arms.press();
    rig.engine["onFoot"].arms.release();
    expect(shot, "control: the pistol went off").toHaveBeenCalledTimes(1);
    expect(fired).toHaveBeenCalledTimes(1);
    shot.mockRestore();
    fired.mockRestore();
  });

  it("when he gets into his car and out again with a cable out, then the cable stays, and at the wheel he can still cut it (it was gone as soon as he sat in a car)", () => {
    rig.getOut();
    const tethers = rig.engine["world"].tethers;
    const slot = tethers.open(rig.engine["seat"].carIndex);
    // The solver drops a cable whose two ends are both the world (nothing to pull): this one runs from his car's middle to a world point 5 m off it.
    const car = rig.cars()[0]!.group.position;
    tethers.setEnd(slot, 0, 0, 0, 0, 0);
    tethers.setEnd(slot, 1, WORLD, car.x, car.y, car.z + 5);
    tethers.fit(slot, rig.cars());
    rig.run(FRAME);
    expect(tethers.count, "on foot: the cable stays").toBe(1);
    rig.getIn();
    rig.run(FRAME);
    expect(tethers.count, "at the wheel").toBe(1);
    rig.getOut();
    expect(tethers.count, "out again").toBe(1);
    rig.getIn();
    rig.press("KeyX");
    rig.run(FRAME);
    expect(tethers.count, "cut at the wheel").toBe(0);
  });

  it.each([
    ["an empty parked car", true],
    ["a car of the city with its driver in it", false],
  ])("when his car is tied to %s behind it and he drives off, then it comes along behind him until he cuts it loose, and then it stops (it stood on its brakes and held him; its wheels locked straight it ran out beside him)", (_what, empty) => {
    const { engine } = rig;
    const own = rig.cars()[0]!;
    const towed = empty ? rig.cars().findIndex((car, index) => index > 0 && !car.stored && engine["openWorld"].canEnter(index)) : driverWithRoomAhead();
    expect(towed, "control: there is one").toBeGreaterThan(0);
    const car = rig.cars()[towed]!;
    // An empty car is set behind his; a driver keeps to his route, so there his car is set ahead in that one's lane and he pulls up behind it.
    if (empty) {
      const { x, z, yaw } = start;
      own.spawnFacing(x, z, yaw, 0);
      rig.run(0.5);
      rig.getOut();
      car.spawnFacing(x - BEHIND_M * detSin(yaw), z - BEHIND_M * detCos(yaw), yaw + ASKEW, 0);
    } else {
      const { x, z } = car.group.position;
      own.spawnFacing(x + AHEAD_M * detSin(car.yaw), z + AHEAD_M * detCos(car.yaw), car.yaw, 0);
      rig.run(PULL_UP_S);
      rig.getOut();
    }
    const tethers = engine["world"].tethers;
    const slot = tethers.open(0);
    tethers.setEnd(slot, 0, 0, 0, 0.5, -2);
    tethers.setEnd(slot, 1, towed, 0, 0.5, 2);
    tethers.fit(slot, rig.cars());
    rig.getIn();
    const from = car.group.position.clone();
    const left = own.group.position.clone();
    const tied = from.distanceTo(left);
    engine["keys"].add("KeyW");
    rig.run(TOW_S);
    engine["keys"].clear();
    expect(own.group.position.distanceTo(left), "control: how far he got himself (m)").toBeGreaterThan(TOWED_M);
    expect(tethers.isAlive(slot), "the cable holds").toBe(true);
    expect(car.group.position.distanceTo(from), "how far the parked car came along (m)").toBeGreaterThan(TOWED_M);
    const dx = car.group.position.x - own.group.position.x;
    const dz = car.group.position.z - own.group.position.z;
    expect(-(dx * detSin(own.yaw) + dz * detCos(own.yaw)), "how far behind him it is (m)").toBeGreaterThan(tied - CLOSER_M);
    expect(Math.abs(dx * detCos(own.yaw) - dz * detSin(own.yaw)), "how far out beside his line (m)").toBeLessThan(BESIDE_M);
    rig.press("KeyX");
    rig.run(TOW_S);
    if (empty) expect(car.velocity.length(), "cut loose, it stands on its brakes again (m/s)").toBeLessThan(0.1);
    car.spawnFacing(FAR_M, FAR_M, 0, 0);
  });

  it("when he holds a first end with a cable out, then a right click, G and the pad's B each call it off and the cable stays; a right button held to aim does not", () => {
    rig.getOut();
    rig.press("Digit0");
    const { engine } = rig;
    const actor = engine["seat"].carIndex;
    const tethers = engine["world"].tethers;
    const car = rig.cars()[0]!.group.position;
    const slot = tethers.open(actor);
    tethers.setEnd(slot, 0, 0, 0, 0, 0);
    tethers.setEnd(slot, 1, WORLD, car.x, car.y, car.z + 5);
    tethers.fit(slot, rig.cars());
    const hold = engine.tether["holds"][actor]!;
    const right = (type: "pointerdown" | "pointerup", at: number): void => {
      const event = Object.assign(new Event(type), { button: 2 });
      Object.defineProperty(event, "timeStamp", { value: at });
      engine[type === "pointerdown" ? "onArmsDown" : "onArmsUp"](event as PointerEvent);
    };
    const ways: [string, () => void, boolean][] = [
      ["a right click", () => (right("pointerdown", 0), right("pointerup", 120)), false],
      ["an aim", () => (right("pointerdown", 0), right("pointerup", 900)), true],
      ["G", () => rig.press("KeyG"), false],
      ["the pad's B", () => rig.tapPad(PAD_BUTTON.east, 0), false],
    ];
    for (const [way, act, held] of ways) {
      hold.held = true;
      act();
      expect(hold.held, `held after ${way}`).toBe(held);
      expect(tethers.isAlive(slot), `the cable after ${way}`).toBe(true);
    }
    engine.tether.cut();
  });

  it("when his car is stood somewhere else with a cable on it, then the cable goes (the towed car crept after it across the city)", () => {
    rig.getOut();
    const tethers = rig.engine["world"].tethers;
    const own = rig.cars()[0]!;
    const { x, y, z } = own.group.position;
    const slot = tethers.open(rig.engine["seat"].carIndex);
    tethers.setEnd(slot, 0, 0, 0, 0, 0);
    tethers.setEnd(slot, 1, WORLD, x, y, z + 5);
    tethers.fit(slot, rig.cars());
    rig.run(FRAME);
    expect(tethers.isAlive(slot), "control: before").toBe(true);
    rig.engine["race"]["place"](own, x + 2, z, own.yaw, y);
    expect(tethers.isAlive(slot), "set upright beside where it lay").toBe(true);
    rig.engine["race"]["place"](own, x + 100, z, own.yaw, y);
    expect(tethers.isAlive(slot), "after").toBe(false);
    own.spawnFacing(start.x, start.z, start.yaw, 0);
  });

  it("when a cable is tied between a standing bin and the ground, then the bin is off its spot for the rules and the host's guests are told; the other bins stand", () => {
    rig.getOut();
    const race = rig.engine["race"];
    const bins = race.props.flatMap((p, index) => (p.prefab === PREFAB.litterBin && !race.propKnocked(index) ? [index] : []));
    expect(bins.length, "control: standing bins").toBeGreaterThan(1);
    const [index, ...others] = bins;
    const bin = race.props[index!]!;
    const { tether } = rig.engine;
    const tethers = rig.engine["world"].tethers;
    const told = race.propsSerial;
    const slot = tethers.open(rig.engine["seat"].carIndex);
    tethers.setEnd(slot, 0, RAPIER, bin.x, bin.y + 0.5, bin.z, thingCode(THING.prop, index!));
    tethers.setEnd(slot, 1, WORLD, bin.x + 3, bin.y, bin.z);
    tether["tie"](slot);
    try {
      expect(race.propKnocked(index!), "off its spot").toBe(true);
      expect(race.propsSerial, "what the host sends its props on").toBeGreaterThan(told);
      expect(others.filter((other) => race.propKnocked(other)), "other bins off their spots").toHaveLength(0);
    } finally {
      tether.cut();
    }
  });

  it("when he hooks a man standing 4 m ahead and then the ground 6 m to his side, then the cable's end stays on the man, and reeling drags him at least 2 m", () => {
    rig.getOut();
    rig.press("Digit0");
    rig.run(0.3);
    const { engine } = rig;
    const ragdolls = engine["ragdolls"];
    const tether = engine.tether;
    const tethers = engine["world"].tethers;
    const camera = engine["camera"];
    const facing = rig.walker().facing;
    const me = rig.torso();
    expect(ragdolls.startWalker(new THREE.Vector3(me.x + 4 * detSin(facing), 0, me.z + 4 * detCos(facing)), 0, { cop: false, look: driverLook(1, 0) }, MAN), "the man stands").toBe(MAN);
    rig.run(1);
    const man = ragdolls["dolls"][MAN]!;
    const fireAt = (x: number, y: number, z: number): void => {
      const eye = rig.torso();
      camera.position.set(eye.x, eye.y + 1.2, eye.z);
      camera.lookAt(x, y, z);
      camera.updateMatrixWorld(true);
      tether["aim"]();
      tether["fireDue"] = true;
      tether["attach"]();
    };
    fireAt(man.cur[0]!, man.cur[1]!, man.cur[2]!);
    fireAt(me.x + 6 * detCos(facing), 0, me.z - 6 * detSin(facing));
    rig.run(0.5);
    expect(tethers.count, "the cable is out").toBe(1);
    let slot = 0;
    while (!tethers.isAlive(slot)) slot++;
    const end = tethers.point(slot, 0, new THREE.Vector3());
    expect(hypot3(end.x - man.cur[0]!, end.y - man.cur[1]!, end.z - man.cur[2]!), "its end from his torso (m)").toBeLessThan(0.7);
    const from = [man.cur[0]!, man.cur[2]!];
    rig.hold("KeyQ", 1.5);
    expect(hypot2(man.cur[0]! - from[0]!, man.cur[2]! - from[1]!), "dragged by the reel (m)").toBeGreaterThanOrEqual(2);
  });
});
