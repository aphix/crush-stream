import { afterEach, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { DISC_GROUND, FLAT_GROUND, setGround } from "../world/ground.ts";
import type { Stroke, WeatherChoice } from "../world/openworld/weather.ts";
import { CourseWeather } from "./engine-course-weather.ts";

const FRAME = 1 / FRAME_HZ;

/** The weather over a course, and what it told the engine: "clear", or the rain and snow drawn. */
function course() {
  const drawn: ("clear" | { rain: number; snow: number })[] = [];
  const turned: WeatherChoice[] = [];
  const strokes: Stroke[] = [];
  const weather = new CourseWeather({
    draw: ({ rain, snow }) => void drawn.push({ rain, snow }),
    clear: () => void drawn.push("clear"),
    strike: (stroke) => void strokes.push({ ...stroke }),
    turned: (choice) => void turned.push(choice),
  });
  const run = (seconds: number, picked: WeatherChoice, replayed: WeatherChoice | null = null): void => {
    for (let frame = 0; frame < Math.round(seconds * FRAME_HZ); frame++) weather.frame(picked, replayed, FRAME);
  };
  return { weather, drawn, turned, strokes, run };
}

afterEach(() => {
  setGround(null);
  for (const ground of [FLAT_GROUND, DISC_GROUND]) ground.setFrost(0, 0);
});

describe("given a race course", () => {
  // mutation: sed -i 's/^      if (isCut \&\& !this.isClear) this.show();/      this.show();/' src/game/engine/engine-course-weather.ts
  it("when no weather was picked, then nothing is drawn or taken down in ten seconds and its ground grips as it was built", () => {
    const { drawn, strokes, run } = course();
    run(10, "auto");
    expect(drawn, "what was drawn").toHaveLength(0);
    expect(strokes, "lightning").toHaveLength(0);
    expect(FLAT_GROUND.frictionAt(0, 0), "grip").toBe(1);
  });

  // mutation: sed -i 's/^      this.freeze(ground, ice, snow);/      this.freeze(ground, ice, 0);/' src/game/engine/engine-course-weather.ts
  // mutation: sed -i 's/^    this.freeze(null, 0, 0);/    void 0;/' src/game/engine/engine-course-weather.ts
  it("when snow was picked before it was entered, then it lies there whole on the first frame, to the eye and the tires; once it is left, both are gone", () => {
    const { weather, drawn, turned, run } = course();
    run(FRAME, "snow");
    expect(drawn[0], "the first drawing").toEqual({ rain: 0.8, snow: 1 });
    expect(turned, "the recorder heard of it").toEqual(["snow"]);
    expect(FLAT_GROUND.frictionAt(0, 0), "grip").toBeCloseTo(0.35, 6);
    run(3, "snow");
    expect(drawn.length, "drawings while it stands").toBeLessThanOrEqual(2);
    weather.stop();
    weather.stop();
    expect(drawn.filter((what) => what === "clear"), "times it was taken down").toHaveLength(1);
    expect(FLAT_GROUND.frictionAt(0, 0), "grip after").toBe(1);
  });

  // mutation: sed -i 's/^    if (this.isClear) this.clear();/    if (false) this.clear();/' src/game/engine/engine-course-weather.ts
  it("when rain is picked in the race and then clear, then it comes on over seconds, goes over seconds, and is taken down once", () => {
    const { drawn, run } = course();
    run(1, "auto");
    run(2 * FRAME, "rain");
    expect((drawn.at(-1) as { rain: number }).rain, "rain two frames after").toBeLessThan(0.05);
    run(14, "rain");
    expect((drawn.at(-1) as { rain: number }).rain, "rain fourteen seconds after").toBe(0.65);
    run(14, "clear");
    expect(drawn.at(-1), "in the end").toBe("clear");
    expect(drawn.filter((what) => what === "clear"), "times it was taken down").toHaveLength(1);
  });

  // mutation: sed -i 's/^    const shown = replayed ?? picked;/    const shown = picked;/' src/game/engine/engine-course-weather.ts
  it("when a clip of a snowed race plays over a dry one, then its snow is drawn at once and gone at once with it, and the race's ground stays dry", () => {
    const { drawn, run } = course();
    run(1, "clear");
    run(FRAME, "clear", "snow");
    expect(drawn.at(-1), "as the clip starts").toEqual({ rain: 0.8, snow: 1 });
    expect(FLAT_GROUND.frictionAt(0, 0), "the race's grip").toBe(1);
    run(FRAME, "clear");
    expect(drawn.at(-1), "as it ends").toBe("clear");
  });

  // mutation: sed -i 's/^    const isNew = ground !== this.ground;/    const isNew = this.ground === null;/' src/game/engine/engine-course-weather.ts
  it("when the next course of a campaign is laid out in the rain, then the old one's is taken down and the new one's drawn whole on the same frame", () => {
    const { drawn, run } = course();
    run(1, "rain");
    setGround(DISC_GROUND);
    run(FRAME, "rain");
    expect(drawn.slice(-3).includes("clear"), "the old one's was taken down").toBe(true);
    expect(drawn.at(-1), "the new one's").toEqual({ rain: 0.65, snow: 0 });
  });

  // mutation: sed -i 's/^    if (this.now.storm < STORM_BREAKS) return;/    return;/' src/game/engine/engine-course-weather.ts
  it("when a storm stands over it for a minute, then lightning strikes four to seven times, never twice within five seconds", () => {
    const { strokes, run } = course();
    run(63, "storm");
    expect(strokes.length, "strokes").toBeGreaterThanOrEqual(4);
    expect(strokes.length, "strokes").toBeLessThanOrEqual(7);
    for (let at = 1; at < strokes.length; at++) expect(strokes[at]!.at - strokes[at - 1]!.at, "seconds between two").toBeGreaterThanOrEqual(5);
  });
});
