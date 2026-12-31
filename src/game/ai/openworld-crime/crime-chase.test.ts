import { describe, expect, it } from "vitest";
import { SUBJECT_MODE } from "./case-table.ts";
import { CHASE_STEP, RUNG, WHY } from "./chase-ladder.ts";
import { CAR_COP, CAR_LOST_DISTANCE, DRIVER_CHASE_SECONDS, STOLEN_TOLD_SECONDS } from "./crime-constants.ts";
import { bustedResidents, type Harness, harness, type HarnessOptions, runFor, runUntil } from "./crime-fixture.test-util.ts";
import { WILL } from "./suspect-will.ts";

const EAST = Math.PI / 2;
const DRIVER = 2;
const CAR_X = 60;
/** So far off (m) nobody sees the car. */
const FAR_OFF = 5 * CAR_LOST_DISTANCE;

const strip = () => ({ cops: 0, hold: 0, left: 0, step: 0, hide: 0 });
/** Who came out of the car they drove, and how. */
const outOf = (run: Harness): string => run.driversOut.map(({ resident, pulled }) => `${resident} ${pulled ? "pulled out" : "by herself"}`).join(", ");

/** Car at x = 60 whose driver (a resident with `will`, or the player for -1) has just run a red light in sight of a cop; the patrol car comes from the west and stops beside it. */
function redLight(resident: number, will: number = WILL.givesUp, options: HarnessOptions = {}): { run: Harness; car: number } {
  const run = harness([50, 0, 0], { withCars: true, ...options });
  const street = run.street!;
  street.leaseAt = { x: 40, z: 0, yaw: EAST };
  const car = street.addCar(CAR_X, 0, EAST, 0, resident, resident >= 0);
  if (resident >= 0) run.offences.wills[resident] = will;
  runFor(run, 0.1);
  expect(run.scene.reportRedLight(car, CAR_X, 0), "the cop saw it").toBe(true);
  return { run, car };
}

describe("given a resident the police have boxed in at the wheel", () => {
  // mutation: sed -i 's/^    this.ports.driverOut(carIndex, will === WILL.fights);/    this.ports.driverOut(carIndex, true);/' src/game/ai/openworld-crime/crime-scene.ts
  it("when she is one to give up, then she gets out by herself, a cop out of the police car takes her, and she is arrested once", () => {
    const { run } = redLight(DRIVER);
    runUntil(run, 60, () => run.driversOut.length > 0);
    expect(outOf(run)).toBe(`${DRIVER} by herself`);
    expect(run.scene.foot.cops.onStreet(CAR_COP), "the car's cop is out").toBe(true);
    runUntil(run, 60, () => run.busts.length > 0);
    expect(bustedResidents(run)).toBe(String(DRIVER));
  });

  // mutation: sed -i 's/^    if (will === WILL.runs) this.law.driverRuns(caseIndex);//' src/game/ai/openworld-crime/crime-scene.ts
  it("when she is one to run, then she is out and away on foot, with the chase on the step it had come to", () => {
    const { run, car } = redLight(DRIVER, WILL.runs);
    run.scene.chases.noteDeed(car, 20, WHY.ranOver);
    runUntil(run, 60, () => run.driversOut.length > 0);
    const { table, ladder } = run.scene.foot;
    const slot = table.subjectOf[DRIVER]!;
    expect(table.mode[slot], "she runs").toBe(SUBJECT_MODE.fleeing);
    expect(ladder.step[RUNG.foot + Math.floor(slot / 2)], "the step of her chase on foot").toBeGreaterThanOrEqual(CHASE_STEP.backup);
    expect(run.scene.chaseOf(car, strip()), "nobody is after the empty car").toBe(false);
  });

  it("when she is one to fight, then she is pulled out", () => {
    const { run } = redLight(DRIVER, WILL.fights);
    runUntil(run, 60, () => run.driversOut.length > 0);
    expect(outOf(run)).toBe(`${DRIVER} pulled out`);
  });
});

describe("given a resident at the wheel who will not stop", () => {
  // mutation: sed -i 's/^      this.yieldState\[slot\] = (resident < 0 || this.hooks.yields(resident)) \&\& /      this.yieldState[slot] = /' src/game/ai/openworld-crime/patrol-cars.ts
  it("when the police car is right behind her, then she is not made to pull over", () => {
    const { run, car } = redLight(DRIVER, WILL.runs);
    runFor(run, 3);
    expect(run.street!.drivers[car], "nobody has taken the wheel from her").toBeNull();
    const { run: meek, car: hers } = redLight(DRIVER, WILL.givesUp);
    runFor(meek, 3);
    expect(meek.street!.drivers[hers], "one who gives up is made to pull over").not.toBeNull();
  });

  // mutation: sed -i 's/seconds - this.since\[driver\]! > DRIVER_CHASE_SECONDS || //' src/game/ai/openworld-crime/chases.ts
  it("when she keeps moving in their sight, then the chase ends after three minutes all the same, and she got away", () => {
    const { run, car } = redLight(DRIVER, WILL.runs);
    const her = run.street!.snaps[car]!;
    her.vx = 8;
    for (let second = 0; second < DRIVER_CHASE_SECONDS + 2; second++) {
      her.x = CAR_X;
      runFor(run, 1);
    }
    expect(run.scene.chaseOf(car, strip()), "over").toBe(false);
    expect(run.gotAways.map(({ resident }) => resident).join(",")).toBe(String(DRIVER));
    expect(run.busts).toHaveLength(0);
  });
});

describe("given the player at the wheel with the police after him", () => {
  // mutation: sed -i 's/ \&\& this.patrol?.stepOut(carIndex, caseIndex, seconds)) player!.heldByCarCop(seconds);/ \&\& false) player!.heldByCarCop(seconds);/' src/game/ai/openworld-crime/crime-scene.ts
  it("when they hold him still the whole hold, then he is pulled out into the hands of the car's cop, as on foot, and his car is not put back", () => {
    const { run } = redLight(-1);
    runUntil(run, 60, () => run.footBusts.length > 0 || run.playerBusts.length > 0);
    expect(run.playerBusts, "cars put back").toHaveLength(0);
    expect(run.footBusts, "arrests on foot").toHaveLength(1);
    expect(run.arrested.map(({ actor, cop }) => `${actor} by ${cop}`).join(", "), "the host's word of it").toBe(`0 by ${CAR_COP}`);
  });

  // mutation: sed -i 's/^      if (player.body.present) this.goOnFoot(actor, seconds);/      if (player.body.present) void 0;/' src/game/ai/openworld-crime/chases.ts
  it("when he gets out and runs, then the same chase goes on on foot, and the cop of the car beside him runs after him", () => {
    const { run, car } = redLight(-1);
    runUntil(run, 20, () => run.street!.snaps[car + 1] !== undefined && Math.abs(run.street!.snaps[car + 1]!.x - CAR_X) < 20 && run.street!.snaps[car + 1]!.vx < 1);
    run.street!.left.add(car);
    run.scene.setFoot(true, CAR_X, 4, 0, 1, 3);
    runFor(run, 4);
    expect(run.scene.footChaseOf(strip()), "a chase of him on foot").toBe(true);
    expect(run.scene.foot.cops.onStreet(CAR_COP), "the car's cop is out").toBe(true);
    expect(run.scene.chaseOf(car, strip()), "nobody is after the empty car").toBe(false);
  });

  // mutation: sed -i 's/^    if (offender === null) {$/    if (offender === null || !offender.alive) {/' src/game/ai/openworld-crime/patrol-cars.ts
  // mutation: sed -i 's/^        if (seconds - this.leftAt\[actor\]! > STEP_OUT_SECONDS) this.keepCar(rung, seconds);$/        this.keepCar(rung, seconds);/' src/game/ai/openworld-crime/chases.ts
  it("when a crash wrecks his car and throws him out, a second before he is anywhere on foot, then the police car comes up to the wreck, its cop gets out after him and he is still chased", () => {
    const { run, car } = redLight(-1);
    const street = run.street!;
    runUntil(run, 20, () => street.snaps[car + 1] !== undefined);
    // Far ahead of the police car as he crashes: it has the way to the wreck still to drive.
    street.snaps[car]!.x = street.snaps[car + 1]!.x + 45;
    const wreckX = street.snaps[car]!.x;
    street.snaps[car]!.alive = false;
    street.left.add(car);
    runFor(run, 1);
    run.scene.setFoot(true, wreckX, 4, 0, 1, 3);
    runUntil(run, 12, () => run.scene.foot.cops.onStreet(CAR_COP));
    expect(run.scene.foot.cops.onStreet(CAR_COP), "the car's cop is out").toBe(true);
    expect(Math.abs(street.snaps[car + 1]!.x - wreckX), "metres from the police car to the wreck").toBeLessThan(35);
    expect(run.scene.footChaseOf(strip()), "a chase of him on foot").toBe(true);
  });

  it("when his car will not run any more and he stays in it, then he is held there and pulled out", () => {
    const { run, car } = redLight(-1);
    run.street!.snaps[car]!.alive = false;
    runUntil(run, 60, () => run.footBusts.length > 0 || run.playerBusts.length > 0);
    expect(run.footBusts.length + run.playerBusts.length, "arrests").toBe(1);
  });

  it("when nobody sees him for long enough, then the strip counts the seconds down and the chase is over", () => {
    const { run, car } = redLight(-1);
    runFor(run, 1);
    run.street!.snaps[car]!.x = FAR_OFF;
    runFor(run, 2);
    const out = strip();
    expect(run.scene.chaseOf(car, out), "they look for him").toBe(true);
    expect(out.hide, "seconds to hide").toBeGreaterThan(6);
    expect(out.hide).toBeLessThan(10);
    runFor(run, 10);
    expect(run.scene.chaseOf(car, out), "over").toBe(false);
    expect(run.chaseSteps.map(({ step }) => step).join(","), "the host's word").toBe("1,0");
  });
});

describe("given a car the player has taken from somebody", () => {
  function taken(copX: number): { run: Harness; car: number } {
    const run = harness([copX, 0, 0], { withCars: true });
    run.street!.leaseAt = { x: 0, z: -40, yaw: 0 };
    const car = run.street!.addCar(CAR_X, 0, EAST, 0, -1, false);
    runFor(run, 0.1);
    run.scene.carTaken(car, run.now, 0);
    return { run, car };
  }

  it("when a cop sees it go by, then the police are after it at once", () => {
    const { run, car } = taken(50);
    runFor(run, 3);
    expect(run.scene.chaseOf(car, strip())).toBe(true);
  });

  // mutation: sed -i 's/(seen || since >= STOLEN_TOLD_SECONDS)/seen/' src/game/ai/openworld-crime/chases.ts
  it("when nobody saw it, then they come once its owner has told them, not before", () => {
    const run = harness([0, 0, 0], { withCars: true, wall: { minX: 45, maxX: 47 } });
    run.street!.leaseAt = { x: 0, z: -40, yaw: 0 };
    const car = run.street!.addCar(CAR_X, 0, EAST, 0, -1, false);
    runFor(run, 0.1);
    run.scene.carTaken(car, run.now, 0);
    runFor(run, STOLEN_TOLD_SECONDS - 3);
    expect(run.scene.chaseOf(car, strip()), "they do not know yet").toBe(false);
    runFor(run, 6);
    expect(run.scene.chaseOf(car, strip()), "they know").toBe(true);
  });
});
