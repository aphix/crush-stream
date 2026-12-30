import { describe, expect, it } from "vitest";
import { launch, pooledCar } from "../../contact/crash-scenarios.test-util.ts";
import { carWithLoose } from "../../contact/loose-body.test-util.ts";
import { RUN_STRIDES_PER_SECOND, STRIDE_RADIANS_PER_METRE } from "../civilians/civilian-crowd-constants.ts";
import { COP_DOWN_SECONDS, COP_RUN_SPEED, COP_PATROL_SPEED, CRIME_STEP_SECONDS } from "./crime-constants.ts";
import { COP_MODE } from "./foot-cops.ts";
import { FootWalkers } from "./foot-walkers.ts";
import { harness, lineCity, runFor, STEP_SECONDS } from "./crime-fixture.test-util.ts";

const COP = 0;
const EAST = Math.PI / 2;
const CAR_SPEED = 10;
const CAR_START_X = 30;

describe("a foot cop moves like the people round him", () => {
  it("strides at the civilians' rate at a walk, and no faster than a runner's cadence at a run", () => {
    const walkers = new FootWalkers(lineCity().graph, 2, null);
    const from = Array.from(walkers.stride);
    for (let step = 0; step < 10; step++) {
      walkers.carry(0, COP_PATROL_SPEED * CRIME_STEP_SECONDS, CRIME_STEP_SECONDS);
      walkers.carry(1, COP_RUN_SPEED * CRIME_STEP_SECONDS, CRIME_STEP_SECONDS);
    }
    expect(walkers.stride[0]! - from[0]!, "a second's walk: the civilians' stride per metre").toBeCloseTo(COP_PATROL_SPEED * STRIDE_RADIANS_PER_METRE, 6);
    expect(walkers.stride[1]! - from[1]!, "a second's run: one runner's strides").toBeCloseTo(2 * Math.PI * RUN_STRIDES_PER_SECOND, 6);
  });

  // mutation: sed -i 's/^    this.stride = Float64Array.from({ length: count }, (_, walker) => walker \* OUT_OF_STEP);/    this.stride = new Float64Array(count);/' src/game/ai/openworld-crime/foot-walkers.ts
  it("when four set off after somebody at one pace, then no two are in step: their legs are a tenth of a stride or more apart", () => {
    const walkers = new FootWalkers(lineCity().graph, 4, null);
    for (let walker = 0; walker < 4; walker++) for (let step = 0; step < 10; step++) walkers.carry(walker, COP_RUN_SPEED * CRIME_STEP_SECONDS, CRIME_STEP_SECONDS);
    for (let one = 0; one < 4; one++) {
      for (let other = 0; other < one; other++) {
        const apart = (((walkers.stride[one]! - walkers.stride[other]!) / (2 * Math.PI)) % 1 + 1) % 1;
        expect(Math.min(apart, 1 - apart), `officers ${other} and ${one}: shares of a stride apart`).toBeGreaterThan(0.1);
      }
    }
  });

  it("is drawn partway between his last two grid steps at a frame between them, not jumping a step at a time", () => {
    const run = harness([60, 0, 0]);
    runFor(run, 1);
    const { walkers } = run.scene.foot;
    const from = walkers.drawnX(COP, 0);
    const to = walkers.drawnX(COP, 1);
    expect(Math.abs(to - from), "he moved over the last step").toBeGreaterThan(0.05);
    run.scene.step(run.now + STEP_SECONDS / 2, true, run.poses, run.cars);
    expect(run.scene.drawShare, "half a step on").toBeCloseTo(0.5, 6);
    expect(run.scene.copPoses.x[COP], "half way").toBeCloseTo((from + to) / 2, 4);
  });
});

describe("a car runs a foot cop down as it does a civilian", () => {
  /** A car driving east along the line city through a cop standing at x = 60. */
  function carThroughCop(authority: boolean) {
    const run = harness([60, 0, 0], { authority });
    const car = pooledCar(0);
    launch(car, CAR_START_X, 0, EAST, CAR_SPEED, 0);
    run.cars.push(car);
    return { run, car };
  }

  it("knocks down the cop the car's path meets: thrown by that car, off the street, the host's event, and back on his beat after a while", () => {
    const { run, car } = carThroughCop(true);
    for (let step = 0; step < 50 && run.copDowns.length === 0; step++) {
      car.group.position.x = CAR_START_X + CAR_SPEED * (run.now + STEP_SECONDS);
      runFor(run, STEP_SECONDS);
    }
    expect(run.copDowns.map((down) => down.resident).join(","), "the host's event for that cop").toBe(String(COP));
    const strikes = run.scene.takeCopStrikes();
    expect(strikes.length, "one throw").toBe(1);
    expect(strikes[0]!.car, "by that car").toBe(0);
    expect(run.scene.foot.cops.mode[COP], "down").toBe(COP_MODE.down);
    runFor(run, STEP_SECONDS);
    expect(run.scene.copPoses.shown[COP], "off the street").toBe(0);
    car.group.position.x = 1000;
    runFor(run, COP_DOWN_SECONDS + 1);
    expect(run.scene.copPoses.shown[COP], "back on his beat").toBe(1);
  });

  it("when a wheel popped off a car parked 40 m away reaches him at 9.4 m/s, then he is down where he stood, by the loose wheel, and it is the host's event", () => {
    const run = harness([60, 0, 0]);
    runFor(run, 1);
    const { car, throwAt } = carWithLoose(60, 40, "wheel");
    run.cars.push(car);
    throwAt(run.scene.copPoses.x[COP]!, run.scene.copPoses.z[COP]!);
    runFor(run, STEP_SECONDS);
    expect(run.copDowns.map((down) => down.resident).join(","), "the host's event for that cop").toBe(String(COP));
    const strikes = run.scene.takeCopStrikes();
    expect(strikes.length, "throws").toBe(1);
    expect(strikes[0]!.loose, "by a loose part").toBe(true);
    expect(strikes[0]!.car, "of that car").toBe(0);
    expect(strikes[0]!.vz, "standing still, for the wheel to strike").toBe(0);
    expect(run.scene.foot.cops.mode[COP], "down").toBe(COP_MODE.down);
  });

  it("on a client, the host's knock heard puts the cop down when the client's clock reaches it, and its own hit test raises nothing", () => {
    const { run, car } = carThroughCop(false);
    car.group.position.x = 1000;
    run.scene.hearCopDown(COP, 1.5);
    runFor(run, 1);
    expect(run.scene.copPoses.shown[COP], "before its time").toBe(1);
    runFor(run, 1);
    expect(run.scene.foot.cops.mode[COP], "down at the host's second").toBe(COP_MODE.down);
    expect(run.copDowns, "a client raises nothing").toHaveLength(0);
  });
});
