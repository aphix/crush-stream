import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { WorldStage } from "../present/engine-world.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { newWeather, weatherAt, type WeatherChoice } from "../world/openworld/weather.ts";
import { MATERIAL_WET } from "../vehicle/material-class.ts";
import { stubBrowser } from "./engine-headless.test-util.ts";
import { EngineWeather } from "./engine-weather.ts";

stubBrowser();
const map = buildOpenWorldMap(layOutLots());
const FRAME = [1 / FRAME_HZ, "high", 720, false, null] as const;

/** The weather's drawing in a scene of its own. */
function city() {
  const scene = new THREE.Scene();
  const stage = new WorldStage(scene);
  const camera = new THREE.PerspectiveCamera();
  const empty = scene.children.length;
  const weather = new EngineWeather({ scene, stage, camera, placed: () => [], queueWarm: () => {} });
  return { stage, camera, weather, pick: (choice: WeatherChoice) => weather.draw(weatherAt(1, 0, choice, newWeather()), map), added: () => scene.children.slice(empty) };
}

describe("given the city's weather as the engine draws it", () => {
  // mutation: sed -i 's/^    if (this.art === null || this.rain === 0) return;/    if (this.art === null) return;/' src/game/engine/engine-weather.ts
  it("when it is clear, then what it put in the scene is hidden and no frame works anything out", () => {
    const { weather, camera, pick, added } = city();
    pick("clear");
    expect(added().filter((object) => object.visible), "things of the weather's that are drawn").toHaveLength(0);
    camera.position.set(map.roofs![0]!.roof.x, 2, map.roofs![0]!.roof.z);
    weather.frame(...FRAME);
    expect(weather.sheltered, "whether a roof is over the eye was not asked").toBe(false);
  });

  // mutation: sed -i 's/this.art.cover.topAt(eye.x, eye.z) > eye.y;/false;/' src/game/engine/engine-weather.ts
  it("when it rains, then the eye is out of it in every house, shop and cellar, and in it on every roof and in the street before each", () => {
    const { weather, camera, pick } = city();
    pick("rain");
    const shelteredAt = (x: number, y: number, z: number): boolean => {
      camera.position.set(x, y, z);
      weather.frame(...FRAME);
      return weather.sheltered;
    };
    for (const { roof } of map.roofs!) {
      expect(shelteredAt(roof.x, 1.6, roof.z), `in the house at ${roof.x.toFixed(0)}, ${roof.z.toFixed(0)}`).toBe(true);
      expect(shelteredAt(roof.x, -2.5, roof.z), "under it").toBe(true);
      expect(shelteredAt(roof.x, roof.top + 1.6, roof.z), "on its roof").toBe(false);
    }
    for (const place of map.places) {
      if (place.doorNode < 0) continue;
      // A metre out from its door, the way its front looks.
      const x = map.graph.nodeX[place.doorNode]! + Math.cos(place.yaw);
      const z = map.graph.nodeZ[place.doorNode]! - Math.sin(place.yaw);
      expect(shelteredAt(x, 1.6, z), `on the sidewalk before ${place.name}`).toBe(false);
    }
  });

  // mutation: sed -i 's/^      this.dropArt();/      void 0;/' src/game/engine/engine-weather.ts
  it("when the city is left in a storm, then nothing of the weather stays in the scene, the ground is dry and no rain is heard", () => {
    const { weather, pick, added } = city();
    pick("storm");
    expect(added().some((object) => object.visible), "it rained").toBe(true);
    weather.draw(null, null);
    expect(added(), "left in the scene").toHaveLength(0);
    expect(MATERIAL_WET.value, "the ground's wetness").toBe(0);
    expect(weather.rain, "rain heard").toBe(0);
  });
});
