import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { ageOf } from "../ai/civilians/civilian-state.ts";
import { TRAIT, traitOf } from "../ai/civilians/civilian-traits.ts";
import type { Nerve } from "../ai/civilians/driver-nerve.ts";
import { MANNER } from "../ai/openworld-traffic/traffic-constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { aboutCar, freshCity, somebodies, tripCar } from "./openworld-street.test-util.ts";
import { CALM } from "./openworld-wheel.test-util.ts";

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
});
beforeEach(() => {
  Reflect.deleteProperty(world(), "driverNerve");
  freshCity(rig);
});
afterAll(() => rig.dispose());

const doorOf = (id: number): THREE.Vector3 => doorSpot(rig.cars()[id]!, new THREE.Vector3());

/** A free grown-up at the wheel of a car on a trip, ahead of the player's own. */
function drivenCar(): { id: number; door: THREE.Vector3; driver: number } {
  const [driver] = somebodies(rig, 1) as [number];
  const id = tripCar(rig, [driver], AHEAD_M);
  return { id, door: doorOf(id), driver };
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
  const { id, door, driver } = drivenCar();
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
    const presses: string[] = [];
    for (let press = 0; press < 12 && rig.phase() === "onFoot"; press++) {
      rig.press("Enter");
      rig.run(0.12);
      presses.push(`${rig.engine["desk"].grip().toFixed(2)} ${rig.phase()}${crowd().poses.shown[driver] === 1 ? ", driver out" : ""}`);
    }
    rig.run(1);
    expect(rig.phase(), `he sits; grip and phase after each press: ${presses.join("; ")}`).toBe("inCar");
    expect(rig.engine["seat"].carIndex, "at the wheel of it").toBe(id);
    expect(crowd().poses.shown[driver], "the driver is in the street").toBe(1);
    expect(fromDoor(door, driver), "by his door (m)").toBeLessThan(6);
  });
});

describe("given a car with one of the city's at its wheel, near the player", () => {
  // mutation: sed -i '/^    if (resident >= 0) this.people.read();/d' src/game/engine/engine-openworld.ts
  it("when she comes out of it, by herself, hauled or limp, then in the same step her seat is nobody's and the car is free to take", () => {
    for (const how of [OUT_HOW.pulled, OUT_HOW.fled, OUT_HOW.fell]) {
      const { id, driver } = drivenCar();
      expect(world().canEnter(id), "control: not with her in it").toBe(false);
      expect(world().putOut(id, SEAT_DRIVER, how), "who came out").toBe(driver);
      expect(world().people.takenMask(id), "seats still taken").toBe(0);
      expect(world().canEnter(id), "free to take").toBe(true);
    }
  });

  // mutation: sed -i '/^  else if (how === OUT_HOW.pulled) world.bodies?.tumble(/d' src/game/engine/engine-openworld-put-out.ts
  it("when she is hauled out, then her body goes down at the door and gets up, and she walks away", () => {
    const { id, door, driver } = drivenCar();
    expect(world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled), "who came out").toBe(driver);
    expect(crowd().poses.shown[driver], "drawn at once").toBe(1);
    expect(fromDoor(door, driver), "from the door (m)").toBeLessThan(0.1);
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
    const { id, driver } = drivenCar();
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
    const { id, door, driver } = drivenCar();
    expect(world().putOut(id, SEAT_DRIVER, OUT_HOW.fell)).toBe(driver);
    rig.run(1);
    expect(knocksOf(driver), "one knock").toBe(1);
    expect(crowd().poses.shown[driver], "on his feet").toBe(0);
    expect(fromDoor(door, driver), "his spot from the door (m)").toBeLessThan(0.1);
    expect(world().canEnter(id), "free to take").toBe(true);
  });

  it("when a driver on duty, who is none of the city's rows, is hauled out, then a figure of him is thrown and the car is nobody's; an empty car gives nobody", () => {
    const id = tripCar(rig, [], AHEAD_M);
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
    const id = aboutCar(rig, AHEAD_M);
    const { state } = crowd();
    const driver = world().people.occupantAt(id, SEAT_DRIVER);
    expect(driver, "control: he has a name").toBeGreaterThanOrEqual(0);
    const nerve: Nerve = { ...CALM };
    world().driverNerve(id, nerve);
    expect([nerve.aggression, nerve.neuroticism, nerve.thrill].join()).toBe([TRAIT.aggression, TRAIT.neuroticism, TRAIT.thrill].map((trait) => traitOf(state, driver, trait)).join());
    expect(world().companyLine(id, false)?.name).toBe(residentFirstName(state, driver));
  });

  // mutation: sed -i 's/^      } else if (isNamedNow) this\.drivers\[car\] = this\.pick(car, traffic\.secondsLeft(car));/      } else this.drivers[car] = NOBODY;/' src/game/engine/engine-openworld-car-people.ts
  it("when the driver of a car that only passes by is hauled out, then he is one of the city's grown-ups, who gets up and walks away", () => {
    const id = aboutCar(rig, AHEAD_M);
    const door = doorOf(id);
    const driver = world().putOut(id, SEAT_DRIVER, OUT_HOW.pulled);
    expect(driver, "a resident").toBeGreaterThanOrEqual(0);
    expect(ageOf(crowd().state, driver, 0), "his age").toBeGreaterThanOrEqual(GROWN_UP);
    expect(fromDoor(door, driver), "from the door (m)").toBeLessThan(0.1);
    rig.run(9);
    expect(fromDoor(door, driver), "gone from the door (m)").toBeGreaterThan(2.5);
  });
});
