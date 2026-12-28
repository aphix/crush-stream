import { describe, expect, it } from "vitest";
import { must } from "../../kernel/must.test-util.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { playerSubject } from "../civilians/civilian-constants.ts";
import { CHASE_STEP, RUNG } from "./chase-ladder.ts";
import { SUBJECT_MODE } from "./case-table.ts";
import { COP_DAZED_SECONDS, FOOT_COP_COUNT, MAX_PATROL_CARS, ROUND_THE_WRECK_SECONDS, WRECK_STANDS_SECONDS } from "./crime-constants.ts";
import { harness, NODE_SPACING, runFor, runUntil, STEP_SECONDS, type Harness } from "./crime-fixture.test-util.ts";
import type { FakeStreet } from "./crime-street.test-util.ts";
import type { Nerve } from "./offence-source.ts";

const CRIMINAL = 1;
const CRIME_X = 60;
const CAR = 0;
const HOME_NODE = 11;
const HOME_X = HOME_NODE * NODE_SPACING;
const STAGE_LIMIT_SECONDS = 120;
/** One who goes at the first chance, one who goes when her cop is on the other side, and one who stays. */
const WILD: Partial<Nerve> = { thrill: 1, discipline: 0, aggression: 1 };
const SLY: Partial<Nerve> = { thrill: 0.6, discipline: 0, aggression: 0.2 };
const MEEK: Partial<Nerve> = { thrill: 0, discipline: 1, aggression: 0 };
/** What the ride does (m/s): a speed whose dead stop dazes a cop, and one whose hurts him. */
const DAZING_SPEED = 7;
const HURTING_SPEED = 12;
/** Law steps a car takes to stand: against a wall, and on its brakes. */
const WALL = 1;
const BRAKES = 20;

function streetOf(run: Harness): FakeStreet {
  const { street } = run;
  must(street, "the harness has a street");
  return street;
}

function untilMode(run: Harness, mode: number): void {
  const { table } = run.scene.foot;
  runUntil(run, STAGE_LIMIT_SECONDS, () => table.mode[0] === mode);
  expect(table.mode[0], "control: the stage was reached").toBe(mode);
}

/** The criminal, made of `nerve`, in a patrol car on her way to the station; the police have `cars` of them, and every cop but hers is too far off to matter. */
function aboard(nerve: Partial<Nerve>, cars = 1): Harness {
  const run = harness([CRIME_X, 0, 0], { station: true, withCars: true });
  streetOf(run).leaseAt = { x: CRIME_X, z: -20, yaw: 0 };
  streetOf(run).pool = cars;
  Object.assign(run.offences.nerves[CRIMINAL]!, nerve);
  run.offences.homes[CRIMINAL] = HOME_NODE;
  run.offences.x[CRIMINAL] = CRIME_X;
  run.offences.commitCrime(CRIMINAL);
  untilMode(run, SUBJECT_MODE.conveyed);
  const { table, walkers } = run.scene.foot;
  for (let cop = 0; cop < FOOT_COP_COUNT; cop++) if (cop !== table.holder[0]) walkers.place(cop, -1000, 0);
  return run;
}

/** Car `car` gathers `speed` m/s along the street as cars do, then loses all but `left` of it within `steps` law steps. */
function rideAndStop(run: Harness, speed: number, steps: number, left = 0, car = CAR): void {
  const street = streetOf(run);
  const snap = street.snaps[car]!;
  street.tripX[car] = Number.NaN;
  for (snap.vx = 0; snap.vx < speed; snap.vx = Math.min(speed, snap.vx + 1)) runFor(run, STEP_SECONDS);
  for (let step = 1; step <= steps; step++) {
    snap.vx = speed + ((left - speed) * step) / steps;
    runFor(run, STEP_SECONDS);
  }
}

describe("given an arrested civilian in a patrol car on its way to the station", () => {
  // mutation: sed -i 's/^export const HARD_BLOW = 4.5;/export const HARD_BLOW = 0.4;/' src/game/ai/openworld-crime/crime-constants.ts
  it.each([
    ["hits a wall and stands", HURTING_SPEED, WALL, 0, 1],
    ["hits it slower and stands", DAZING_SPEED, WALL, 0, 1],
    ["brakes for a red light and stands", HURTING_SPEED, BRAKES, 0, 0],
    ["bumps into a queue at a walk and stands", 4, WALL, 0, 0],
    ["takes a hard blow and drives on", HURTING_SPEED, WALL, 5, 0],
  ])("when it %s, then the law calls it a wreck only after a hard blow it stands still from", (_what, speed, steps, left, wrecks) => {
    const run = aboard(MEEK);
    rideAndStop(run, speed, steps, left);
    runFor(run, WRECK_STANDS_SECONDS + 1);
    expect(run.wreckeds.map((wreck) => `${wreck.resident} in ${wreck.car}`).join(), "wrecks told").toBe(wrecks === 0 ? "" : `${CRIMINAL} in ${CAR}`);
  });
});

describe("given a patrol car that has crashed with an arrested civilian in it", () => {
  // mutation: sed -i 's/^  if (unit >= share) return BREAK.stays;/  return BREAK.stays;/' src/game/ai/openworld-crime/suspect-will.ts
  it("when she is a wild one and her cop is hurt, then she is out by the far door at once, runs to her own door and has got away, and nobody was arrested", () => {
    const run = aboard(WILD);
    const { walkers, table, cops } = run.scene.foot;
    const cop = table.holder[0]!;
    rideAndStop(run, HURTING_SPEED, WALL);
    untilMode(run, SUBJECT_MODE.fleeing);
    expect(cops.onStreet(cop), "control: her cop still sits in it").toBe(false);
    expect(run.brokeOuts.map((who) => who.resident).join(), "the host's word").toBe(String(CRIMINAL));
    const car = streetOf(run).snaps[CAR]!;
    expect((walkers.x[FOOT_COP_COUNT]! - car.x) * (walkers.x[cop]! - car.x), "she and he are on two sides of the car").toBeLessThan(0);
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.gotAways.length > 0);
    expect(run.gotAways.map((who) => who.resident).join(), "who got away").toBe(String(CRIMINAL));
    expect(walkers.x[FOOT_COP_COUNT], "where: at her door (m along the street)").toBeCloseTo(HOME_X, 0);
    expect(run.busts, "arrests").toHaveLength(0);
    expect(table.mode[0], "the law is done with her").toBe(SUBJECT_MODE.free);
  });

  // mutation: sed -i 's/if (this.cops.onStreet(cop) \&\& hypot2(walkers.x\[cop\]! - nodeX\[home\]!/if (this.cops.onStreet(cop) \&\& 9e9 + hypot2(walkers.x[cop]! - nodeX[home]!/' src/game/ai/openworld-crime/flight.ts
  it("when a cop stands by her door, then she does not make for it", () => {
    for (const isWatched of [false, true]) {
      const run = aboard(WILD);
      rideAndStop(run, HURTING_SPEED, WALL);
      if (isWatched) run.scene.foot.walkers.place(2, HOME_X + 5, 0);
      untilMode(run, SUBJECT_MODE.fleeing);
      expect(run.scene.foot.table.hideNode[0] === HOME_NODE, isWatched ? "makes for home past the cop" : "control: makes for home").toBe(!isWatched);
    }
  });

  // mutation: sed -i 's/does === BREAK.atOnce ? seconds + CLIMB_OUT_SECONDS : this.copOutAt\[slot\]!;/seconds + CLIMB_OUT_SECONDS;/' src/game/ai/openworld-crime/arrests.ts
  it("when she is a sly one and her cop only dazed, then she waits till he is out on his side, and he runs after her", () => {
    const run = aboard(SLY);
    rideAndStop(run, DAZING_SPEED, WALL);
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.wreckeds.length > 0);
    untilMode(run, SUBJECT_MODE.fleeing);
    expect(run.brokeOuts[0]!.seconds - run.wreckeds[0]!.seconds, "how long after the crash she goes (s)").toBeCloseTo(COP_DAZED_SECONDS, 0);
    runFor(run, ROUND_THE_WRECK_SECONDS + 0.5);
    const { cops, walkers } = run.scene.foot;
    const cop = cops.nearestOfCase(run.scene.foot.table, 0, walkers.x[FOOT_COP_COUNT]!, 0);
    expect(cops.onStreet(cop), "he is out of the car").toBe(true);
    const from = walkers.x[cop]!;
    runFor(run, 1.5);
    expect(hypot2(walkers.x[cop]! - from, 0), "how far he has run (m)").toBeGreaterThan(2);
  });

  // mutation: sed -i 's/^    if (this.wreckedAt\[slot\]! >= 0) {/    if (false) {/' src/game/ai/openworld-crime/arrests.ts
  it("when she is a meek one, then she stays, her cop has her out by the door, and another car takes them on", () => {
    const run = aboard(MEEK, 2);
    rideAndStop(run, DAZING_SPEED, WALL);
    untilMode(run, SUBJECT_MODE.alighting);
    untilMode(run, SUBJECT_MODE.boarding);
    expect(run.brokeOuts, "nobody ran").toHaveLength(0);
    expect(run.rodes.map((ride) => ride.car).join(), "the cars she got into").toBe(`${CAR},${CAR + 1}`);
  });
});

describe("given a player on foot, arrested, in his cop's patrol car on its way to the station", () => {
  const PLAYER_X = 65;
  const PLAYER = 0;

  /** He is in the car `car` of the street's list. */
  function playerAboard(): { run: Harness; car: number } {
    const run = harness([40, 0, 0], { station: true, withCars: true });
    run.signals.against = true;
    run.scene.setFoot(true, PLAYER_X, 0, 1, 0, 0);
    const street = streetOf(run);
    street.homeCars = 3;
    street.leaseAt = { x: -300, z: 0, yaw: Math.PI / 2 };
    untilMode(run, SUBJECT_MODE.conveyed);
    return { run, car: run.scene.foot.table.carOf[0]! - MAX_PATROL_CARS };
  }

  // mutation: sed -i 's/^    return this.arrested \&\& this.caseIndex >= 0 \&\& this.law.arrests.isInWreck(.*/    return this.arrested;/' src/game/ai/openworld-crime/player-law.ts
  it("when it has not crashed, then he cannot get out of it; when it has, he can, stands free at its far door and is after that a case for more than one cop", () => {
    const { run, car } = playerAboard();
    const player = run.scene.foot.players[PLAYER]!;
    rideAndStop(run, HURTING_SPEED, BRAKES, 0, car);
    runFor(run, WRECK_STANDS_SECONDS + 1);
    expect(player.canBreakOut(), "at a red light").toBe(false);
    player.breakOut(run.scene.foot.seconds);
    expect(run.footFreed, "let out at a red light").toHaveLength(0);

    rideAndStop(run, HURTING_SPEED, WALL, 0, car);
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.wreckeds.length > 0);
    expect(run.wreckeds[0]!.resident, "whose ride crashed").toBe(playerSubject(PLAYER));
    expect(player.canBreakOut(), "after the crash").toBe(true);
    player.breakOut(run.scene.foot.seconds);
    expect(run.footFreed, "he stands free, told once").toHaveLength(1);
    expect(run.brokeOuts.map((who) => who.resident).join(), "the host's word").toBe(String(playerSubject(PLAYER)));
    const { x, z } = run.footFreed[0]!;
    expect(hypot2(x - streetOf(run).snaps[car]!.x, z - streetOf(run).snaps[car]!.z), "from the car (m)").toBeLessThan(4);

    run.scene.setFoot(true, x, z, 1, 0, 4);
    runFor(run, 1);
    expect(player.canBreakOut(), "once he is out").toBe(false);
    expect(player.chasing, "the cops are after him").toBe(true);
    expect(run.scene.foot.ladder.step[RUNG.player + PLAYER], "how far they go after him").toBeGreaterThanOrEqual(CHASE_STEP.backup);
    expect(run.footDelivered, "nobody set him down at a station").toHaveLength(0);
  });

  // mutation: sed -i '/^    if (!body.present \&\& seconds - this.outAt < STANDS_WITHIN_SECONDS) return;/d' src/game/ai/openworld-crime/player-law.ts
  it("when he is out but his machine has not said yet that he stands in the street, then the chase waits for its word", () => {
    const { run, car } = playerAboard();
    const player = run.scene.foot.players[PLAYER]!;
    run.scene.setFoot(false, PLAYER_X, 0, 1, 0, 0);
    rideAndStop(run, HURTING_SPEED, WALL, 0, car);
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.wreckeds.length > 0);
    player.breakOut(run.scene.foot.seconds);
    runFor(run, 1);
    expect(player.chasing, "a second later").toBe(true);
    runFor(run, 5);
    expect(player.chasing, "with no word of him at all").toBe(false);
  });
});
