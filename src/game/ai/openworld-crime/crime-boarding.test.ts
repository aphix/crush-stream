import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { must } from "../../kernel/must.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { CAR_DOOR } from "../civilians/civilian-car-door.ts";
import { playerSubject } from "../civilians/civilian-constants.ts";
import { blankAtDoor, copAtDoor, PAIR_SECONDS } from "./car-boarding.ts";
import { CAR_AWAITED } from "./arrests.ts";
import { CASE_PHASE, ESCORT_TO, SUBJECT_MODE } from "./case-table.ts";
import { CAR_LINGER_SECONDS, CONVEY_GIVE_UP_SECONDS, ESCORT_SPEED, FOOT_COP_COUNT } from "./crime-constants.ts";
import { bustedResidents, harness, kerbCar, playerStrikes, runFor, runUntil, STATION_X, type Harness } from "./crime-fixture.test-util.ts";
import type { FakeStreet } from "./crime-street.test-util.ts";
import { COP_MODE } from "./foot-cops.ts";
import { WILL } from "./suspect-will.ts";

const CRIMINAL = 1;
const [FIRST_FIGHTER, SECOND_FIGHTER] = [0, 1];
const CRIME_X = 60;
/** The one car of the street, by its place in the engine's list and as the law's first case car. */
const CAR = 0;
/** A street end (m, along x) no ride of these rows reaches. */
const FAR_AWAY = 1e6;
/** The longest any stage of an arrest by car takes in these rows (s). */
const STAGE_LIMIT_SECONDS = 120;

function streetOf(run: Harness): FakeStreet {
  const { street } = run;
  must(street, "the harness has a street");
  return street;
}

/** Runs until the suspect of subject slot `slot` is in `mode`, then `seconds` more. */
function runTo(run: Harness, mode: number, seconds = 0, slot = 0): void {
  const { table } = run.scene.foot;
  runUntil(run, STAGE_LIMIT_SECONDS, () => table.mode[slot] === mode);
  expect(table.mode[slot], "the stage of the arrest").toBe(mode);
  runFor(run, seconds);
}

/** A crime at x = 60 with a cop standing on it and a patrol car that reaches the scene before the cuffs are on. */
function arrestWithCar(): Harness {
  const run = harness([CRIME_X, 0, 0], { station: true, withCars: true });
  streetOf(run).leaseAt = { x: CRIME_X, z: -20, yaw: 0 };
  run.offences.x[CRIMINAL] = CRIME_X;
  run.offences.commitCrime(CRIMINAL);
  return run;
}

describe("given two cops who arrested somebody each at one and the same spot", () => {
  it.each([-0.8, -0.5, -0.1, 0.3])("when they wait there for their cars, the second %d m along the street from the first, then both stand still beside each other (they went round each other till the cars came)", (beside) => {
    const run = harness([CRIME_X, CRIME_X - 25, 0], { station: true, withCars: true });
    // Every car sets out a long way off.
    streetOf(run).homeCars = 3;
    streetOf(run).leaseAt = { x: -900, z: 0, yaw: Math.PI / 2 };
    run.offences.wills.fill(WILL.givesUp);
    const { table, walkers, cops } = run.scene.foot;
    const waits = (slot: number): boolean => table.mode[slot] === SUBJECT_MODE.escorted && table.escortTo[slot] === ESCORT_TO.car;
    run.offences.x[FIRST_FIGHTER] = CRIME_X;
    run.offences.commitCrime(FIRST_FIGHTER);
    runUntil(run, STAGE_LIMIT_SECONDS, () => waits(0));
    run.offences.x[SECOND_FIGHTER] = CRIME_X + beside;
    run.offences.commitCrime(SECOND_FIGHTER);
    const second = table.mode.length / table.phase.length;
    runUntil(run, STAGE_LIMIT_SECONDS, () => waits(second));
    // A moment to step aside in.
    runFor(run, 2);
    const both = [table.holder[0]!, table.holder[second]!] as const;
    const before = both.map((cop) => walkers.stride[cop]!);
    runFor(run, 10);
    expect([waits(0), waits(second)], "control: both wait for a car all the time").toEqual([true, true]);
    for (const [at, cop] of both.entries()) expect(walkers.stride[cop]! - before[at]!, `cop ${cop}: the way he went in 10 s (m)`).toBeLessThan(0.2);
    expect(cops.gapTo(both[0], walkers.x[both[1]]!, walkers.z[both[1]]!), "between the two cops (m)").toBeGreaterThan(0.5);
  });
});

describe("given a cop and his suspect at the driver's door of his patrol car", () => {
  /** Steps of the crowd a second, more than the law's own ten. */
  const CROWD_HZ = 30;
  /** The most the door swings (rad) in one of them: the clips' own quickest is 0.07. */
  const MOST_IN_A_STEP = 0.08;

  it.each([
    ["boarding", 1, 3],
    ["alighting", 0.75, 3],
  ] as const)("when they are read at every step of the crowd through their %s, then the door swings open once, stands wide open from %d to %d s in, swings shut once and never jumps (it fell shut and flew open between his clips and slammed at the end)", (way, wideFrom, wideTo) => {
    const run = arrestWithCar();
    const { table } = run.scene.foot;
    runTo(run, SUBJECT_MODE[way]);
    const since = table.since[0]!;
    let [last, widest, longest, turns, opening] = [streetOf(run).doorRadians[CAR] ?? 0, 0, 0, 0, true];
    for (let step = 1; step <= Math.ceil((PAIR_SECONDS[way] + 0.2) * CROWD_HZ); step++) {
      const at = since + step / CROWD_HZ;
      run.scene.step(at, true, run.poses, run.cars);
      const angle = streetOf(run).doorRadians[CAR]!;
      const clock = step / CROWD_HZ;
      if (clock > wideFrom && clock < wideTo) expect(angle, `wide open at ${clock.toFixed(2)} s (rad)`).toBeCloseTo(CAR_DOOR.openRad, 6);
      if (angle !== last && angle > last !== opening) {
        turns++;
        opening = angle > last;
      }
      longest = Math.max(longest, Math.abs(angle - last));
      widest = Math.max(widest, angle);
      last = angle;
    }
    expect(widest, "control: it was opened (rad)").toBeCloseTo(CAR_DOOR.openRad, 6);
    expect(longest, "the furthest it went in one step (rad)").toBeLessThan(MOST_IN_A_STEP);
    expect(turns, "times it turned from opening to shutting or back").toBe(1);
    expect(last, "shut at the end (rad)").toBe(0);
  });

  it("when his clip has his feet planted by the door, then he is at the door, and he steps back and comes forward again on his own feet (he glid 0.2 m back on planted feet)", () => {
    const at = blankAtDoor();
    for (const boarding of [true, false]) {
      let furthest = 0;
      for (let clock = 0; clock <= PAIR_SECONDS[boarding ? "boarding" : "alighting"]; clock += 1 / FRAME_HZ) {
        copAtDoor(boarding, clock, at);
        furthest = Math.max(furthest, at.back);
        if (at.activity !== ACTIVITY.none) expect(at.back, `${boarding ? "in" : "out"}, ${clock.toFixed(2)} s: from the door (m)`).toBeCloseTo(0, 6);
      }
      expect(furthest, "control: he steps back (m)").toBeGreaterThan(0.7);
    }
  });

  it("when the cop is shot as they get in, then the door is shut, every peer is told that nobody rides in the car, it is let go a while after, and she is free (it stood there for good with its door open)", () => {
    const run = arrestWithCar();
    const { table, cops } = run.scene.foot;
    runTo(run, SUBJECT_MODE.boarding, 1.5);
    const cop = table.holder[0]!;
    expect(streetOf(run).doorRadians[CAR], "control: the door is open").toBeGreaterThan(0.5);
    run.scene.shootCop(cop, 1, 0, run.now);
    expect(table.mode[0], "she is out of the law's hands").toBe(SUBJECT_MODE.free);
    expect(cops.mode[cop], "the cop is down").toBe(COP_MODE.down);
    expect(streetOf(run).doorRadians[CAR], "the door (rad)").toBe(0);
    expect(run.alighteds, "told once").toHaveLength(1);
    expect(run.alighteds[0]!.resident, "of her").toBe(CRIMINAL);
    expect(run.alighteds[0]!.car, "and that car").toBe(CAR);
    runFor(run, CAR_LINGER_SECONDS + 1);
    expect(streetOf(run).released, "the car is let go").toContain(CAR);
    expect(streetOf(run).doorRadians[CAR], "its door still shut (rad)").toBe(0);
  });

  it("when the cop is shot as they get out at the station, then the door is shut and the car is let go a while after (it stood at the station for good with its door open)", () => {
    const run = arrestWithCar();
    runTo(run, SUBJECT_MODE.alighting, 1.8);
    run.scene.shootCop(run.scene.foot.table.holder[0]!, 1, 0, run.now);
    expect(streetOf(run).doorRadians[CAR], "the door (rad)").toBe(0);
    expect(run.alighteds, "told as they started getting out, not again").toHaveLength(1);
    runFor(run, CAR_LINGER_SECONDS + 1);
    expect(streetOf(run).released, "the car is let go").toContain(CAR);
  });

  it("when the ride has not come to the station in a minute and a half, then the car stops first and stands until both are out of it (they got out of a moving car, and it left her sitting in the air)", () => {
    const run = arrestWithCar();
    const { table } = run.scene.foot;
    runTo(run, SUBJECT_MODE.conveyed);
    const street = streetOf(run);
    street.tripX[CAR] = FAR_AWAY;
    runUntil(run, CONVEY_GIVE_UP_SECONDS + 10, () => table.mode[0] === SUBJECT_MODE.alighting);
    expect(table.mode[0], "they get out where it is").toBe(SUBJECT_MODE.alighting);
    const { x, z } = street.snaps[CAR]!;
    runFor(run, PAIR_SECONDS.alighting - 0.2);
    expect(hypot2(street.snaps[CAR]!.x - x, street.snaps[CAR]!.z - z), "how far the car moved meanwhile").toBeLessThan(0.1);
    expect(table.mode[0], "they are still at it").toBe(SUBJECT_MODE.alighting);
    runFor(run, 0.4);
    expect(table.mode[0], "and walk on when they are out").toBe(SUBJECT_MODE.escorted);
  });

  it.each([
    ["the traffic has the car they ride in towed", false],
    ["a player takes the wheel of the car they ride in", true],
  ])("when %s, then they are on foot at once and walk on, and the car is let go a while after (they rode in it unseen until the ride's time was up)", (_what, stands) => {
    const run = arrestWithCar();
    const { table } = run.scene.foot;
    runTo(run, SUBJECT_MODE.conveyed, 1);
    const street = streetOf(run);
    street.gone.add(CAR);
    street.snaps[CAR]!.alive = stands;
    runFor(run, 0.5);
    expect(table.mode[0], "led on foot").toBe(SUBJECT_MODE.escorted);
    expect(street.released, "not yet let go").not.toContain(CAR);
    runFor(run, CAR_LINGER_SECONDS);
    expect(street.released, "let go").toContain(CAR);
  });

  it("when she is taken out of the law's hands just after the car has driven off with her, then the car is let go a while after (it stood at the station for good: nobody was left to get out)", () => {
    const run = arrestWithCar();
    runTo(run, SUBJECT_MODE.conveyed);
    run.scene.foot.spare(CRIMINAL);
    expect(run.scene.foot.table.mode[0], "she is out of the law's hands").toBe(SUBJECT_MODE.free);
    runFor(run, CAR_LINGER_SECONDS + 1);
    expect(streetOf(run).released, "the car is let go").toContain(CAR);
  });

  it("when somebody drives the car off as they get in, then they walk to the station from where they stand and leave its door alone, and every peer is told that nobody rides in it (they were taken along to wherever it was)", () => {
    const run = arrestWithCar();
    const { table, walkers } = run.scene.foot;
    runTo(run, SUBJECT_MODE.boarding, 1.5);
    const street = streetOf(run);
    const from = [table.holder[0]!, FOOT_COP_COUNT].map((walker) => ({ walker, x: walkers.x[walker]!, z: walkers.z[walker]! }));
    street.tripX[CAR] = Number.NaN;
    street.snaps[CAR]!.vz = -10;
    runFor(run, 0.2);
    /** An angle the law never sets: his own hand on the door from here on. */
    const HIS = 0.123;
    street.doorRadians[CAR] = HIS;
    runFor(run, PAIR_SECONDS.boarding);
    expect(table.mode[0], "led on").toBe(SUBJECT_MODE.escorted);
    expect(table.escortTo[0], "to the station").toBe(ESCORT_TO.station);
    for (const { walker, x, z } of from) expect(hypot2(walkers.x[walker]! - x, walkers.z[walker]! - z), `walker ${walker}: from where it stood (m; the car is 40 off)`).toBeLessThan((PAIR_SECONDS.boarding + 0.2) * ESCORT_SPEED + 1);
    expect(street.doorRadians[CAR], "the door is his (rad)").toBe(HIS);
    expect(run.alighteds, "told once").toHaveLength(1);
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.busts.length > 0);
    expect(bustedResidents(run), "she gets there").toBe(String(CRIMINAL));
  });
});

describe("given two who have fought, each led away by a cop of his own, and the one patrol car of their case", () => {
  // mutation: sed -i 's/ || this.hasPair\[slot\] === 1 || / || /' src/game/ai/openworld-crime/patrol-cars.ts
  it("when the first pair has the case's car, then the other gets a car of its own, and both come to the station (two pairs were after one car, and the law threw at it when it was gone)", () => {
    /** So far (m) the one fighter stands from the other: both near enough to the case's car to be led to it. */
    const FARTHER = 8;
    const run = harness([CRIME_X, CRIME_X - FARTHER, 0], { station: true, withCars: true });
    const street = streetOf(run);
    street.leaseAt = { x: CRIME_X, z: -20, yaw: 0 };
    run.offences.x[FIRST_FIGHTER] = CRIME_X;
    run.offences.x[SECOND_FIGHTER] = CRIME_X - FARTHER;
    run.offences.startFight(FIRST_FIGHTER, SECOND_FIGHTER);
    const { table } = run.scene.foot;
    runUntil(run, STAGE_LIMIT_SECONDS, () => table.phase[0] !== CASE_PHASE.free);
    run.offences.endFight(FIRST_FIGHTER, SECOND_FIGHTER);
    runTo(run, SUBJECT_MODE.escorted, 0, 0);
    runTo(run, SUBJECT_MODE.escorted, 0, 1);
    expect(table.carOf[0], "the first pair's car: the case's").toBe(CAR);
    expect(table.carOf[1], "the other pair's").toBeGreaterThan(CAR);
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.busts.length > 1);
    expect(bustedResidents(run), "both are at the station").toBe(`${FIRST_FIGHTER},${SECOND_FIGHTER}`);
    expect(new Set(run.rodes.map((ride) => ride.car)).size, "cars that took somebody").toBe(2);
  });
});

describe("given a peer that hears of the ride of the player on foot from the host", () => {
  const RIDE_SECONDS = 20;

  /** The player held by a cop on a peer, the two waiting for the host's word of a car, which stands at `parked`. */
  function heldOnFoot(parked = { x: 52 }): Harness {
    const run = harness([40, 0, 0], { station: true, rides: { ...kerbCar(parked), carForArrest: () => CAR_AWAITED } });
    run.scene.setFoot(true, 65, 0, 1, 0, 0);
    playerStrikes(run);
    runTo(run, SUBJECT_MODE.escorted, 1);
    return run;
  }

  // mutation: sed -i 's/ > PAIR_SECONDS.boarding + SHORTEST_RIDE;/ > 1e9;/' src/game/ai/openworld-crime/arrests.ts
  it("when both words come at once, late, then the ride is as long as the host's: he gets out where the car stands now, near the station (by this peer's own clock there was none, and he was left where he had got in)", () => {
    const parked = { x: 52 };
    const run = heldOnFoot(parked);
    const { arrests, table } = run.scene.foot;
    const now = run.scene.foot.seconds;
    expect(arrests.rideHeard(playerSubject(0), CAR, now - RIDE_SECONDS, now), "his ride").toBe(true);
    parked.x = STATION_X - 20;
    arrests.alight(CAR, now);
    expect(table.mode[0], "getting out of it").toBe(SUBJECT_MODE.alighting);
    runFor(run, PAIR_SECONDS.alighting + 0.5);
    expect(run.footLed.at(-1)!.x, "led on from the car").toBeGreaterThan(parked.x - 4);
    expect(run.footDelivered, "not set down beside it").toHaveLength(0);
  });

  it("when the word comes two seconds after the two started getting in, then they are in when the host's are", () => {
    const run = heldOnFoot();
    const { arrests, table } = run.scene.foot;
    const now = run.scene.foot.seconds;
    arrests.rideHeard(playerSubject(0), CAR, now - 2, now);
    runFor(run, PAIR_SECONDS.boarding - 2 - 0.2);
    expect(table.mode[0], "still getting in").toBe(SUBJECT_MODE.boarding);
    runFor(run, 0.3);
    expect(table.mode[0], "in").toBe(SUBJECT_MODE.conveyed);
  });
});
