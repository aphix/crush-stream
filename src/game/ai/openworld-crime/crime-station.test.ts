import { describe, expect, it } from "vitest";
import { must } from "../../kernel/must.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { CAR_STYLES } from "../../vehicle/car-variants.ts";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { CAR_DOOR } from "../civilians/civilian-car-door.ts";
import { PAIR_SECONDS } from "./car-boarding.ts";
import { CASE_PHASE, SUBJECT_MODE } from "./case-table.ts";
import { CAR_LINGER_SECONDS, ESCORT_ARRIVE, ESCORT_SECONDS, ESCORT_SPEED, FOOT_COP_COUNT, GRIP_SECONDS, MAX_PATROL_CARS, PATROL_COPS } from "./crime-constants.ts";
import { footX, harness, KERB_CAR_OFFSET, kerbCar, NODE_SPACING, runFor, runUntil, STATION_X, type Harness } from "./crime-fixture.test-util.ts";
import type { FakeStreet } from "./crime-street.test-util.ts";
import { COP_MODE } from "./foot-cops.ts";

const CRIMINAL = 1;
const WALKER = 2;
const CRIME_X = 20;
const CAR_CRIME_X = 60;
const CROSSING_X = 65;
/** The station's door on the line city, and the least a cuffed suspect takes to be walked to it (s) from where she is cuffed. */
const walkSeconds = (fromX: number): number => (STATION_X - fromX - ESCORT_ARRIVE) / ESCORT_SPEED;

/** The harness's street, which a row that asks for cars has. */
function streetOf(run: Harness): FakeStreet {
  const { street } = run;
  must(street, "the harness has a street");
  return street;
}

/** A crime at x = 20 with a cop standing on it and a police station down the street: the cuffs go on at the first poll. */
function arrestWithStation(): Harness {
  const run = harness([CRIME_X, 0, 0], { station: true });
  run.offences.x[CRIMINAL] = CRIME_X;
  run.offences.commitCrime(CRIMINAL);
  return run;
}

/** A crime at x = 60 with a cop standing on it, and a patrol car that reaches the scene before the cuffs are on. */
function arrestWithCar(): Harness {
  const run = harness([CAR_CRIME_X, 0, 0], { station: true, withCars: true });
  streetOf(run).leaseAt = { x: CAR_CRIME_X, z: -20, yaw: 0 };
  run.offences.x[CRIMINAL] = CAR_CRIME_X;
  run.offences.commitCrime(CRIMINAL);
  return run;
}

describe("an arrest on a map with a police station", () => {
  it("when the cuffs go on, then the host's bust is not raised yet: she is led along the street past the six seconds a street arrest lasts", () => {
    const run = arrestWithStation();
    runFor(run, GRIP_SECONDS + ESCORT_SECONDS + 4);
    expect(run.busts, "busts raised").toHaveLength(0);
    expect(run.scene.foot.table.mode[0], "she is being led away").toBe(SUBJECT_MODE.escorted);
    expect(run.poses.shown[CRIMINAL], "still on the street").toBe(1);
    expect(run.poses.activity[CRIMINAL], "cuffed").toBe(ACTIVITY.cuffed);
  });

  it("when she is walked the whole way, then the bust is raised with her cop at the station's door, after a walk's time, and she is gone from the street and the case closes", () => {
    const run = arrestWithStation();
    runUntil(run, 2 * walkSeconds(CRIME_X), () => run.busts.length > 0);
    expect(run.busts, "busts raised").toHaveLength(1);
    expect(run.busts[0]!.resident, "who").toBe(CRIMINAL);
    expect(run.busts[0]!.seconds, "after the walk's time at the least").toBeGreaterThan(walkSeconds(CRIME_X));
    const { table } = run.scene.foot;
    expect(footX(run, table.holder[0]!), "her cop stands at the door").toBeGreaterThanOrEqual(STATION_X - ESCORT_ARRIVE);
    runFor(run, 1);
    expect(run.poses.shown[CRIMINAL], "gone from the street").toBe(0);
    expect(table.phase[0], "the case is closed").toBe(CASE_PHASE.free);
  });

  it("when the cuffs go on with no one left to catch, then the case's other cop goes back to patrol while hers leads her away", () => {
    const run = arrestWithStation();
    const { cops, table } = run.scene.foot;
    runFor(run, 1);
    expect(cops.caseOf[1], "the second cop answered the case").toBe(0);
    runFor(run, GRIP_SECONDS + 1);
    expect(table.mode[0], "she is led away").toBe(SUBJECT_MODE.escorted);
    expect(cops.mode[1], "the second cop is back on patrol").toBe(COP_MODE.patrol);
    expect(cops.caseOf[1], "no longer on the case").toBe(-1);
    expect(cops.mode[table.holder[0]!], "hers leads her").toBe(COP_MODE.escort);
  });

  it("when a cop stops a jaywalker, then he says his piece where she is and nobody is led to the station", () => {
    const run = harness([40, 0, 0], { station: true });
    run.offences.x[WALKER] = CROSSING_X;
    run.signals.against = true;
    runUntil(run, ESCORT_SECONDS + 4, () => run.jaywalks.length > 0);
    expect(run.jaywalks.map((stop) => stop.resident).join(","), "the jaywalker").toBe(String(WALKER));
    const { table } = run.scene.foot;
    let led = 0;
    runUntil(run, 2 * walkSeconds(CROSSING_X), () => {
      if (table.mode[0] === SUBJECT_MODE.escorted) led++;
      return false;
    });
    expect(led, "steps she was led away").toBe(0);
    expect(run.busts, "no bust").toHaveLength(0);
  });
});

describe("an arrest by a case whose patrol car has come, on a map with a police station", () => {
  it("when she is cuffed, then her cop opens the car's driver's door, she gets in by it and he after her, the door open between them, and they are off the street once he has shut it", () => {
    const run = arrestWithCar();
    const street = streetOf(run);
    const { table, cops } = run.scene.foot;
    runUntil(run, 20, () => table.mode[0] === SUBJECT_MODE.boarding);
    expect(table.mode[0], "she is getting in").toBe(SUBJECT_MODE.boarding);
    runFor(run, 0.5);
    expect(run.scene.copPoses.activity[table.holder[0]!], "he is at the handle").toBe(ACTIVITY.carIn);
    expect(run.poses.activity[CRIMINAL], "she stands by, cuffed").toBe(ACTIVITY.cuffed);
    runFor(run, 1);
    expect(run.poses.activity[CRIMINAL], "she gets in").toBe(ACTIVITY.carInLed);
    expect(run.scene.copPoses.activity[table.holder[0]!], "he stands clear").toBe(ACTIVITY.none);
    const { seats, tubs } = CAR_STYLES.police;
    for (const [who, poses, row] of [["she", run.poses, CRIMINAL], ["he", run.scene.copPoses, table.holder[0]!]] as const) {
      expect(poses.surfaceY[row], `${who} sits down on the patrol car's seat, not on the ground`).toBeCloseTo(seats.front[1] - CAR_DOOR.hipOverSeat, 5);
      expect(poses.floorY[row], `${who} steps up onto its floor`).toBeCloseTo(tubs[0]![2] + CAR_DOOR.soleOverFloor, 5);
    }
    expect(run.poses.x[CRIMINAL], "at the driver's door").toBeCloseTo(street.snaps[0]!.x + street.doorBeside, 1);
    expect(run.poses.z[CRIMINAL], "on its spot, not by the hood").toBeCloseTo(street.snaps[0]!.z, 1);
    expect(street.doorRadians[0], "the door is wide open").toBeCloseTo(CAR_DOOR.openRad, 5);
    expect(run.busts, "busts raised").toHaveLength(0);
    runFor(run, 1);
    expect(run.scene.copPoses.activity[table.holder[0]!], "he gets in after her").toBe(ACTIVITY.carIn);
    runFor(run, PAIR_SECONDS.boarding - 2);
    expect(table.mode[0], "she is in the car").toBe(SUBJECT_MODE.conveyed);
    expect(run.poses.shown[CRIMINAL], "off the street").toBe(0);
    expect(cops.onStreet(table.holder[0]!), "her cop with her").toBe(false);
    expect(street.doorRadians[0], "the door is shut").toBe(0);
  });

  it("when the car drives to the station, then its siren is off, and there they get out and walk in at the door, where the bust is raised with her cop", () => {
    const run = arrestWithCar();
    const street = streetOf(run);
    const { table } = run.scene.foot;
    runUntil(run, 60, () => table.mode[0] === SUBJECT_MODE.conveyed);
    expect(street.sirens[0], "siren off on the way").toBe(false);
    expect(street.redirects.at(-1)!.x, "the car was sent to the station's door").toBe(STATION_X);
    runUntil(run, 60, () => table.mode[0] === SUBJECT_MODE.alighting);
    expect(table.mode[0], "she is getting out").toBe(SUBJECT_MODE.alighting);
    expect(street.snaps[0]!.x, "the car is at the station").toBeCloseTo(STATION_X, 0);
    runFor(run, 1);
    expect(run.scene.copPoses.activity[table.holder[0]!], "he gets out first").toBe(ACTIVITY.carOut);
    expect(run.poses.activity[CRIMINAL], "her clip").toBe(ACTIVITY.carOutLed);
    expect(run.busts, "busts raised").toHaveLength(0);
    runUntil(run, 60, () => run.busts.length > 0);
    expect(run.busts, "busts raised").toHaveLength(1);
    expect(run.busts[0]!.seconds, "sooner than the whole walk would take").toBeLessThan(walkSeconds(CAR_CRIME_X));
  });

  it("when the arrest is over, then the case's car is put away in a few seconds", () => {
    const run = arrestWithCar();
    const street = streetOf(run);
    runUntil(run, 60, () => run.busts.length > 0);
    expect(street.released, "not put away yet").toHaveLength(0);
    runFor(run, CAR_LINGER_SECONDS + 1);
    expect(street.released, "put away").toContain(0);
  });

  it("when the car finds no way to the station, then she is walked there instead", () => {
    const run = arrestWithCar();
    const street = streetOf(run);
    street.redirect = () => false;
    runUntil(run, 2 * walkSeconds(CAR_CRIME_X), () => run.busts.length > 0);
    expect(run.busts, "busts raised").toHaveLength(1);
    expect(run.busts[0]!.seconds, "after the walk's time at the least").toBeGreaterThan(walkSeconds(CAR_CRIME_X) - ESCORT_SECONDS);
  });
});

describe("given a patrol car parked at the kerb of the sidewalk an arrested civilian and her cop are on", () => {
  /** The car's half width and half length (m). */
  const [HALF_WIDTH, HALF_LENGTH] = [0.78, 2.2];

  it("when they walk to it and, at the station, from it, then they go round it, neither ever in its outline, and come to its door without a jump (they walked through it, 0.78 m deep, and jumped the last 2 m)", () => {
    const parked = { x: CRIME_X + 12 };
    const run = harness([CRIME_X, 0, 0], { station: true, rides: kerbCar(parked) });
    run.offences.x[CRIMINAL] = CRIME_X;
    run.offences.commitCrime(CRIMINAL);
    const { table, walkers, arrests } = run.scene.foot;
    const [COP, HER] = [0, FOOT_COP_COUNT];
    const read = { deepest: -Infinity, longest: 0, x: Number.NaN, z: Number.NaN };
    /** Runs until the suspect has been in `mode` for `seconds`: the deepest either is in the car's outline on foot, and the cop's longest step. */
    const walkUntil = (mode: number, seconds = 0): void => {
      Object.assign(read, { deepest: -Infinity, longest: 0, x: walkers.x[COP]!, z: walkers.z[COP]! });
      runUntil(run, 60, () => {
        if (table.mode[0] === SUBJECT_MODE.escorted) for (const walker of [COP, HER]) read.deepest = Math.max(read.deepest, Math.min(HALF_LENGTH - Math.abs(walkers.x[walker]! - parked.x), HALF_WIDTH - Math.abs(walkers.z[walker]! + KERB_CAR_OFFSET)));
        read.longest = Math.max(read.longest, hypot2(walkers.x[COP]! - read.x, walkers.z[COP]! - read.z));
        read.x = walkers.x[COP]!;
        read.z = walkers.z[COP]!;
        return table.mode[0] === mode && run.scene.foot.seconds - table.since[0]! >= seconds;
      });
      expect(table.mode[0], "how it goes on").toBe(mode);
    };
    walkUntil(SUBJECT_MODE.escorted);
    walkUntil(SUBJECT_MODE.boarding, 0.4);
    expect(read.deepest, "to the car: the deepest in its outline (m)").toBeLessThan(0);
    expect(read.longest, "to the car: his longest step (m)").toBeLessThan(0.3);
    runUntil(run, PAIR_SECONDS.boarding + 1, () => table.mode[0] === SUBJECT_MODE.conveyed);
    parked.x = STATION_X - 6;
    // Let out in the second it drove off, they would have had no ride and be led on from where they got in.
    runFor(run, 5);
    arrests.alight(0, run.scene.foot.seconds);
    runUntil(run, PAIR_SECONDS.alighting + 1, () => table.mode[0] === SUBJECT_MODE.escorted);
    expect(walkers.x[COP], "they get out at the station").toBeGreaterThan(STATION_X - 12);
    walkUntil(SUBJECT_MODE.free);
    expect(read.deepest, "from the car: the deepest in its outline (m)").toBeLessThan(0);
    expect(run.busts, "she is at the station").toHaveLength(1);
  });
});

describe("the foot cops' own patrol cars, on a map with a police station", () => {
  /** Three cars may be leased for the cops, and any case's car is a long way off: the crime at x = 20 has no car at its scene for a good while. */
  function homeRun(): Harness {
    const run = harness([CRIME_X, 0, 0], { station: true, withCars: true });
    const street = streetOf(run);
    street.homeCars = 3;
    street.leaseAt = { x: -300, z: 0, yaw: Math.PI / 2 };
    return run;
  }

  it("when the law starts, then each foot cop has a car of his own, siren off, sent to the kerb by his beat's start", () => {
    const run = homeRun();
    const street = streetOf(run);
    runFor(run, 1);
    expect(street.leases, "cars leased").toBe(PATROL_COPS);
    for (let cop = 0; cop < PATROL_COPS; cop++) {
      expect(street.tripX[cop], `where cop ${cop}'s car is sent`).toBe(run.scene.foot.cops.homeNode(cop) * NODE_SPACING);
      expect(street.sirens[cop], `cop ${cop}'s siren`).toBeFalsy();
    }
  });

  // mutation: sed -i 's/      if (gap >= bestGap || (atScene/      if (gap >= -1 || (atScene/' src/game/ai/openworld-crime/patrol-cars.ts
  it("when a cop makes an arrest with no case car at the scene, then a cop's parked car is called to him and takes her to the station", () => {
    const run = homeRun();
    const street = streetOf(run);
    run.offences.x[CRIMINAL] = CRIME_X;
    run.offences.commitCrime(CRIMINAL);
    const { table } = run.scene.foot;
    runUntil(run, 40, () => table.mode[0] === SUBJECT_MODE.boarding);
    expect(table.mode[0], "she is getting in").toBe(SUBJECT_MODE.boarding);
    expect(table.carOf[0], "a cop's own car (slots after the case cars)").toBeGreaterThanOrEqual(MAX_PATROL_CARS);
    expect(street.snaps[street.redirects.find((call) => call.x === CRIME_X)?.handle ?? 0]!.x, "the car was called to where they stand").toBeGreaterThan(CRIME_X - 5);
    runUntil(run, 90, () => run.busts.length > 0);
    expect(run.busts, "busts raised at the station").toHaveLength(1);
  });
});

describe("given an arrest and how far it is to the police station", () => {
  /** She is cuffed at x = `at` with a police car standing by; run until she is at the station. */
  function takenFrom(at: number): Harness {
    const run = harness([at, 0, 0], { station: true, withCars: true });
    streetOf(run).leaseAt = { x: at, z: -20, yaw: 0 };
    run.offences.x[CRIMINAL] = at;
    run.offences.commitCrime(CRIMINAL);
    runUntil(run, 2 * walkSeconds(at) + 60, () => run.busts.length > 0);
    expect(run.busts, "she is at the station").toHaveLength(1);
    return run;
  }

  // mutation: sed -i 's/^export const RIDE_FROM = 120;/export const RIDE_FROM = 60;/' src/game/ai/openworld-crime/crime-constants.ts
  it("when it is a block, then they walk though a car stands there; when it is farther, they ride", () => {
    const near = takenFrom(90);
    expect(near.rodes, "rides for 110 m").toHaveLength(0);
    const far = takenFrom(60);
    expect(far.rodes, "rides for 140 m").toHaveLength(1);
  });

  // mutation: sed -i 's/    if (best < 0) best = this.begin(PATROL_MODE.called, x, z, seconds);/    if (best < 0) return -1;/' src/game/ai/openworld-crime/patrol-cars.ts
  it("when it is far and every police car is away, then the two wait where she was cuffed, a car comes from the station without its siren, and they ride", () => {
    const run = harness([CAR_CRIME_X, 0, 0], { station: true, withCars: true });
    const street = streetOf(run);
    street.leaseAt = { x: STATION_X, z: -20, yaw: 0 };
    // None could be sent to the scene; one is back by the time she is cuffed.
    street.pool = 0;
    run.offences.x[CRIMINAL] = CAR_CRIME_X;
    run.offences.commitCrime(CRIMINAL);
    const { table } = run.scene.foot;
    runUntil(run, 40, () => table.mode[0] === SUBJECT_MODE.gripped);
    expect(street.leases, "control: cars sent to the scene").toBe(0);
    street.pool = Infinity;
    runUntil(run, 40, () => table.mode[0] === SUBJECT_MODE.escorted);
    const waitX = footX(run, table.holder[0]!);
    runFor(run, 3);
    expect(street.leases, "cars sent for").toBe(1);
    expect(street.sirens[0], "its siren").toBe(false);
    expect(hypot2(street.snaps[0]!.vx, street.snaps[0]!.vz), "still on its way (m/s)").toBeGreaterThan(0);
    expect(footX(run, table.holder[0]!), "they wait").toBeCloseTo(waitX, 1);
    runUntil(run, walkSeconds(CAR_CRIME_X), () => run.busts.length > 0);
    expect(run.busts.map((arrest) => arrest.resident).join(), "at the station before a walk would be").toBe(String(CRIMINAL));
    expect(run.rodes, "by car").toHaveLength(1);
  });
});
