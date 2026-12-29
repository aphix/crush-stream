import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { nearMetal } from "../present/lens-metal.ts";
import { setGround } from "../world/ground.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** The two cars start this far (m) apart, each at the other at this speed (m/s): the player's driver is thrown. */
const RUN_UP_M = 14;
const CRASH_MPS = 22;
const GUEST_CAR = 9;

let rig: OnFootRig;
let start: { x: number; z: number; yaw: number };
let other = 0;

beforeAll(async () => {
  rig = await OnFootRig.boot(LINK);
});
afterAll(() => {
  rig.engine.dispose();
  setGround(null);
});
beforeEach(() => freshCity(true));

/** The city from its start, the player at the wheel, the slow motion setting on or off. */
function freshCity(slowMotion: boolean): void {
  rig.engine.reset();
  rig.freshAtWheel();
  rig.engine.autoSlomo = slowMotion;
  rig.run(1);
  const own = rig.cars()[0]!;
  start = { x: own.group.position.x, z: own.group.position.z, yaw: own.yaw };
  other = rig.cars().findIndex((car, index) => index > 0 && !car.stored);
}

/** The player's car and another meet head-on on the road he starts on. */
function headOn(): DeformableCar {
  const own = rig.cars()[0]!;
  const { x, z, yaw } = start;
  rig.cars()[other]!.spawnFacing(x + detSin(yaw) * RUN_UP_M, z + detCos(yaw) * RUN_UP_M, yaw + Math.PI, CRASH_MPS);
  own.spawnFacing(x, z, yaw, CRASH_MPS);
  return own;
}

/** `seconds` of frames, `each` after every one. */
function frames(seconds: number, each: () => void): void {
  for (let frame = 0; frame < seconds * FRAME_HZ; frame++) {
    rig.run(FRAME);
    each();
  }
}

describe("given the player at the wheel in the open world, alone", () => {
  // mutation: sed -i '/^    this.cityCine.threw(e.car);/d; s/ \&\& this.crashCounts(a, b, hit)) this.cityCine.hit(a, b, hit);/) void hit;/' src/game/engine/engine.ts
  it("when a head-on throws him out, then time slows, then runs again with the eye near him and never in a car's metal, and then his own view and the clock are as before", () => {
    const { engine } = rig;
    const cine = engine["cityCine"];
    const own = headOn();
    const eye = engine["camera"].position;
    let slowest = 1;
    let nearest = Infinity;
    let placed = 0;
    let inMetal = 0;
    frames(12, () => {
      slowest = Math.min(slowest, engine["clock"].timeScale);
      if (!cine["placed"]) return;
      placed++;
      if (nearMetal(rig.cars(), eye)) inMetal++;
      if (engine["clock"].timeScale === 1) nearest = Math.min(nearest, eye.distanceTo(rig.torso()));
    });
    expect(own.driverOut, "he was thrown").not.toBeNull();
    expect(slowest, "the slowest time ran").toBeLessThan(0.1);
    expect(placed, "frames the cinematic had the camera").toBeGreaterThan(4 * FRAME_HZ);
    expect(nearest, "the nearest the eye came to him in real time (m)").toBeLessThan(6);
    expect(inMetal, "frames with the eye in metal").toBe(0);
    expect(cine.on, "over").toBe(false);
    expect(engine["clock"].phase, "the clock").toBe("approach");
    expect(engine["clock"].timeScale, "time").toBe(1);
  });

  // mutation: sed -i 's/!this.view.flying \&\& this.autoSlomo \&\& this.clock.userTimeScale === null/!this.view.flying \&\& this.clock.userTimeScale === null/' src/game/engine/engine.ts
  it("when the same head-on comes with the slow motion setting off, then time and the camera are left alone", () => {
    freshCity(false);
    const own = headOn();
    let slowest = 1;
    let placed = 0;
    frames(3, () => {
      slowest = Math.min(slowest, rig.engine["clock"].timeScale);
      if (rig.engine["cityCine"].on) placed++;
    });
    expect(own.driverOut, "he was thrown").not.toBeNull();
    expect(slowest, "the slowest time ran").toBe(1);
    expect(placed, "frames of a cinematic").toBe(0);
  });
});

describe("given the player watching another car of the city", () => {
  // mutation: sed -i 's/this.seat.mode === "global" ? -1 : this.seat.carIndex;/this.seat.mode === "global" ? -1 : 0;/' src/game/engine/engine.ts
  it("when that car meets a third head-on, then the cinematic plays for it", () => {
    const { engine } = rig;
    const third = rig.cars().findIndex((car, index) => index > other && !car.stored);
    engine["seat"].focus(other);
    engine["seat"].mode = "follow";
    rig.run(FRAME);
    const { x, z, yaw } = start;
    rig.cars()[0]!.spawnFacing(x + detCos(yaw) * 30, z - detSin(yaw) * 30, yaw, 0);
    rig.cars()[third]!.spawnFacing(x + detSin(yaw) * RUN_UP_M, z + detCos(yaw) * RUN_UP_M, yaw + Math.PI, CRASH_MPS);
    rig.cars()[other]!.spawnFacing(x, z, yaw, CRASH_MPS);
    let slowest = 1;
    let placed = 0;
    frames(3, () => {
      slowest = Math.min(slowest, engine["clock"].timeScale);
      if (engine["cityCine"]["placed"]) placed++;
    });
    expect(slowest, "the slowest time ran").toBeLessThan(0.1);
    expect(placed, "frames the cinematic had the camera").toBeGreaterThan(FRAME_HZ);
  });
});

describe("given another player seated in the room", () => {
  // mutation: sed -i 's/alone: () => !this.net.client \&\& this.netSeats.size === 0,/alone: () => true,/' src/game/engine/engine.ts
  it("when a head-on throws the host out, then the cuts play and time never slows", () => {
    const { engine } = rig;
    const seats = engine["netSeats"];
    engine["netSeats"] = new Map([[GUEST_CAR, "Zed"]]);
    try {
      headOn();
      let slowest = 1;
      let placed = 0;
      frames(4, () => {
        slowest = Math.min(slowest, engine["clock"].timeScale);
        if (engine["cityCine"]["placed"]) placed++;
      });
      expect(placed, "frames the cinematic had the camera").toBeGreaterThan(FRAME_HZ);
      expect(slowest, "the slowest time ran").toBe(1);
    } finally {
      engine["netSeats"] = seats;
    }
  });
});

describe("given a wreck with a dead engine, shoved down the city's road at 10 m/s", () => {
  /** Its speed (m/s) a second later, with the crash clock `sinceCrash` s past a crash. */
  function speedAfter(sinceCrash: number): number {
    freshCity(true);
    const wreck = rig.cars()[0]!;
    wreck.spawnFacing(start.x, start.z, start.yaw, 10);
    wreck.crashed = true;
    wreck.deform.drivetrainAlive = false;
    rig.engine["clock"].wallSinceImpact = sinceCrash;
    rig.run(1);
    expect(rig.engine["clock"].wallSinceImpact, "control: the clock was left there").toBe(sinceCrash);
    return wreck.velocity.length();
  }

  // mutation: sed -i 's/settleStep(cars, h, !this.showOpenWorld \&\& this.clock.wallSinceImpact > 0.2);/settleStep(cars, h, this.clock.wallSinceImpact > 0.2);/' src/game/engine/engine.ts
  it("when a cinematic's clock runs, then it slides on as it does without one", () => {
    const without = speedAfter(0);
    expect(without, "control: it still slides (m/s)").toBeGreaterThan(5);
    expect(speedAfter(1), "with the clock past a crash (m/s)").toBeCloseTo(without, 2);
  });
});
