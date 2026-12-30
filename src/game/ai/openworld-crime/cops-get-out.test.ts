import { describe, expect, it } from "vitest";
import { idleDrive } from "../../vehicle/car-drive.ts";
import type { PropCollider } from "../../world/placements.ts";
import { Obstacles } from "../obstacles.ts";
import { CASE_KIND, CASE_PHASE } from "./case-table.ts";
import { CHASE_STEP, RUNG } from "./chase-ladder.ts";
import { CAR_COP, COP_HURT_SECONDS, RESIDENT_CASES } from "./crime-constants.ts";
import { type Harness, harness, runFor, runUntil } from "./crime-fixture.test-util.ts";

const HERE = 65;
const LIES = { lies: true, strains: false, leaps: false, armed: false };
const STANDS = { ...LIES, lies: false };
const WALL: PropCollider = { index: 0, prefab: "building", body: "solid", x: 0, z: 0, yaw: 0, kind: "box", r: 7, hx: 1.5, hz: 6, mass: 0, base: 0, top: 14, ends: 3 };

/** The player on foot at x `HERE` with the whole force after him, no foot cop anywhere near, and no police car to be had till `carBeside`. */
function hunted(does = LIES, speed = 0, obstacles?: Obstacles): Harness {
  const run = harness([0, 0, 0], { withCars: true, obstacles });
  run.street!.pool = 0;
  run.scene.setFoot(true, HERE, 0, 1, 0, speed, 0, 0, does);
  runFor(run, 0.1);
  run.scene.foot.ladder.open(RUNG.player, CHASE_STEP.hunt);
  runFor(run, 0.5);
  // The foot cops lie in the hospital: whoever takes him comes out of a car.
  for (let cop = 0; cop < CAR_COP; cop++) run.scene.foot.cops.knockDown(cop, run.now + 1000);
  return run;
}

/** A police car that hunts stands `away` m east of him: its handle. */
function carBeside(run: Harness, away = 6): number {
  const street = run.street!;
  street.pool = Infinity;
  street.leaseAt = { x: HERE + away, z: 0, yaw: 0 };
  const patrol = run.scene["patrol"]!;
  const slot = patrol.enlist(HERE, 0, run.now);
  expect(slot, "control: a car is sent").toBeGreaterThanOrEqual(0);
  street.pool = 0;
  const car = street.snaps.length - 1;
  street.drivers[car] = () => ({ ...idleDrive(), brake: 1 });
  return car;
}

const isOut = (run: Harness): boolean => run.scene.foot.cops.onStreet(CAR_COP);

describe("given a wanted player on foot and a police car that has stopped beside him", () => {
  it("when he lies on the ground, then the cop gets out by his door and arrests him", () => {
    const run = hunted();
    const car = carBeside(run);
    let widest = 0;
    for (let step = 0; step < 15 && run.footBusts.length === 0; step += 0.1) {
      runFor(run, 0.1);
      widest = Math.max(widest, run.street!.doorRadians[car] ?? 0);
    }
    expect(run.footBusts, "arrests").toHaveLength(1);
    expect(widest, "how far the door swung (rad)").toBeGreaterThan(0.5);
    expect(run.street!.doorRadians[car], "and it is shut again").toBe(0);
  });

  it("when he stands still, then he is arrested too", () => {
    const run = hunted(STANDS);
    carBeside(run);
    runUntil(run, 20, () => run.footBusts.length > 0);
    expect(run.footBusts).toHaveLength(1);
  });

  it("when the car still creeps past him, then it stops and the cop gets out all the same", () => {
    const run = hunted();
    const car = carBeside(run);
    const creeping = run.street!.snaps[car]!;
    run.street!.drivers[car] = () => {
      creeping.vz = 2;
      return idleDrive();
    };
    runUntil(run, 20, () => run.footBusts.length > 0);
    expect(run.footBusts, "arrests").toHaveLength(1);
    expect(Math.abs(creeping.z), "how far it still rolled (m)").toBeLessThan(4);
  });

  for (const by of ["another car", "a wall"]) {
    it(`when ${by} is right at the cop's door, then he gets out on the other side`, () => {
      // His door is on the east side of the car, 1.5 m out from its middle.
      const run = by === "a wall" ? hunted(LIES, 0, new Obstacles([{ ...WALL, x: HERE + 8.5 }])) : hunted();
      if (by === "another car") run.street!.wedged.add(run.street!.snaps.length);
      const car = carBeside(run);
      runUntil(run, 3, () => isOut(run));
      expect(isOut(run), "he is out").toBe(true);
      expect(run.scene.foot.walkers.x[CAR_COP]!, "west of his car").toBeLessThan(run.street!.snaps[car]!.x);
    });
  }

  it("when he runs off, then the cop stays at the wheel and drives after him", () => {
    const run = hunted(STANDS, 5);
    carBeside(run);
    runFor(run, 3);
    expect(isOut(run)).toBe(false);
  });

  it("when the car stands far down the street, then its cop stays in it", () => {
    const run = hunted();
    carBeside(run, 40);
    runFor(run, 1);
    expect(isOut(run)).toBe(false);
  });

  it("when the cop is knocked down on his way to him, then he comes out again once he is over it", () => {
    const run = hunted();
    carBeside(run, 13);
    runUntil(run, 3, () => isOut(run));
    run.scene.foot.knockCop(CAR_COP, run.now);
    runFor(run, 1);
    expect(isOut(run), "control: he is down").toBe(false);
    runUntil(run, COP_HURT_SECONDS + 20, () => run.footBusts.length > 0);
    expect(run.footBusts, "arrests").toHaveLength(1);
  });
});

describe("given a wanted player on foot while every police car is out on something else", () => {
  it("when one of them is free again, then it comes for him after all", () => {
    const run = hunted();
    runFor(run, 10);
    expect(run.street!.leases, "control: none could come").toBe(0);
    run.street!.pool = 1;
    runFor(run, 1);
    expect(run.street!.leases).toBe(1);
  });
});

describe("given the police busy with as many of the city's own as they take on at once", () => {
  it("when a player breaks the law on foot as well, then they go after him too", () => {
    const { foot } = harness([0, 0, 0]).scene;
    for (let at = 0; at < RESIDENT_CASES; at++) foot.table.phase[foot.beginCase(CASE_KIND.crime, 0)] = CASE_PHASE.open;
    expect(foot.beginCase(CASE_KIND.crime, 0), "one more of the city's own").toBe(-1);
    expect(foot.beginCase(CASE_KIND.player, 0), "the player").toBeGreaterThanOrEqual(0);
  });
});
