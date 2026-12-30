import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { WorldStage } from "../present/engine-world.ts";
import { ViewDistance } from "../present/player-quality.ts";
import { PREFAB } from "../world/constants.ts";
import { BAY, bayStackOf, type Frontage, homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { newWeather, weatherAt, type WeatherChoice } from "../world/openworld/weather.ts";
import { MATERIAL_SNOW, MATERIAL_WET } from "../vehicle/material-class.ts";
import { stubBrowser } from "./engine-headless.test-util.ts";
import { EngineWeather } from "./engine-weather.ts";
import { cityCover } from "../present/rain-cover.ts";
import { FIGURE_TIME } from "../present/dummy-jiggle.ts";

stubBrowser();
const map = buildOpenWorldMap(layOutLots());
const COURSE_FOG = 0.0016;
const LAMPS = [0, 40].map((x) => ({ prefab: PREFAB.acornLamp, x, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 }));
const FRAME = [1 / FRAME_HZ, 1 / FRAME_HZ, "high", 720, false, null] as const;

/** The weather's drawing in a scene of its own. `calm`: the player's system asks for less motion. */
function city(calm = false) {
  const scene = new THREE.Scene();
  const stage = new WorldStage(scene);
  const camera = new THREE.PerspectiveCamera();
  const empty = scene.children.length;
  scene.fog = new THREE.FogExp2(0xffffff, COURSE_FOG);
  const view = new ViewDistance(camera, scene);
  const thunder: number[] = [];
  const posts: ((index: number, broken: boolean) => void)[] = [];
  const weather = new EngineWeather({ scene, stage, camera, view, gpu: false, placed: () => LAMPS, queueWarm: () => {}, thunder: (distance) => void thunder.push(distance), followPosts: (told) => void posts.push(told), reduceMotion: () => calm });
  return { scene, stage, camera, view, weather, thunder, posts, pick: (choice: WeatherChoice) => weather.draw(weatherAt(1, 0, choice, newWeather()), () => cityCover(map.halfX, map.halfZ, map.roofs!.map(({ roof }) => roof), homeFrontages(map.places), LAMPS)), added: () => scene.children.slice(empty) };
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

  // mutation: sed -i '/^    FIGURE_TIME.wind.set(WIND_ALONG/d' src/game/engine/engine-weather.ts
  // mutation: sed -i 's/multiplyScalar(this.sheltered ? 0 : this.wind);/multiplyScalar(this.wind);/' src/game/engine/engine-weather.ts
  // mutation: sed -i 's/^    if (this.falls === 0) FIGURE_TIME.wind.set(0, 0);/    void 0;/' src/game/engine/engine-weather.ts
  it("when a storm blows, then people's hair and coats feel its wind while the eye is out in it, and none in a house, once it is clear or once the city is left", () => {
    const { weather, camera, pick } = city();
    const { roof } = map.roofs![0]!;
    const windAt = (y: number): number => {
      camera.position.set(roof.x, y, roof.z);
      weather.frame(...FRAME);
      return FIGURE_TIME.wind.length();
    };
    pick("storm");
    expect(windAt(roof.top + 1.6), "on the roof (m/s)").toBeGreaterThan(3);
    expect(windAt(1.6), "in the house (m/s)").toBe(0);
    expect(windAt(roof.top + 1.6), "out again (m/s)").toBeGreaterThan(3);
    pick("clear");
    expect(windAt(roof.top + 1.6), "on the roof in clear weather (m/s)").toBe(0);
    pick("storm");
    windAt(roof.top + 1.6);
    weather.clear();
    expect(FIGURE_TIME.wind.length(), "the city left (m/s)").toBe(0);
  });

  // mutation: sed -i 's/bayStackOf(storeys).top);/0);/' src/game/present/rain-cover.ts
  it("when it snows, then nothing falls into a house's bay on any floor, and it falls again half a meter before the bay", () => {
    const { weather, camera, pick } = city();
    pick("snow");
    const shelteredAt = (house: Frontage, out: number, across: number, y: number): boolean => {
      const { x, z, yaw } = house;
      camera.position.set(x + Math.cos(yaw) * out + Math.sin(yaw) * across, y, z - Math.sin(yaw) * out + Math.cos(yaw) * across);
      weather.frame(...FRAME);
      return weather.sheltered;
    };
    const houses = homeFrontages(map.places);
    expect(houses.length, "houses with a bay").toBeGreaterThan(50);
    for (const house of houses) {
      const where = `the bay at ${house.x.toFixed(0)}, ${house.z.toFixed(0)}`;
      const { top } = bayStackOf(house.storeys);
      for (const y of [1.3, top - 0.5]) {
        expect(shelteredAt(house, BAY.out - 0.05, BAY.across, y), `${where}: at its window, ${y.toFixed(1)} m up`).toBe(true);
        for (const side of [-1, 1]) expect(shelteredAt(house, 0.05, BAY.across + side * (BAY.width / 2 - 0.1), y), `${where}: in its corner`).toBe(true);
      }
      expect(shelteredAt(house, BAY.out - 0.05, BAY.across, top + 0.5), `${where}: over it`).toBe(false);
      expect(shelteredAt(house, BAY.out + 0.55, BAY.across, 1.3), `${where}: before it`).toBe(false);
    }
  });

  // mutation: sed -i 's/^    this.rain = this.falls \* .*/    this.rain = this.falls;/' src/game/engine/engine-weather.ts
  // mutation: sed -i 's/^const FLAKE_FALL = 1.4;/const FLAKE_FALL = 9;/' src/game/present/rain.ts
  it("when it snows, then it falls in one draw of no more pieces than a storm has, far slower than rain, and is hardly heard", () => {
    const { weather, pick, added } = city();
    const drawn = () => added().filter((object): object is THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> => object instanceof THREE.Mesh && object.visible);
    pick("storm");
    weather.frame(...FRAME);
    const stormy = drawn()[0]!.geometry.instanceCount;
    pick("snow");
    expect(drawn(), "draws in snow").toHaveLength(1);
    const { uFlakes, uDrifted, uFallen } = drawn()[0]!.material.uniforms;
    const from = { flake: uDrifted!.value.y, drop: uFallen!.value.y };
    weather.frame(...FRAME);
    expect(drawn()[0]!.geometry.instanceCount, "flakes").toBeLessThanOrEqual(stormy);
    expect(drawn()[0]!.geometry.instanceCount, "flakes").toBeGreaterThan(stormy / 2);
    expect(uFlakes!.value.x, "the share of it that is snow").toBe(1);
    expect(from.flake - uDrifted!.value.y, "what a flake fell").toBeGreaterThan(0);
    expect(from.flake - uDrifted!.value.y, "what a flake fell").toBeLessThan((from.drop - uFallen!.value.y) / 5);
    expect(weather.rain, "rain heard").toBeGreaterThan(0);
    expect(weather.rain, "rain heard").toBeLessThan(0.1);
  });

  // Mike, 2026-12-29: "you can see the snow flickering" in a slow-motion replay, where a camera's step of a few centimeters was a streak across the view.
  // mutation: sed -i 's/^      _run.copy(eye).sub(this.eyeWas).divideScalar(wallDt);/      _run.copy(eye).sub(this.eyeWas).divideScalar(dt);/' src/game/present/rain.ts
  it("when the camera creeps on at the same pace in slow motion as at full speed, then the flakes and the drops trail no longer in it", () => {
    const { weather, camera, pick, added } = city();
    pick("snow");
    const { uTrail, uStreak } = added().flatMap((object) => (object instanceof THREE.Mesh && object.visible ? [object.material.uniforms] : []))[0]!;
    const trails = (scale: number): number[] => {
      for (let frame = 0; frame < 2; frame++) {
        camera.position.x += 2 / FRAME_HZ;
        camera.updateMatrixWorld();
        weather.frame(scale / FRAME_HZ, 1 / FRAME_HZ, "high", 720, false, null);
      }
      return [uTrail.value.length(), uStreak.value.length()];
    };
    const full = trails(1);
    expect(full[0], "a flake's trail at full speed (m)").toBeGreaterThan(0.04);
    const slow = trails(0.04);
    for (const at of [0, 1]) expect(slow[at], ["a flake's trail", "a drop's streak"][at]).toBeCloseTo(full[at]!, 9);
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
    weather.clear();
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

  /** The light over the city (its hemisphere's) on each frame of the second after a stroke at (x, 0), and whether a bolt was in the picture. */
  function struck(x: number, hasBolt: boolean, calm = false) {
    const { weather, stage, pick, added, thunder } = city(calm);
    stage.setDayHour(0);
    pick("storm");
    const dark = stage["hemi"].intensity;
    const shown = (): number => added().filter((object) => object.visible).length;
    const without = shown();
    weather.strike({ at: 0, x, z: 0, hasBolt });
    const light = [stage["hemi"].intensity - dark];
    const bolts = [shown() - without];
    for (let frame = 0; frame < FRAME_HZ; frame++) {
      weather.frame(...FRAME);
      light.push(stage["hemi"].intensity - dark);
      bolts.push(shown() - without);
    }
    return { light, bolts, thunder };
  }

  // mutation: sed -i 's/^    if (this.flash > 0) this.fade(wallDt);/    void 0;/' src/game/engine/engine-weather.ts
  it("when lightning strikes near, then the night is lit in one pulse that only fades and is gone within 0.7 s, with one bolt in the picture as long; its thunder is sent for with how far off it was", () => {
    const { light, bolts, thunder } = struck(400, true);
    expect(light[0]!, "the light at the stroke").toBeGreaterThan(1);
    for (let frame = 1; frame < light.length; frame++) expect(light[frame]!, `frame ${frame} is no brighter than the one before`).toBeLessThanOrEqual(light[frame - 1]!);
    const gone = Math.round(0.7 * FRAME_HZ);
    expect(light[gone], "after 0.7 s").toBe(0);
    expect(bolts[0], "bolts at the stroke").toBe(1);
    expect(bolts[gone], "bolts after it").toBe(0);
    expect(thunder, "thunder sent for").toEqual([400]);
  });

  // mutation: sed -i 's/ \* (this.host.reduceMotion() ? FAINT_FLASH : 1)//' src/game/engine/engine-weather.ts
  it("when it strikes far off, then the flash is weaker and no bolt shows; with less motion asked for, a flash is a third at most", () => {
    const near = struck(400, true).light[0]!;
    const far = struck(3000, false);
    expect(far.light[0]!, "a far stroke's light").toBeLessThan(0.5 * near);
    expect(Math.max(...far.bolts), "bolts").toBe(0);
    expect(struck(400, true, true).light[0]!, "with less motion").toBeLessThan(near / 3);
  });

  // mutation: sed -i 's/^      this.dropArt();/      void 0;/' src/game/engine/engine-weather.ts
  // mutation: sed -i '/^    MATERIAL_SNOW.value = /d' src/game/present/engine-world.ts
  // mutation: sed -i '/^    MATERIAL_SNOW.falls = /d' src/game/present/engine-world.ts
  it("when the city is left in a storm, then nothing of the weather stays in the scene, the ground is dry and no rain is heard", () => {
    const { weather, pick, added } = city();
    pick("storm");
    expect(added().some((object) => object.visible), "it rained").toBe(true);
    weather.clear();
    expect(added(), "left in the scene").toHaveLength(0);
    expect(MATERIAL_WET.value, "the ground's wetness").toBe(0);
    pick("snow");
    expect(MATERIAL_SNOW.value, "snow that lies").toBe(1);
    expect(MATERIAL_SNOW.falls, "more of it coming down").toBe(true);
    weather.clear();
    expect(MATERIAL_SNOW.value, "snow once the city is left").toBe(0);
    expect(MATERIAL_SNOW.falls, "none falls").toBe(false);
    expect(weather.rain, "rain heard").toBe(0);
  });
});
