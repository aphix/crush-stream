import { afterEach, describe, expect, it } from "vitest";
import { applyAiDrive } from "../ai/input-fade.ts";
import { QUIET_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { SURFACE } from "../world/constants.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { FLAT_GROUND, Ground, setGround } from "../world/ground.ts";
import { applyDrive, idleDrive, type DriveInput } from "./car-drive.ts";
import { carState } from "./car-state.test-util.ts";
import { makeCar } from "./ground-probe.test-util.ts";

const SLICE = 1 / QUIET_HZ;
const TOWN_SPEED = 11;
type Drive = (car: ReturnType<typeof makeCar>, input: DriveInput, dt: number) => void;

afterEach(() => {
  FLAT_GROUND.setFrost(0, 0);
  setGround(null);
});

/** Metres a sedan at `speed` goes before it stands, held on `input`. */
function stopsIn(speed: number, input: Partial<DriveInput>, drive: Drive = applyDrive): number {
  const car = makeCar("sedan");
  car.spawnFacing(0, 0, 0, speed);
  for (let slice = 0; slice < 60 / SLICE && hypot2(car.velocity.x, car.velocity.z) > 0.3; slice++) {
    drive(car, { ...idleDrive(), ...input }, SLICE);
    car.integrate(SLICE);
  }
  return hypot2(car.group.position.x, car.group.position.z);
}

/** The gas, a bend, a boosted bend, a handbrake turn, the gas let go, the brake, backing round and rolling out. */
const LEGS: readonly { seconds: number; input: Partial<DriveInput> }[] = [
  { seconds: 2, input: { throttle: 1 } },
  { seconds: 1, input: { throttle: 0.6, steer: 1 } },
  { seconds: 0.6, input: { throttle: 1, steer: 1, boost: true } },
  { seconds: 0.5, input: { throttle: 0.5, steer: -0.7, ebrake: true } },
  { seconds: 0.8, input: {} },
  { seconds: 0.6, input: { brake: 1 } },
  { seconds: 1, input: { throttle: -1, steer: 0.4 } },
  { seconds: 0.8, input: { neutral: true } },
];

/** Every bit of three classes' states after each leg, driven by a player and by an AI, as one number. */
function driveDigest(): string {
  let hash = 0x811c9dc5;
  for (const vehicle of ["sedan", "police", "monster"] as const) {
    for (const drive of [applyDrive, applyAiDrive]) {
      const car = makeCar(vehicle);
      car.spawnFacing(0, 0, 0, 0);
      for (const { seconds, input } of LEGS) {
        for (let at = 0; at < seconds; at += SLICE) {
          drive(car, { ...idleDrive(), ...input }, SLICE);
          car.integrate(SLICE);
        }
        for (const byte of new Uint8Array(carState(car).buffer)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
      }
    }
  }
  return hash.toString(16);
}

describe("given a dry road", () => {
  // The number is that of the build before there was ice: a change of it is a change of how every car drives, and of every saved replay.
  // mutation: sed -i 's/_pedal\[18\] = dryTires ? 1 : 1 -/_pedal[18] = dryTires ? 1 : 0.999999 -/' src/game/vehicle/car-drive.ts
  it("when three kinds of cars are driven through every control, then they go as they did before there was ice, to the bit, and again once ice has gone", () => {
    expect(driveDigest(), "before any ice").toBe("199544e9");
    FLAT_GROUND.setFrost(1, 0);
    expect(driveDigest(), "control: on ice").not.toBe("199544e9");
    FLAT_GROUND.setFrost(0, 0);
    expect(driveDigest(), "dry again").toBe("199544e9");
  });
});

describe("given a street under a full glaze of ice", () => {
  // mutation: sed -i 's/^  iceBrake: 0.8,/  iceBrake: 0,/' src/game/vehicle/car-drive.ts
  it("when the player brakes his sedan from 11 m/s, then it takes at least 2.5 times the dry road, and letting go of the gas never stops it sooner", () => {
    const dry = stopsIn(TOWN_SPEED, { brake: 1 });
    FLAT_GROUND.setFrost(1, 0);
    const icy = stopsIn(TOWN_SPEED, { brake: 1 });
    expect(icy, `metres on ice, ${dry.toFixed(1)} in the dry`).toBeGreaterThan(2.5 * dry);
    expect(stopsIn(TOWN_SPEED, {}), "metres off the gas").toBeGreaterThan(icy);
  });

  // mutation: sed -i 's/  applyDrive(car, _limited, dt, topScale, true);/  applyDrive(car, _limited, dt, topScale);/' src/game/ai/input-fade.ts
  // mutation: sed -i 's/^    if (thaws) bitten = .*/    void thaws;/' src/game/vehicle/car-drive.ts
  it("when a driver of the city brakes or bends the same car, then it goes as in the dry: his tires are winter tires", () => {
    const bend = (): number => {
      const car = makeCar("sedan");
      car.spawnFacing(0, 0, 0, TOWN_SPEED);
      for (let at = 0; at < 2; at += SLICE) {
        applyAiDrive(car, { ...idleDrive(), throttle: 0.4, steer: 1 }, SLICE);
        car.integrate(SLICE);
      }
      return car.yaw;
    };
    const dry = { stop: stopsIn(TOWN_SPEED, { brake: 1 }, applyAiDrive), yaw: bend() };
    FLAT_GROUND.setFrost(1, 0);
    expect(stopsIn(TOWN_SPEED, { brake: 1 }, applyAiDrive), "metres to stop").toBeCloseTo(dry.stop, 6);
    expect(bend(), "the way it faces after the bend (rad)").toBeCloseTo(dry.yaw, 6);
    expect(dry.yaw, "control: it bent").toBeGreaterThan(0.5);
  });

  // mutation: sed -i 's/Math.max((1 - ICE_GRIP) \* ice, (1 - SNOW_GRIP) \* snow)/(1 - ICE_GRIP) * ice/' src/game/world/ground.ts
  // mutation: sed -i 's/Math.min(DRY_GRIPS\[surface\]!, this.slick);/DRY_GRIPS[surface]! * this.slick;/' src/game/world/ground.ts
  it("when the grip of each ground is asked, then none is better than ice and none worse than ice makes it, half a glaze is between, and another ground is dry", () => {
    const grounds = SURFACE_IDS.map((_, surface) => {
      const ground = new Ground();
      ground.addGrid({ nu: 2, nv: 2, step: 200, stepV: 200, u0: -100, v0: -100, heights: new Float32Array(4), ox: 0, oy: 0, oz: 0, reach: Infinity, surface });
      return ground;
    });
    const asphalt = SURFACE_IDS.indexOf(SURFACE.asphalt);
    for (const [surface, ground] of grounds.entries()) {
      ground.setFrost(1, 0);
      expect(ground.frictionAt(0, 0), `${SURFACE_IDS[surface]} under ice`).toBeCloseTo(0.25, 6);
      ground.setFrost(0.5, 0);
      expect(ground.frictionAt(0, 0), `${SURFACE_IDS[surface]} half iced`).toBeGreaterThan(0.25);
    }
    expect(grounds[asphalt]!.frictionAt(0, 0), "asphalt half iced").toBeCloseTo(0.625, 6);
    grounds[asphalt]!.setFrost(0.5, 1);
    expect(grounds[asphalt]!.frictionAt(0, 0), "asphalt half iced under deep snow: the worse of the two").toBeCloseTo(0.35, 6);
    expect(FLAT_GROUND.frictionAt(0, 0), "a ground no ice came to").toBe(1);
  });
});
