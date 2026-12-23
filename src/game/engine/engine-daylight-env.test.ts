import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { HudStore } from "../hud/hud-store.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";
import { servePublic } from "./page-files.test-util.ts";
import { PageWorker } from "./page-worker.test-util.ts";

describe("given the real engine with a studio environment loaded", () => {
  let engine: CrashEngine;
  const studio = new THREE.Texture();

  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine({ hud: new HudStore(), fades: true });
    engine["envMap"] = studio;
    engine["envChoice"] = -2;
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  it("when an outdoor scene chooses its environment, then the cars reflect the daylight sky, built once and kept", () => {
    engine["sceneId"] = "fleet";
    engine["chooseEnvironment"]();
    const outdoors = engine["scene"].environment;
    expect(outdoors && outdoors !== studio, "the sky over the ground, not the studio").toBeTruthy();
    engine["envChoice"] = -2;
    engine["chooseEnvironment"]();
    expect(engine["scene"].environment, "the same texture the second time: no rebuild").toBe(outdoors);
  });

  it("when the scene is a studio's, then the studio environment is back, and the sky returns outdoors", () => {
    engine["sceneId"] = "garage";
    engine["chooseEnvironment"]();
    expect(engine["scene"].environment, "garage").toBe(studio);
    engine["sceneId"] = "fleet";
    engine["chooseEnvironment"]();
    expect(engine["scene"].environment, "fleet again").not.toBe(studio);
  });

  it("when the night comes, then the night's own environment is chosen, and the day's returns with the day", () => {
    engine["sceneId"] = "fleet";
    engine["stage"].setNight(false);
    engine["chooseEnvironment"]();
    const day = engine["scene"].environment;
    engine["stage"].setNight(true);
    engine["chooseEnvironment"]();
    const night = engine["scene"].environment;
    expect(night, "night differs from day").not.toBe(day);
    engine["stage"].setNight(false);
    engine["chooseEnvironment"]();
    expect(engine["scene"].environment, "the day's, kept").toBe(day);
  });

  it("when the studio's file arrives while Ultra's sky is worn, then the sky stays, and the studio's is there for a studio scene once Ultra is off", async () => {
    servePublic();
    Object.assign(globalThis, { Worker: PageWorker });
    const scene = engine["scene"];
    const sky = new THREE.Texture();
    const before = engine["envMap"];
    scene.environment = sky;
    Reflect.set(engine["cine"], "ultra", { isWorn: true });
    try {
      await engine["attachStudioEnv"]();
      expect(engine["envMap"], "control: the file arrived").not.toBe(before);
      expect(scene.environment, "Ultra's sky").toBe(sky);
    } finally {
      engine["cine"].ultra = null;
    }
    engine["sceneId"] = "garage";
    engine["chooseEnvironment"]();
    expect(scene.environment, "the garage's").toBe(engine["envMap"]);
  });

  it("when the frame is drawn by WebGPU, then the outdoor environment is prefiltered by its renderer, differs by night and day, and its strength follows the open world's hour", () => {
    const prefiltered: THREE.Texture[] = [];
    const gpu = { prefilter: (equirect: THREE.Texture): THREE.Texture => (prefiltered.push(equirect), new THREE.Texture()) };
    const drawn = engine["renderer"];
    const stage = engine["stage"];
    const forgetDaylight = (): void => {
      engine["daylight"]?.dispose();
      engine["daylight"] = null;
    };
    forgetDaylight();
    Reflect.set(engine, "webgpu", gpu);
    Reflect.set(engine, "renderer", {});
    try {
      engine["sceneId"] = "fleet";
      engine["envChoice"] = -2;
      stage.setNight(false);
      engine["chooseEnvironment"]();
      const day = engine["scene"].environment;
      expect(day && day !== studio, "the sky over the ground, not the studio").toBeTruthy();
      expect(prefiltered.length, "the day's built by the WebGPU prefilter").toBe(1);
      stage.setNight(true);
      engine["chooseEnvironment"]();
      expect(engine["scene"].environment, "the night's differs from the day's").not.toBe(day);
      expect(prefiltered.length, "the night's built too").toBe(2);
      stage.setNight(false);
      stage.setDayHour(13);
      const noon = engine["scene"].environmentIntensity;
      stage.setDayHour(22);
      expect(engine["scene"].environmentIntensity, "the strength follows the hour").toBeLessThan(noon);
      expect(engine["scene"].environmentIntensity, "and is the stage's for it").toBe(stage.envIntensity);
    } finally {
      stage.setDayHour(null);
      stage.setNight(false);
      Reflect.set(engine, "webgpu", null);
      Reflect.set(engine, "renderer", drawn);
      forgetDaylight();
      engine["envChoice"] = -2;
    }
  });
});
