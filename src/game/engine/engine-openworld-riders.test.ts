import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import { outSubject } from "../ai/civilians/civilian-events.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { blankStrike, stood } from "../scenes/figure-strike.ts";
import { blankEjection, type Ejection } from "../vehicle/ejection.ts";
import { residentColour } from "../ai/openworld-traffic/traffic-look.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { freshCity, somebodies, tripCar } from "./openworld-street.test-util.ts";

/** The longest (s) until one of the traffic's cars sets out about town. */
const SETS_OUT_WITHIN_S = 120;
/** How far (m) ahead of the player's own car, in its lane, the car with people in it is stood. */
const AHEAD_M = 9;
/** The people of a sedan's four seats leave it within this long (s) once it stands. */
const ALL_OUT_S = 4;

let rig: OnFootRig;
const world = () => rig.engine["openWorld"];
const traffic = () => world()["traffic"]!;
const crowd = () => world()["crowd"]!;
const people = () => world().people;

beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
});
beforeEach(() => freshCity(rig));
afterAll(() => rig.dispose());

/** A resident's car on a trip, stood ahead of the player's own, with `count` people in its first seats. */
function carWith(count: number): { id: number; inside: number[] } {
  const inside = somebodies(rig, count);
  const index = tripCar(rig, inside, AHEAD_M);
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

function wayOff(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Runs `act` with this machine a guest. */
function asGuest(act: () => void): void {
  const net = rig.engine["net"];
  const before = Object.getOwnPropertyDescriptor(net, "role");
  Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
  try {
    act();
  } finally {
    if (before === undefined) Reflect.deleteProperty(net, "role");
    else Object.defineProperty(net, "role", before);
  }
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
    asGuest(() => {
      crash(id);
      expect(told(EVENT_KIND.knock, inside[0]!), "a guest tells nobody").toBe(0);
      const flew = rig.engine["ragdolls"].thrownSlot(id);
      expect(flew, "control: he flies").toBeGreaterThanOrEqual(0);
      const lies = world()["shared"]!["world"].ports;
      const strike = stood(-1, inside[0]!, 0, 0, 0, 0, 1, blankStrike());
      const look = people().lookOf(inside[0]!);
      expect(lies.throwFigure(strike, look, 60), "the first record").toBe(flew);
      expect(lies.throwFigure(strike, look, 60), "a later one").not.toBe(flew);
    });
  });
});

describe("given a guest in the city", () => {
  // mutation: sed -i 's/^      else if (this.showOpenWorld \&\& this.openWorld.people.revsUp(i, car, dt)) pedal = 1;$//' src/game/engine/engine.ts
  it("when the host's word comes that somebody has the wheel of a standing car to get away in it, then its engine screams on this machine for a moment and is still again", () => {
    const [thief] = somebodies(rig, 1);
    const empty = (): number => traffic().snaps.findIndex((_, car) => car > 0 && traffic().canTake(car, false));
    const { table } = rig.engine["desk"];
    // What a host says of a car so taken, about one he took.
    const taken = traffic().stealCar(empty(), thief!);
    rig.run(FRAME);
    const word = table.cityCar(taken);
    table.setCityCar(taken, -1);
    const id = empty();
    expect(id, "control: another empty car").toBeGreaterThan(0);
    const car = rig.cars()[id]!;
    asGuest(() => {
      rig.run(FRAME);
      expect(car.gridRev, "before").toBe(0);
      table.setCityCar(id, word);
      rig.run(0.6);
      expect(car.gridRev, "the revs").toBeGreaterThan(0.7);
      rig.run(2);
      expect(car.gridRev, "the revs two seconds later").toBeLessThan(0.05);
    });
  });
});

describe("given a scuffed car at the curb whose door somebody has just opened", () => {
  // mutation: sed -i 's/^            this.handedOver.lay(this.live()\[to\]!);$//' src/game/engine/engine.ts
  // mutation: sed -i 's/^            this.live()\[to\]!.setPaintRoughness(.*$//' src/game/engine/engine.ts
  // mutation: sed -i 's/, this.context.snaps\[id\]!);$/);/' src/game/ai/openworld-traffic/mover-fleet.ts
  // mutation: sed -i 's/^      if (comes \&\& this.standsIn(.*$/      if (false) void 0;/' src/game/present/car-fades.ts
  it("when she has its wheel and is about to drive off in it, then it stands where and as it stood, in its paint, as scuffed and with its door as far open, and nothing fades", () => {
    const [thief, owner] = somebodies(rig, 2);
    // A car of the pool goes on for the parked one only once it has been out of sight a while.
    rig.run(5);
    const { kerb, movers, context } = { kerb: traffic()["kerb"], movers: traffic()["movers"], context: traffic()["context"] };
    const id = rig.cars().findIndex((car, at) => at >= kerb.first && kerb.spotOf(at) >= 0 && !car.stored && movers.standIn(car.style.id) >= 0);
    expect(id, "control: a car at the curb, and one of its body in the pool").toBeGreaterThanOrEqual(kerb.first);
    const parked = rig.cars()[id]!;
    // It is a resident's, in his paint: nobody's own is not to be had.
    context.residentSpot[owner!] = kerb.spotOf(id);
    context.taken[kerb.spotOf(id)] = 1;
    rig.engine["trafficDress"].stand(parked, residentColour(owner!));
    expect(traffic().canTake(id, false), "control: it is to be had").toBe(true);
    parked.setPaintRoughness(0.7);
    parked.setDoorOpen(DRIVER_SIDE, 0.8);
    const looks = (car: (typeof parked)) => ({ x: car.group.position.x, z: car.group.position.z, colour: car.lookMeshes().bodyPaint.color.getHex(), roughness: car.lookMeshes().bodyPaint.roughness, door: Math.abs(car.doorAngle(DRIVER_SIDE)) });
    const before = looks(parked);
    expect(before.door, "control: its door is open (rad)").toBeGreaterThan(0.7);
    const taken = traffic().stealCar(id, thief!);
    expect(taken, "control: a car drives on").toBeGreaterThan(0);
    expect(taken, "control: it is another").not.toBe(id);
    const phase = rig.engine["carFades"]["phase"];
    const after = looks(rig.cars()[taken]!);
    expect(wayOff(before, after), "how far off it stands (m)").toBeLessThan(0.05);
    expect(after.colour, "its paint").toBe(before.colour);
    expect(after.roughness, "how scuffed it is").toBe(before.roughness);
    expect(after.door, "its door (rad)").toBeCloseTo(before.door, 2);
    for (let frame = 0; frame < 30; frame++) {
      rig.run(FRAME);
      expect(phase[taken]!, `a fade of the car that drives on in frame ${frame}`).toBe(0);
      // Its number is free again, and another car may come to another space under it.
      if (parked.stored) expect(phase[id]!, `a fade of the parked one in frame ${frame}`).toBe(0);
      else expect(wayOff(parked.group.position, before), "the car of its number stands somewhere else (m)").toBeGreaterThan(3);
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

  // mutation: sed -i 's/^    const { bodies: count, x, z, shown } = crowd.poses;$/    const { count, x, z, shown } = crowd.poses;/' src/game/engine/engine-openworld.ts
  it("when a dog is out by itself in the road, then a car that comes up sees it as it sees people", () => {
    const { poses } = crowd();
    const dog = poses.count;
    // Off the edge of the town, where nobody walks.
    const spot = { x: 900, z: 900 };
    expect(poses.bodies, "control: dogs have rows").toBeGreaterThan(dog);
    expect(traffic().clearOfPeople(spot.x, spot.z - 10, 0, 20, 1), "with no dog there (m)").toBe(20);
    poses.x[dog] = spot.x;
    poses.z[dog] = spot.z;
    poses.shown[dog] = 1;
    expect(traffic().clearOfPeople(spot.x, spot.z - 10, 0, 20, 1), "with it there (m)").toBeCloseTo(10, 3);
  });
});
