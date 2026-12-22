import { describe, expect, it } from "vitest";
import { makeCar, makeWorld, runWall, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { idleDrive, type DriveInput } from "./car-drive.ts";
import { WRECK_REST_S, type DeformableCar } from "./car.ts";
import { FRAME } from "./ground-probe.test-util.ts";

/** What a crashed traffic car, a crashed cop and a car its player left on foot are all given: the foot on the brake, nothing else. */
const BRAKED: DriveInput = { ...idleDrive(), brake: 1 };
/** Seconds a braked wreck is given to fall asleep: its rest and as long again to settle. */
const ASLEEP_BY = 2 * WRECK_REST_S;

type Scene = { car: DeformableCar; drive: (input: DriveInput, seconds: number) => void };

/** The wreck of a 30 km/h wall hit, its engine running, alone on the road with the wall gone. */
function runningWreck(): Scene {
  const car = makeCar();
  runWall(30, 1, "front", { car, after: 2.5 });
  expect(car.deform.massActive && car.deform.drivetrainAlive, "fixture: a wreck whose engine runs").toBe(true);
  car.wake();
  const world = makeWorld([car], false, false);
  const drive = (input: DriveInput, seconds: number): void => {
    world.pedals.set(car, input);
    for (let f = 0; f < Math.round(seconds / FRAME); f++) tickWorld(world, FRAME);
  };
  return { car, drive };
}

/** That wreck asleep under its held brake. */
function sleeper(): Scene {
  const scene = runningWreck();
  scene.drive(BRAKED, ASLEEP_BY);
  expect(scene.car.asleep, "fixture: it sleeps under its brake").toBe(true);
  return scene;
}

describe("given a wreck whose engine runs, standing on the road", () => {
  it("when its brake is held, then it is asleep within two seconds, as a dead wreck is", () => {
    const { car, drive } = runningWreck();
    drive(BRAKED, ASLEEP_BY);
    expect(car.asleep, `asleep after ${ASLEEP_BY} s (its rest timer reads ${car.restS.toFixed(3)} s)`).toBe(true);
  });

  it("when it has slept under its brake and the brake is let go (a crashed cop or traffic car drives on), then it is awake in the next frame", () => {
    const { car, drive } = sleeper();
    drive(idleDrive(), FRAME);
    expect(car.asleep).toBe(false);
  });

  it("when it has slept under its brake and the gas is pressed (its player is back in the car he left), then it is awake in the next frame and a metre off in two seconds", () => {
    const { car, drive } = sleeper();
    const from = car.group.position.clone();
    const gas = { ...idleDrive(), throttle: 1 };
    drive(gas, FRAME);
    expect(car.asleep, "asleep a frame after the gas").toBe(false);
    drive(gas, 2);
    expect(car.group.position.distanceTo(from), "metres driven").toBeGreaterThan(1);
  });

  it("when its brake is held and its wheel is turned, which turns a standing wreck, then it stays awake", () => {
    const { car, drive } = sleeper();
    drive({ ...BRAKED, steer: 1 }, ASLEEP_BY);
    expect(car.asleep).toBe(false);
  });
});
