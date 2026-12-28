import * as THREE from "three";
import { detTan } from "../kernel/det-tan-core.js";
import type { Placed } from "../world/placements.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";
import type { Weather } from "../world/openworld/weather.ts";
import type { FxTier } from "../present/engine-post.ts";
import type { WorldStage } from "../present/engine-world.ts";
import { Rain, type RainLight } from "../present/rain.ts";
import { RainCover } from "../present/rain-cover.ts";

/** What the weather's drawing needs of the engine. */
type WeatherHost = {
  readonly scene: THREE.Scene;
  readonly stage: WorldStage;
  readonly camera: THREE.PerspectiveCamera;
  /** The course's props as placed: its lamps and shelters. */
  placed(): readonly Placed[];
  /** New programs came into the scene. */
  queueWarm(): void;
};

/** A headlamp beam starts this far (m) ahead of a car's middle and over its wheels, and dips this much. */
const BEAM = { ahead: 1.9, up: 0.65, dip: 0.06 } as const;

/** The open world's weather as it is seen and heard: made with the city, taken down with it. Under a clear sky it draws nothing and works nothing out. */
export class EngineWeather {
  /** How hard it rains where the listener is (0 to 1), and whether a roof is over the eye. */
  rain = 0;
  sheltered = false;
  private readonly host: WeatherHost;
  private art: { cover: RainCover; rain: Rain } | null = null;
  private readonly beam = { at: new THREE.Vector3(), along: new THREE.Vector3() };
  private readonly light: { sky: THREE.Color; lamps: number; beam: RainLight["beam"] } = { sky: new THREE.Color(), lamps: 0, beam: null };

  constructor(host: WeatherHost) {
    this.host = host;
  }

  /** The weather moved to `now` over the city of `map`, or went with it (null). */
  draw(now: Weather | null, map: OpenWorldMap | null): void {
    this.host.stage.setWeather(now);
    this.rain = now?.rain ?? 0;
    if (now === null || map === null) {
      this.sheltered = false;
      this.dropArt();
      return;
    }
    this.art ??= this.makeArt(map);
    this.art.rain.set(now.rain, now.wind);
  }

  /** Once a drawn frame, after the camera has moved. `height`: the picture's (px); `inCabin`: the eye is in a car; `car`: the watched car, whose headlamps light the rain. */
  frame(dt: number, tier: FxTier, height: number, inCabin: boolean, car: THREE.Object3D | null): void {
    if (this.art === null || this.rain === 0) return;
    const { camera, stage } = this.host;
    const eye = camera.position;
    this.sheltered = this.art.cover.topAt(eye.x, eye.z) > eye.y;
    const { light, beam } = this;
    light.sky.copy(stage.haze);
    light.lamps = stage.lamps;
    light.beam = null;
    // shortcut: the watched car's headlamps alone light the rain, broken or not; take the lamp pool's spots when other cars' beams should show.
    if (car !== null && stage.night) {
      beam.along.set(0, -BEAM.dip, 1).applyQuaternion(car.quaternion).normalize();
      beam.at.set(0, BEAM.up, BEAM.ahead).applyQuaternion(car.quaternion).add(car.position);
      light.beam = beam;
    }
    const pixel = (2 * detTan(THREE.MathUtils.degToRad(camera.fov) / 2)) / height;
    this.art.rain.frame(camera, dt, tier, stage.phone, pixel, inCabin, light);
  }

  dispose(): void {
    this.dropArt();
  }

  private makeArt(map: OpenWorldMap): { cover: RainCover; rain: Rain } {
    const cover = new RainCover(map.halfX, map.halfZ, (map.roofs ?? []).map(({ roof }) => roof), this.host.placed());
    const rain = new Rain(cover);
    this.host.scene.add(rain.mesh);
    this.host.queueWarm();
    return { cover, rain };
  }

  private dropArt(): void {
    if (this.art === null) return;
    this.host.scene.remove(this.art.rain.mesh);
    this.art.rain.dispose();
    this.art.cover.dispose();
    this.art = null;
  }
}
