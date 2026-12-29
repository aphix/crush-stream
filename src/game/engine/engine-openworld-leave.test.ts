import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CROWD_TIER_SCALE } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { packSeats, SEATS_NOTICE } from "../net/seats-codec.ts";
import { SeatTable } from "../scenes/seat-table.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { buildParkingSpots } from "../world/openworld/openworld-parking.ts";
import { buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
const HOST_ID = "host";
/** This machine is the guest in car 1; the car he takes in some rows, and the other guest at its wheel in others. */
const GUEST_CAR = 1;
const TAKEN_CAR = 2;
const OTHER = 3;
/** The host's city: a seed that is not this machine's, this many seconds old. */
const HOST_SEED = 0x1234;
const HOST_SECONDS = 20;
/** A moment for the seat to follow the table (s), the climb out of a car, and the speed he drives at (m/s). */
const SETTLE_S = 0.2;
const CLIMB_S = 1.2;
const DRIVING = 8;
/** The guest's car, as the host closes his room: right beside him, or this far down the city (m). */
const BESIDE_M = 5;
const OUT_OF_SIGHT_M = 900;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let rig: OnFootRig;
beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
  rig.run(1);
});
beforeEach(() => {
  rig.engine.pace.reset();
  rig.engine["onFoot"].reset();
  rig.engine["ragdolls"].reset();
});
afterAll(() => rig.dispose());

/** Player `actor` sits in `seat` of car `car`. */
function seat(actor: number, car: number, at: number): void {
  const { table } = rig.engine["desk"];
  table.leave(actor);
  table.sit(actor, car, at);
}

/** This machine is a guest at the wheel of car 1, cars 0 to 2 at the city's start, drawing the host's city: that city's crowd. */
function follow(): CivilianCrowd {
  const { engine } = rig;
  Object.assign(engine["net"], { role: "client", hostId: HOST_ID, car: GUEST_CAR });
  const director = engine["openWorld"];
  director.hear(director["ports"].tier() * CROWD_TIER_SCALE + HOST_SEED, performance.now() / 1000, HOST_SECONDS, new Float64Array(0));
  engine["desk"].table.clear();
  engine["race"].adoptCar(GUEST_CAR);
  engine["adoptedCar"] = null;
  engine["seat"].focus(GUEST_CAR);
  engine["seat"].mode = "drive";
  seat(GUEST_CAR, GUEST_CAR, 0);
  rig.run(SETTLE_S);
  // Car 0 too: the one kept by the row before stands where that row left it, and would block this one's doors.
  for (const car of [0, GUEST_CAR, TAKEN_CAR]) engine["race"].resetLobbyCar(car);
  expect(director["traffic"], "control: a guest runs no traffic").toBeNull();
  return director.city!;
}

/** He asks to get out and the host lets him: he stands on foot by his car. */
function getOut(): void {
  rig.press("Enter");
  rig.engine["net"]["clientReceive"](HOST_ID, packSeats(new SeatTable(), SEATS_NOTICE.granted, rig.engine["net"].lastAct));
  rig.run(CLIMB_S);
  expect(rig.phase(), "control: he is out").toBe("onFoot");
}

/** He leaves, and is alone in the city he was in: the same people, his own traffic, the open world his solo scene. */
function leaveInto(crowd: CivilianCrowd): void {
  const { engine } = rig;
  engine["net"].leave();
  expect(rig.cars().length, "cars in play: his own").toBe(1);
  rig.run(FRAME);
  expect(engine["net"].role, "his part in a room").toBe("off");
  expect(engine["sceneId"], "the scene").toBe("openworld");
  expect(engine["openWorld"].city, "the crowd").toBe(crowd);
  expect(engine["openWorld"]["traffic"], "the city's traffic").not.toBeNull();
}

/** He is at the wheel of car 0, by the seat table and by his pedals. */
function expectAtWheel(): void {
  const { engine } = rig;
  expect(rig.phase(), "he is in a car").toBe("inCar");
  expect(engine["seat"].carIndex, "the car his view is on").toBe(0);
  expect(engine["seat"].mode, "he drives it").toBe("drive");
  expect(engine["desk"].table.driverOf(0), "who has its wheel").toBe(0);
  expect(engine["drivenCar"](), "the car his pedals drive").toBe(0);
}

describe("given the real engine as a guest in a car of an open-world room", () => {
  it("when he leaves at the wheel of a car he took, driving at 8 m/s, then he is at the wheel of that car where it was, still rolling, in the same city", () => {
    const crowd = follow();
    seat(GUEST_CAR, TAKEN_CAR, 0);
    rig.run(SETTLE_S);
    expect(rig.engine["drivenCar"](), "control: he drives the car he took").toBe(TAKEN_CAR);
    const car = rig.cars()[TAKEN_CAR]!;
    car.velocity.copy(car.forward).multiplyScalar(DRIVING);
    const from = car.group.position.clone();
    leaveInto(crowd);
    expect(rig.cars()[0], "his car is the one he drove").toBe(car);
    expect(car.group.userData.carIndex, "its slot").toBe(0);
    expectAtWheel();
    expect(car.group.position.distanceTo(from), "metres from where it was, a frame on").toBeLessThan(1);
    rig.run(0.5);
    expect(car.group.position.distanceTo(from), "metres it has rolled in half a second").toBeGreaterThan(2);
  });

  it("when he leaves as a passenger beside another player, then he has the wheel of the car he sat in", () => {
    const crowd = follow();
    rig.engine["desk"].table.leave(GUEST_CAR);
    seat(OTHER, TAKEN_CAR, 0);
    seat(GUEST_CAR, TAKEN_CAR, 1);
    rig.run(SETTLE_S);
    const car = rig.cars()[TAKEN_CAR]!;
    leaveInto(crowd);
    expect(rig.cars()[0], "his car is the one he sat in").toBe(car);
    expectAtWheel();
  });
});

describe("given the real engine as a guest on foot in an open-world room", () => {
  it("when he leaves, then he stands where he stood, and the car he left is his, where it was, with nobody at its wheel", () => {
    const crowd = follow();
    getOut();
    const car = rig.cars()[GUEST_CAR]!;
    const parked = car.group.position.clone();
    const stood = rig.torso();
    leaveInto(crowd);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    expect(rig.torso().distanceTo(stood), "metres from where he stood").toBeLessThan(0.1);
    expect(rig.away(), "the car he may get back into").toBe(0);
    expect(rig.cars()[0], "it is the one he left").toBe(car);
    expect(hypot2(car.group.position.x - parked.x, car.group.position.z - parked.z), "metres it has moved").toBeLessThan(0.1);
    expect(rig.engine["desk"].table.driverOf(0), "who has its wheel").toBe(-1);
    rig.run(0.5);
    expect(rig.phase(), "half a second on").toBe("onFoot");
  });

  it("when he leaves in custody, aboard a patrol car, then he stands free on foot where that car was", () => {
    const crowd = follow();
    getOut();
    rig.engine["onFoot"].arrest();
    rig.engine["onFoot"].take(TAKEN_CAR);
    const aboard = rig.cars()[TAKEN_CAR]!.group.position.clone();
    leaveInto(crowd);
    expect(rig.phase(), "he is on foot").toBe("onFoot");
    const at = rig.torso();
    expect(hypot2(at.x - aboard.x, at.z - aboard.z), "metres from the patrol car's place").toBeLessThan(1);
  });
});

describe("given the real engine as a guest whose car stands in a parking space the city keeps a car in, far from the start", () => {
  /** His car stands in the space of that kind farthest from where the city starts him. */
  function parkAtKerb(): void {
    const spots = buildParkingSpots(buildRoadNetwork(openWorldGeometry(LAYOUT)));
    const car = rig.cars()[GUEST_CAR]!;
    const { x, z } = car.group.position;
    const away = (spot: number): number => hypot2(spots.x[spot]! - x, spots.z[spot]! - z);
    let best = -1;
    for (let spot = 0; spot < spots.count; spot++) if (spots.stays[spot] === 1 && (best < 0 || away(spot) > away(best))) best = spot;
    car.spawnFacing(spots.x[best]!, spots.z[best]!, spots.yaw[best]!, 0);
    rig.run(SETTLE_S);
  }

  /** The new traffic's first second: his car is where it was, alone there, and other cars stand along the street. */
  function expectAloneInSpace(crowd: CivilianCrowd): void {
    const car = rig.cars()[GUEST_CAR]!;
    const parked = car.group.position.clone();
    leaveInto(crowd);
    rig.run(1);
    const inHis = rig.cars().filter((other, id) => id > 0 && !other.stored && hypot2(other.group.position.x - parked.x, other.group.position.z - parked.z) < 3);
    expect(inHis.length, "cars put in his").toBe(0);
    expect(hypot2(car.group.position.x - parked.x, car.group.position.z - parked.z), "metres his car was pushed").toBeLessThan(0.3);
    expect(rig.engine["openWorld"]["traffic"]!.counts().kerb, "control: kerb cars standing").toBeGreaterThan(0);
  }

  it("when he leaves at its wheel, then no car of his city's traffic is put in the space", () => {
    const crowd = follow();
    parkAtKerb();
    expectAloneInSpace(crowd);
  });

  it("when he leaves on foot beside it, then no car of his city's traffic is put in the space", () => {
    const crowd = follow();
    parkAtKerb();
    getOut();
    expectAloneInSpace(crowd);
  });
});

describe("given the real engine as the host of an open-world room with one guest", () => {
  /** This machine is the host, his guest at the wheel of car 1. */
  function hosting(): CivilianCrowd {
    const { engine } = rig;
    Object.assign(engine["net"], { role: "host", lobbyOn: true });
    engine["net"]["game"].setSeats(new Map([[GUEST_CAR, "Bob"]]));
    engine["resetPeer"](GUEST_CAR);
    rig.run(SETTLE_S);
    expect(engine["desk"].table.driverOf(GUEST_CAR), "control: the guest drives his car").toBe(GUEST_CAR);
    expect(rig.cars()[GUEST_CAR]!.stored, "control: the guest's car is simulated").toBe(false);
    return engine["openWorld"].city!;
  }

  // mutation: sed -i 's/if (!this.openWorld.sight.near(x, z, KERB_BESIDE) \&\& !this.openWorld.sight.seen(x, z, SIGHT_RADIUS)) this.storeTrafficCar(car, id);/this.storeTrafficCar(car, id);/' src/game/engine/engine.ts
  it("when he closes the room with the guest's car beside him, then it does not vanish before his eyes: it stands there, nobody's", () => {
    hosting();
    const { engine } = rig;
    const car = rig.cars()[GUEST_CAR]!;
    const own = rig.cars()[0]!.group.position;
    car.spawnFacing(own.x + BESIDE_M, own.z, 0, 0);
    engine["net"].leave();
    expect([car.stored, car.group.visible], "the guest's car: put away, drawn").toEqual([false, true]);
    expect(engine["desk"].table.driverOf(GUEST_CAR), "who has that wheel").toBe(-1);
  });

  it("when he closes the room and does not see the guest's car, then his city stays with him in it and that car is put away; and a guest who takes that seat later has a car that is simulated", () => {
    const crowd = hosting();
    const { engine } = rig;
    const car = rig.cars()[GUEST_CAR]!;
    car.spawnFacing(rig.cars()[0]!.group.position.x + OUT_OF_SIGHT_M, 0, 0, 0);
    engine["net"].leave();
    expect([car.stored, car.group.visible], "the guest's car: put away, drawn").toEqual([true, false]);
    rig.run(FRAME);
    expect(engine["openWorld"].city, "the crowd").toBe(crowd);
    expect(engine["sceneId"], "the scene").toBe("openworld");
    expect(engine["desk"].table.driverOf(GUEST_CAR), "who has that wheel").toBe(-1);
    expect(hosting(), "the city of the room he opens next").toBe(crowd);
    engine["net"].leave();
  });
});

describe("given a player alone in the city he kept from a room", () => {
  it("when he picks the fleet, then the city is gone with the open world", () => {
    leaveInto(follow());
    rig.engine["setScene"]("fleet");
    rig.run(FRAME);
    expect(rig.engine.showOpenWorld, "the open world is up").toBe(false);
    expect(rig.engine["openWorld"].city, "the crowd").toBeNull();
  });
});
