import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { STEP } from "../present/ragdoll-config.ts";
import { blankEjection } from "../vehicle/ejection.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

/** Wall seconds a frame, as on a machine a big crash slows down: four of the pacer's coarse steps. */
const SLOW_FRAME = 0.05;
/** Frames he is watched for, well inside his flight. */
const WATCHED = 12;

/** Car 0's driver leaves it straight up at 8 m/s from 3 m. */
function throwDriver(engine: CrashEngine): void {
  const cars = engine["live"]();
  const e = blankEjection();
  e.pos.copy(cars[0]!.group.position).setY(3);
  e.rel.set(0, 8, 0);
  e.dir.set(0, 1, 0);
  engine["ragdolls"].launch(e, cars);
  engine.advance(SLOW_FRAME, { frameDt: SLOW_FRAME });
}

/** Over `WATCHED` slow frames: the seconds the drawn cars moved, those his own world gave him, those of its solver's steps, and those the pacer gave up. */
function watch(engine: CrashEngine): { cars: number; his: number; solver: number; lost: number } {
  const ragdolls = engine["ragdolls"];
  const him = ragdolls["dolls"].find((doll) => doll.live)!;
  const from = { his: him.age, solver: ragdolls.stats.steps, lost: engine.pace.lost };
  let cars = 0;
  for (let frame = 0; frame < WATCHED; frame++) {
    engine.advance(SLOW_FRAME, { frameDt: SLOW_FRAME });
    cars += engine.pace.drawn;
  }
  expect(him.live && !him.ground, "he is still in the air").toBe(true);
  return { cars, his: him.age - from.his, solver: (ragdolls.stats.steps - from.solver) * STEP, lost: engine.pace.lost - from.lost };
}

describe("given the real engine's fleet with a driver thrown high out of his car", () => {
  let engine: CrashEngine;
  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine({ pacer: true });
    engine.pace.pin = true;
    await engine["ragdolls"].preload();
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });
  beforeEach(() => {
    engine.reset();
    throwDriver(engine);
  });

  // mutation: sed -i 's/this.ragdolls.update(live ? this.pace.drawn : simDt,/this.ragdolls.update(simDt,/' src/game/engine/engine.ts
  it("when every frame is too dear and gives up part of its time, then he flies on for the seconds the cars moved, not for the frames' own", () => {
    const now = engine.pace["now"];
    // Every step ends past the frame's deadline.
    Object.assign(engine.pace, { now: () => performance.now() + 1000 });
    try {
      const { cars, his, solver, lost } = watch(engine);
      expect(lost, "seconds the pacer gave up").toBeGreaterThan(cars / 4);
      expect(his, "seconds he aged").toBeCloseTo(cars, 6);
      expect(Math.abs(solver - cars), "his solver's seconds off the cars'").toBeLessThan(STEP);
    } finally {
      Object.assign(engine.pace, { now });
    }
  });

  it("when no frame gives anything up, then he flies for the frames' own seconds, as the cars do", () => {
    const { cars, his, solver, lost } = watch(engine);
    expect(lost, "seconds the pacer gave up").toBe(0);
    expect(cars, "seconds the cars moved").toBeGreaterThan(0);
    expect(his, "seconds he aged").toBeCloseTo(cars, 6);
    expect(Math.abs(solver - cars), "his solver's seconds off the cars'").toBeLessThan(STEP);
  });
});
