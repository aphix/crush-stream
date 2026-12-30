import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { STEP } from "../present/ragdoll-config.ts";
import { blankEjection } from "../vehicle/ejection.ts";
import type { CrashEngine } from "./engine.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

/** Wall seconds a frame, as on a machine a big crash slows down: four of the pacer's coarse steps. */
const SLOW_FRAME = 0.05;
/** Frames a thrown man is watched for, well inside his flight. */
const WATCHED = 12;
/** Frames he walks before he is timed (he is at his pace by then), and is timed for. */
const SETS_OFF = 20;
const WALKED = 40;
/** The other cars wait this far off (m), out of his way. */
const PARKED_AT = 40;

/** Car 0's driver leaves it straight up at `up` m/s from 3 m; no camera follows him. `asPlayer`: he is the player's own to walk, as in the open world. */
function throwDriver(engine: CrashEngine, up: number, asPlayer = false): void {
  const cars = engine["live"]();
  const e = blankEjection();
  e.pos.copy(cars[0]!.group.position).setY(3);
  e.rel.set(0, up, 0);
  e.dir.set(0, 1, 0);
  if (asPlayer) engine["ragdolls"].ejectWalker(e, cars);
  else engine["ragdolls"].launch(e, cars, false);
}

const slowFrame = (engine: CrashEngine): void => engine.advance(SLOW_FRAME, { frameDt: SLOW_FRAME });

/** `act` on frames whose every step ends past the deadline: each gives up part of its time. */
function onCutFrames<T>(engine: CrashEngine, act: () => T): T {
  const now = engine.pace["now"];
  Object.assign(engine.pace, { now: () => performance.now() + 1000 });
  try {
    return act();
  } finally {
    Object.assign(engine.pace, { now });
  }
}

/** Over `WATCHED` slow frames: the seconds the drawn cars moved, those the thrown man's own world gave him, those of its solver's steps, and those the pacer gave up. */
function watchFlight(engine: CrashEngine, asPlayer = false): { cars: number; his: number; solver: number; lost: number } {
  throwDriver(engine, 8, asPlayer);
  slowFrame(engine);
  const ragdolls = engine["ragdolls"];
  const him = ragdolls["dolls"].find((doll) => doll.live)!;
  const from = { his: him.age, solver: ragdolls.stats.steps, lost: engine.pace.lost };
  let cars = 0;
  for (let frame = 0; frame < WATCHED; frame++) {
    slowFrame(engine);
    cars += engine.pace.drawn;
  }
  expect(him.live && !him.ground, "he is still in the air").toBe(true);
  return { cars, his: him.age - from.his, solver: (ragdolls.stats.steps - from.solver) * STEP, lost: engine.pace.lost - from.lost };
}

/** How far (m) he walks in each of `frames` slow frames, W held; `thrown`: a driver is thrown as he sets off. */
function strides(rig: OnFootRig, frames: number, thrown: boolean): number[] {
  const { engine } = rig;
  const each: number[] = [];
  engine["keys"].add("KeyW");
  for (let frame = 0; frame < SETS_OFF; frame++) slowFrame(engine);
  if (thrown) throwDriver(engine, 2);
  for (let frame = 0; frame < frames; frame++) {
    const from = rig.torso();
    slowFrame(engine);
    const to = rig.torso();
    each.push(Math.hypot(to.x - from.x, to.z - from.z));
  }
  engine["keys"].delete("KeyW");
  return each;
}

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

describe("given the real engine's fleet on a machine whose frames are slow", () => {
  let rig: OnFootRig;
  beforeAll(async () => {
    rig = await OnFootRig.boot();
    rig.engine["looping"] = false;
    rig.engine.pace.pin = true;
  });
  beforeEach(() => {
    rig.engine.pace.reset();
    rig.normalTime();
    rig.engine["onFoot"].reset();
    rig.engine["ragdolls"].reset();
    rig.place(0, 0, 0);
    for (let i = 1; i < rig.cars().length; i++) rig.place(i, PARKED_AT * (i % 2 === 0 ? 1 : -1), -PARKED_AT + 4 * i);
    rig.sit(0);
    rig.run(0.2);
  });
  afterAll(() => rig.dispose());

  for (const { who, asPlayer } of [
    { who: "a driver", asPlayer: false },
    { who: "the player himself", asPlayer: true },
  ]) {
    it(`when ${who} is thrown high and every frame is too dear and gives up part of its time, then he flies on for the seconds the cars moved, not for the frames' own`, () => {
      const { cars, his, solver, lost } = onCutFrames(rig.engine, () => watchFlight(rig.engine, asPlayer));
      expect(lost, "seconds the pacer gave up").toBeGreaterThan(cars / 4);
      expect(his, "seconds he aged").toBeCloseTo(cars, 6);
      expect(Math.abs(solver - cars), "his solver's seconds off the cars'").toBeLessThan(STEP);
    });
  }

  it("when a driver is thrown high and no frame gives anything up, then he flies for the frames' own seconds, as the cars do", () => {
    const { cars, his, solver, lost } = watchFlight(rig.engine);
    expect(lost, "seconds the pacer gave up").toBe(0);
    expect(cars, "seconds the cars moved").toBeGreaterThan(0);
    expect(his, "seconds he aged").toBeCloseTo(cars, 6);
    expect(Math.abs(solver - cars), "his solver's seconds off the cars'").toBeLessThan(STEP);
  });

  it("when the player walks and nobody is thrown, then on frames that give up part of their time he covers the ground he covers on whole ones", () => {
    rig.getOut();
    const whole = sum(strides(rig, WALKED, false));
    rig.engine["onFoot"].reset();
    rig.engine["ragdolls"].reset();
    rig.sit(0);
    rig.getOut();
    const lost = rig.engine.pace.lost;
    const cut = sum(onCutFrames(rig.engine, () => strides(rig, WALKED, false)));
    expect(rig.engine.pace.lost - lost, "seconds the pacer gave up").toBeGreaterThan((WALKED * SLOW_FRAME) / 4);
    expect(whole, "metres on whole frames").toBeGreaterThan(2);
    expect(Math.abs(cut / whole - 1), `${cut.toFixed(2)} m on cut frames, ${whole.toFixed(2)} m on whole ones`).toBeLessThan(0.02);
  });

  it("when a driver is thrown as the player walks and comes to rest, on frames that give up part of their time, then the player walks slower meanwhile and back at his pace after, and no frame moves him further than one at his pace", () => {
    rig.getOut();
    const own = Math.max(...strides(rig, WALKED, false));
    const each = onCutFrames(rig.engine, () => strides(rig, 4 * WALKED, true));
    const him = rig.engine["ragdolls"]["dolls"].find((doll) => doll.live && !doll.driven)!;
    expect(him.still, "seconds the driver has lain still (on a car's roof)").toBeGreaterThan(1);
    expect(sum(each.slice(2, 8)) / 6, "metres a frame while the driver flies").toBeLessThan(0.8 * own);
    expect(sum(each.slice(-WALKED)) / WALKED, "metres a frame once he lies").toBeGreaterThan(0.9 * own);
    expect(Math.max(...each), "metres in the longest frame").toBeLessThan(1.05 * own);
  });
});
