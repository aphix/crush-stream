import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { BEAT_S } from "./fast-time.ts";
import { FOOT_RESET_HOLD } from "../hud/reset-hold.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { pressKey } from "./engine-headless.test-util.ts";
import { FRAME, holdPad, OnFootRig } from "./engine-onfoot.test-util.ts";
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
  // Before the city is made: a body somebody got in its first seconds would fall at another moment in every run.
  engine.setTimeScale(FAST);
  freshCity(rig);
  engine["view"].enterFree();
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

  /** He watches at ten times, on foot or at the wheel, and `touch`es something: the speed two frames later (the first reads the pad). */
  function speedAfter(isOnFoot: boolean, touch: () => void): number {
    rig.engine.setTimeScale(null);
    rig.freshAtWheel();
    if (isOnFoot) rig.getOut();
    rig.engine["keys"].clear();
    rig.engine.setTimeScale(FAST);
    page(rig, FRAME, 6);
    touch();
    page(rig, FRAME, 2);
    const speed = rig.engine["speed"];
    rig.engine["keys"].clear();
    rig.engine["onFoot"].arms.aim(false);
    holdPad(null);
    return speed;
  }

  it("when he watches at ten times and touches a key, a button of the pad or aim, or punches with a click, then time is normal again; with no touch it is not", () => {
    const { engine } = rig;
    for (const isOnFoot of [false, true]) {
      const where = isOnFoot ? "on foot" : "at the wheel";
      expect(speedAfter(isOnFoot, () => {}), `control, ${where}`).toBe(FAST);
      for (const key of ["Space", "ShiftLeft", "KeyR", "KeyE", "Enter"]) expect(speedAfter(isOnFoot, () => pressKey(engine, key)), `${key}, ${where}`).toBe(1);
      for (const button of [PAD_BUTTON.south, PAD_BUTTON.west, PAD_BUTTON.north]) expect(speedAfter(isOnFoot, () => holdPad(button)), `pad button ${button}, ${where}`).toBe(1);
    }
    expect(speedAfter(true, () => void engine["view"].click?.()), "a click that punches").toBe(1);
    expect(speedAfter(true, () => engine["onFoot"].arms.aim(true)), "aim").toBe(1);
  });

  it("when a key is tapped and let go between two frames, then time is normal again all the same", () => {
    expect(
      speedAfter(true, () => {
        pressKey(rig.engine, "KeyE");
        rig.engine["keys"].clear();
      }),
    ).toBe(1);
  });

  it("when the city runs at twice normal speed, then he holds the reset key as long and the stick turns the view as far as at normal speed", () => {
    const { engine } = rig;
    const walked = (speed: number | null) => {
      engine.setTimeScale(null);
      rig.freshAtWheel();
      rig.getOut();
      engine.setTimeScale(speed);
      page(rig, FRAME, 6);
      const from = engine["view"].orbitAngle;
      holdPad(null, 1);
      page(rig, FRAME, 30);
      holdPad(null);
      const turned = engine["view"].orbitAngle - from;
      engine["keys"].add("KeyR");
      page(rig, FRAME, Math.round((FOOT_RESET_HOLD * 0.7) / FRAME));
      engine["keys"].clear();
      return { turned, phase: rig.phase() };
    };
    const normal = walked(null);
    const twice = walked(2);
    expect(Math.abs(normal.turned), "control: the stick turns the view (rad)").toBeGreaterThan(0.5);
    expect(twice.turned / normal.turned, "the turn at twice against normal").toBeCloseTo(1, 1);
    expect([normal.phase, twice.phase], "R held for less than it takes").toEqual(["onFoot", "onFoot"]);
  });

  it("when he watches at ten times, then no sound is started, and at normal speed the same street is heard", () => {
    const { engine } = rig;
    const audio = engine["audio"];
    const starts = (["effect", "hit", "scrape", "footstep", "horn", "shot", "thunder", "playUi"] as const).map((name) => vi.spyOn(audio, name));
    const heardAt = (speed: number | null): number => {
      engine.setTimeScale(speed);
      for (const start of starts) start.mockClear();
      page(rig, FRAME, 120);
      engine.uiSound("confirm");
      engine["weatherArt"]["host"].thunder(500);
      return starts.reduce((sum, start) => sum + start.mock.calls.length, 0);
    };
    engine.audioOn = true;
    try {
      rig.getOut();
      expect(heardAt(null), "control: at normal speed").toBeGreaterThan(2);
      expect(heardAt(FAST), "at ten times").toBe(0);
    } finally {
      engine.audioOn = false;
      for (const start of starts) start.mockRestore();
    }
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
