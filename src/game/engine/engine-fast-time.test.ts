import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { BEAT_S } from "./fast-time.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { freshCity } from "./openworld-street.test-util.ts";

const FAST = 10;
const BEATS = 480;

/** The page asks for a frame every `wallS`, `frames` times, on a clock that stands still within a frame: no beat is left out for want of time. */
function page(rig: OnFootRig, wallS: number, frames: number): void {
  let ms = performance.now();
  const clock = vi.spyOn(performance, "now").mockImplementation(() => ms);
  rig.engine["last"] = ms;
  for (let f = 0; f < frames; f++) rig.engine["tick"]((ms += wallS * 1000));
  clock.mockRestore();
}

/** `run` in a city made again from its seed, cars and all (the scene is left and entered), seen by a free camera, with no bodies for passers-by: the people's rows, the city's log and where people stand after it, and the pictures drawn. */
function cityAfter(rig: OnFootRig, run: () => void) {
  const { engine } = rig;
  engine["setScene"]("fleet");
  rig.run(FRAME);
  engine["setScene"]("openworld");
  freshCity(rig);
  engine["view"].enterFree();
  engine.setTimeScale(FAST);
  const render = vi.spyOn(engine["cine"], "render");
  run();
  const drawn = render.mock.calls.length;
  render.mockRestore();
  const { state, poses } = engine["openWorld"]["crowd"]!;
  return { rows: Int32Array.from(state.ints), log: Float64Array.from(engine["openWorld"]["crowd"]!.eventLog()), x: Float32Array.from(poses.x), drawn };
}

describe("given the real engine in the open world, its player alone", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const note = () => rig.engine["timeNote"]();

  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  });

  beforeEach(() => {
    rig.engine.setTimeScale(null);
    rig.freshAtWheel();
  });

  afterAll(() => rig.engine.dispose());

  it("when eight seconds of the city pass at ten times normal speed, then its people and its log are those of every beat drawn, with a fifth of the pictures at most", () => {
    const everyBeat = (): void => {
      for (let beat = 0; beat < BEATS; beat++) rig.run(BEAT_S);
    };
    const each = cityAfter(rig, everyBeat);
    expect(firstMismatch(cityAfter(rig, everyBeat).rows, each.rows), "control: the same city twice").toBeUndefined();
    const fast = cityAfter(rig, () => page(rig, FRAME, BEATS / FAST));
    expect(each.drawn, "pictures with every beat drawn").toBe(BEATS);
    expect(fast.drawn, "pictures at ten times").toBeLessThanOrEqual(BEATS / 5);
    expect(firstMismatch(fast.rows, each.rows), "the people's rows").toBeUndefined();
    expect(firstMismatch(fast.log, each.log), "the city's log").toBeUndefined();
    expect(firstMismatch(fast.x, each.x), "where they stand").toBeUndefined();
  });

  it("when he watches at five times and touches the gas, then time is normal again in that frame and the car is his", () => {
    rig.engine.setTimeScale(5);
    page(rig, FRAME, 30);
    expect(note(), "what the setting says").toMatch(/^Watching at [\d.]+x of 5x\. Touch the controls for normal speed$/);
    rig.engine["keys"].add("KeyW");
    page(rig, FRAME, 1);
    expect(rig.engine["speed"], "the speed").toBe(1);
    expect(rig.engine["timeSetting"], "the setting").toBeNull();
    rig.run(1);
    expect(rig.cars()[0]!.velocity.length(), "his car's speed (m/s)").toBeGreaterThan(1);
  });

  it("when he is in a room, then time is normal whatever the setting says, and it says so; alone again, the setting holds", () => {
    rig.engine.setTimeScale(FAST);
    const inRoom = vi.spyOn(rig.engine["net"], "inRoom", "get").mockReturnValue(true);
    rig.run(FRAME);
    expect([rig.engine["speed"], rig.engine["clock"].timeScale, note()], "in the room").toEqual([1, 1, "Online: always 1x"]);
    inRoom.mockRestore();
    rig.run(FRAME);
    expect(rig.engine["speed"], "alone again").toBe(FAST);
  });

  it("when another scene is on, then the setting comes to twice normal speed there, and it says so", () => {
    rig.engine.setTimeScale(FAST);
    rig.engine["setScene"]("fleet");
    rig.run(1);
    expect([rig.engine["speed"], rig.engine["clock"].userTimeScale, note()], "in the fleet").toEqual([1, 2, "2x here. Faster in the open world, alone"]);
  });
});
