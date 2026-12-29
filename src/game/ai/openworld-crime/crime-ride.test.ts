import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { must } from "../../kernel/must.test-util.ts";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { PAIR_SECONDS } from "./car-boarding.ts";
import { CaseTable, CASE_PHASE, SUBJECT_MODE } from "./case-table.ts";
import { BESIDE_COP, CAR_LINGER_SECONDS, CONVEY_GIVE_UP_SECONDS, ESCORT_ARRIVE, ESCORT_SECONDS, ESCORT_SPEED, FOOT_HOLD_REACH, MAX_PATROL_CARS } from "./crime-constants.ts";
import { harness, kerbCar, KNOCKED_OUT, runFor, runUntil, STATION_X, type Harness } from "./crime-fixture.test-util.ts";
import type { FakeStreet } from "./crime-street.test-util.ts";
import { COP_MODE } from "./foot-cops.ts";

const PLAYER_X = 65;
/** Near enough to the station to be walked there. */
const NEAR_X = 95;
/** The station's door on the line city, and the least a cop takes to walk a prisoner from the player's spot to it (s). */
const walkSeconds = (fromX: number): number => (STATION_X - fromX - ESCORT_ARRIVE) / ESCORT_SPEED;
/** The longest any stage of the custody takes in these rows (s). */
const STAGE_LIMIT_SECONDS = 60;
/** The yaw the fake street gives a person at a car's driver's door (facing the car). */
const DOOR_YAW = -Math.PI / 2;

function streetOf(run: Harness): FakeStreet {
  const { street } = run;
  must(street, "the harness has a street");
  return street;
}

/** The cop's car that takes the player: the street leases the cops' cars in cop order, so the one in slot `MAX_PATROL_CARS + k` of the law is car `k` of its list. */
function ridesIn(run: Harness): number {
  return run.scene.foot.table.carOf[0]! - MAX_PATROL_CARS;
}

/** The player standing on the crossing at x = 65 against the signal, a foot cop at x = 40 who sees him; `homeCars` of the cops have a patrol car of their own, which appears 300 m west (0: the police have no cars at all). */
function standingBeforeCop(options: { station: boolean; homeCars: number }): Harness {
  const run = harness([40, 0, 0], { station: options.station, withCars: options.homeCars > 0 });
  run.signals.against = true;
  run.scene.setFoot(true, PLAYER_X, 0, 1, 0, 0);
  if (options.homeCars === 0) return run;
  const street = streetOf(run);
  street.homeCars = options.homeCars;
  street.leaseAt = { x: -300, z: 0, yaw: Math.PI / 2 };
  return run;
}

/** Runs until the hold is full and his cop has him. */
function untilBusted(run: Harness): void {
  untilMode(run, SUBJECT_MODE.escorted);
}

/** Runs until the player's slot is in `mode`. */
function untilMode(run: Harness, mode: number): void {
  runUntil(run, STAGE_LIMIT_SECONDS, () => run.scene.foot.table.mode[0] === mode);
  expect(run.scene.foot.table.mode[0], "the stage was reached").toBe(mode);
}

function untilDelivered(run: Harness, seconds = STAGE_LIMIT_SECONDS): void {
  runUntil(run, seconds, () => run.footDelivered.length > 0);
  expect(run.footDelivered, "he was set down").toHaveLength(1);
}

describe("given the player on foot held the whole hold beside a cop with a patrol car of his own, on a map with a police station", () => {
  it("when the hold is full, then the engine is told once and his cop leads him away, no longer on patrol", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    untilBusted(run);
    runFor(run, 0.2);
    const { table, cops } = run.scene.foot;
    expect(run.footBusts, "the engine was told").toHaveLength(1);
    expect(run.footBusts[0]!, "after the cops came and held him").toBeGreaterThan(12);
    expect(table.mode[0], "he is led away").toBe(SUBJECT_MODE.escorted);
    expect(cops.mode[table.holder[0]!], "his cop leads him").toBe(COP_MODE.escort);
  });

  it("when his cop has him, then the pursuit strip is gone: there is no hold left to fill", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    const strip = { cops: 0, hold: 0, left: 0 };
    runFor(run, 3);
    expect(run.scene.footChaseOf(strip), "chased before the hold is full").toBe(true);
    untilBusted(run);
    runFor(run, 0.2);
    expect(run.scene.footChaseOf(strip), "no strip in custody").toBe(false);
  });

  it("when his cop leads him to the car, then the engine is told each step where, from beside the cop to the car's driver's door", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    untilBusted(run);
    untilMode(run, SUBJECT_MODE.boarding);
    // By then the two have taken their places by the door from where they came to it.
    runFor(run, 0.5);
    const street = streetOf(run);
    const car = street.snaps[ridesIn(run)]!;
    const first = run.footLed[0]!;
    const last = run.footLed.at(-1)!;
    expect(first.x, "led from where he stood").toBeGreaterThan(PLAYER_X - FOOT_HOLD_REACH * 2);
    expect(first.x, "led from where he stood").toBeLessThan(PLAYER_X + FOOT_HOLD_REACH * 2);
    // At his cop's right: he stood at his left, by the hood, and got in through it.
    expect(last.x, "ends beside the driver's door").toBeCloseTo(car.x + street.doorBeside - BESIDE_COP * detCos(DOOR_YAW), 1);
    expect(last.z, "ends on the tail's side of the driver's door").toBeCloseTo(car.z + BESIDE_COP * detSin(DOOR_YAW), 1);
  });

  it("when he is led and then gets into the car, then his cop acts the escort and the car-in clips", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    untilBusted(run);
    runFor(run, 0.5);
    const cop = run.scene.foot.table.holder[0]!;
    expect(run.scene.copPoses.activity[cop], "leading him").toBe(ACTIVITY.escorting);
    untilMode(run, SUBJECT_MODE.boarding);
    runFor(run, 0.5);
    expect(run.scene.copPoses.activity[cop], "getting into the car with him").toBe(ACTIVITY.carIn);
  });
});

describe("given the player on foot and his cop who have just got into the cop's patrol car", () => {
  it("when he is through its door, then the engine is told which car has him, once, before his cop gets in after him, and once both are in the cop is off the street with the case still open", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    untilBusted(run);
    untilMode(run, SUBJECT_MODE.boarding);
    const { table, cops } = run.scene.foot;
    const car = ridesIn(run);
    expect(run.footTaken, "not aboard yet").toHaveLength(0);
    runUntil(run, PAIR_SECONDS.boarding, () => run.footTaken.length > 0);
    expect(run.footTaken[0], "the car that has him, by its place in the engine's list").toBe(car);
    expect(cops.onStreet(table.holder[0]!), "his cop is still outside").toBe(true);
    runFor(run, 0.2);
    expect(run.scene.copPoses.activity[table.holder[0]!], "his cop stands clear of the door").toBe(ACTIVITY.none);
    untilMode(run, SUBJECT_MODE.conveyed);
    runFor(run, 0.2);
    expect(run.footTaken, "told once").toHaveLength(1);
    expect(cops.onStreet(table.holder[0]!), "his cop rides with him").toBe(false);
    expect(table.phase[0], "the case is open until he is set down").not.toBe(CASE_PHASE.free);
    expect(run.footDelivered, "not set down yet").toHaveLength(0);
  });

  it("when the ride has been ended short of the station, the car braked to a stand for it, then the cop's car drives off again once they are out", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    untilBusted(run);
    untilMode(run, SUBJECT_MODE.conveyed);
    const street = streetOf(run);
    const car = ridesIn(run);
    street.tripX[car] = 1e6;
    runUntil(run, CONVEY_GIVE_UP_SECONDS + 10, () => run.scene.foot.table.mode[0] === SUBJECT_MODE.alighting);
    const snap = street.snaps[car]!;
    runFor(run, 1);
    expect(hypot2(snap.vx, snap.vz), "it stands while they get out (m/s)").toBe(0);
    runUntil(run, STAGE_LIMIT_SECONDS, () => hypot2(snap.vx, snap.vz) > 5);
    expect(hypot2(snap.vx, snap.vz), "on its way again (m/s)").toBeGreaterThan(5);
  });

  it("when the traffic has the cop's parked car towed, then he gets another of his own (he had none from then on, and gave his orders to whichever car stood for it next)", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    runFor(run, 1);
    const street = streetOf(run);
    expect(street.leases, "control: one for each cop").toBe(3);
    street.gone.add(1);
    street.snaps[1]!.alive = false;
    runFor(run, CAR_LINGER_SECONDS + 1);
    expect(street.released, "the towed one is let go").toEqual([1]);
    expect(street.leases, "and another leased").toBe(4);
  });

  it("when a player has taken the cop's parked car and the pool has only the cars a call needs left, then the cop goes without (he got one of those, and after two thefts nobody was ever chased again)", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    runFor(run, 1);
    const street = streetOf(run);
    street.gone.add(1);
    street.homeCars = 2;
    runFor(run, CAR_LINGER_SECONDS + 1);
    expect(street.released, "control: the taken one is let go").toEqual([1]);
    expect(street.leases, "no other in its place").toBe(3);
  });
});

describe("given the player on foot in the cop's patrol car, which finds no way to the station", () => {
  it("when he has been let out of it again, then nobody walks him so far: his cop strikes him down, and he is set down at the station's door, not where the car stood", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    untilBusted(run);
    untilMode(run, SUBJECT_MODE.boarding);
    streetOf(run).redirect = () => false;
    runUntil(run, PAIR_SECONDS.boarding, () => run.footTaken.length > 0);
    const ledBefore = run.footLed.length;
    runFor(run, PAIR_SECONDS.boarding);
    expect(run.scene.foot.table.mode[0], "getting out again").toBe(SUBJECT_MODE.alighting);
    expect(run.footLed, "aboard till then: led nowhere").toHaveLength(ledBefore);
    untilDelivered(run, PAIR_SECONDS.alighting + 2.5);
    expect(run.footClimbs.at(-1), "struck down").toBe(KNOCKED_OUT);
    expect(run.footDelivered[0]!.x, "at the station's door").toBeGreaterThanOrEqual(STATION_X - ESCORT_ARRIVE - BESIDE_COP);
  });
});

describe("given a peer that hears the player on foot let out of a patrol car", () => {
  /** The player taken into a car that says it drives off, let out of it `rideSeconds` later; run until the two are out. */
  function letOutAfter(rideSeconds: number): Harness {
    const run = harness([40, 0, 0], { station: true, rides: kerbCar({ x: 52 }) });
    run.signals.against = true;
    run.scene.setFoot(true, PLAYER_X, 0, 1, 0, 0);
    untilBusted(run);
    untilMode(run, SUBJECT_MODE.conveyed);
    runFor(run, rideSeconds);
    run.scene.foot.arrests.alight(0, run.scene.foot.seconds);
    runFor(run, PAIR_SECONDS.alighting + 0.5);
    return run;
  }

  it("when that is the second it drove off, the car having found no way, or after a ride, then he is not left by the car: he is led on, and set down once, at the station's door", () => {
    for (const rideSeconds of [0, 5]) {
      const run = letOutAfter(rideSeconds);
      expect(run.scene.foot.table.mode[0], `after ${rideSeconds} s: led on`).toBe(SUBJECT_MODE.escorted);
      expect(run.footDelivered, `after ${rideSeconds} s: not set down yet`).toHaveLength(0);
      untilDelivered(run, 2 * walkSeconds(52));
      expect(run.footDelivered[0]!.x, `after ${rideSeconds} s: at the station's door`).toBeGreaterThanOrEqual(STATION_X - ESCORT_ARRIVE - BESIDE_COP);
      runFor(run, 5);
      expect(run.footDelivered, `after ${rideSeconds} s: set down once`).toHaveLength(1);
    }
  });
});

describe("given the patrol car that has the player on foot, come to the station", () => {
  // mutation: sed -i 's/^    this.roundsCar\[slot\] = 1;/    if (table.isPlayerSlot(slot)) { this.hooks.raise(0, slot); this.finishCustody(slot, cop, seconds); }/' src/game/ai/openworld-crime/arrests.ts
  it("when they have got out, then his cop walks him round the car to the station's door, as he does a resident, and he is set down there, once, with no bust of a resident, the case closed and his cop back on patrol", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    untilBusted(run);
    untilMode(run, SUBJECT_MODE.alighting);
    const car = streetOf(run).snaps[ridesIn(run)]!;
    const alightedAt = run.now;
    const ledBefore = run.footLed.length;
    untilDelivered(run);
    const { table, cops } = run.scene.foot;
    const set = run.footDelivered[0]!;
    expect(run.now - alightedAt, "after both were out, the door shut, and a walk").toBeGreaterThan(PAIR_SECONDS.alighting);
    expect(run.footLed.length, "led on foot from the car").toBeGreaterThan(ledBefore);
    expect(hypot2(set.x - STATION_X, set.z), "how far from the station's door (m)").toBeLessThanOrEqual(ESCORT_ARRIVE + BESIDE_COP);
    expect(car.x, "the car is at the station").toBeCloseTo(STATION_X, 0);
    expect(run.busts, "no resident was busted").toHaveLength(0);
    runFor(run, 0.2);
    expect(run.footDelivered, "set down once").toHaveLength(1);
    expect(table.phase[0], "the case is closed").toBe(CASE_PHASE.free);
    expect(cops.mode[0], "his cop is on patrol again").toBe(COP_MODE.patrol);
  });
});

describe("given the player on foot held by a cop near the station, where the police have no cars", () => {
  it("when the cop walks him to the station's door, then nobody takes him by car, and he is set down at the door after a walk's time, with no shortcut", () => {
    const run = harness([NEAR_X - 25, 0, 0], { station: true });
    run.scene.setFoot(true, NEAR_X, 0, 1, 0, 0);
    runFor(run, 0.1);
    run.scene.playerFought(run.now);
    untilBusted(run);
    const heldAt = run.now;
    untilDelivered(run, 2 * walkSeconds(NEAR_X));
    expect(run.now - heldAt, "after the walk's time at the least").toBeGreaterThan(walkSeconds(NEAR_X + FOOT_HOLD_REACH));
    expect(run.footTaken, "never aboard a car").toHaveLength(0);
    expect(run.footClimbs, "never struck").toHaveLength(0);
    expect(run.footLed.length, "led all the way").toBeGreaterThan(walkSeconds(NEAR_X + FOOT_HOLD_REACH) * 5);
    expect(run.footDelivered[0]!.x, "at the station's door").toBeGreaterThanOrEqual(STATION_X - ESCORT_ARRIVE - BESIDE_COP);
    expect(run.footDelivered[0]!.letGo, "brought there").toBe(false);
  });
});

describe("given the player on foot held by a cop on a map with no police station", () => {
  it("when his cop has led him a few metres along the street, then he is set down there", () => {
    const run = standingBeforeCop({ station: false, homeCars: 0 });
    untilBusted(run);
    const heldAt = run.now;
    untilDelivered(run, ESCORT_SECONDS + 4);
    expect(run.now - heldAt, "after the walk along the street").toBeGreaterThan(ESCORT_SECONDS - 1);
    expect(run.footTaken, "never aboard a car").toHaveLength(0);
  });
});

describe("given the player on foot being led away by his cop", () => {
  it("when a car runs his cop down on the way, then he is set down where he stood with the cop and the case closes", () => {
    const run = standingBeforeCop({ station: true, homeCars: 3 });
    untilBusted(run);
    runFor(run, 3);
    const { table, cops } = run.scene.foot;
    const cop = table.holder[0]!;
    expect(run.footDelivered, "still in custody").toHaveLength(0);
    run.scene.foot.knockCop(cop, run.now);
    runFor(run, 0.2);
    expect(run.footDelivered, "let go").toHaveLength(1);
    expect(run.footDelivered[0]!.letGo, "told as let go, not as brought there").toBe(true);
    expect(cops.mode[cop], "the cop is down").toBe(COP_MODE.down);
    expect(table.phase[0], "the case is closed").toBe(CASE_PHASE.free);
  });
});

describe("given a case table whose first hold was nobody's", () => {
  it("when the next resident is held, then she takes the first place: the player's custody has no row to keep out of the crowd", () => {
    const table = new CaseTable(4);
    table.hold(-1, 1);
    table.hold(3, 2);
    expect(table.heldResident[0], "the first place").toBe(3);
  });
});
