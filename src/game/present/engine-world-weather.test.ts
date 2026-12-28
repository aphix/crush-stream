import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { newWeather, weatherAt, type WeatherChoice } from "../world/openworld/weather.ts";
import { WorldStage } from "./engine-world.ts";

const HOURS = [0, 6, 12, 18, 21] as const;
const CITY = openWorldCourse(layOutLots()).environment!;

/** The stage at `hour` of the open world's day under `choice`, and what its sky was told. */
function lit(hour: number, choice: WeatherChoice) {
  stubBrowser();
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0.001);
  const stage = new WorldStage(scene);
  stage.look(CITY.light!, CITY.sky);
  const told = { cover: -1, fog: -1 };
  Object.assign(stage.sky, { setCover: (share: number) => void (told.cover = share), setFog: (share: number) => void (told.fog = share) });
  stage.setDayHour(hour);
  stage.setWeather(weatherAt(1, 0, choice, newWeather()));
  return { stage, scene, told, sky: (scene.background as THREE.Color).clone() };
}

const brightness = (colour: THREE.Color): number => 0.2126 * colour.r + 0.7152 * colour.g + 0.0722 * colour.b;
const tint = (colour: THREE.Color): number => (Math.max(colour.r, colour.g, colour.b) - Math.min(colour.r, colour.g, colour.b)) / Math.max(colour.r, colour.g, colour.b);

describe("given the open world's light under its weather", () => {
  // mutation: sed -i 's/^    this.clouded(sky);/    void 0;/' src/game/present/engine-world.ts
  it("when it rains, then at every hour the sky is grayer and darker and the sun weaker than on a clear one, and some light is left", () => {
    for (const hour of HOURS) {
      const clear = lit(hour, "clear");
      const rain = lit(hour, "rain");
      expect(brightness(rain.sky), `the sky's brightness at ${hour}`).toBeLessThan(brightness(clear.sky));
      expect(brightness(rain.sky), `the sky's brightness at ${hour}`).toBeGreaterThan(0.4 * brightness(clear.sky));
      expect(tint(rain.sky), `the sky's tint at ${hour}`).toBeLessThan(tint(clear.sky));
      expect(rain.stage.sun.intensity, `the sun at ${hour}`).toBeLessThan(0.3 * clear.stage.sun.intensity);
      expect(rain.stage.envIntensity, `reflections at ${hour}`).toBeLessThan(clear.stage.envIntensity);
    }
  });

  // mutation: sed -i 's/^    this.haze.copy(sky);/    this.haze.copy(sky);\n    this.haze.r += 0.01;/' src/game/present/engine-world.ts
  it("when there is fog, then the fog, the picture behind everything and the sky's own haze are one colour at every hour: no seam", () => {
    for (const hour of HOURS) {
      const { stage, scene, sky } = lit(hour, "fog");
      expect(scene.fog!.color.getHex(), `the fog at ${hour}`).toBe(sky.getHex());
      expect(stage.haze.getHex(), `the haze at ${hour}`).toBe(sky.getHex());
    }
  });

  // mutation: sed -i 's/ - STORM_DARK\[light\] \* this.weather.storm;/;/' src/game/present/engine-world.ts
  it("when it storms, then at every hour the horizon is under six tenths as bright as in plain rain, and the dome is veiled in it; plain rain veils nothing", () => {
    for (const hour of HOURS) {
      const storm = lit(hour, "storm");
      const rain = lit(hour, "rain");
      expect(brightness(storm.sky), `the horizon at ${hour}`).toBeLessThan(0.6 * brightness(rain.sky));
      expect(storm.told.fog, `the dome's veil at ${hour}`).toBeGreaterThan(0.5);
      expect(rain.told.fog, `in rain at ${hour}`).toBe(0);
    }
  });

  // mutation: sed -i 's/^    tellSky(this.sky, "setFog", .*/    void 0;/' src/game/present/engine-world.ts
  it("when the weather comes and goes, then the sky is told its clouds and its fog, and that both are gone", () => {
    const { stage, told } = lit(12, "fog");
    expect(told.fog, "fog over the sky").toBe(1);
    expect(told.cover, "clouds").toBeGreaterThan(0);
    stage.setWeather(null);
    expect(told, "after it").toEqual({ cover: 0, fog: 0 });
  });

  // mutation: sed -i 's/^    if (this.weather === null) return;/    colour.multiplyScalar(0.99);/' src/game/present/engine-world.ts
  it("when it is clear, then the light is the hour's own, to the bit", () => {
    for (const hour of HOURS) {
      const { stage, sky } = lit(hour, "clear");
      const sun = stage.sun.intensity;
      stage.setWeather(null);
      expect(sky.getHex(), `the sky at ${hour}`).toBe(stage.haze.getHex());
      expect(sun, `the sun at ${hour}`).toBe(stage.sun.intensity);
    }
  });
});
