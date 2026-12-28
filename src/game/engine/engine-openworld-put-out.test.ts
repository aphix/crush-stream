import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { ageOf } from "../ai/civilians/civilian-state.ts";
import { TRAIT, traitOf } from "../ai/civilians/civilian-traits.ts";
import type { Nerve } from "../ai/civilians/driver-nerve.ts";
import { isFreePerson } from "../ai/civilians/society-reactions.ts";
import { MANNER } from "../ai/openworld-traffic/traffic-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { CALM } from "./openworld-wheel.test-util.ts";

/** Seconds the traffic needs to stand its first cars. */
const SETTLE_S = 3;
/** How far (m) ahead of the player's own car, in its lane, the driven one is stood. */
const AHEAD_M = 9;
/** How long (s) the driven car waits there for a player at its door. */
const WAITS_S = 3;
const GROWN_UP = 18;

let rig: OnFootRig;
const world = () => rig.engine["openWorld"];
const traffic = () => world()["traffic"]!;
const crowd = () => world()["crowd"]!;

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(SETTLE_S);
});
beforeEach(() => {
  Reflect.deleteProperty(world(), "driverNerve");
  rig.freshAtWheel();
});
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

/** The player on foot at the door at x sign `side` of a car on a trip, which waits there for `WAITS_S` s; its driver has `nerve`. */
function byDrivenCar(side: number, nerve: Nerve): { id: number; door: THREE.Vector3; driver: number } {
  rig.getOut();
  const driver = somebody();
  const { id, door } = drivenBy(driver);
  traffic().behave(id, MANNER.stands, WAITS_S);
  world().driverNerve = (_car, out) => void Object.assign(out, nerve);
  const spot = doorSpot(rig.cars()[id]!, new THREE.Vector3(), side);
  rig.standAt(spot.x, spot.z, 0, spot.y);
  rig.run(0.2);
  return { id, door, driver };
}

describe("given the player on foot by a car with one of the city's at its wheel", () => {
  // mutation: sed -i 's/^        seated: (id) => id === this.race.self || this.netSeats.has(id) || this.desk.table.driverOf(id) >= 0,/        seated: (id) => id === this.race.self || this.netSeats.has(id) || this.desk.table.takenMask(id) !== 0,/' src/game/engine/engine.ts
  it("when he presses the get-in control at the other door, then he rides along: the prompt said so, and the driver drives on with him in it", () => {
    const { id } = byDrivenCar(-DRIVER_SIDE, CALM);
    expect(rig.engine["onFoot"].hud()?.door?.text).toBe("ride along");
    rig.press("Enter");
    rig.run(1.5);
    expect(rig.phase(), "he sits").toBe("inCar");
    expect(rig.engine["desk"].table.seatOf(0), "his seat").toBe(1);
    expect(world().cityDrives(id), "the city's driver is at the wheel").toBe(true);
    const from = rig.cars()[id]!.group.position.clone();
    rig.run(WAITS_S + 4);
    expect(rig.cars()[id]!.group.position.distanceTo(from), "how far they drove (m)").toBeGreaterThan(5);
    expect(rig.engine["desk"].table.carOf(0), "he still sits in it").toBe(id);
  });

  // mutation: sed -i 's/^    if (sense === null || (this.ride.waiting \&\& !this.fights())) return;/    if (sense === null || this.fights()) return;/' src/game/engine/engine-onfoot.ts
  it("when he presses it at the driver's door and the driver holds on, then his hold shows, both his hands are on him, and a few more presses put the driver on the road and him at the wheel", () => {
    const { id, door, driver } = byDrivenCar(DRIVER_SIDE, CALM);
    expect(rig.engine["onFoot"].hud()?.door?.text).toBe("pull the driver out");
    rig.press("Enter");
    rig.run(0.1);
    expect(rig.engine["onFoot"].hud()?.door?.grip, "how much of the wheel he has").toBeGreaterThan(0.2);
    expect(rig.walker()["held"], "his arms").toBe(HELD.litterBin);
    for (let press = 0; press < 12 && rig.phase() === "onFoot"; press++) {
      rig.press("Enter");
      rig.run(0.12);
    }
    rig.run(1);
    expect(rig.phase(), "he sits").toBe("inCar");
    expect(rig.engine["seat"].carIndex, "at the wheel of it").toBe(id);
    expect(crowd().poses.shown[driver], "the driver is in the street").toBe(1);
    expect(fromDoor(door, driver), "by his door (m)").toBeLessThan(6);
  });
});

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

  // mutation: sed -i 's/ || !isOutOfCar(crowd.state, resident, this.crowdTime()) || / || /' src/game/engine/engine-openworld.ts
  it("when she is sent after the player who hauled her out, then she goes; somebody who came out of no car does not", () => {
    const driver = somebody();
    const { id } = drivenBy(driver);
    world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled);
    rig.run(1);
    const { x, z, shown } = crowd().poses;
    const other = shown.findIndex((drawn, who) => drawn === 1 && who !== driver);
    expect(other, "control: somebody else is about").toBeGreaterThanOrEqual(0);
    const goes = vi.spyOn(crowd(), "goFor").mockReturnValue(undefined);
    for (const who of [driver, other]) world().goFor(who, x[who]!, z[who]!, 1);
    expect(goes.mock.calls.map(([who]) => who).join(), "who goes for him").toBe(String(driver));
    goes.mockRestore();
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

  it("when a driver on duty, who is none of the city's rows, is hauled out, then a figure of him is thrown and the car is nobody's; an empty car gives nobody", () => {
    const { id } = drivenBy(-1);
    const onDuty = vi.spyOn(traffic(), "isOnDuty").mockReturnValue(true);
    const before = figures();
    expect(world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled)).toBe(-1);
    expect(figures(), "figures").toBe(before + 1);
    expect(world().canEnter(id), "free to take").toBe(true);
    expect(world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled)).toBe(-1);
    expect(figures(), "no second one").toBe(before + 1);
    onDuty.mockRestore();
  });

  // mutation: sed -i 's/^    const resident = this.people.occupantAt(id, SEAT_DRIVER);/    const resident = this.traffic?.occupantAt(id, SEAT_DRIVER) ?? -1;/' src/game/engine/engine-openworld.ts
  it("when the driver of a car that only passes by is asked for his nerve and his words, then they are those of the resident who drives it", () => {
    const { id } = drivenBy(-1);
    world().people.note(traffic());
    const { state } = crowd();
    const driver = world().people.occupantAt(id, SEAT_DRIVER);
    expect(driver, "control: he has a name").toBeGreaterThanOrEqual(0);
    const nerve: Nerve = { ...CALM };
    world().driverNerve(id, nerve);
    expect([nerve.aggression, nerve.neuroticism, nerve.thrill].join()).toBe([TRAIT.aggression, TRAIT.neuroticism, TRAIT.thrill].map((trait) => traitOf(state, driver, trait)).join());
    expect(world().companyLine(id, false)?.name).toBe(residentFirstName(state, driver));
  });

  // mutation: sed -i 's/^      else if (this.drivers\[car\] === NOBODY) this.drivers\[car\] = this.pick(car);/      else this.drivers[car] = NOBODY;/' src/game/engine/engine-openworld-car-people.ts
  it("when the driver of a car of nobody's is hauled out, then he is one of the city's grown-ups, who gets up and walks away", () => {
    const { id, door } = drivenBy(-1);
    const driver = world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled);
    expect(driver, "a resident").toBeGreaterThanOrEqual(0);
    expect(ageOf(crowd().state, driver, 0), "his age").toBeGreaterThanOrEqual(GROWN_UP);
    expect(fromDoor(door, driver), "from the door (m)").toBeLessThan(0.1);
    rig.run(9);
    expect(fromDoor(door, driver), "gone from the door (m)").toBeGreaterThan(2.5);
  });
});
