import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { ageOf } from "../ai/civilians/civilian-state.ts";
import { isFreePerson } from "../ai/civilians/society-reactions.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { doorSpot } from "./onfoot-doors.ts";

/** Seconds the traffic needs to stand its first cars. */
const SETTLE_S = 3;
/** How far (m) ahead of the player's own car, in its lane, the driven one is stood. */
const AHEAD_M = 9;
const GROWN_UP = 18;

let rig: OnFootRig;
const world = () => rig.engine["openWorld"];
const traffic = () => world()["traffic"]!;
const crowd = () => world()["crowd"]!;

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(SETTLE_S);
});
beforeEach(() => rig.freshAtWheel());
afterAll(() => rig.dispose());

/** A free grown-up nobody sees: she can be the one at the wheel. */
function somebody(): number {
  const { state, poses } = crowd();
  for (let resident = 0; resident < state.capacity; resident++) if (isFreePerson(state, resident) && poses.shown[resident] === 0 && ageOf(state, resident, 0) >= GROWN_UP) return resident;
  throw new Error("everybody is out");
}

/** A traffic car on a trip, stood ahead of the player's own car, `driver` at its wheel (-1: none of the city's). */
function drivenBy(driver: number): { id: number; door: THREE.Vector3 } {
  const own = rig.cars()[0]!.group;
  const from = traffic().nearestSpot(own.position.x, own.position.z);
  const { index } = traffic().spawnDrivenCar(driver, from, traffic().nearestSpot(own.position.x + 80, own.position.z))!;
  const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(own.quaternion);
  const car = rig.cars()[index]!;
  car.spawnFacing(own.position.x + AHEAD_M * ahead.x, own.position.z + AHEAD_M * ahead.z, Math.atan2(ahead.x, ahead.z), 0);
  world().people.at = (owner, seat) => (owner === driver && seat === SEAT_DRIVER ? driver : -1);
  if (driver >= 0) world().people.note(traffic());
  return { id: index, door: doorSpot(car, new THREE.Vector3()) };
}

/** How far (m) resident `resident` is drawn from the door she came out by. */
function fromDoor(door: THREE.Vector3, resident: number): number {
  const { x, z } = crowd().poses;
  return hypot2(x[resident]! - door.x, z[resident]! - door.z);
}

/** Figures of the dummies' world lying or walking. */
function figures(): number {
  return rig.engine["ragdolls"]["dolls"].filter((doll) => doll?.live).length;
}

function knocksOf(resident: number): number {
  const log = crowd().eventLog();
  let knocks = 0;
  for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.knock && log[at + 1] === resident) knocks++;
  return knocks;
}

describe("given a car with one of the city's at its wheel, near the player", () => {
  // mutation: sed -i '/^  else if (how === OUT_HOW.pulled) world.bodies?.tumble(/d' src/game/engine/engine-openworld-put-out.ts
  it("when she is hauled out, then her body goes down at the door and gets up, she walks away, and the car is nobody's", () => {
    const driver = somebody();
    const { id, door } = drivenBy(driver);
    expect(world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled), "who came out").toBe(driver);
    expect(crowd().poses.shown[driver], "drawn at once").toBe(1);
    expect(fromDoor(door, driver), "from the door (m)").toBeLessThan(0.1);
    expect(world().canEnter(id), "free to take").toBe(true);
    rig.run(0.5);
    const slot = world()["bodies"]!.slotOf(driver);
    const walker = rig.engine["ragdolls"].walkers[slot];
    expect(walker?.state, "her body").toBe("down");
    rig.run(9);
    expect(crowd().poses.shown[driver], "still about").toBe(1);
    expect(fromDoor(door, driver), "gone from the door (m)").toBeGreaterThan(2.5);
    expect(knocksOf(driver), "knocks").toBe(0);
  });

  // mutation: sed -i 's/^  if (how === OUT_HOW.fell) crowd.fellOut(resident, strike, thrownAlready);/  if (how === OUT_HOW.fell) void strike;/' src/game/engine/engine-openworld-put-out.ts
  it("when he falls out limp, then he lies by the door, run down as anyone is, and is drawn on his feet no more", () => {
    const driver = somebody();
    const { id, door } = drivenBy(driver);
    expect(world().putOut(id, SEAT_DRIVER, OUT_HOW.fell)).toBe(driver);
    rig.run(1);
    expect(knocksOf(driver), "one knock").toBe(1);
    expect(crowd().poses.shown[driver], "on his feet").toBe(0);
    expect(fromDoor(door, driver), "his spot from the door (m)").toBeLessThan(0.1);
    expect(world().canEnter(id), "free to take").toBe(true);
  });

  it("when a driver who is none of the city's is hauled out, then a figure of him is thrown and the car is nobody's; an empty car gives nobody", () => {
    const { id } = drivenBy(-1);
    const before = figures();
    expect(world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled)).toBe(-1);
    expect(figures(), "figures").toBe(before + 1);
    expect(world().canEnter(id), "free to take").toBe(true);
    expect(world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled)).toBe(-1);
    expect(figures(), "no second one").toBe(before + 1);
  });
});
