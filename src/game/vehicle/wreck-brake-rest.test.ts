import { afterEach, describe, expect, it } from "vitest";
import { makeCar, makeWorld, runWall, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { CRASH } from "../deform/physics-util.ts";
import { SURFACE_IDS, SURFACES, type SurfaceId } from "../world/catalog.ts";
import { SURFACE } from "../world/constants.ts";
import { Ground, setGround } from "../world/ground.ts";
import { layOnGround } from "./car-air-points.ts";
import { idleDrive, type DriveInput } from "./car-drive.ts";
import { WRECK_REST_S, type DeformableCar } from "./car.ts";
import { DEG, fit, FRAME, makeCar as probeCar } from "./ground-probe.test-util.ts";

/** What a crashed traffic car, a crashed cop and a car its player left on foot are all given: the foot on the brake, nothing else. */
const BRAKED: DriveInput = { ...idleDrive(), brake: 1 };
/** Seconds a braked wreck is given to fall asleep: its rest and as long again to settle. */
const ASLEEP_BY = 2 * WRECK_REST_S;

type Scene = { car: DeformableCar; drive: (input: DriveInput, seconds: number) => void };

/** `car`, a wreck whose engine runs, alone in a world and driven by the pedals it is given. */
function alone(car: DeformableCar): Scene {
  expect(car.deform.massActive && car.deform.drivetrainAlive, "fixture: a wreck whose engine runs").toBe(true);
  car.wake();
  const world = makeWorld([car], false, false);
  const drive = (input: DriveInput, seconds: number): void => {
    world.pedals.set(car, input);
    for (let f = 0; f < Math.round(seconds / FRAME); f++) tickWorld(world, FRAME);
  };
  return { car, drive };
}

/** The wreck of a 30 km/h wall hit on the road, the wall gone. */
function runningWreck(): Scene {
  const car = makeCar();
  runWall(30, 1, "front", { car, after: 2.5 });
  return alone(car);
}

/** A grass bank too steep (degrees) for a dead wreck's dragged tyres. */
const BANK_DEG = 25;
/** A bank of `surface` rising along +x at `deg` degrees. */
class Bank extends Ground {
  constructor(deg: number, surface: SurfaceId) {
    super();
    const e = 1e4;
    const rise = e * Math.tan(deg / DEG);
    this.addGrid({ nu: 2, nv: 2, step: 2 * e, stepV: 2 * e, u0: -e, v0: -e, heights: new Float32Array([-rise, rise, -rise, rise]), ox: 0, oy: 0, oz: 0, reach: Infinity, surface: SURFACE_IDS.indexOf(surface) });
  }
}

/** A sedan tapped on the nose, a wreck whose engine runs, standing nose up at `x` on `bank`. */
function wreckOnBank(bank: Bank, x = 0): Scene {
  setGround(bank);
  const car = probeCar("sedan");
  car.spawnFacing(x, 0, Math.PI / 2, 0);
  layOnGround(car);
  car.group.updateMatrixWorld(true);
  car.updateSkin();
  car.applyImpact(car.group.position.clone().addScaledVector(car.forward, 2.05), car.forward.clone().negate(), 0.5, 0.5);
  return alone(car);
}

/** That wreck asleep under its held brake. */
function sleeper(): Scene {
  const scene = runningWreck();
  scene.drive(BRAKED, ASLEEP_BY);
  expect(scene.car.asleep, "fixture: it sleeps under its brake").toBe(true);
  return scene;
}

describe("given a wreck whose engine runs, asleep under its brake on a 25 degree grass bank", () => {
  afterEach(() => setGround(null));

  it("when its engine is shot dead, then it is awake and has slid over a metre down the bank three seconds later", () => {
    expect(Math.tan(BANK_DEG / DEG), "control: the bank is steeper than dragged tyres hold").toBeGreaterThan(CRASH.muSlide * SURFACES[SURFACE.grass].grip);
    const { car, drive } = wreckOnBank(new Bank(BANK_DEG, SURFACE.grass));
    drive(BRAKED, 2 * ASLEEP_BY);
    expect(car.asleep, "control: its brake holds it there asleep").toBe(true);
    const from = car.group.position.clone();
    car.disable();
    expect(car.asleep, "asleep once shot").toBe(false);
    drive(BRAKED, 3);
    expect(from.x - car.group.position.x, "metres slid down the bank").toBeGreaterThan(1);
  });
});

describe("given two wrecks, one dead and one braked, asleep 1.4 m deep in each other on a 15 degree bank", () => {
  afterEach(() => setGround(null));

  it("when the pair's push has carried them apart, then each stands within 3 cm of its ground and sleeps again", () => {
    const bank = new Bank(15, SURFACE.asphalt);
    // Each falls asleep alone on its place, then both are in one world.
    const cars = [-1.5, 1.5].map((x) => {
      const { car, drive } = wreckOnBank(bank, x);
      drive(BRAKED, 2 * ASLEEP_BY);
      expect(car.asleep, `control: the wreck at x ${x} sleeps`).toBe(true);
      return car;
    });
    cars[0]!.deform.drivetrainAlive = false;
    const from = cars.map((car) => car.group.position.x);
    const world = makeWorld(cars, false, false, BRAKED);
    for (let f = 0; f < Math.round(4 / FRAME); f++) tickWorld(world, FRAME);
    for (const [i, car] of cars.entries()) {
      const { hull, gaps } = fit(car, bank);
      const lowest = Math.min(hull, ...gaps);
      expect(Math.abs(car.group.position.x - from[i]!), `control: metres wreck ${i} was pushed`).toBeGreaterThan(0.3);
      expect(Math.abs(lowest), `wreck ${i}'s lowest point is ${(100 * lowest).toFixed(1)} cm over its ground (m)`).toBeLessThan(0.03);
      expect(car.asleep, `wreck ${i} sleeps again`).toBe(true);
    }
  });
});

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
