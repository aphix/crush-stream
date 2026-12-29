import * as THREE from "three";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hypot2 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { RESET_HOLD } from "../hud/reset-hold.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { nearestRoad } from "./engine-headless.test-util.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { doorSpot } from "./onfoot-doors.ts";

const LINK = "#scene=openworld&seed=beef";
/** Seconds the traffic needs to stand its first kerb cars. */
const SETTLE_S = 3;
const PASSENGER_DOOR = -DRIVER_SIDE;
/** The frames of a climb in (0.6 s), and the door's widest and shut readings (rad). */
const CLIMB_IN_FRAMES = 42;
const WIDE_RAD = 0.5;
const SHUT_RAD = 0.02;
/** How far (m) a held car may creep, how far a car driven for two seconds must go, and how near his door's spot he stands after getting out. */
const HELD_CREEP_M = 0.5;
const DROVE_OFF_M = 3;
const BESIDE_DOOR_M = 1.5;
/** How far (m) out from his own car's door a parked car is set, and how far behind that door's line: the rig sets cars facing across the street, and from the start place the corner's posts stand a few metres ahead of a car set level with his door (bollards 3.4 m ahead, when this was set: two seconds of driving stopped on them at 2.2 m). Set back, the car has the street's width ahead. */
const SIDE_M = 5;
const BEHIND_M = 4;
/** No other car stands nearer (m) than this to a car set beside his: a kerb car there would shut a door of it. */
const ALONE_M = 7;
/** How far (m) out from his driver's door a neighbour stands in a room's line of cars: inside the door's 2.6 m clearance, its body clear of his. */
const NEIGHBOUR_OUT_M = 1.5;
/** How far (m) up the street from his start his car is put, so that a reset to the start would show. */
const AWAY_FROM_START_M = 30;
/** How far (m) up the street his own car is left while he rides elsewhere, and the farthest (m) a reset may put it from a spot on a road: seven steps of 6 m along it. */
const LEFT_AWAY_M = 150;
const SEARCH_REACH_M = 42;
/** The player's own actor, and another player's. */
const HOST = 0;
const OTHER = 1;

describe("given the real engine in the open world, its player on foot with an empty car parked near", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  let home: THREE.Vector3;
  let realClock: () => void;
  const world = () => rig.engine["openWorld"];
  const table = () => rig.engine["desk"].table;

  /** The cars rows have stood beside his: put away before each row, or the next row's would stand inside one an earlier row left on that spot. */
  const usedCars = new Set<number>();

  /** An empty car the traffic has let go of for good, set at rest beside car `by`, the one he drives: repaired and alone there, whatever earlier rows did to the cars. */
  function parkedCar(by = 0): number {
    const own = rig.cars()[by]!;
    for (let index = 1; index < rig.cars().length; index++) {
      if (!world().canEnter(index) || table().takenMask(index) !== 0) continue;
      world().adopt(index);
      usedCars.add(index);
      const spot = rig.beside(own, SIDE_M, -BEHIND_M);
      for (const [other, car] of rig.cars().entries()) {
        if (other === index || other === by || other === HOST || car.stored || table().takenMask(other) !== 0 || hypot2(car.group.position.x - spot.x, car.group.position.z - spot.z) > ALONE_M) continue;
        world().adopt(other);
        rig.engine["storeTrafficCar"](car, other);
      }
      rig.cars()[index]!.stored = false;
      rig.place(index, spot.x, spot.z);
      return index;
    }
    return expect.fail("no empty car to set beside his own");
  }

  /** The widest the two doors of `car` open over `frames` frames: [driver's, passenger's] (rad). */
  function widest(car: DeformableCar, frames: number): [number, number] {
    const most: [number, number] = [0, 0];
    for (let f = 0; f < frames; f++) {
      rig.run(FRAME);
      most[0] = Math.max(most[0], Math.abs(car.doorAngle(DRIVER_SIDE)));
      most[1] = Math.max(most[1], Math.abs(car.doorAngle(PASSENGER_DOOR)));
    }
    return most;
  }

  /** Another player (actor 1) is at the wheel of car `target`, which the traffic has let go for good. */
  function otherDrives(target: number): void {
    world().adopt(target);
    table().sit(OTHER, target, 0);
  }

  /** He is out of his car and has walked to `car`'s passenger door and pressed the control: the climb in is over. */
  function rideAlongside(car: DeformableCar): void {
    rig.getOut();
    rig.walkToDoor(car, PASSENGER_DOOR);
    rig.press("Enter");
    rig.run(1);
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot(LINK);
    rig.run(SETTLE_S);
    home = rig.cars()[0]!.group.position.clone();
  });
  beforeEach(() => {
    // The ask for the wheel is limited to one a second of the clock, and the rows share the engine that remembers the last one: every row's clock runs with its frames.
    realClock = rig.clockByFrames();
    rig.engine.pace.reset();
    // His own car is set at rest where it began, repaired: an earlier row's crash must not jam its door.
    rig.place(0, home.x, home.z);
    rig.engine["onFoot"].reset();
    rig.engine["ragdolls"].reset();
    rig.engine["race"].adoptCar(0);
    table().leave(OTHER);
    rig.engine["desk"]["lastDriven"][HOST] = HOST;
    rig.sit(0);
    for (const index of usedCars) rig.engine["storeTrafficCar"](rig.cars()[index]!, index);
    rig.run(0.2);
  });
  afterEach(() => realClock());
  afterAll(() => rig.dispose());

  /** Every control that resets his car, one after another with no sim step in between: the HUD's button, R tapped, R held, the solver switched and switched back. */
  function pressEveryReset(): void {
    rig.engine.playerReset();
    rig.press("KeyR");
    rig.engine["pollInput"](FRAME);
    rig.engine["pollInput"](FRAME);
    rig.engine["keys"].add("KeyR");
    rig.engine["pollInput"](RESET_HOLD);
    rig.engine["keys"].delete("KeyR");
    rig.engine["pollInput"](FRAME);
    rig.engine.toggleDeformMode();
    rig.engine.toggleDeformMode();
  }

  it("when another player has taken the wheel of the car he left and he resets on foot, then he is at the wheel of a car nobody used, on the road by where he stood, and every further reset keeps him in it; his own stays where it is with its driver", () => {
    rig.getOut();
    expect(table().sit(OTHER, 0, 0), "control: the wheel was free").toBe(true);
    const own = rig.cars()[0]!;
    const where = own.group.position.clone();
    const stood = rig.torso();
    rig.holdReset();
    const given = table().carOf(HOST);
    expect(given, "the car he is given").toBeGreaterThan(0);
    usedCars.add(given);
    expectAtHisWheel(0, where, given);
    expectOnTheRoadBy(given, stood);
    const car = rig.cars()[given]!;
    expect(car.stored, "it is put away").toBe(false);
    expect(car.group.visible, "it is drawn").toBe(true);
    expect(car.crashed, "it is a wreck").toBe(false);
    pressEveryReset();
    expectAtHisWheel(0, where, given);
  });

  it("when he rides beside another player at the wheel of his own car and resets, then the car stays where it is with both of them in their seats", () => {
    rig.place(0, home.x + AWAY_FROM_START_M, home.z);
    table().leave(HOST);
    table().sit(OTHER, 0, 0);
    table().sit(HOST, 0, 1);
    rig.engine["seat"].focus(0);
    const own = rig.cars()[0]!;
    const where = own.group.position.clone();
    pressEveryReset();
    expect(own.group.position.distanceTo(where), "how far the car moved (m)").toBe(0);
    expect(table().driverOf(0), "who drives it").toBe(OTHER);
    expect(table().holderOf(0, 1), "who sits beside").toBe(HOST);
    expect(rig.phase(), "he is in the car").toBe("inCar");
    expect(rig.engine["seat"].mode, "his seat has no wheel").toBe("follow");
    expect(rig.engine["seat"].carIndex, "the car his view is on").toBe(0);
  });

  /** He takes the wheel of a parked car, which then stands where his own did; his own is far up the street. The car he took. */
  function drivesAnother(): number {
    const taken = parkedCar();
    rideAlongside(rig.cars()[taken]!);
    expect(table().driverOf(taken), "control: he is at its wheel").toBe(HOST);
    rig.place(0, home.x + LEFT_AWAY_M + AWAY_FROM_START_M, home.z);
    rig.place(taken, home.x, home.z);
    rig.run(0.2);
    return taken;
  }

  /** He left car `left`, the one he drove, rode beside another player in a parked car and got out of it, `left` now far up the street; the car he rode in. */
  function outOfARide(left = 0): number {
    const target = parkedCar(left);
    otherDrives(target);
    rideAlongside(rig.cars()[target]!);
    rig.press("Enter");
    rig.run(1);
    expect(rig.phase(), "control: he is out").toBe("onFoot");
    expect(rig.engine["seat"].carIndex, "control: his view is on the car he rode in").toBe(target);
    rig.place(left, home.x + LEFT_AWAY_M, home.z);
    return target;
  }

  /** Car `index` is at rest on the road by `stood`. */
  function expectOnTheRoadBy(index: number, stood: THREE.Vector3): void {
    const car = rig.cars()[index]!;
    const { x, z } = car.group.position;
    const reach = nearestRoad(rig.engine, stood.x, stood.z).distance + SEARCH_REACH_M;
    expect(hypot2(x - stood.x, z - stood.z), "how far his car is from where he stood (m)").toBeLessThanOrEqual(reach);
    expect(nearestRoad(rig.engine, x, z).distance, "off the road's centre line (m)").toBeLessThan(1);
    expect(car.velocity.length(), "at rest").toBe(0);
  }

  /** He is at the wheel of car `his`, and the view, the keys and the seat table agree; car `ridden` still has its driver and its place. */
  function expectAtHisWheel(ridden: number, where: THREE.Vector3, his = 0): void {
    expect(rig.phase(), "he is in a car").toBe("inCar");
    expect(rig.engine["ragdolls"].walker.active, "his walker is out").toBe(false);
    expect(table().carOf(HOST), "the car the table has him in").toBe(his);
    expect(table().seatOf(HOST), "at its wheel").toBe(0);
    expect(rig.engine["seat"].carIndex, "the car his view is on").toBe(his);
    expect(rig.engine["seat"].mode, "he drives").toBe("drive");
    expect(rig.engine["race"].self, "the car his pedals drive").toBe(his);
    expect(table().driverOf(ridden), "who drives the car he rode in").toBe(OTHER);
    expect(rig.cars()[ridden]!.group.position.distanceTo(where), "how far the car he rode in moved (m)").toBe(0);
  }

  const resets = [
    { control: "the HUD's Reset", press: () => rig.engine.playerReset() },
    { control: "R, held", press: () => rig.holdReset() },
    { control: "the touch reset button", press: () => void (rig.engine.touch.tapped |= 1 << PAD_BUTTON.down) },
  ];
  for (const { control, press } of resets) {
    it(`when he has got out of another player's car and uses ${control}, then he is at the wheel of his own car on the road by where he stood, at rest, and the other player's car has not moved`, () => {
      const target = outOfARide();
      const where = rig.cars()[target]!.group.position.clone();
      const stood = rig.torso();
      press();
      rig.engine["pollInput"](FRAME);
      rig.engine["pollInput"](FRAME);
      expectAtHisWheel(target, where);
      expectOnTheRoadBy(0, stood);
    });
  }

  it("when he last drove a car he took, rode beside another player, got out and holds R, then the car he took comes to him with him at its wheel, and his start car and the other player's stay where they are", () => {
    const taken = drivesAnother();
    const target = outOfARide(taken);
    const where = rig.cars()[target]!.group.position.clone();
    const start = rig.cars()[0]!.group.position.clone();
    const stood = rig.torso();
    rig.holdReset();
    expectAtHisWheel(target, where, taken);
    expectOnTheRoadBy(taken, stood);
    expect(rig.cars()[0]!.group.position.distanceTo(start), "how far his start car moved (m)").toBe(0);
  });

  it("when he last drove a car he took, rode beside another player, got out and is arrested and set down, then the car he took comes to him, and his start car and the other player's stay where they are", () => {
    const taken = drivesAnother();
    const target = outOfARide(taken);
    const where = rig.cars()[target]!.group.position.clone();
    const start = rig.cars()[0]!.group.position.clone();
    const stood = rig.torso();
    rig.engine["onFoot"].arrest();
    rig.engine["onFoot"].deliver(stood.x, stood.z, 0);
    expectOnTheRoadBy(taken, stood);
    expect(rig.cars()[0]!.group.position.distanceTo(start), "how far his start car moved (m)").toBe(0);
    expect(rig.cars()[target]!.group.position.distanceTo(where), "how far the car he rode in moved (m)").toBe(0);
    rig.run(0.2);
    expect(rig.phase(), "on foot").toBe("onFoot");
    expect(rig.away(), "the car he may get back into").toBe(taken);
    expect(rig.engine["seat"].carIndex, "the car the seat is on").toBe(taken);
    expect(table().driverOf(target), "who drives the car he rode in").toBe(OTHER);
  });

  // mutation: sed -i 's/^    if (!this.flow.active \&\& !this.outOfTheCar()) return;/    if (!this.flow.active) return;/' src/game/engine/engine-onfoot.ts
  it("when the police pull him out of the car he drives and lead him off, then he is in custody on the street where his cop leads him, nobody is at the wheel, and his car is left where it stood", () => {
    const own = rig.cars()[0]!;
    const where = own.group.position.clone();
    const by = rig.beside(own, 2, 0);
    expect(rig.engine["seat"].mode, "control: he drives").toBe("drive");
    rig.engine["onFoot"].arrest();
    rig.engine["onFoot"].lead(by.x, by.z);
    rig.run(0.3);
    expect(rig.phase(), "he is in custody").toBe("arrested");
    expect(hypot2(rig.torso().x - by.x, rig.torso().z - by.z), "how far he is from where he is led (m)").toBeLessThan(BESIDE_DOOR_M);
    expect(table().driverOf(0), "who is at the wheel").toBe(-1);
    expect(own.group.position.distanceTo(where), "how far his car moved (m)").toBeLessThan(HELD_CREEP_M);
  });

  it("when a scene reset ends his walk after a ride, then he is at the wheel of his own car where it stands, his view on it and not on the car he rode in", () => {
    const target = outOfARide();
    const where = rig.cars()[target]!.group.position.clone();
    const own = rig.cars()[0]!.group.position.clone();
    rig.engine["ragdolls"].stopWalker();
    rig.engine["onFoot"].reset();
    expectAtHisWheel(target, where);
    expect(rig.cars()[0]!.group.position.distanceTo(own), "how far his own car moved (m)").toBe(0);
  });

  it("when he has got out of another player's car and its driver leaves it too, then the car is still not taken for one he left as its driver", () => {
    const target = outOfARide();
    table().leave(OTHER);
    rig.run(FRAME);
    expect(rig.phase(), "control: he is on foot").toBe("onFoot");
    expect(table().driverOf(target), "control: nobody is at its wheel").toBe(-1);
    expect(rig.away(), "the car he left as its driver").toBe(-1);
    expect(rig.engine["awayCar"](), "the car held on its brakes for him").toBe(-1);
  });

  it("when he walks to the passenger door of an empty parked car and presses Enter, then that door (not the driver's) swings, he ends in the driver's seat and drives", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    rig.getOut();
    rig.walkToDoor(car, PASSENGER_DOOR);
    expect(rig.engine["onFoot"].prompt(), "the passenger door offers it too").toBe("E, F or Y: get in");
    rig.press("Enter");
    const [driversDoor, passengersDoor] = widest(car, CLIMB_IN_FRAMES);
    expect(passengersDoor, "the passenger door swung (rad)").toBeGreaterThan(WIDE_RAD);
    expect(driversDoor, "the driver's door stayed shut (rad)").toBeLessThan(SHUT_RAD);
    rig.run(1);
    expect(rig.phase(), "he is in").toBe("inCar");
    expect(Math.abs(car.doorAngle(PASSENGER_DOOR)), "the door shut behind him").toBeLessThan(SHUT_RAD);
    expect(table().carOf(HOST), "the table seats him in it").toBe(target);
    expect(table().seatOf(HOST), "at its wheel").toBe(0);
    expect(rig.engine["seat"].carIndex, "the seat has it").toBe(target);
    expect(rig.engine["seat"].mode, "he drives").toBe("drive");
    const from = car.group.position.clone();
    rig.hold("KeyW", 2);
    expect(hypot2(car.group.position.x - from.x, car.group.position.z - from.z), "he drove it off (m)").toBeGreaterThan(DROVE_OFF_M);
  });

  it("when another player drives a parked car and he gets in at its passenger door, then he sits beside the driver in that car's chase view, and his driving keys do not drive it", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    otherDrives(target);
    rideAlongside(car);
    expect(rig.phase(), "he is in").toBe("inCar");
    expect(table().carOf(HOST), "in that car").toBe(target);
    expect(table().seatOf(HOST), "in the other front seat").toBe(1);
    expect(table().driverOf(target), "beside the driver").toBe(OTHER);
    expect(rig.engine["seat"].carIndex, "the car's chase view").toBe(target);
    expect(rig.engine["seat"].mode, "not its controls").toBe("follow");
    expect(rig.engine["race"].self, "his own car is still the one he drives").not.toBe(target);
    expect(rig.engine["riders"].count, "he is drawn seated").toBeGreaterThan(0);
    const from = car.group.position.clone();
    rig.hold("KeyW", 1.5);
    expect(car.group.position.distanceTo(from), "the car stood still (m)").toBeLessThan(HELD_CREEP_M);
  });

  it("when a passenger presses the control, then he stands on foot beside the door on his seat's side, the seat is free again and the car is not left as his", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    otherDrives(target);
    rideAlongside(car);
    rig.press("Enter");
    rig.run(1);
    expect(rig.phase(), "he is out").toBe("onFoot");
    expect(table().holderOf(target, 1), "the seat is free").toBe(-1);
    expect(table().driverOf(target), "the driver stays").toBe(OTHER);
    const door = doorSpot(car, new THREE.Vector3(), PASSENGER_DOOR);
    expect(hypot2(rig.torso().x - door.x, rig.torso().z - door.z), "beside his door (m)").toBeLessThan(BESIDE_DOOR_M);
    expect(rig.away(), "the car is another's: not his to hold on its brakes").toBe(-1);
  });

  it("when a car stands parked against his driver's door and he presses Enter at the wheel, then he is not refused: the passenger door (not the driver's) swings and he stands on foot beside the passenger door", () => {
    const own = rig.cars()[0]!;
    const at = rig.beside(own, NEIGHBOUR_OUT_M, 0);
    rig.place(parkedCar(), at.x, at.z);
    rig.run(FRAME);
    rig.press("Enter");
    const [driver, passenger] = widest(own, 60);
    expect(rig.phase(), `he is out (he was told: ${rig.engine["onFoot"].flow.refusal})`).toBe("onFoot");
    expect(passenger, "the passenger door's widest (rad)").toBeGreaterThan(WIDE_RAD);
    expect(driver, "the driver's door's widest (rad)").toBeLessThan(SHUT_RAD);
    const door = doorSpot(own, new THREE.Vector3(), PASSENGER_DOOR);
    expect(hypot2(rig.torso().x - door.x, rig.torso().z - door.z), "metres from the passenger door's spot to where he stands").toBeLessThan(BESIDE_DOOR_M);
  });

  it("when the driver of the car he rides in gets out and he presses the throttle, then he slides into the driver's seat and his keys drive it", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    otherDrives(target);
    rideAlongside(car);
    table().leave(OTHER);
    rig.run(0.5);
    expect(table().seatOf(HOST), "no throttle: he stays in the passenger seat").toBe(1);
    const from = car.group.position.clone();
    rig.hold("KeyW", 2);
    expect(table().driverOf(target), "the wheel is his").toBe(HOST);
    expect(rig.engine["seat"].mode, "he drives").toBe("drive");
    expect(rig.engine["race"].self, "it is the car this browser drives").toBe(target);
    expect(hypot2(car.group.position.x - from.x, car.group.position.z - from.z), "he drove it off (m)").toBeGreaterThan(DROVE_OFF_M);
  });

  it("when a reset ends his climb out half way and shuts the door itself, as a respawn does, then the door stays shut: the swing does not open it again from where it last left it", () => {
    const car = rig.cars()[0]!;
    rig.press("Enter");
    rig.run(10 * FRAME);
    expect(Math.abs(car.doorAngle(DRIVER_SIDE)), "control: the door was open at the reset (rad)").toBeGreaterThan(0.3);
    rig.engine["onFoot"].reset();
    car.setDoorOpen(DRIVER_SIDE, 0);
    rig.run(0.5);
    expect(car.doorAngle(DRIVER_SIDE), "the door's angle 0.5 s later (rad)").toBe(0);
  });

  it("when the driver of the car he rides in is thrown out in a crash and he presses the throttle, then he is at the wheel, the car is driven again and his input moves it", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    otherDrives(target);
    rideAlongside(car);
    car.driverOut = "windshield";
    rig.engine["desk"].driverEjected(target);
    const from = car.group.position.clone();
    rig.hold("KeyW", 3);
    expect(table().driverOf(target), "the wheel is his").toBe(HOST);
    expect(car.driverOut, "nobody is out of it now").toBeNull();
    expect(hypot2(car.group.position.x - from.x, car.group.position.z - from.z), "he drove it off (m)").toBeGreaterThan(DROVE_OFF_M);
  });

  it("when he climbs into a car whose own driver was thrown out, then he drives it", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    car.driverOut = "windshield";
    rig.getOut();
    rig.walkToDoor(car, PASSENGER_DOOR);
    rig.press("Enter");
    rig.run(1);
    expect(table().driverOf(target), "he is at its wheel").toBe(HOST);
    expect(rig.engine["onFoot"].prompt(), "and may get out of it").toBe("E, F or Y: get out");
    const from = car.group.position.clone();
    rig.hold("KeyW", 2);
    expect(hypot2(car.group.position.x - from.x, car.group.position.z - from.z), "he drove it off (m)").toBeGreaterThan(DROVE_OFF_M);
  });

  it("when a peer's car stands empty because its player stepped out, then the traffic does not offer it to anyone", () => {
    const target = parkedCar();
    expect(world().canEnter(target), "control: with no peer in it, it is an empty car").toBe(true);
    const seated = rig.engine["netSeats"];
    rig.engine["netSeats"] = new Map([[target, "Zed"]]);
    try {
      expect(world().canEnter(target), "a peer's car").toBe(false);
    } finally {
      rig.engine["netSeats"] = seated;
    }
  });

  it("when a passenger's climb out is cut short by a scene reset, then he stands on foot at his door with his walker started, and the car is not left as his", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    otherDrives(target);
    rideAlongside(car);
    rig.press("Enter");
    rig.run(0.2);
    rig.engine["onFoot"].reset();
    rig.run(0.5);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    const door = doorSpot(car, new THREE.Vector3(), PASSENGER_DOOR);
    expect(hypot2(rig.torso().x - door.x, rig.torso().z - door.z), "at his door (m)").toBeLessThan(BESIDE_DOOR_M);
    expect(table().carOf(HOST), "he sits nowhere").toBe(-1);
    expect(rig.away(), "the car is another's").toBe(-1);
  });

  it("when no walker can be started as a passenger gets out, then he is back at the wheel of the car he last drove", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    otherDrives(target);
    rideAlongside(car);
    const ragdolls = rig.engine["ragdolls"];
    const start = ragdolls.startWalker;
    ragdolls.startWalker = () => -1;
    try {
      rig.press("Enter");
      rig.run(0.5);
    } finally {
      ragdolls.startWalker = start;
    }
    expect(rig.phase(), "the trip is over").toBe("inCar");
    const wheel = rig.engine["seat"].carIndex;
    expect(wheel, "not the car he was riding in").not.toBe(target);
    expect(table().driverOf(wheel), "he is at the wheel of the car the view and the keys are on").toBe(HOST);
    expect(rig.engine["seat"].mode, "he drives").toBe("drive");
  });

  it("when a reset ends a passenger's climb out half way and shuts his door itself, then the door stays shut", () => {
    const target = parkedCar();
    const car = rig.cars()[target]!;
    otherDrives(target);
    rideAlongside(car);
    rig.press("Enter");
    rig.run(10 * FRAME);
    expect(Math.abs(car.doorAngle(PASSENGER_DOOR)), "control: the door was open at the reset (rad)").toBeGreaterThan(0.3);
    rig.engine["onFoot"].reset();
    car.setDoorOpen(PASSENGER_DOOR, 0);
    rig.run(0.5);
    expect(car.doorAngle(PASSENGER_DOOR), "the door's angle 0.5 s later (rad)").toBe(0);
  });
});
