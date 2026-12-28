import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { WorldStage } from "../present/engine-world.ts";
import { ViewDistance } from "../present/player-quality.ts";
import { PREFAB } from "../world/constants.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { newWeather, weatherAt, type WeatherChoice } from "../world/openworld/weather.ts";
import { MATERIAL_WET } from "../vehicle/material-class.ts";
import { stubBrowser } from "./engine-headless.test-util.ts";
import { EngineWeather } from "./engine-weather.ts";

stubBrowser();
const map = buildOpenWorldMap(layOutLots());
const COURSE_FOG = 0.0016;
const LAMPS = [0, 40].map((x) => ({ prefab: PREFAB.acornLamp, x, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 }));
const FRAME = [1 / FRAME_HZ, "high", 720, false, null] as const;

/** The weather's drawing in a scene of its own. */
function city() {
  const scene = new THREE.Scene();
  const stage = new WorldStage(scene);
  const camera = new THREE.PerspectiveCamera();
  const empty = scene.children.length;
  scene.fog = new THREE.FogExp2(0xffffff, COURSE_FOG);
  const view = new ViewDistance(camera, scene);
  const weather = new EngineWeather({ scene, stage, camera, view, gpu: false, placed: () => LAMPS, queueWarm: () => {} });
  return { scene, stage, camera, view, weather, pick: (choice: WeatherChoice) => weather.draw(weatherAt(1, 0, choice, newWeather()), map), added: () => scene.children.slice(empty) };
}

describe("given the city's weather as the engine draws it", () => {
  // mutation: sed -i 's/^    if (this.art === null || this.haze === 0) return;/    if (this.art === null) return;/; s/^    if (this.rain === 0) return;/    void 0;/' src/game/engine/engine-weather.ts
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

  // mutation: sed -i 's/this.density \/ this.reach + this.haze;/this.density \/ this.reach;/' src/game/present/player-quality.ts
  it("when fog comes, then what stands 60 m off is nine tenths gone at every draw distance, what stands 5 m off is not, and leaving the city gives the course its own fog back", () => {
    const { weather, view, scene, pick } = city();
    pick("fog");
    /** The share of a thing's own look the fog leaves at `metres`. */
    const left = (metres: number): number => Math.exp(-((metres * (scene.fog as THREE.FogExp2).density) ** 2));
    for (const reach of [1, 2]) {
      view.setReach(reach);
      expect(left(60), `60 m off at reach ${reach}`).toBeLessThan(0.1);
      expect(left(5), `5 m off at reach ${reach}`).toBeGreaterThan(0.95);
    }
    view.setReach(1);
    weather.draw(null, null);
    expect((scene.fog as THREE.FogExp2).density, "the course's own").toBe(COURSE_FOG);
  });

  // mutation: sed -i 's/^    this.art.lamps.set(this.haze \* stage.lamps);/    void 0;/' src/game/engine/engine-weather.ts
  it("when night falls in fog, then every lamp glows in the air in one draw; by day, and on a clear night, none does", () => {
    const { stage, weather, pick, added } = city();
    const glowing = () => added().filter((object): object is THREE.Points => object instanceof THREE.Points && object.visible);
    stage.setDayHour(12);
    pick("fog");
    weather.frame(...FRAME);
    expect(glowing(), "at noon in fog").toHaveLength(0);
    stage.setDayHour(0);
    weather.frame(...FRAME);
    expect(glowing(), "at midnight in fog").toHaveLength(1);
    expect(glowing()[0]!.geometry.drawRange.count, "lamps that glow").toBe(LAMPS.length);
    pick("clear");
    expect(glowing(), "at midnight, clear").toHaveLength(0);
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
