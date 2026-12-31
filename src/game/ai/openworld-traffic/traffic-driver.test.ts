import { describe, expect, it } from "vitest";
import { classStats } from "../../vehicle/vehicle-classes.ts";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { buildParkingSpots, laneOfSpot } from "../../world/openworld/openworld-parking.ts";
import { buildRoadNetwork, HEADING, HEADING_COUNT, HEADING_DX, HEADING_DZ, junctionIndex, laneLength, rightX, rightZ } from "../../world/openworld/openworld-roads.ts";
import { blankAiCar, type AiCar } from "../derby-ai.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { PASS_TAIL } from "../wreck-pass.ts";
import { CRUISE_SPEED, GIVE_UP, LOOK_MINIMUM, NOSE_OVERHANG, PARK_SWING, PASS_GREEN_STOOD, PASS_WAIT, PERSON_GAP, PERSON_REACH, THROUGH_GREEN_SECONDS } from "./traffic-constants.ts";
import { TrafficDriver } from "./traffic-driver.ts";
import { LIGHT, lightState, SIGNAL_PHASE } from "./traffic-lights.ts";
import type { PeopleField } from "./traffic-sight.ts";
import { cornerGap, CYCLE_SECONDS, KinematicCar, peopleAt, STEP_SECONDS } from "./traffic-world.test-util.ts";
import { pointAtArc, RoutePlanner, TripRoute } from "./trip-route.ts";

const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
const spots = buildParkingSpots(network);
const planner = new RoutePlanner(network, spots);
const driver = new TrafficDriver(network);
const sedan = classStats("sedan");
const CAR_ID = 1;
const ROW_CARS = 16;

/** The junction the trip crosses, and a trip east along row 1 from the block west of it to the block east of it: pull out, one straight through the junction's signals, pull in. */
const junction = junctionIndex(network, 1, 1);
const fromSpot = spots.laneStart[junctionIndex(network, 0, 1) * HEADING_COUNT + HEADING.east]! + 1;
const toSpot = spots.laneStart[junction * HEADING_COUNT + HEADING.east]! + 3;
const barX = network.junctionX[junction]! - network.stopBar;

/** First instant of the cycle at which the east-west through lamp shows `state`. */
function timeShowing(state: number): number {
  for (let seconds = 0; seconds < CYCLE_SECONDS; seconds += 0.5) if (lightState(junction, SIGNAL_PHASE.eastWestThrough, seconds) === state) return seconds;
  throw new Error(`no ${state} in the cycle`);
}

/** A car on the trip's first space, driven by the driver for `seconds` with the signals' clock held at `clock`. */
function drive(route: TripRoute, car: KinematicCar, seconds: number, clock: number): void {
  const snap = blankAiCar(CAR_ID);
  for (let step = 0; step < seconds / STEP_SECONDS; step++) {
    car.snapshot(CAR_ID, snap);
    car.run(driver.think(snap, route, sedan, [snap], clock, STEP_SECONDS, false), STEP_SECONDS);
  }
}

function newTrip(): { route: TripRoute; car: KinematicCar } {
  const route = new TripRoute();
  expect(planner.plan(route, fromSpot, toSpot), "the planner finds a way between the spaces").toBe(true);
  expect(route.signalCount, "the way crosses the junction's signal").toBe(1);
  const car = new KinematicCar();
  car.stand(spots.x[fromSpot]!, spots.z[fromSpot]!, spots.yaw[fromSpot]!);
  driver.people = null;
  // The rows share the driver and each sets its own clock: nothing an earlier one left may count as going on.
  for (let id = 0; id < ROW_CARS; id++) driver.forget(id);
  driver.back.temper[CAR_ID] = 0;
  return { route, car };
}

describe("given a car that stands in a crossing at the city's edge, where no street goes on to the west", () => {
  const edge = junctionIndex(network, 0, 1);
  const edgeX = network.junctionX[edge]!;
  const edgeZ = network.junctionZ[edge]!;
  const facing = [
    { it: "when it faces the street with the crossing's middle still before it, then it gets a way along that street", x: edgeX - 4, z: edgeZ + network.laneOffset, yaw: Math.PI / 2 },
    { it: "when it faces out of the city, as one that has just turned there, then it gets a way that turns off in the crossing", x: edgeX + 4, z: edgeZ - network.laneOffset, yaw: -Math.PI / 2 },
  ] as const;

  for (const testCase of facing) {
    it(testCase.it, () => {
      expect(network.neighbour[edge * HEADING_COUNT + HEADING.west], "control: no street to the west").toBeLessThan(0);
      const route = new TripRoute();
      expect(planner.planFrom(route, testCase.x, testCase.z, testCase.yaw, toSpot), "it gets a way").toBe(true);
      expect(route.length, "metres of it").toBeGreaterThan(40);
      let west = Infinity;
      for (let point = 0; point < route.count; point++) west = Math.min(west, route.x[point]! - edgeX);
      expect(west, "metres it goes past the crossing's middle to the west").toBeGreaterThan(-network.boxHalf);
    });
  }
});

describe("given a car on a trip that crosses a signalled junction", () => {
  it("when the light stays red, then the car stops with its nose short of the stop bar and waits there", () => {
    const { route, car } = newTrip();
    drive(route, car, 45, timeShowing(LIGHT.red));
    expect(car.speed, "speed at the bar").toBeLessThan(0.3);
    expect(car.group.position.x + NOSE_OVERHANG, "the car's nose against the bar").toBeLessThanOrEqual(barX + 0.2);
    expect(barX - car.group.position.x, "it came up to the bar, not stopped far back").toBeLessThan(NOSE_OVERHANG + 6);
  });

  it("when the light turns green after the car waited at it, then the car goes through the junction", () => {
    const { route, car } = newTrip();
    drive(route, car, 45, timeShowing(LIGHT.red));
    drive(route, car, 30, timeShowing(LIGHT.green));
    expect(car.group.position.x, "the car's x past the junction's box").toBeGreaterThan(network.junctionX[junction]! + network.boxHalf);
  });

  it("when the car is urgent and the light stays red, then the signal does not hold it (it goes through)", () => {
    const { route, car } = newTrip();
    const snap = blankAiCar(CAR_ID);
    const clock = timeShowing(LIGHT.red);
    for (let step = 0; step < 45 / STEP_SECONDS; step++) {
      car.snapshot(CAR_ID, snap);
      car.run(driver.think(snap, route, sedan, [snap], clock, STEP_SECONDS, true), STEP_SECONDS);
    }
    expect(car.group.position.x, "the urgent car's x, past the bar").toBeGreaterThan(barX + 2);
  });

  it("when the light is green all along, then the car passes the bar without stopping for it", () => {
    const { route, car } = newTrip();
    let slowest = Infinity;
    const snap = blankAiCar(CAR_ID);
    const clock = timeShowing(LIGHT.green);
    for (let step = 0; step < 40 / STEP_SECONDS; step++) {
      car.snapshot(CAR_ID, snap);
      car.run(driver.think(snap, route, sedan, [snap], clock, STEP_SECONDS, false), STEP_SECONDS);
      if (Math.abs(car.group.position.x - barX) < 8 && car.speed > 0) slowest = Math.min(slowest, car.speed);
    }
    expect(slowest, "slowest speed within 8 m of the bar").toBeGreaterThan(5);
  });
});

describe("given a car chased by a patrol car behind it", () => {
  const LONG_TRIP_METRES = 200;

  /** A straight route south (+z) from the origin, `LONG_TRIP_METRES` long, every point's cap the cruise speed. */
  function straightRoute(): TripRoute {
    const route = new TripRoute();
    for (const z of [0, LONG_TRIP_METRES / 2, LONG_TRIP_METRES]) {
      route.x[route.count] = 0;
      route.z[route.count] = z;
      route.cap[route.count] = CRUISE_SPEED;
      route.arc[route.count] = z;
      route.count++;
    }
    return route;
  }

  function chaserAt(x: number, z: number) {
    const chaser = blankAiCar(9);
    chaser.x = x;
    chaser.z = z;
    return chaser;
  }

  it("when the light stays red, then the car runs it: it does not stop at the bar", () => {
    const { route, car } = newTrip();
    const snap = blankAiCar(CAR_ID);
    const clock = timeShowing(LIGHT.red);
    for (let step = 0; step < 45 / STEP_SECONDS; step++) {
      car.snapshot(CAR_ID, snap);
      car.run(driver.think(snap, route, sedan, [snap], clock, STEP_SECONDS, false, chaserAt(car.group.position.x - 40, car.group.position.z)), STEP_SECONDS);
    }
    expect(car.group.position.x, "the chased car's x, past the bar").toBeGreaterThan(barX + 2);
  });

  it("when the road is clear and long, then it drives faster than traffic ever does", () => {
    const route = straightRoute();
    const car = new KinematicCar();
    car.stand(0, 0, 0);
    driver.forget(CAR_ID);
    const snap = blankAiCar(CAR_ID);
    let fastest = 0;
    for (let step = 0; step < 25 / STEP_SECONDS; step++) {
      car.snapshot(CAR_ID, snap);
      car.run(driver.think(snap, route, sedan, [snap], 0, STEP_SECONDS, false, chaserAt(0, car.group.position.z - 30)), STEP_SECONDS);
      fastest = Math.max(fastest, car.speed);
    }
    expect(fastest, "the top speed it reached").toBeGreaterThan(CRUISE_SPEED + 3);
  });

  it("when the chaser is close behind in its lane, then it swings its line off the chaser's; with the chaser far behind it holds its line", () => {
    const route = straightRoute();
    const steerWith = (chaser: ReturnType<typeof chaserAt>): number => {
      const car = new KinematicCar();
      car.stand(0, 0, 0);
      driver.forget(CAR_ID);
      const snap = car.snapshot(CAR_ID);
      return driver.think(snap, route, sedan, [snap], 0, STEP_SECONDS, false, chaser).steer;
    };
    expect(Math.abs(steerWith(chaserAt(0, -300))), "a chaser far behind: straight on").toBeLessThan(0.02);
    expect(steerWith(chaserAt(0, -10)), "a chaser dead behind: the nose swings off its line").toBeGreaterThan(0.1);
  });
});

describe("given a car on its trip held up by a car that stands in its lane and waits for nothing", () => {
  const LANE_Z = network.junctionZ[junction]! + network.laneOffset;
  const MID_STREET_X = barX - 60;
  const AT_BAR_X = barX - NOSE_OVERHANG;
  const OUT_OF_LANE_M = 1;
  /** The test car, slow off a stand, takes up to this long (s) from its start to `OUT_OF_LANE_M`. */
  const PULL_OUT_S = 4.5;
  const PATIENCE_S = 30;

  function standing(id: number, x: number, z: number, yaw = Math.PI / 2): AiCar {
    return Object.assign(blankAiCar(id), { x, z, yaw });
  }

  /** The car driven for `seconds` among `others` (each moved on by its own speed), the signals' clock held at `clock`: how far out of its lane it got (m), when it first left it (s; Infinity: never) and how near it came to any of them, body to body (m). */
  function driveAmong(route: TripRoute, car: KinematicCar, others: AiCar[], seconds: number, clock: number, urgent = false): { out: number; leftAt: number; clear: number } {
    const snap = blankAiCar(CAR_ID);
    const cars = [snap, ...others];
    const seen = { out: 0, leftAt: Infinity, clear: Infinity };
    for (let step = 0; step < seconds / STEP_SECONDS; step++) {
      for (const other of others) {
        other.x += other.vx * STEP_SECONDS;
        other.z += other.vz * STEP_SECONDS;
      }
      car.snapshot(CAR_ID, snap);
      car.run(driver.think(snap, route, sedan, cars, clock, STEP_SECONDS, urgent), STEP_SECONDS);
      const out = LANE_Z - car.group.position.z;
      seen.out = Math.max(seen.out, out);
      if (out > OUT_OF_LANE_M) seen.leftAt = Math.min(seen.leftAt, step * STEP_SECONDS);
      for (const other of others) seen.clear = Math.min(seen.clear, cornerGap(snap, other), cornerGap(other, snap));
    }
    return seen;
  }

  /** The trip, its car already stopped behind the car standing at `standX`. */
  function heldUp(standX: number): { route: TripRoute; car: KinematicCar; stander: AiCar } {
    const { route, car } = newTrip();
    car.stand(standX - 7.5, LANE_Z, Math.PI / 2);
    return { route, car, stander: standing(CAR_ID + 1, standX, LANE_Z) };
  }

  /** The car driven among `others` on a green until it is within half a metre of its own lane's line, for a minute at most: how near it came to any of them, body to body (m). */
  function driveUntilInLane(route: TripRoute, car: KinematicCar, others: AiCar[]): number {
    let clear = Infinity;
    for (let waited = 0; waited < 60 && Math.abs(car.group.position.z - LANE_Z) > 0.5; waited += STEP_SECONDS) clear = Math.min(clear, driveAmong(route, car, others, STEP_SECONDS, timeShowing(LIGHT.green)).clear);
    return clear;
  }

  /** A second of the cycle `into` s after the trip's own light, or the light of `phase`, turned green. */
  function intoGreen(into: number, phase: number = SIGNAL_PHASE.eastWestThrough): number {
    const green = (at: number): boolean => lightState(junction, phase, at) === LIGHT.green;
    for (let at = 0; at < CYCLE_SECONDS; at += 0.5) if (!green(at) && green(at + 0.5)) return at + 0.5 + into;
    throw new Error("the light never turns green");
  }

  it("when nothing comes the other way, then it waits a few seconds, goes round through the oncoming lane without touching it and drives on in its own lane", () => {
    const { route, car, stander } = heldUp(MID_STREET_X);
    const seen = driveAmong(route, car, [stander], PASS_WAIT.most + PULL_OUT_S, timeShowing(LIGHT.green));
    expect(seen.leftAt, "seconds it waited").toBeGreaterThan(PASS_WAIT.least);
    expect(seen.leftAt, "seconds until it went").toBeLessThan(PASS_WAIT.most + PULL_OUT_S);
    let clear = seen.clear;
    for (let waited = 0; waited < PATIENCE_S && car.group.position.x < MID_STREET_X + 25; waited += STEP_SECONDS) clear = Math.min(clear, driveAmong(route, car, [stander], STEP_SECONDS, timeShowing(LIGHT.green)).clear);
    expect(clear, "metres between the two cars at their nearest").toBeGreaterThan(0.2);
    expect(car.group.position.x, "past the standing car").toBeGreaterThan(MID_STREET_X + 20);
    expect(Math.abs(car.group.position.z - LANE_Z), "metres off its own lane's line afterwards").toBeLessThan(0.5);
  });

  it("when it is on an urgent call, then it goes round sooner than any other car would", () => {
    const { route, car, stander } = heldUp(MID_STREET_X);
    expect(driveAmong(route, car, [stander], PATIENCE_S, timeShowing(LIGHT.green), true).leftAt, "seconds until it went").toBeLessThan(PASS_WAIT.urgent + PULL_OUT_S);
    driver.forget(CAR_ID);
    car.stand(MID_STREET_X - 7.5, LANE_Z, Math.PI / 2);
    expect(driveAmong(route, car, [stander], PATIENCE_S, timeShowing(LIGHT.green)).leftAt, "control: any other car").toBeGreaterThan(PASS_WAIT.urgent + PULL_OUT_S);
  });

  it("when a car comes the other way, then it stays in its lane until that one is past, and goes round then", () => {
    const { route, car, stander } = heldUp(MID_STREET_X);
    const oncoming = standing(CAR_ID + 2, MID_STREET_X + 85, LANE_Z - 2 * network.laneOffset, -Math.PI / 2);
    oncoming.vx = -8;
    const before = driveAmong(route, car, [stander, oncoming], 10.5, timeShowing(LIGHT.green));
    expect(oncoming.x, "control: the oncoming car is only now level with it").toBeGreaterThan(car.group.position.x);
    expect(before.out, "metres it had pulled out").toBeLessThan(OUT_OF_LANE_M);
    driveAmong(route, car, [stander, oncoming], PATIENCE_S, timeShowing(LIGHT.green));
    expect(car.group.position.x, "past the standing car once the road is clear").toBeGreaterThan(MID_STREET_X + 10);
  });

  it("when someone stands on the other side, then it stays in its lane; when she steps out after it has pulled out, then it stops short of her and goes on once she has gone", () => {
    const { route, car, stander } = heldUp(MID_STREET_X);
    const person = peopleAt(Float32Array.of(MID_STREET_X + 8), Float32Array.of(LANE_Z - 2 * network.laneOffset));
    driver.people = person;
    expect(driveAmong(route, car, [stander], PATIENCE_S, timeShowing(LIGHT.green)).out, "metres it pulled out while she stood there").toBeLessThan(OUT_OF_LANE_M);
    person.shown[0] = 0;
    for (let waited = 0; waited < PATIENCE_S && car.group.position.x < MID_STREET_X - 3; waited += STEP_SECONDS) driveAmong(route, car, [stander], STEP_SECONDS, timeShowing(LIGHT.green));
    expect(LANE_Z - car.group.position.z, "control: it is out of its lane when she steps out").toBeGreaterThan(OUT_OF_LANE_M);
    person.shown[0] = 1;
    driveAmong(route, car, [stander], PATIENCE_S, timeShowing(LIGHT.green));
    expect(car.speed, "it waits for her").toBeLessThan(0.3);
    expect(hypot2(person.x[0]! - car.group.position.x, person.z[0]! - car.group.position.z), "its middle this far from her").toBeGreaterThan(PERSON_GAP - 1);
    person.shown[0] = 0;
    driveAmong(route, car, [stander], PATIENCE_S, timeShowing(LIGHT.green));
    expect(car.group.position.x, "past the standing car once she has gone").toBeGreaterThan(MID_STREET_X + 10);
  });

  const behindAQueue = [
    { it: "when the car ahead is one of traffic's waiting at a red, then it waits behind it as long as the red lasts", leaderTurnsLeft: false, ownLight: "red" },
    { it: "when the car ahead is one of traffic's waiting at the red for a left turn, then it waits behind it though its own light, straight on, is green", leaderTurnsLeft: true, ownLight: "green" },
  ] as const;

  for (const testCase of behindAQueue) {
    it(testCase.it, () => {
      const { route, car } = heldUp(AT_BAR_X);
      const LEADER_ID = CAR_ID + 1;
      const leaderRoute = new TripRoute();
      planner.plan(leaderRoute, fromSpot, testCase.leaderTurnsLeft ? spots.laneStart[junction * HEADING_COUNT + HEADING.north]! + 3 : toSpot);
      const leader = new KinematicCar();
      leader.stand(AT_BAR_X - 1, LANE_Z, Math.PI / 2);
      const leaderSnap = blankAiCar(LEADER_ID);
      const clock = testCase.ownLight === "red" ? timeShowing(LIGHT.red) : intoGreen(PASS_GREEN_STOOD + 1);
      let out = 0;
      for (let step = 0; step < PATIENCE_S / STEP_SECONDS; step++) {
        leader.snapshot(LEADER_ID, leaderSnap);
        leader.run(driver.think(leaderSnap, leaderRoute, sedan, [leaderSnap], clock, STEP_SECONDS, false), STEP_SECONDS);
        out = Math.max(out, driveAmong(route, car, [leaderSnap], STEP_SECONDS, clock).out);
      }
      expect(leader.speed, "control: the leader waits at the bar").toBeLessThan(0.3);
      expect(out, "metres it pulled out").toBeLessThan(OUT_OF_LANE_M);
      expect(car.group.position.x, "it is still behind the leader").toBeLessThan(leader.group.position.x - NOSE_OVERHANG);
    });
  }

  const atTheBar = [
    { it: "when that car stands at the stop bar and the light is green and the box empty, then it goes round it over the junction", clock: "green", inBox: false, goes: true },
    { it: "when that car stands at the stop bar and the light is red, then it stays", clock: "red", inBox: false, goes: false },
    { it: "when that car stands at the stop bar and the light is yellow, then it stays", clock: "yellow", inBox: false, goes: false },
    { it: "when that car stands at the stop bar and the light has only just turned green, then it stays: a driver may be slow off the line", clock: "new green", inBox: false, goes: false },
    { it: "when that car stands at the stop bar and too little of the green is left for the way round, then it stays", clock: "old green", inBox: false, goes: false },
    { it: "when that car stands at the stop bar and a car is in the box, then it stays though the light is green", clock: "green", inBox: true, goes: false },
  ] as const;

  for (const testCase of atTheBar) {
    it(testCase.it, () => {
      const clocks = { green: intoGreen(PASS_GREEN_STOOD + 1), "new green": intoGreen(PASS_GREEN_STOOD - 1), "old green": intoGreen(THROUGH_GREEN_SECONDS - 2), red: timeShowing(LIGHT.red), yellow: timeShowing(LIGHT.yellow) };
      const { route, car, stander } = heldUp(AT_BAR_X);
      const others = [stander];
      if (testCase.inBox) others.push(standing(CAR_ID + 2, network.junctionX[junction]! + 2, network.junctionZ[junction]! - 4, 0));
      const seen = driveAmong(route, car, others, PATIENCE_S, clocks[testCase.clock]);
      expect(seen.out > OUT_OF_LANE_M, `it pulled out (${seen.out.toFixed(2)} m)`).toBe(testCase.goes);
      expect(car.group.position.x > network.junctionX[junction]!, `it is over the junction (x ${car.group.position.x.toFixed(1)})`).toBe(testCase.goes);
    });
  }

  it("when it is to turn left and the way round would end at the bar, longer than that light's green ever lasts, then it goes straight on instead of waiting (it waited for good, and held up a street)", () => {
    const { car, stander } = heldUp(barX - PASS_TAIL - PARK_SWING + 1);
    const route = new TripRoute();
    expect(planner.plan(route, fromSpot, spots.laneStart[junction * HEADING_COUNT + HEADING.north]! + 3), "the planner finds a way north").toBe(true);
    expect(route.signalPhase[0], "control: the left turn's light").toBe(SIGNAL_PHASE.eastWestLeft);
    driver.forget(CAR_ID);
    driveAmong(route, car, [stander], PASS_WAIT.most + 1, intoGreen(PASS_GREEN_STOOD + 1, SIGNAL_PHASE.eastWestLeft));
    expect(driver.pass.heldByTurn(CAR_ID), "its trip is planned anew, straight on").toBe(true);
    expect(driver.pass.isShut(CAR_ID), "it gives the street up, though a way leads straight on").toBe(false);
  });

  /** A trip west along the same street, in the oncoming lane, and that lane's line. */
  const ONCOMING_Z = network.junctionZ[junction]! - network.laneOffset;
  function westTrip(): TripRoute {
    const route = new TripRoute();
    const lane = junction * HEADING_COUNT + HEADING.west;
    expect(planner.plan(route, spots.laneStart[lane]!, spots.laneStart[lane + 1]! - 1), "the planner finds a way west").toBe(true);
    return route;
  }

  it.each([1, 2])("when a car stands in each lane, 40 m apart, and %i of traffic's wait behind each, then neither side waits for the other: all get past, none touching another", (aSide) => {
    const { stander } = heldUp(MID_STREET_X);
    const waiting = Array.from({ length: 2 * aSide }, (_, at) => {
      const east = at < aSide;
      const back = 7.5 * (1 + (at % aSide));
      const id = CAR_ID + 4 + at;
      const { route, car } = newTrip();
      driver.forget(id);
      car.stand(MID_STREET_X + (east ? -back : 40 + back), east ? LANE_Z : ONCOMING_Z, east ? Math.PI / 2 : -Math.PI / 2);
      return { east, car, route: east ? route : westTrip(), snap: blankAiCar(id) };
    });
    const snaps = [stander, standing(CAR_ID + 3, MID_STREET_X + 40, ONCOMING_Z, -Math.PI / 2), ...waiting.map(({ snap }) => snap)];
    let clear = Infinity;
    for (let driven = 0; driven < 2 * aSide * PATIENCE_S; driven += STEP_SECONDS) {
      for (const { car, snap } of waiting) car.snapshot(snap.id, snap);
      for (const { car, route, snap } of waiting) car.run(driver.think(snap, route, sedan, snaps, timeShowing(LIGHT.green), STEP_SECONDS, false), STEP_SECONDS);
      for (const { snap } of waiting) for (const other of snaps) if (other !== snap) clear = Math.min(clear, cornerGap(snap, other));
    }
    for (const { east, car, snap } of waiting) {
      if (east) expect(car.group.position.x, `car ${snap.id}, going east, is past the one that held it`).toBeGreaterThan(MID_STREET_X + 10);
      else expect(car.group.position.x, `car ${snap.id}, going west, is past the one that held it`).toBeLessThan(MID_STREET_X + 30);
    }
    expect(clear, "metres between any two at their nearest").toBeGreaterThan(0.2);
  });

  /** What shuts the way round: it is put back at (x, z) before every step, going `speed` m/s across, and `onTrip` one of traffic's, which waits for something. */
  const shut = [
    { it: "when a car crosses the far side of the junction before it at its green, then what holds it will go", standX: AT_BAR_X, x: network.junctionX[junction]!, z: ONCOMING_Z, speed: 5, onTrip: false, willGo: true },
    { it: "when a car nobody drives stands in the junction's box, then nothing will change by waiting", standX: AT_BAR_X, x: network.junctionX[junction]!, z: network.junctionZ[junction]!, speed: 0, onTrip: false, willGo: false },
    { it: "when one of traffic's stands in the oncoming lane beside that car, as in a queue at a red, then what holds it will go", standX: MID_STREET_X, x: MID_STREET_X, z: ONCOMING_Z, speed: 0, onTrip: true, willGo: true },
    { it: "when a car nobody drives stands in the oncoming lane beside that car, then nothing will change by waiting", standX: MID_STREET_X, x: MID_STREET_X, z: ONCOMING_Z, speed: 0, onTrip: false, willGo: false },
  ] as const;

  for (const testCase of shut) {
    it(testCase.it, () => {
      const { route, car, stander } = heldUp(testCase.standX);
      const OTHER_ID = CAR_ID + 2;
      driver.forget(OTHER_ID);
      const other = standing(OTHER_ID, testCase.x, testCase.z, -Math.PI / 2);
      const westRoute = westTrip();
      const clock = intoGreen(PASS_GREEN_STOOD + 1);
      let willGo = 0;
      let asked = 0;
      for (let driven = 0; driven < PATIENCE_S; driven += STEP_SECONDS) {
        Object.assign(other, { x: testCase.x, z: testCase.z, vz: testCase.speed });
        if (testCase.onTrip) driver.think(other, westRoute, sedan, [other], clock, STEP_SECONDS, false);
        driveAmong(route, car, [stander, other], STEP_SECONDS, clock);
        if (driven < PASS_WAIT.most) continue;
        asked++;
        willGo += driver.pass.isShut(CAR_ID) ? 0 : 1;
      }
      expect(car.group.position.x, "control: it is still behind that car").toBeLessThan(testCase.standX - NOSE_OVERHANG);
      expect(willGo / asked, "the share of the time its driver counts on getting by").toBe(testCase.willGo ? 1 : 0);
    });
  }

  it("when it stands nose to nose with an oncoming car after the person who stopped them both has gone, then one of the two backs out of the other's way and both have got past within two game hours", () => {
    const ONCOMING_ID = CAR_ID + 2;
    const { route, car, stander } = heldUp(MID_STREET_X);
    const westRoute = westTrip();
    driver.forget(ONCOMING_ID);
    const person = peopleAt(new Float32Array(1), new Float32Array(1), 0);
    driver.people = person;
    for (let waited = 0; waited < PATIENCE_S && LANE_Z - car.group.position.z < 2.5; waited += STEP_SECONDS) driveAmong(route, car, [stander], STEP_SECONDS, timeShowing(LIGHT.green));
    expect(driver.pass.passes(CAR_ID), "control: it is out in the oncoming lane, on its way round").toBe(true);
    const west = new KinematicCar();
    west.stand(car.group.position.x + 13, ONCOMING_Z, -Math.PI / 2);
    person.x[0] = car.group.position.x + 6.5;
    person.z[0] = ONCOMING_Z;
    person.shown[0] = 1;
    const snaps = [blankAiCar(CAR_ID), blankAiCar(ONCOMING_ID), stander] as const;
    let now = timeShowing(LIGHT.green);
    let clear = Infinity;
    const wait = (seconds: number): void => {
      for (let waited = 0; waited < seconds; waited += STEP_SECONDS) {
        now += STEP_SECONDS;
        car.snapshot(CAR_ID, snaps[0]);
        west.snapshot(ONCOMING_ID, snaps[1]);
        car.run(driver.think(snaps[0], route, sedan, snaps, now, STEP_SECONDS, false), STEP_SECONDS);
        west.run(driver.think(snaps[1], westRoute, sedan, snaps, now, STEP_SECONDS, false), STEP_SECONDS);
        for (const other of snaps) for (const mine of [snaps[0], snaps[1]]) if (other !== mine) clear = Math.min(clear, cornerGap(mine, other), cornerGap(other, mine));
      }
    };
    wait(6);
    expect([car.speed < 0.3, west.speed < 0.3], "control: both wait for the person").toEqual([true, true]);
    expect(west.group.position.x, "control: nose to nose").toBeGreaterThan(car.group.position.x + 5);
    person.shown[0] = 0;
    wait(120);
    expect(west.group.position.x, "the one going west is west of the other").toBeLessThan(car.group.position.x - 5);
    expect(clear, "metres between any two at their nearest").toBeGreaterThan(0.2);
  });

  it("when a hothead stands before cars nobody drives in both lanes and a careful driver behind them, then the hothead turns where he is as soon as he has had enough: he does not take the other for one who comes through", () => {
    const ONCOMING_ID = CAR_ID + 2;
    const { route, car, stander } = heldUp(MID_STREET_X);
    const westRoute = westTrip();
    const west = new KinematicCar();
    west.stand(MID_STREET_X + 7.5, ONCOMING_Z, -Math.PI / 2);
    driver.back.temper[CAR_ID] = 1;
    driver.back.temper[ONCOMING_ID] = 0;
    const snaps = [blankAiCar(CAR_ID), blankAiCar(ONCOMING_ID), stander, standing(CAR_ID + 3, MID_STREET_X, ONCOMING_Z, -Math.PI / 2)] as const;
    const startX = car.group.position.x;
    let waited = 0;
    let backed = 0;
    for (; waited < 120 && Math.sin(car.yaw) > -0.7; waited += STEP_SECONDS) {
      car.snapshot(CAR_ID, snaps[0]);
      west.snapshot(ONCOMING_ID, snaps[1]);
      car.run(driver.think(snaps[0], route, sedan, snaps, waited, STEP_SECONDS, false), STEP_SECONDS);
      west.run(driver.think(snaps[1], westRoute, sedan, snaps, waited, STEP_SECONDS, false), STEP_SECONDS);
      backed = Math.max(backed, startX - car.group.position.x);
    }
    expect(west.speed, "control: the careful one stands there still").toBeLessThan(0.3);
    expect(waited, "seconds until he had turned").toBeLessThan(GIVE_UP.hothead + 8);
    expect(backed, "metres he backed first").toBeLessThan(5);
  });

  it("when a careful driver stands behind one of traffic's that is stuck and creeps on 4 m in 100 s, the other lane shut beside it, then he turns back within two game hours all the same: he has not moved on", () => {
    const { route, car, stander } = heldUp(MID_STREET_X);
    const beside = standing(CAR_ID + 3, MID_STREET_X, ONCOMING_Z, -Math.PI / 2);
    stander.vx = 0.04;
    let waited = 0;
    for (; waited < 160 && Math.sin(car.yaw) > -0.7; waited += STEP_SECONDS) {
      beside.x = stander.x;
      // It is on its trip: whoever stands behind it counts on its going on.
      driver.think(stander, route, sedan, [stander], waited, STEP_SECONDS, false);
      driveAmong(route, car, [stander, beside], STEP_SECONDS, waited);
    }
    expect(waited, "seconds until he had turned").toBeLessThan(120);
    expect(waited, "control: he counted on its going on first").toBeGreaterThan(GIVE_UP.careful + 20);
  });

  it("when it stands side by side with an oncoming car, each behind a car nobody drives and in the other's way round, then one of the two backs off and turns round", () => {
    const ONCOMING_ID = CAR_ID + 2;
    const { route, car, stander } = heldUp(MID_STREET_X);
    const westRoute = westTrip();
    driver.forget(ONCOMING_ID);
    const west = new KinematicCar();
    west.stand(MID_STREET_X - 7.5, ONCOMING_Z, -Math.PI / 2);
    const snaps = [blankAiCar(CAR_ID), blankAiCar(ONCOMING_ID), stander, standing(CAR_ID + 3, MID_STREET_X - 15, ONCOMING_Z, -Math.PI / 2)] as const;
    const turned = (): boolean => Math.sin(car.yaw) < -0.7 || Math.sin(west.yaw) > 0.7;
    let clear = Infinity;
    let waited = 0;
    for (; waited < 120 && !turned(); waited += STEP_SECONDS) {
      const now = timeShowing(LIGHT.green) + waited;
      car.snapshot(CAR_ID, snaps[0]);
      west.snapshot(ONCOMING_ID, snaps[1]);
      car.run(driver.think(snaps[0], route, sedan, snaps, now, STEP_SECONDS, false), STEP_SECONDS);
      west.run(driver.think(snaps[1], westRoute, sedan, snaps, now, STEP_SECONDS, false), STEP_SECONDS);
      for (const other of snaps) for (const mine of [snaps[0], snaps[1]]) if (other !== mine) clear = Math.min(clear, cornerGap(mine, other), cornerGap(other, mine));
    }
    expect(turned(), "one of the two has turned round").toBe(true);
    expect(waited, "seconds it stood there first").toBeGreaterThan(GIVE_UP.hothead);
    expect(clear, "metres between any two at their nearest").toBeGreaterThan(0.2);
  });

  it("when the car is parked beside the lane, turned so that its nose is in it, then it is not run into: the car goes round its nose", () => {
    const { route, car } = newTrip();
    const crooked = standing(CAR_ID + 1, MID_STREET_X, network.junctionZ[junction]! + network.parkingOffset, 0.3);
    const seen = driveAmong(route, car, [crooked], 40, timeShowing(LIGHT.green));
    expect(car.group.position.x, "it got past").toBeGreaterThan(MID_STREET_X + 10);
    expect(seen.clear, "metres between the two cars at their nearest").toBeGreaterThan(0.2);
  });

  it("when that car drives off with its nose beside the passing car's tail just as that one would turn in, then the passing car stops where it is, lets it go ahead and turns in behind it", () => {
    const NOSE_BY_TAIL_M = 3;
    const TURN_IN_M = 7;
    const { route, car, stander } = heldUp(MID_STREET_X);
    for (let waited = 0; waited < PATIENCE_S && car.group.position.x < MID_STREET_X + NOSE_BY_TAIL_M; waited += STEP_SECONDS) driveAmong(route, car, [stander], STEP_SECONDS, timeShowing(LIGHT.green));
    expect(car.group.position.x, "control: its tail is by the other's nose").toBeGreaterThanOrEqual(MID_STREET_X + NOSE_BY_TAIL_M);
    let clear = Infinity;
    for (let waited = 0; waited < PATIENCE_S && car.group.position.x < MID_STREET_X + TURN_IN_M - 0.5; waited += STEP_SECONDS) {
      stander.x = car.group.position.x - NOSE_BY_TAIL_M;
      stander.vx = car.speed;
      clear = Math.min(clear, driveAmong(route, car, [stander], STEP_SECONDS, timeShowing(LIGHT.green)).clear);
    }
    expect(car.group.position.x, "control: it is where it would turn in").toBeGreaterThanOrEqual(MID_STREET_X + TURN_IN_M - 0.5);
    for (let driven = 0; driven < 6; driven += STEP_SECONDS) {
      stander.vx = Math.max(2, car.speed);
      clear = Math.min(clear, driveAmong(route, car, [stander], STEP_SECONDS, timeShowing(LIGHT.green)).clear);
    }
    expect(car.group.position.x, "it has not driven on beside the other").toBeLessThan(MID_STREET_X + TURN_IN_M + 4);
    stander.vx = 10;
    clear = Math.min(clear, driveUntilInLane(route, car, [stander]));
    expect(clear, "metres between the two cars at their nearest").toBeGreaterThan(0.2);
    expect(car.group.position.x, "it is behind the other").toBeLessThan(stander.x);
    expect(Math.abs(car.group.position.z - LANE_Z), "metres off its own lane's line once the other has gone ahead").toBeLessThan(0.5);
  });

  it("when that car rolls forward beside the passing car and stops there, then the passing car drives clear of it before it turns in", () => {
    const { route, car, stander } = heldUp(MID_STREET_X);
    for (let waited = 0; waited < PATIENCE_S && car.group.position.x < MID_STREET_X + 3; waited += STEP_SECONDS) driveAmong(route, car, [stander], STEP_SECONDS, timeShowing(LIGHT.green));
    stander.x += 4;
    expect(driveUntilInLane(route, car, [stander]), "metres between the two cars at their nearest").toBeGreaterThan(0.2);
    expect(car.group.position.x, "past the other").toBeGreaterThan(stander.x + 5);
    expect(Math.abs(car.group.position.z - LANE_Z), "metres off its own lane's line").toBeLessThan(0.5);
  });
});

describe("given a person standing on the car's way (a crossing, a lane)", () => {
  const PERSON_AT_ARC_M = 30;
  const WAIT_S = 20;
  const STOPPED_MPS = 0.3;

  function personAhead(route: TripRoute): PeopleField {
    const spot = { x: 0, z: 0, tx: 0, tz: 0 };
    pointAtArc(route, PERSON_AT_ARC_M, 0, spot);
    return peopleAt(Float32Array.of(spot.x), Float32Array.of(spot.z));
  }

  function driveFor(route: TripRoute, car: KinematicCar, seconds: number): void {
    const snap = blankAiCar(CAR_ID);
    for (let step = 0; step < seconds / STEP_SECONDS; step++) {
      car.snapshot(CAR_ID, snap);
      car.run(driver.think(snap, route, sedan, [snap], timeShowing(LIGHT.green), STEP_SECONDS, false), STEP_SECONDS);
    }
  }

  it("when the light is green and she stands in its lane, then the car stops short of her and waits; when she has gone it drives on past where she stood", () => {
    const { route, car } = newTrip();
    const person = personAhead(route);
    driver.people = person;
    driveFor(route, car, WAIT_S);
    const gap = hypot2(person.x[0]! - car.group.position.x, person.z[0]! - car.group.position.z);
    expect(car.speed, "it waits").toBeLessThan(STOPPED_MPS);
    expect(gap, "its centre this far from her: its nose is clear of her").toBeGreaterThan(PERSON_GAP - 1);
    expect(gap, "and not stopped far short").toBeLessThan(PERSON_GAP + 4);
    person.shown[0] = 0;
    driveFor(route, car, WAIT_S);
    expect(car.group.position.x, "past where she stood").toBeGreaterThan(person.x[0]! + 2);
    driver.people = null;
  });

  it("when she stands at the far end of the look and another stands a look and more off, then only the near one holds the car, and it is held by a car there too", () => {
    const { route } = newTrip();
    const snap = blankAiCar(CAR_ID);
    snap.x = 0;
    snap.z = 0;
    const lead = (): number => {
      driver.forget(CAR_ID);
      return driver["leadLimit"](snap, route, 0, 0, [snap], false);
    };
    const spot = { x: 0, z: 0, tx: 0, tz: 0 };
    pointAtArc(route, LOOK_MINIMUM - 1, 0, spot);
    driver.people = peopleAt(Float32Array.of(spot.x), Float32Array.of(spot.z));
    expect(lead(), "she stands within the look: it holds").toBeLessThan(Infinity);
    pointAtArc(route, 3 * LOOK_MINIMUM, 0, spot);
    driver.people = peopleAt(Float32Array.of(spot.x), Float32Array.of(spot.z));
    expect(lead(), "she stands past it: it does not").toBe(Infinity);
    const other = blankAiCar(CAR_ID + 1);
    pointAtArc(route, LOOK_MINIMUM - 1, 0, spot);
    other.x = spot.x;
    other.z = spot.z;
    driver.people = null;
    driver.forget(CAR_ID);
    expect(driver["leadLimit"](snap, route, 0, 0, [snap, other], false), "a car there holds it").toBeLessThan(Infinity);
  });

  it("when she stands on the pavement beside the lane, then the car does not stop for her", () => {
    const { route, car } = newTrip();
    const person = personAhead(route);
    person.z[0] = person.z[0]! + PERSON_REACH + 1;
    driver.people = person;
    let slowest = Infinity;
    const startX = car.group.position.x;
    const startZ = car.group.position.z;
    const snap = blankAiCar(CAR_ID);
    for (let step = 0; step < 6 / STEP_SECONDS; step++) {
      car.snapshot(CAR_ID, snap);
      car.run(driver.think(snap, route, sedan, [snap], timeShowing(LIGHT.green), STEP_SECONDS, false), STEP_SECONDS);
      if (hypot2(car.group.position.x - startX, car.group.position.z - startZ) > 5) slowest = Math.min(slowest, car.speed);
    }
    expect(hypot2(car.group.position.x - startX, car.group.position.z - startZ), "it drove on past the 5 m mark").toBeGreaterThan(20);
    expect(slowest, "it did not slow to a stop on the way").toBeGreaterThan(1);
    driver.people = null;
  });
});

describe("given a car held at a light that is to go straight on", () => {
  it("when the street beyond is shut, then there is no such way, unless the space he is going to is in that street", () => {
    const start = Array.from({ length: network.junctionCount * HEADING_COUNT }, (_, lane) => lane).find((lane) => network.neighbour[lane]! >= 0 && network.neighbour[network.neighbour[lane]! * HEADING_COUNT + (lane % HEADING_COUNT)]! >= 0)!;
    const heading = start % HEADING_COUNT;
    const from = Math.floor(start / HEADING_COUNT);
    const beyond = network.neighbour[start]! * HEADING_COUNT + heading;
    const x = network.junctionX[from]! + 30 * HEADING_DX[heading]! + network.laneOffset * rightX(heading);
    const z = network.junctionZ[from]! + 30 * HEADING_DZ[heading]! + network.laneOffset * rightZ(heading);
    const yaw = Math.atan2(HEADING_DX[heading]!, HEADING_DZ[heading]!);
    const lanes = Array.from({ length: spots.count }, (_, spot) => laneOfSpot(spots, spot));
    const there = lanes.indexOf(beyond);
    const elsewhere = lanes.findIndex((lane) => lane !== beyond && lane !== start);
    const route = new TripRoute();
    const plans = (spot: number): boolean => planner.planFrom(route, x, z, yaw, spot, true);
    // His middle past the line, he is in the crossing before it.
    const inCrossing = laneLength(network, heading) - network.boxHalf + 1 - 30;
    const plansThere = (spot: number): boolean => planner.planFrom(route, x + inCrossing * HEADING_DX[heading]!, z + inCrossing * HEADING_DZ[heading]!, yaw, spot, true);
    expect([plans(elsewhere), plans(there), plansThere(elsewhere)], "control: with the street open").toEqual([true, true, true]);
    planner.avoided[beyond] = 1;
    try {
      expect([plans(elsewhere), plans(there)], "with it shut: through it, and into it").toEqual([false, true]);
      expect(plansThere(elsewhere), "through it from the crossing").toBe(false);
    } finally {
      planner.avoided[beyond] = 0;
    }
  });
});
