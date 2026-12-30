import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { AI_EVERY_SLICE } from "../ai/constants.ts";
import { HudStore } from "../hud/hud-store.ts";
import { TIME_OF_DAY } from "../match/types.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { TRACK_ID } from "../world/constants.ts";
import { activeGround, setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

describe("given the real engine", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let engine: CrashEngine;
  const hud = new HudStore();
  const isFalling = (): boolean => engine["scene"].getObjectByName("falling-rain")?.visible === true;

  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine({ hud });
    engine.toggleRace();
    engine.raceCommand({ type: "program", options: { trackId: TRACK_ID.stunt, laps: 1, aiCount: 3, police: false, aggression: 0.5, aiDifficulty: AI_EVERY_SLICE, spectate: false, noReset: false, timeOfDay: TIME_OF_DAY.day } });
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  // mutation: sed -i 's/^    if (cmd.type === "weather") this.setWeather(cmd.weather);/    if (cmd.type === "weather") void 0;/' src/game/engine/engine-scenes.ts
  // mutation: sed -i '/^    this.weatherFrame(wallDt);/d' src/game/engine/engine.ts
  it("when the race menu's Weather is set to snow and the race started, then it snows over the course, its ground grips as snow does, the menu shows it and a clip will carry it; back in the fleet the ground is dry and nothing falls", () => {
    engine.raceCommand({ type: "weather", weather: "snow" });
    engine.raceCommand({ type: "start" });
    runSeconds(engine, 0.5);
    expect(hud.get().race?.weather, "the menu's pick").toBe("snow");
    expect(activeGround().slick, "the course's best grip").toBeCloseTo(0.35, 6);
    expect(isFalling(), "snow in the air").toBe(true);
    expect(MATERIAL_SNOW.value, "snow on the ground").toBe(1);
    expect(engine["race"].recorder["weather"], "what the recorder writes in a clip").toBe("snow");
    const course = activeGround();
    engine["setScene"]("fleet");
    runSeconds(engine, 0.1);
    expect([course.slick, activeGround().slick], "the course's grip and the fleet's").toEqual([1, 1]);
    expect(isFalling(), "snow over the fleet").toBe(false);
    expect(MATERIAL_SNOW.value, "snow on the fleet's floor").toBe(0);
  });

  // mutation: sed -i 's/    if (this.derbyMode || (this.race.active/    if ((this.race.active/' src/game/engine/engine.ts
  it("when rain is picked for the derby, then it rains there and its dirt grips as ever; picked away, it stops within ten seconds", () => {
    engine.setWeather("rain");
    engine["setScene"]("derby");
    runSeconds(engine, 0.2);
    expect(isFalling(), "rain over the derby").toBe(true);
    expect(activeGround().slick, "its grip").toBe(1);
    engine.setWeather("auto");
    runSeconds(engine, 14);
    expect(isFalling(), "after it was picked away").toBe(false);
  });
});
