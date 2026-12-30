import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { DERBY_CLIP, REHIT_S, type HighlightClip } from "../match/highlights.ts";
import { carLayout } from "../net/car-pose.ts";
import { decodeSaved, encodeSaved } from "../net/reel-codec.ts";
import { POKE } from "../vehicle/car-core.ts";
import { HANDLING } from "../vehicle/vehicle-classes.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { setGround } from "../world/ground.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, pressKey, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";
import { LAST_TEN_KEY } from "./engine-keys.ts";
import { ClipSim } from "./engine-replay.ts";

/** Each car's speed into the staged head-on: twice it is well over what counts as an impact. */
const HEAD_ON_MPS = 15;
/** How far (m) each starts from where they meet, a meter between their bumpers: in every field of drivers too near to brake or steer away (from 4.5 m half of them did). And where that is: beside the mound in the arena's middle. */
const HEAD_ON_FROM_M = 3;
const HEAD_ON_X = 18;
const HEAD_ON_APART_M = 14;
/** A car at a step's start: where it is, how it moves, how often it was put on a spot. */
const STATE = 7;

describe("given the real engine with the capture tool on", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let engine: CrashEngine;
  /** Every car at the start of each step the recorder took, by its step. */
  let trace: Map<number, Float64Array>;
  const recorder = () => engine["race"].recorder;
  const own = () => engine["live"]()[engine["ownCar"]()]!;

  function stateOf(): Float64Array {
    const cars = engine["cars"];
    const out = new Float64Array(cars.length * STATE);
    for (const [i, { group, velocity, placements }] of cars.entries()) out.set([group.position.x, group.position.y, group.position.z, velocity.x, velocity.y, velocity.z, placements], i * STATE);
    return out;
  }

  /** The last `seconds` through the codec, as a file holds them. */
  async function cutClip(seconds: number): Promise<HighlightClip> {
    const cut = recorder().cut(seconds, engine["ownCar"]())!;
    const clip = await decodeSaved(await encodeSaved(cut.clip), carLayout(engine["cars"][0]!));
    if (typeof clip === "string") throw new Error(`the clip does not decode: ${clip}`);
    return clip;
  }

  const lengthOf = (clip: HighlightClip): number => clip.h.reduce((sum, h) => sum + h, 0);

  /** Replays `clip` in the scene that is up and counts the car-steps whose place or motion is not the live run's to the bit. */
  function strays(clip: HighlightClip): { compared: number; strayed: number; first: string } {
    const from = recorder()["step"] - clip.h.length;
    const cars = clip.cars.map((car) => engine["cars"][car.slot]!);
    const sim = new ClipSim(clip, cars, engine["highlights"]["host"].scene);
    engine["race"].resetProps();
    sim.restart();
    let compared = 0;
    let strayed = 0;
    let first = "";
    while (!sim.done) {
      sim.advanceTo(sim.time + 1e-6);
      const live = trace.get(from + sim.step);
      if (live === undefined) break;
      const before = trace.get(from + sim.step - 1)!;
      const now = stateOf();
      for (const { slot, name } of clip.cars) {
        const at = slot * STATE;
        // Put on a spot or pushed at this very boundary: the live state read here is already the one after it.
        if (live[at + STATE - 1] !== before[at + STATE - 1] || clip.pokes.some((x) => x.step === sim.step && x.kind === POKE.shove && clip.cars[x.car]!.slot === slot)) continue;
        compared++;
        let gap = 0;
        for (let k = 0; k < STATE - 1; k++) gap = Math.max(gap, Math.abs(now[at + k]! - live[at + k]!));
        if (gap === 0) continue;
        strayed++;
        if (first === "") first = `step ${sim.step} of ${clip.h.length}, car ${slot} (${name}): ${gap}`;
      }
    }
    return { compared, strayed, first };
  }

  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine({ pacer: true });
    engine.toggleLastTen();
    const startStep = recorder().startStep.bind(recorder());
    trace = new Map();
    // No spy: those are put back before each row.
    recorder().startStep = (cars) => {
      trace.set(recorder()["step"], stateOf());
      startStep(cars);
    };
  }, 120_000);
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  // mutation: sed -i 's/this.keyBefore(this.time - seconds)/this.keyBefore(this.time)/' src/game/engine/engine-record.ts
  it("when a race is cut 3 s after its cars were put on the grid, then the clip runs from its first step and replays the live run to the bit", async () => {
    engine["setScene"]("race");
    engine.raceCommand({ type: "start" });
    runSeconds(engine, 3);
    const clip = await cutClip(10);
    expect(clip.h.length, "every step there is").toBe(recorder()["step"]);
    expect(clip.cars.length, "every car").toBe(engine["live"]().length);
    const { compared, strayed, first } = strays(clip);
    expect(compared, "car-steps compared").toBeGreaterThan(1000);
    expect(strayed, first).toBe(0);
  }, 120_000);

  // mutation: sed -i 's/^    w.restSleep = clip.trackId === OPENWORLD_ID;//' src/game/engine/engine-replay.ts
  it("when ten seconds of the open world are cut with nobody crashed, a door swung and a push given in them, then every car replays to the bit", async () => {
    engine["setScene"]("openworld");
    engine["openWorld"].setHour(13);
    runSeconds(engine, 6);
    engine["keys"].add("KeyW");
    runSeconds(engine, 3);
    engine["keys"].clear();
    own().setDoorOpen(DRIVER_SIDE, 0.6);
    runSeconds(engine, 1);
    own().shove(0.8, 0, -0.4);
    runSeconds(engine, 4);
    const clip = await cutClip(10);
    expect(clip.trackId).toBe(OPENWORLD_ID);
    expect(lengthOf(clip) >= 10 && lengthOf(clip) <= 11.1, `${lengthOf(clip)} s`).toBe(true);
    expect(clip.pokes.length, "the door and the push are in it").toBeGreaterThanOrEqual(2);
    const { compared, strayed, first } = strays(clip);
    expect(compared, "car-steps compared").toBeGreaterThan(1000);
    expect(strayed, first).toBe(0);
  }, 120_000);

  // mutation: sed -i 's/^    if (at < this.lastAt) this.startAgain();//' src/game/engine/engine-moments.ts
  it("when the open world was entered after a race that ran longer, then who stands near is written down four times a second up to now, and nothing of the race is left", () => {
    engine["setScene"]("race");
    engine.raceCommand({ type: "start" });
    runSeconds(engine, 8);
    engine["setScene"]("openworld");
    engine["openWorld"].setHour(13);
    runSeconds(engine, 5);
    const { rows } = engine["moments"];
    const last = rows.at(-1)!;
    expect(Math.abs(engine["elapsedWall"] - last.at), "seconds between the last row and now").toBeLessThanOrEqual(0.3);
    expect(rows.length, "rows in five seconds").toBeGreaterThanOrEqual(15);
    expect(rows.every(({ at, city }) => at <= last.at && city !== null), "each one the city's").toBe(true);
    expect(rows.some(({ city }) => city !== null && city.people.length > 0), "somebody near").toBe(true);
  }, 120_000);

  // mutation: sed -i 's/(this.derbyMode ? this.derbyCollide(car, slot, h) : this.race.courseHit(car, slot, h))/this.race.courseHit(car, slot, h)/' src/game/engine/engine.ts
  it("when a derby with a head-on in it is cut, then the impact is listed and its cars replay to the bit", async () => {
    engine["setScene"]("derby");
    runSeconds(engine, 8);
    const [one, other] = engine["live"]();
    const face = (from: number, speed: number): void => {
      for (const [car, side] of [[one!, -1], [other!, 1]] as const) {
        car.spawnFacing(HEAD_ON_X, side * from, side < 0 ? 0 : Math.PI, speed);
        engine["dressCar"](car);
      }
    };
    // Apart for longer than `REHIT_S` first: two that have just touched make a re-hit, no impact.
    face(HEAD_ON_APART_M, 0);
    runSeconds(engine, REHIT_S + 0.1);
    face(HEAD_ON_FROM_M, HEAD_ON_MPS);
    runSeconds(engine, 4);
    const clip = await cutClip(10);
    expect(clip.trackId).toBe(DERBY_CLIP);
    expect(clip.impacts, "impacts").toBeGreaterThan(0);
    expect(clip.hits.every((hit) => hit.t >= 0 && hit.t <= lengthOf(clip)), "each inside the clip").toBe(true);
    const { compared, strayed, first } = strays(clip);
    expect(compared, "car-steps compared").toBeGreaterThan(1000);
    expect(strayed, first).toBe(0);
  }, 120_000);

  // mutation: sed -i 's/ \&\& this.realism === HANDLING.realism;/;/' src/game/engine/engine-record.ts
  it("when the realism slider is moved while the open world or the derby is recorded, then the cut starts there and replays by the new one to the bit", async () => {
    const before = HANDLING.realism;
    try {
      for (const [scene, realism] of [["openworld", 0.9], ["derby", 0.1]] as const) {
        engine["setScene"](scene);
        runSeconds(engine, 2);
        engine.setRealism(realism);
        runSeconds(engine, 3);
        const clip = await cutClip(10);
        expect(clip.realism, `${scene}: the clip's realism`).toBe(realism);
        expect(lengthOf(clip), `${scene}: seconds since the slider moved`).toBeLessThanOrEqual(3.2);
        const { compared, strayed, first } = strays(clip);
        expect(compared, `${scene}: car-steps compared`).toBeGreaterThan(1000);
        expect(strayed, `${scene}: ${first}`).toBe(0);
      }
    } finally {
      engine.setRealism(before);
    }
  }, 120_000);

  // mutation: sed -i 's/^      if (this.keepsLast) this.recordRoam(cars);/      this.recordRoam(cars);/' src/game/engine/engine-race.ts
  // mutation: sed -i 's/^      if (!e.repeat) this.captureLastTen();/      this.captureLastTen();/' src/game/engine/engine-input.ts
  it("when the key goes down and repeats, or the pad's Back is held, then each is one press; a tap of Back is none, and with the tool off nothing is", () => {
    const presses = (act: () => void): number => {
      const before = engine["lastTenPresses"];
      act();
      return engine["lastTenPresses"] - before;
    };
    const holdBack = (seconds: number) => () => {
      const { touch } = engine["pad"];
      const pad = engine["pad"].state;
      const back = 1 << PAD_BUTTON.back;
      pad.held = pad.pressed = back;
      pad.touched = 0;
      for (let t = 0; t < seconds; t += 0.1) {
        engine["holdForLastTen"](pad, 0.1);
        pad.pressed = 0;
      }
      pad.held = 0;
      engine["holdForLastTen"](pad, 0.1);
      touch.held = 0;
    };
    const quiet = vi.spyOn(engine, "quickReport").mockResolvedValue({ payload: {}, context: { scene: "derby", settings: {} } });
    expect(presses(() => pressKey(engine, LAST_TEN_KEY)), "the key").toBe(1);
    expect(presses(() => engine["onKey"](Object.assign(new Event("keydown"), { code: LAST_TEN_KEY, repeat: true, ctrlKey: false, metaKey: false, altKey: false }) as KeyboardEvent)), "its repeat").toBe(0);
    expect(presses(holdBack(1.5)), "Back held").toBe(1);
    expect(presses(holdBack(0.2)), "Back tapped").toBe(0);
    expect(engine["pad"].state.pressed, "the tap is Back's own press, on its release").toBe(1 << PAD_BUTTON.back);
    engine.toggleLastTen();
    expect(presses(() => pressKey(engine, LAST_TEN_KEY)), "the tool off").toBe(0);
    quiet.mockRestore();
    engine["setScene"]("openworld");
    runSeconds(engine, 1);
    expect(recorder().on, "the city's recorder, the tool off").toBe(false);
  });
});
