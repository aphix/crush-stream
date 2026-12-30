import { hypot2 } from "../../kernel/physics-core.js";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { describe, expect, it } from "vitest";
import { COP_SIGHT, MAX_PATROL_CARS, PARK_DISTANCE, PATROL_SLOTS, CAR_ARRIVE_DISTANCE, CROWD_ARRIVE_DISTANCE, CAR_AVOID_GAP, CAR_LINGER_SECONDS, CAR_LOST_DISTANCE, CAR_LOST_SECONDS, CAREFUL_PURSUIT_SPEED, CHASE_LEAD_SECONDS, CHASE_RESUME_DISTANCE, CLOSE_PURSUIT_DISTANCE, CRIME_STEP_SECONDS, CRIME_STREAM, HOTHEAD_RUN_SHARE, REDIRECT_SECONDS } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";
import { harness, runFor, runUntil, seedWhere } from "./crime-fixture.test-util.ts";
import { PatrolCars } from "./patrol-cars.ts";
import { PERSON_GAP } from "../openworld-traffic/traffic-constants.ts";
import { KinematicCar, STEP_SECONDS } from "../openworld-traffic/traffic-world.test-util.ts";
import { Pedals } from "../pedals.ts";
import { brakeForPeople, PASSING_SPEED, PursuitDriver } from "./pursuit-driver.ts";
import { Obstacles } from "../obstacles.ts";
import { blankAiCar } from "../derby-ai.ts";
import { idleDrive, type DriveInput } from "../../vehicle/car-drive.ts";
import { classStats } from "../../vehicle/vehicle-classes.ts";
import { SURFACES } from "../../world/catalog.ts";
import type { PropCollider } from "../../world/placements.ts";
import { turnRate } from "../road-grip.ts";
import { FakeStreet } from "./crime-street.test-util.ts";

const RUNS = 200;
const EAST = Math.PI / 2;
const RUNNER_X = 90;
/** An offender's street trip ends this far (m) off the car: between the bust range and the close-in distance, so the car comes to a stop short of it. */
const OFF_ROAD_GAP = 26;
/** The chased car's pace (m/s): slow enough for the patrol car to close the gap in the rows' time. */
const RUNNER_SPEED = 1;
/** The chased car is put this far (m) off: the patrol car, closing at the urgent pace, is still more than `CAR_LOST_DISTANCE` away for `CAR_LOST_SECONDS`. */
const RUNAWAY_JUMP = 5 * CAR_LOST_DISTANCE;
/** The chased car for the chase rows stands this far (m) east, with the foot cop who saw it 50 m before it: the patrol car's trip from the west end is long enough to read. */
const FAR_RUNNER_X = 190;
const FAR_COP_X = 140;
/** A stopped car standing on the patrol car's line, between its start and the scene. */
const BLOCKER_X = 30;
/** The patrol car's place in the fake street's list: after the car already standing there. */
const PATROL_CAR_INDEX = 1;
/** The share of hothead runs over `RUNS` seeded runs lands within this of `HOTHEAD_RUN_SHARE`: the binomial spread of 200 draws at 0.2 is 0.028, so this is more than three spreads. */
const SHARE_BAND = 0.1;
/** The race brake's latch lets a car run this far (m/s) over the speed it wants before it bites (`BRAKE_ON` in race-ai.ts). */
const BRAKE_LATCH = 1.5;
const NO_HOOKS = { wantsCop: () => true, arrived: () => {}, busted: () => {}, delivered: () => {}, crashed: () => {}, hunt: () => idleDrive(), yields: () => true };
/** The first run of a seed is a careful one under this seed, a hothead's under the other. */
const CAREFUL_SEED = seedWhere((seed) => crimeDraw(seed, CRIME_STREAM.hothead, 0, 0), HOTHEAD_RUN_SHARE, false);
const HOTHEAD_SEED = seedWhere((seed) => crimeDraw(seed, CRIME_STREAM.hothead, 0, 0), HOTHEAD_RUN_SHARE, true);

describe("patrol cars mostly drive like city police", () => {
  it("make a hothead's run straight at the scene about one time in five, seeded, and hand every other run to the traffic's trip along the streets", () => {
    const street = new FakeStreet();
    const patrol = new PatrolCars(street, NO_HOOKS, null, 12, CAREFUL_SEED);
    let hotheads = 0;
    let time = 0;
    for (let run = 0; run < RUNS; run++) {
      expect(patrol.dispatchToScene(0, 60, 0, time), `run ${run} leased`).toBe(true);
      const handle = street.leases - 1;
      const hothead = patrol.hothead[0] === 1;
      if (hothead) hotheads++;
      expect(street.drivers[handle] !== null, `run ${run}: the law drives a hothead's run only`).toBe(hothead);
      patrol.finishCase(0, time);
      time += CAR_LINGER_SECONDS + 1;
      patrol.step(time, CRIME_STEP_SECONDS);
    }
    expect(Math.abs(hotheads / RUNS - HOTHEAD_RUN_SHARE), "the hothead share").toBeLessThan(SHARE_BAND);
    expect(hotheads, "some runs are a hothead's").toBeGreaterThan(0);
    expect(hotheads, "not all").toBeLessThan(RUNS);
  });

  it("on a careful run, drive the traffic's trip to the kerb nearest the scene, and the cop steps out there", () => {
    const run = harness([0, 0, 0], { withCars: true, seed: CAREFUL_SEED });
    run.street!.leaseAt = { x: 20, z: -40, yaw: 0 };
    run.offences.x[1] = 60;
    run.offences.commitCrime(1);
    runUntil(run, 15, () => run.scene.foot.table.copAt(0, 2) >= 0);
    expect(run.street!.drivers[0], "the traffic drove it").toBeNull();
    expect(run.street!.tripDone[0], "at its kerb space").toBe(true);
    expect(run.scene.foot.table.copAt(0, 2), "its cop joined the case").toBeGreaterThanOrEqual(0);
  });
});

describe("given a hothead's run at a scene 120 m down his line", () => {
  const SCENE_X = 60;
  /** The nearest a car's middle may come to a person on its line (m): half its length and a hand's breadth. */
  const TOUCH_M = 2.5;

  /** The run with somebody standing at each of `atX`: how near his car's middle came to any of them (m), and where his cop stepped out (NaN: he never did). */
  function run(atX: readonly number[], seconds = 30): { nearest: number; copX: number } {
    const run = harness([0, 0, 0], { withCars: true, seed: HOTHEAD_SEED });
    const street = run.street!;
    street.leaseAt = { x: -SCENE_X, z: 0, yaw: EAST };
    street.people.count = atX.length;
    street.people.x.set(atX);
    run.offences.x[1] = SCENE_X;
    run.offences.commitCrime(1);
    let nearest = Infinity;
    for (let step = 0; step < seconds / CRIME_STEP_SECONDS; step++) {
      runFor(run, CRIME_STEP_SECONDS);
      const car = street.snaps[0];
      if (car === undefined) continue;
      for (const x of atX) nearest = Math.min(nearest, hypot2(car.x - x, car.z));
      const cop = run.scene.foot.table.copAt(0, 2);
      if (cop >= 0) return { nearest, copX: car.x };
    }
    return { nearest, copX: Number.NaN };
  }

  it("when bystanders stand 16 m short of it, then he stops for them and his cop walks the rest (seven were run down at 60 km/h in the park)", () => {
    const { nearest, copX } = run([SCENE_X - 16, SCENE_X - 14]);
    expect(nearest, "metres between his car's middle and the first of them").toBeGreaterThan(TOUCH_M);
    expect(copX, "where his cop stepped out").toBeGreaterThan(SCENE_X - CROWD_ARRIVE_DISTANCE);
  });

  it("when one person stands on his line half way there, then he drives round them and up to it (he stood there with the siren on until his time was up)", () => {
    const { nearest, copX } = run([0]);
    expect(nearest, "metres between his car's middle and them").toBeGreaterThan(1.5);
    expect(copX, "where his cop stepped out").toBeGreaterThan(SCENE_X - CAR_ARRIVE_DISTANCE - 0.5);
  });

  it("when nobody is on his line, then he drives up to it (guard)", () => {
    expect(run([]).copX, "where his cop stepped out").toBeGreaterThan(SCENE_X - CAR_ARRIVE_DISTANCE - 0.5);
  });
});

describe("closing on a car it chases", () => {
  /** The chased car drives off east at this pace (m/s) over open ground, and a careful patrol car's street trip ends this far (m) from it, off the road. */
  const FLEEING_SPEED = 2;
  const KERB_GAP = 28;

  /** A patrol car chasing a car that is driving off, on the given seed: the fastest it goes with the police driver at the wheel within `CLOSE_PURSUIT_DISTANCE` m of it. */
  function closeChase(seed: number): number {
    const run = harness([40, 0, 0], { withCars: true, seed });
    const street = run.street!;
    street.leaseAt = { x: 0, z: 0, yaw: EAST };
    street.kerbOffset = KERB_GAP;
    const runner = street.addCar(RUNNER_X, 0, EAST, FLEEING_SPEED, 2, false);
    run.scene.reportRedLight(runner, RUNNER_X, 0);
    let fastestClose = 0;
    for (let step = 0; step < 300; step++) {
      runFor(run, CRIME_STEP_SECONDS);
      const patrolCar = street.snaps[PATROL_CAR_INDEX]!;
      const close = hypot2(patrolCar.x - street.snaps[runner]!.x, patrolCar.z - street.snaps[runner]!.z) <= CLOSE_PURSUIT_DISTANCE;
      if (close && street.drivers[PATROL_CAR_INDEX] !== null) fastestClose = Math.max(fastestClose, hypot2(patrolCar.vx, patrolCar.vz));
    }
    return fastestClose;
  }

  it("a careful car takes the wheel at a street's pace for the last metres, a hothead is at it at full speed", () => {
    expect(closeChase(CAREFUL_SEED), "careful").toBeLessThanOrEqual(CAREFUL_PURSUIT_SPEED + BRAKE_LATCH);
    expect(closeChase(HOTHEAD_SEED), "hothead").toBeGreaterThan(CAREFUL_PURSUIT_SPEED + BRAKE_LATCH);
  });
});

describe("a careful chase follows the streets", () => {
  /** A car 90 m east cruising east at `RUNNER_SPEED`, seen by the foot cop at x = 40, the patrol car's lease starting at the west end; careful runs under `CAREFUL_SEED`. */
  function chase() {
    const run = harness([FAR_COP_X, 0, 0], { withCars: true, seed: CAREFUL_SEED });
    const street = run.street!;
    street.leaseAt = { x: 0, z: 0, yaw: EAST };
    const runner = street.addCar(FAR_RUNNER_X, 0, EAST, RUNNER_SPEED, 2, false);
    expect(run.scene.reportRedLight(runner, FAR_RUNNER_X, 0), "a patrol car was sent").toBe(true);
    return { run, street, runner };
  }

  it("re-aims its street trip every few seconds at the kerb nearest where the offender will be", () => {
    const { run, street } = chase();
    expect(street.drivers[PATROL_CAR_INDEX], "the traffic drives it").toBeNull();
    runFor(run, REDIRECT_SECONDS - 0.5);
    expect(street.redirects, "not yet").toHaveLength(0);
    runFor(run, 1);
    expect(street.redirects.length, "re-aimed once").toBe(1);
    const first = street.redirects[0]!;
    expect(first.x, "ahead of the offender by what it covers in the lead time, at the second it was aimed").toBeCloseTo(FAR_RUNNER_X + RUNNER_SPEED * (REDIRECT_SECONDS + CHASE_LEAD_SECONDS), 0);
    runFor(run, REDIRECT_SECONDS);
    expect(street.redirects.length, "and again").toBe(2);
    expect(street.redirects[1]!.x, "further on with the offender").toBeGreaterThan(first.x);
    expect(street.drivers[PATROL_CAR_INDEX], "still the traffic's trip").toBeNull();
  });

  it("takes the wheel for the last metres once its street trip has stopped short of an offender that left the road, and hands it back to the traffic once the offender is far off again", () => {
    const { run, street, runner } = chase();
    street.kerbOffset = OFF_ROAD_GAP;
    runFor(run, 14);
    expect(street.drivers[PATROL_CAR_INDEX], "this driver has the wheel close in").not.toBeNull();
    street.snaps[runner]!.x += CHASE_RESUME_DISTANCE + 60;
    street.snaps[runner]!.vx = 0;
    street.snaps[runner]!.vz = 0;
    runFor(run, REDIRECT_SECONDS + 1);
    expect(street.drivers[PATROL_CAR_INDEX], "the traffic drives the trip again").toBeNull();
  });

  it("stays parked at its kerb while it is within bust range of the offender, the hold running, and does not take the wheel", () => {
    const { run, street } = chase();
    runFor(run, 25);
    expect(street.drivers[PATROL_CAR_INDEX], "the traffic's trip still").toBeNull();
    expect(street.redirects.length, "re-aimed on its way and not once it stood beside it").toBeLessThan(8);
  });
});

describe("a chased traffic car runs from the patrol car", () => {
  it("is told which patrol car chases it from the start of the chase", () => {
    const run = harness([40, 0, 0], { withCars: true, seed: CAREFUL_SEED });
    const street = run.street!;
    street.leaseAt = { x: 0, z: 0, yaw: EAST };
    const runner = street.addCar(RUNNER_X, 0, EAST, RUNNER_SPEED, 2, true);
    expect(run.scene.reportRedLight(runner, RUNNER_X, 0), "a patrol car was sent").toBe(true);
    runFor(run, 1);
    expect(street.evading[runner], "chased by the patrol car").toBe(PATROL_CAR_INDEX);
  });

  it("is let go to drive as traffic when the chase is given up", () => {
    const run = harness([40, 0, 0], { withCars: true, seed: CAREFUL_SEED });
    const street = run.street!;
    street.leaseAt = { x: 0, z: 0, yaw: EAST };
    const runner = street.addCar(RUNNER_X, 0, EAST, RUNNER_SPEED, 2, true);
    run.scene.reportRedLight(runner, RUNNER_X, 0);
    runFor(run, 1);
    street.snaps[runner]!.x += RUNAWAY_JUMP;
    street.snaps[runner]!.vx = 0;
    street.snaps[runner]!.vz = 0;
    runFor(run, CAR_LOST_SECONDS + CAR_LINGER_SECONDS + 2);
    expect(run.scene.chaseOf(runner, { cops: 0, hold: 0, left: 0 }), "the chase is over").toBe(false);
    expect(street.evading[runner], "the runner drives as traffic again").toBe(-1);
  });
});

describe("a patrol car brakes for a car in its way", () => {
  // mutation: sed -i 's/this.carLimit(self, others, targetId), //' src/game/ai/openworld-crime/pursuit-driver.ts
  it("stops short of a car standing on its line instead of driving into it, on the way where the hothead himself drives", () => {
    const run = harness([0, 0, 0], { withCars: true, seed: HOTHEAD_SEED });
    const street = run.street!;
    street.leaseAt = { x: 0, z: 0, yaw: EAST };
    const blocker = street.addCar(BLOCKER_X, 0, EAST, 0, 3, true);
    // Far enough past the blocker that he has not yet begun to line up with the kerb (`PARK_DISTANCE`) when he comes to it.
    run.offences.x[1] = BLOCKER_X + 2 * PARK_DISTANCE;
    run.offences.commitCrime(1);
    runFor(run, 1);
    // Twenty seconds: he is up behind it after eight, and at half a minute the call is given up and the traffic parks his car.
    let closest = Infinity;
    for (let step = 0; step < 20 / CRIME_STEP_SECONDS; step++) {
      runFor(run, CRIME_STEP_SECONDS);
      expect(run.scene["patrol"]!.wheel[0], "control: he has the wheel himself").toBe(1);
      const patrolCar = street.snaps[PATROL_CAR_INDEX]!;
      closest = Math.min(closest, hypot2(street.snaps[blocker]!.x - patrolCar.x, street.snaps[blocker]!.z - patrolCar.z));
    }
    expect(closest, "nearest it came to the car in its way").toBeGreaterThan(CAR_AVOID_GAP - 2);
    expect(closest, "control: it did come up to it").toBeLessThan(CAR_AVOID_GAP + 2);
  });
});

describe("the pursuit strip counts what chases the player's car", () => {
  /** The player's car standing 20 m past the foot cop who saw it run a red light, a patrol car sent from the west end. */
  function playerChase() {
    const run = harness([40, 0, 0], { withCars: true, seed: CAREFUL_SEED });
    const street = run.street!;
    street.leaseAt = { x: 0, z: 0, yaw: EAST };
    const player = street.addCar(60, 0, EAST, 0, -1, false);
    expect(run.scene.reportRedLight(player, 60, 0), "a patrol car was sent").toBe(true);
    return { run, street, player };
  }
  const BUST_HOLD_SECONDS = 12;

  it("says nothing while no patrol car chases it and counts the cars once one does", () => {
    const { run, player } = playerChase();
    const strip = { cops: 0, hold: 0, left: 0 };
    expect(run.scene.chaseOf(player + 1, strip), "another car").toBe(false);
    expect(run.scene.chaseOf(player, strip), "the chased car").toBe(true);
    expect(strip.cops).toBe(1);
    expect(strip.hold, "no hold yet: the patrol car is far").toBe(0);
    expect(strip.left, "all of Survival's hold ahead").toBe(BUST_HOLD_SECONDS);
  });

  it("fills the hold while a patrol car has it held slow beside it, and drains it the moment it drives off", () => {
    const { run, street, player } = playerChase();
    const strip = { cops: 0, hold: 0, left: 0 };
    runFor(run, 10);
    expect(run.scene.chaseOf(player, strip), "still chased").toBe(true);
    expect(strip.hold, "a hold has run").toBeGreaterThan(0);
    expect(strip.hold * BUST_HOLD_SECONDS + strip.left, "the meter and the countdown are one hold").toBeCloseTo(BUST_HOLD_SECONDS, 6);
    street.snaps[player]!.vx = 12;
    runFor(run, CRIME_STEP_SECONDS * 2);
    expect(run.scene.chaseOf(player, strip), "chased still").toBe(true);
    expect(strip.hold, "the hold is over with the speed").toBe(0);
    expect(strip.left, "and starts again from all of it").toBe(BUST_HOLD_SECONDS);
  });

  it("ends with the bust: no strip once the player is busted, and the engine was told", () => {
    const { run, player } = playerChase();
    const strip = { cops: 0, hold: 0, left: 0 };
    runFor(run, 30);
    expect(run.footBusts, "he was arrested, out of his car").toHaveLength(1);
    expect(run.scene.chaseOf(player, strip), "the chase is over").toBe(false);
  });
});

describe("given a hothead's car that is lining up with the kerb after its case", () => {
  // mutation: sed -i 's/^        this.toTraffic(best);//' src/game/ai/openworld-crime/patrol-cars.ts
  it("when an arrest far off calls it, then the traffic drives it there: it went on lining up, straight out of the city, and the two waited and walked", () => {
    const street = new FakeStreet();
    street.leaseAt = { x: 0, z: 0, yaw: EAST };
    const patrol = new PatrolCars(street, NO_HOOKS, null, 12, HOTHEAD_SEED);
    patrol.dispatchToScene(0, 60, 0, 0);
    patrol.finishCase(0, 1);
    expect(street.drivers[0], "control: it drives itself").not.toBeNull();
    expect(patrol.carForArrest(1, 0, 200, 0, 2), "the car that comes").toBe(0);
    expect(street.drivers[0], "the law's driver at its wheel").toBeNull();
    expect(street.redirects.at(-1)?.x, "where the traffic drives it").toBe(200);
  });
});

describe("given a police car that took a pair to the station and was towed off the street on the way", () => {
  // Seen 2026-12-30 in a city run: "Cannot set properties of undefined (setting 'onCall')", the cop who had walked round his wreck gave it back a second time.
  // mutation: sed -i 's/^    if (this.hasPair\[slot\] === 0) return;//' src/game/ai/openworld-crime/patrol-cars.ts
  it("when its cop is done with the wreck only after the car is let go, then the slot stays free, and another case's car in it keeps its siren", () => {
    const street = new FakeStreet();
    street.leaseAt = { x: 0, z: 0, yaw: EAST };
    const patrol = new PatrolCars(street, NO_HOOKS, null, 12, CAREFUL_SEED);
    const slot = patrol.carForArrest(0, 0, 10, 0, 0);
    expect(slot, "control: a car came").toBeGreaterThanOrEqual(0);
    expect(patrol.convey(slot, 200, 0, 1), "control: it drives them").toBe(true);
    street.gone.add(street.leases - 1);
    patrol.step(2, CRIME_STEP_SECONDS);
    patrol.step(3 + CAR_LINGER_SECONDS, CRIME_STEP_SECONDS);
    expect(patrol.isLeased(slot), "control: the lost car is let go").toBe(false);
    patrol.finishRide(slot, 4 + CAR_LINGER_SECONDS);
    expect(patrol.isLeased(slot), "after the late word").toBe(false);
    expect(patrol.dispatchToScene(1, 60, 0, 5 + CAR_LINGER_SECONDS), "the next case's car").toBe(true);
    expect(patrol.isLeased(slot), "control: in the same slot").toBe(true);
    patrol.finishRide(slot, 6 + CAR_LINGER_SECONDS);
    expect(street.sirens.at(-1), "its siren, after a second late word").toBe(true);
  });
});

describe("given each of the police cars, the foot cops' own too", () => {
  // mutation: sed -i 's/new Backoff(PATROL_SLOTS)/new Backoff(MAX_OF_A_CASE)/; s/^const GROUND = /const MAX_OF_A_CASE = 2;\nconst GROUND = /' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when it drives itself, then its wheel and pedals are numbers and it goes ahead: a cop's own car went off to nowhere at all", () => {
    const driver = new PursuitDriver(null, new FakeStreet());
    const self = { ...blankAiCar(0), vz: 8 };
    for (let slot = 0; slot < PATROL_SLOTS; slot++) {
      const out = idleDrive();
      driver.drive(slot, self, [self], -1, 10, 80, 0, 0, 0, Infinity, 1 / FRAME_HZ, out);
      expect(out.steer, `car ${slot}: its wheel, towards the aim`).toBeGreaterThan(0);
      expect(out.throttle, `car ${slot}: its throttle`).toBeGreaterThan(0);
    }
  });
});

describe("given a foot cop's own car that the pack took along and that stands where he got out after his man", () => {
  // mutation: in patrol-cars.ts `finishCase`, count to `MAX_PATROL_CARS`
  it("when the man gets away and the case is closed, then its siren goes off and it goes back to its own kerb: it stood there for ever with the siren on, and the cop got no other", () => {
    const street = new FakeStreet();
    street.homeCars = 3;
    const left = street.addCar(30, 0, 0, 0, 5, true);
    const patrol = new PatrolCars(street, NO_HOOKS, null, 12, CAREFUL_SEED);
    let time = 0;
    const run = (seconds: number): void => {
      for (const until = time + seconds; time < until; ) {
        time += CRIME_STEP_SECONDS;
        patrol.step(time, CRIME_STEP_SECONDS);
        street.step(CRIME_STEP_SECONDS);
      }
    };
    street.leaseAt = { x: 20, z: 0, yaw: 0 };
    patrol.keepHome(0, 20, 6, time);
    run(3);
    const parked = patrol.mode[MAX_PATROL_CARS];
    const slot = patrol.enlist(30, 0, time);
    const own = street.sirens.length - 1;
    patrol.setHunted(slot, left);
    run(1);
    expect(patrol.stepOut(left, 0, time), "control: he gets out").toBe(true);
    expect([slot, street.sirens[own]].join(), "control: the cops' first own car, its siren on").toBe([MAX_PATROL_CARS, true].join());
    patrol.finishCase(0, time);
    run(5 * CAR_LINGER_SECONDS);
    expect([patrol.mode[slot], street.sirens[own]].join(), "parked as it was before, its siren off").toBe([parked, false].join());
  });
});

describe("given a patrol car on its way to its cop's beat, and a wreck 20 m from it", () => {
  const WRECK_Z = 20;

  function onItsWay() {
    const street = new FakeStreet();
    street.homeCars = 1;
    const patrol = new PatrolCars(street, NO_HOOKS, null, 12, CAREFUL_SEED);
    patrol.keepHome(0, 200, 6, 0);
    let time = 0;
    const run = (seconds: number): void => {
      for (let step = 0; step < seconds / CRIME_STEP_SECONDS; step++) {
        time += CRIME_STEP_SECONDS;
        patrol.step(time, CRIME_STEP_SECONDS);
        street.step(CRIME_STEP_SECONDS);
      }
    };
    run(2);
    const sees = (isOpen = true): boolean => patrol.sees(street.snaps[0]!.x, street.snaps[0]!.z + WRECK_Z, COP_SIGHT, () => isOpen, true);
    return { street, patrol, run, sees };
  }

  // mutation: sed -i 's/ || !(idle ? this.isIdle(slot) : mode !== PATROL_MODE.parked \&\& mode !== PATROL_MODE.called)) continue;/ || mode === PATROL_MODE.parked) continue;/' src/game/ai/openworld-crime/patrol-cars.ts
  it("when it drives by, then its cop sees it, but not with a house between, nor once it is parked with nobody in it", () => {
    const { street, run, sees } = onItsWay();
    expect(sees(), "drives by").toBe(true);
    expect(sees(false), "a house between").toBe(false);
    run(60);
    expect(street.tripDone[0], "control: it has come to its kerb").toBe(true);
    expect(sees(), "parked").toBe(false);
  });

  // mutation: sed -i 's/!(idle ? this.isIdle(slot) : /!(idle || /' src/game/ai/openworld-crime/patrol-cars.ts
  it("when it is sent after a car, then its cop has no eyes for it", () => {
    const { street, patrol, run, sees } = onItsWay();
    expect(sees(), "control: before").toBe(true);
    const chased = street.addCar(400, 0, EAST, 12, 5, true);
    const slot = patrol.enlist(street.snaps[0]!.x, street.snaps[0]!.z, 2);
    patrol.setHunted(slot, chased);
    run(0.5);
    expect(slot, "control: it is the one sent").toBe(MAX_PATROL_CARS);
    expect(sees(), "after somebody").toBe(false);
  });
});

describe("given a police car at 10 m/s and somebody on foot near it", () => {
  /** What is left of full throttle at `steer` in a car at the origin facing +z, with one person at (x, z). */
  function pedalsWith(x: number, z: number, steer: number, throttle = 1, speed = 10): DriveInput {
    const street = new FakeStreet();
    street.people.count = 1;
    street.people.x[0] = x;
    street.people.z[0] = z;
    const out = { ...idleDrive(), throttle, steer };
    brakeForPeople(street, new Pedals(), { ...blankAiCar(0), vz: speed }, 0, 200, out);
    return out;
  }

  // mutation: sed -i 's/^const SETTLES_UNDER = 1.2 \* EASE_OFF;/const SETTLES_UNDER = 0;/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when people stand along both sides of its way, clear of it, then it goes past them at the passing speed, no slower", () => {
    const street = new FakeStreet();
    street.people.count = street.people.x.length;
    for (let k = 0; k < street.people.count; k++) {
      street.people.x[k] = k % 2 === 0 ? 3.5 : -3.5;
      street.people.z[k] = 60 + 12 * k;
    }
    const pedals = new Pedals();
    const car = new KinematicCar();
    const paces: number[] = [];
    for (let t = 0; t < 30 && car.group.position.z < 130; t += STEP_SECONDS) {
      const input = { ...idleDrive(), throttle: 1 };
      const self = car.snapshot(0);
      brakeForPeople(street, pedals, self, self.x, self.z + 20, input);
      car.run(input, STEP_SECONDS);
      if (car.group.position.z > 90) paces.push(car.speed);
    }
    expect(Math.min(...paces), "its slowest beside them (m/s)").toBeGreaterThan(PASSING_SPEED - 1);
    expect(Math.max(...paces), "its fastest beside them (m/s)").toBeLessThan(PASSING_SPEED + 1.5);
  });

  // mutation: sed -i 's/^const EASE_OFF = 2;/const EASE_OFF = 0;/' src/game/ai/openworld-crime/pursuit-driver.ts
  // mutation: sed -i 's/^const LOOK_OVER = 5;/const LOOK_OVER = 0;/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when it drives up to people who cross and its driver would go on at full throttle, then its brake lights come on and stay on till it stands: no flicker", () => {
    for (const top of [8, 14, 22]) {
      const street = new FakeStreet();
      street.people.count = 1;
      street.people.z[0] = 60;
      const pedals = new Pedals();
      const car = new KinematicCar();
      let switches = 0;
      let isLit = false;
      for (let t = 0; t < 24; t += STEP_SECONDS) {
        const input = { ...idleDrive(), throttle: car.speed < top ? 1 : 0 };
        const self = car.snapshot(0);
        brakeForPeople(street, pedals, self, self.x + self.vx, self.z + self.vz, input);
        if (input.brake > 0 !== isLit) switches++;
        isLit = input.brake > 0;
        car.run(input, STEP_SECONDS);
      }
      expect(car.speed, `${top} m/s: it stands`).toBeLessThan(0.5);
      expect(60 - car.group.position.z, `${top} m/s: short of him`).toBeGreaterThan(PERSON_GAP - 0.5);
      expect(switches, `${top} m/s: brake lights on and off`).toBe(1);
    }
  });

  it("when he stands on the inside of the bend the car turns into, then it brakes; driving straight on past him or turning away it does not", () => {
    expect(pedalsWith(3.8, 8, 1).brake, "turning towards him").toBe(1);
    expect(pedalsWith(3.8, 8, 0).brake, "straight on").toBe(0);
    expect(pedalsWith(3.8, 8, -1).brake, "turning away").toBe(0);
  });

  // mutation: sed -i 's/^const TURN_STEPS = 3;/const TURN_STEPS = 1;/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when he stands anywhere on the way the bend takes the car in the next second, then it brakes, at any speed and however hard it turns", () => {
    for (const speed of [6, 10, 15, 20]) {
      for (const steer of [-1, -0.5, 0.5, 1]) {
        const rate = steer * turnRate(classStats("sedan"), speed, SURFACES.asphalt);
        for (let tenth = 5; tenth <= 10; tenth++) {
          const turned = (rate * tenth) / 10;
          const x = (speed / rate) * (1 - Math.cos(turned));
          const z = (speed / rate) * Math.sin(turned);
          expect(pedalsWith(x, z, steer, 1, speed).brake, `${speed} m/s, wheel ${steer}: he stands where the car is in ${tenth / 10} s`).toBe(1);
        }
      }
    }
  });

  // mutation: sed -i 's/ out.throttle < 0, aimX, aimZ);/ false, aimX, aimZ);/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when it backs off and he stands behind it, then it stays where it is, and one ahead does not keep it from backing off", () => {
    expect(pedalsWith(0, -4, 0, -1, 0).throttle, "behind it").toBe(0);
    expect(pedalsWith(0, 4, 0, -1, 0).throttle, "ahead of it").toBe(-1);
  });

  // mutation: sed -i 's/ = Math.max(speed, STANDING_SPEED) - peopleLimit/ = speed - peopleLimit/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when it stands right before him, then it does not creep into him", () => {
    expect(pedalsWith(0, 4, 0, 1, 0).brake).toBe(1);
  });
});

describe("given a hothead's patrol car at 19 m/s with a street tree 12 m down its line and the scene beyond it", () => {
  /** A street tree's trunk where a car meets it (the open world's, measured: 0.13 m round, solid to 0.77 m). */
  const TREE: PropCollider = { index: 0, prefab: "tree", body: "solid", x: 0, z: 12, yaw: 0, kind: "circle", r: 0.13, hx: 0.13, hz: 0.13, mass: 0, base: 0, top: 0.77, ends: 3 };
  const SPEED = 19;

  it("when it drives at the scene, then it brakes for the tree while it turns: a hothead's run met a tree at 19 m/s and threw its driver", () => {
    const driver = new PursuitDriver(new Obstacles([TREE]), new FakeStreet());
    const self = { ...blankAiCar(0), vz: SPEED };
    const out = idleDrive();
    driver.drive(0, self, [self], -1, 0, 80, 0, 0, 0, Infinity, 1 / FRAME_HZ, out);
    expect(out.brake, "the brake").toBeGreaterThan(0);
    expect(out.throttle, "the throttle").toBe(0);
  });

  it("when the tree stands 3 m off its line instead, then it keeps its speed (guard)", () => {
    const driver = new PursuitDriver(new Obstacles([{ ...TREE, x: 3 }]), new FakeStreet());
    const self = { ...blankAiCar(0), vz: SPEED };
    const out = idleDrive();
    driver.drive(0, self, [self], -1, 0, 80, 0, 0, 0, Infinity, 1 / FRAME_HZ, out);
    expect(out.brake, "the brake").toBe(0);
  });
});
