import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { outSubject } from "../ai/civilians/civilian-events.ts";
import { ageOf } from "../ai/civilians/civilian-state.ts";
import { isOutOfCar, OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { isFreePerson } from "../ai/civilians/society-reactions.ts";
import { blankStrike, stood } from "../scenes/figure-strike.ts";
import { blankEjection, type Ejection } from "../vehicle/ejection.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

/** Seconds the traffic needs to stand its first cars, and the longest until one of them sets out about town. */
const SETTLE_S = 3;
const SETS_OUT_WITHIN_S = 120;
/** Each row's car with people in it is stood this far (m) ahead of the last one's, the first of the player's own, in his lane: a wreck stays where it is. */
const AHEAD_M = 9;
const GROWN_UP = 18;
/** The people of a sedan's four seats leave it within this long (s) once it stands. */
const ALL_OUT_S = 4;

let rig: OnFootRig;
/** Cars `carWith` has stood. */
let stoodCars = 0;
const world = () => rig.engine["openWorld"];
const traffic = () => world()["traffic"]!;
const crowd = () => world()["crowd"]!;
const people = () => world().people;

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(SETTLE_S);
});
beforeEach(() => rig.freshAtWheel());
afterAll(() => rig.dispose());

/** `count` free grown-ups nobody sees. */
function somebodies(count: number): number[] {
  const { state, poses } = crowd();
  const found: number[] = [];
  for (let resident = 0; resident < state.capacity && found.length < count; resident++) {
    if (isFreePerson(state, resident) && poses.shown[resident] === 0 && ageOf(state, resident, 0) >= GROWN_UP && !isOutOfCar(state, resident, crowd().crowdSeconds)) found.push(resident);
  }
  expect(found, "free people").toHaveLength(count);
  return found;
}

/** A resident's car on a trip, stood ahead of the player's own, with `count` people in its first seats: whoever once got out of it is in it no more. */
function carWith(count: number): { id: number; inside: number[] } {
  const inside = somebodies(count);
  const own = rig.cars()[0]!.group;
  const { index } = traffic().spawnDrivenCar(inside[0]!, traffic().nearestSpot(own.position.x, own.position.z), traffic().nearestSpot(own.position.x + 80, own.position.z))!;
  const ahead = new THREE.Vector3(0, 0, AHEAD_M * ++stoodCars).applyQuaternion(own.quaternion);
  rig.cars()[index]!.spawnFacing(own.position.x + ahead.x, own.position.z + ahead.z, Math.atan2(ahead.x, ahead.z), 0);
  const gone = new Set<number>();
  people().at = (owner, seat) => {
    const who = owner === inside[0] ? (inside[seat] ?? -1) : -1;
    if (who >= 0 && isOutOfCar(crowd().state, who, crowd().crowdSeconds)) gone.add(who);
    return gone.has(who) ? -1 : who;
  };
  people().note(traffic());
  expect(inside.map((_, seat) => people().occupantAt(index, seat)).join(), "control: they sit in it").toBe(inside.join());
  return { id: index, inside };
}

/** The driver of car `id` is thrown through its windshield, as a crash throws him. */
function crash(id: number): void {
  const car = rig.cars()[id]!;
  const e: Ejection = blankEjection();
  e.car = id;
  e.exit = "windshield";
  e.dir.set(0, 0, 1).applyQuaternion(car.group.quaternion);
  e.pos.copy(car.group.position).addScaledVector(THREE.Object3D.DEFAULT_UP, 1.3).addScaledVector(e.dir, 0.6);
  e.quat.copy(car.group.quaternion);
  e.rel.copy(e.dir).multiplyScalar(3).addScaledVector(THREE.Object3D.DEFAULT_UP, 3);
  e.carVel.copy(car.velocity);
  car.driverOut = "windshield";
  rig.engine["throwDriver"](e, rig.cars());
}

/** Dummies out that car `id` threw or ran down. */
function dummiesOf(id: number): number {
  return rig.engine["ragdolls"]["dolls"].filter((doll) => doll?.live && doll.car === id).length;
}

/** How often the log has an event of `kind` about `subject`. */
function told(kind: number, subject: number): number {
  const log = crowd().eventLog();
  let times = 0;
  for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === kind && log[at + 1] === subject) times++;
  return times;
}

describe("given a resident's car with three people in it", () => {
  // mutation: sed -i 's/^    this.putOut(carIndex, SEAT_DRIVER, OUT_HOW.fell, at);/    void at;/' src/game/engine/engine-openworld.ts
  it("when a crash throws its driver out, then he lies there run down, as the one dummy that flew, and the two others get out by themselves and walk away", () => {
    const { id, inside } = carWith(3);
    const [driver, beside, behind] = inside as [number, number, number];
    crash(id);
    rig.run(0.1);
    expect(people().occupantAt(id, SEAT_DRIVER), "at the wheel").toBe(-1);
    expect(told(EVENT_KIND.knock, driver), "he is told of as run down").toBe(1);
    expect(dummiesOf(id), "dummies that flew out of it").toBe(1);
    expect(world()["shared"]!.dummy(driver), "the dummy is his").toBe(rig.engine["ragdolls"].thrownSlot(id));
    rig.run(ALL_OUT_S);
    for (const rider of [beside, behind]) {
      expect(crowd().poses.shown[rider], `rider ${rider} is on the street`).toBe(1);
      expect(told(EVENT_KIND.knock, rider), `rider ${rider} was not run down`).toBe(0);
    }
    expect(people().takenMask(id), "seats still taken").toBe(0);
  });

  // mutation: sed -i '/^      this.people.letOut(this.traffic, this.ports.cars(), dt, this.leaves);/d' src/game/engine/engine-openworld.ts
  it("when it is wrecked where it stands, then all three get out of it, none run down, none twice", () => {
    const { id, inside } = carWith(3);
    rig.cars()[id]!.disable();
    rig.run(ALL_OUT_S);
    expect(inside.map((resident) => crowd().poses.shown[resident]), "on the street").toEqual([1, 1, 1]);
    expect(inside.map((resident) => told(EVENT_KIND.knock, resident)), "run down").toEqual([0, 0, 0]);
    expect(inside.map((resident) => told(EVENT_KIND.outOfCar, outSubject(resident, OUT_HOW.fled))), "times told of").toEqual([1, 1, 1]);
  });

  // mutation: sed -i 's/^          return flown >= 0 ? flown : this.ports.throwFigure(strike, look, life);/          return this.ports.throwFigure(strike, look, life);/' src/game/engine/engine-openworld.ts
  it("when a guest sees the driver fly and then hears that he lies there, then the dummy that flew is the one that lies, and only a later one is thrown anew", () => {
    const { id, inside } = carWith(1);
    people().driverLook(id);
    const net = rig.engine["net"];
    const before = Object.getOwnPropertyDescriptor(net, "role");
    Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
    try {
      crash(id);
      expect(told(EVENT_KIND.knock, inside[0]!), "a guest tells nobody").toBe(0);
      const flew = rig.engine["ragdolls"].thrownSlot(id);
      expect(flew, "control: he flies").toBeGreaterThanOrEqual(0);
      const lies = world()["shared"]!["world"].ports;
      const strike = stood(-1, inside[0]!, 0, 0, 0, 0, 1, blankStrike());
      const look = people().lookOf(inside[0]!);
      expect(lies.throwFigure(strike, look, 60), "the first record").toBe(flew);
      expect(lies.throwFigure(strike, look, 60), "a later one").not.toBe(flew);
    } finally {
      if (before === undefined) Reflect.deleteProperty(net, "role");
      else Object.defineProperty(net, "role", before);
    }
  });
});

describe("given the traffic's own cars about town", () => {
  // mutation: sed -i 's/^    if (resident !== null) return resident;/    void resident;/' src/game/present/ragdoll-pool.ts
  it("when one is under way, then a resident of the city who is at home drives it, and the figure at its wheel is dressed as she is", () => {
    const about = (): number => rig.cars().findIndex((_, car) => traffic().goesAbout(car) && people().occupantAt(car, SEAT_DRIVER) >= 0);
    for (let waited = 0; waited < SETS_OUT_WITHIN_S && about() < 0; waited++) rig.run(1);
    const car = about();
    expect(car, "a car about town").toBeGreaterThan(0);
    const driver = people().occupantAt(car, SEAT_DRIVER);
    expect(traffic().occupantAt(car, SEAT_DRIVER), "the traffic says the same").toBe(driver);
    expect(crowd().poses.shown[driver], "drawn on foot").toBe(0);
    expect(rig.engine["ragdolls"].carDriverLook(car), "her look").toBe(people().lookOf(driver));
    rig.run(1);
    expect(people().occupantAt(car, SEAT_DRIVER), "a second later").toBe(driver);
  });
});
