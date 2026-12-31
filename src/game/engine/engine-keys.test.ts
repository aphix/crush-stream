import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { setGround } from "../world/ground.ts";
import { DRIVE_KEYS } from "../vehicle/drive-input.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, pressKey, stubBrowser } from "./engine-headless.test-util.ts";
import { RADIO_KEYS, SCENE_KEY_BINDINGS, SEAT_KEYS, TETHER_KEYS } from "./engine-keys.ts";

const DRIVING_CODES: string[] = [...Object.values(DRIVE_KEYS).flat(), ...Object.values(SEAT_KEYS).flat(), ...Object.values(TETHER_KEYS)];
const SEAT_MODES = ["global", "follow", "drive"] as const;

describe("given the key tables the engine reads", () => {
  it("when the driving keys are listed, then the wheel, pedals, handbrake, boost, camera and reset are in the list", () => {
    for (const code of ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight", "Space", "ShiftLeft", "KeyV", "KeyR", "Escape", "KeyC", "KeyQ", "KeyX"]) {
      expect(DRIVING_CODES.includes(code), `${code} is a driving key`).toBeTruthy();
    }
  });

  it("when the radio's keys are set against them, then neither is one", () => {
    for (const code of Object.values(RADIO_KEYS)) expect(DRIVING_CODES.includes(code), `${code} drives too`).toBe(false);
  });

  for (const binding of SCENE_KEY_BINDINGS) {
    it(`when the ${binding.scene} key (${binding.label}) is set against the driving keys, then it is none of them`, () => {
      expect(DRIVING_CODES.includes(binding.code), `${binding.code} drives and picks ${binding.scene}`).toBe(false);
      expect(/^Digit/.test(binding.code), `${binding.code} is a rig's fire key`).toBe(false);
      expect(SCENE_KEY_BINDINGS.filter((other) => other.code === binding.code).length, `${binding.code} picks one scene`).toBe(1);
    });
  }
});

describe("given the open world's day keys", () => {
  it("when the day keys are set against the scene keys, the race view and each other, then they are the number pad's, none of them is another job's, and H stays the race view", () => {
    const dayKeys = [SEAT_KEYS.dayBack, SEAT_KEYS.dayForward];
    expect(new Set(dayKeys).size, "two keys").toBe(2);
    for (const code of dayKeys) {
      expect(code.startsWith("Numpad"), `${code} is on the number pad`).toBe(true);
      expect(SCENE_KEY_BINDINGS.some((binding) => binding.code === code), `${code} picks a scene`).toBe(false);
      expect(Object.values(DRIVE_KEYS).flat().includes(code), `${code} drives`).toBe(false);
      expect(Object.entries(SEAT_KEYS).filter(([, other]) => other === code).length, `${code} is one seat key`).toBe(1);
    }
    expect(SEAT_KEYS.raceView, "the race view's key").toBe("KeyH");
  });
});

describe("given the real engine in the sandbox", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let engine: CrashEngine;
  const seatAs = (mode: (typeof SEAT_MODES)[number]): void => {
    engine["seat"].mode = mode;
    engine["seat"].carIndex = mode === "global" ? -1 : 0;
    engine["keys"].clear();
    engine["sceneFade"].pending = null;
  };
  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine({ fades: true });
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  const driveCases = SEAT_MODES.flatMap((mode) => Object.values(DRIVE_KEYS).flat().map((code) => ({ it: `when ${code} is pressed with the seat in ${mode}, then no scene is picked`, mode, code })));
  for (const testCase of driveCases) {
    it(testCase.it, () => {
      seatAs(testCase.mode);
      pressKey(engine, testCase.code);
      expect(engine["sceneFade"].pending, "the scene is not switched").toBe(null);
    });
  }

  const sceneCases = SEAT_MODES.flatMap((mode) => SCENE_KEY_BINDINGS.map((binding) => ({ it: `when ${binding.label} is pressed with the seat in ${mode}, then ${binding.scene} is picked`, mode, code: binding.code, expectedScene: binding.scene })));
  for (const testCase of sceneCases) {
    it(testCase.it, () => {
      seatAs(testCase.mode);
      pressKey(engine, testCase.code);
      expect(engine["sceneFade"].pending, "the picked scene").toBe(testCase.expectedScene);
    });
  }

  it("when any scene key is pressed in the open world, then he stays there", () => {
    seatAs(SEAT_MODES[0]!);
    Object.defineProperty(engine, "showOpenWorld", { value: true, configurable: true });
    for (const { code, label } of SCENE_KEY_BINDINGS) {
      pressKey(engine, code);
      expect(engine["sceneFade"].pending, `${label}: the scene is not switched`).toBe(null);
    }
    Reflect.deleteProperty(engine, "showOpenWorld");
  });
});
