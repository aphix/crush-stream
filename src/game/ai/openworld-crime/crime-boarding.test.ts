import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { must } from "../../kernel/must.test-util.ts";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { CAR_DOOR } from "../civilians/civilian-car-door.ts";
import { blankAtDoor, copAtDoor, PAIR_SECONDS } from "./car-boarding.ts";
import { SUBJECT_MODE } from "./case-table.ts";
import { harness, runFor, runUntil, type Harness } from "./crime-fixture.test-util.ts";
import type { FakeStreet } from "./crime-street.test-util.ts";

const CRIMINAL = 1;
const CRIME_X = 60;
/** The one car of the street, by its place in the engine's list and as the law's first case car. */
const CAR = 0;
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
});
