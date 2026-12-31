import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { AI_EVERY_SLICE } from "../ai/constants.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { HudStore } from "../hud/hud-store.ts";
import { encodeShare } from "../hud/share-url.ts";
import { TIME_OF_DAY } from "../match/types.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { TRACK_ID } from "../world/constants.ts";
import { activeGround, setGround } from "../world/ground.ts";
import { WEATHER_CHOICES } from "../world/openworld/weather.ts";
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

  // mutation: sed -i '/^    if (!this.showOpenWorld) this.openWorld.stopWeather();/d' src/game/engine/engine.ts
  it("when the city lies in snow and he goes straight to a course that the pick follows him to, then it snows there too, on the ground and in the air, twenty seconds on", () => {
    engine.setWeather("snow");
    engine["setScene"]("openworld");
    runSeconds(engine, 1);
    expect([isFalling(), MATERIAL_SNOW.value], "control: snow over the city").toEqual([true, 1]);
    engine["setScene"]("race");
    runSeconds(engine, 20);
    expect([engine["race"].active, engine.showOpenWorld], "control: on a course").toEqual([true, false]);
    expect([isFalling(), MATERIAL_SNOW.value], "snow over the course").toEqual([true, 1]);
    engine["setScene"]("fleet");
    runSeconds(engine, 0.1);
  });

  // mutation: sed -i 's/      this.hostWeather = choice;/      this.weather = choice;/' src/game/engine/engine.ts
  it("when a guest is told his host's snow on a course, then the menu shows it and the course grips by it; alone again he has his own pick back", () => {
    engine.setWeather("rain");
    engine["setScene"]("race");
    const { net } = engine;
    const { role } = net;
    Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
    try {
      net["game"].setWeather(WEATHER_CHOICES.indexOf("snow"));
      expect(WEATHER_CHOICES[net["game"].weather()], "what the room plays in").toBe("snow");
      engine["weatherFrame"](1 / FRAME_HZ);
      expect([engine["weatherShown"](), activeGround().slick], "shown, and its grip").toEqual(["snow", 0.35]);
    } finally {
      Object.defineProperty(net, "role", { value: role, configurable: true, writable: true });
    }
    engine["weatherFrame"](1 / FRAME_HZ);
    expect([engine["weatherShown"](), activeGround().slick], "alone again").toEqual(["rain", 1]);
    engine["setScene"]("fleet");
    runSeconds(engine, 0.1);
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

  it("when a campaign in rain has snow of its own on its second course, then round one is in rain and round two in snow, a retry too; a pick during round two is that round's alone; and the rain is back after it", () => {
    const shown = (): string => `${engine["weatherShown"]()} ${activeGround().slick}`;
    engine.setWeather("rain");
    engine["setScene"]("race");
    engine.raceCommand({ type: "program", options: null });
    engine.raceCommand({ type: "options", options: { mode: "campaign", laps: 1, aiCount: 1, spectate: true, campaign: [TRACK_ID.oval, TRACK_ID.stunt], campaignWeather: { [TRACK_ID.stunt]: "snow" } } });
    engine.raceCommand({ type: "campaign" });
    runSeconds(engine, 0.1);
    expect(shown(), "round one").toBe("rain 1");
    engine.raceCommand({ type: "end" });
    engine.raceCommand({ type: "next" });
    engine.raceCommand({ type: "next" });
    runSeconds(engine, 0.1);
    expect(engine["race"].courseId, "control: the second course").toBe(TRACK_ID.stunt);
    expect(shown(), "round two").toBe("snow 0.35");
    expect(WEATHER_CHOICES[engine.net["game"].weather()], "what a room's guests are sent").toBe("snow");
    engine.raceCommand({ type: "retry" });
    runSeconds(engine, 0.1);
    expect(shown(), "tried again").toBe("snow 0.35");
    const link = encodeShare(engine["shareState"]());
    expect(link, "the link, for a reload").toContain("weather=rain");
    expect(link, "the link, for a reload").toContain("campw=stunt.snow");
    engine.setWeather("ice");
    runSeconds(engine, 0.1);
    expect(shown(), "ice picked in the settings").toBe("ice 0.25");
    engine.raceCommand({ type: "quit" });
    runSeconds(engine, 0.1);
    expect(shown(), "back at the setup menu").toBe("rain 1");
    engine["setScene"]("fleet");
    runSeconds(engine, 0.1);
  });
});
