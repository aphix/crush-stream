import * as THREE from "three";
import { detTan } from "../kernel/det-tan-core.js";
import { hypot2 } from "../kernel/physics-core.js";
import type { Placed } from "../world/placements.ts";
import { homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";
import { STROKE_REACH, type Stroke, type Weather } from "../world/openworld/weather.ts";
import { Bolt } from "../present/bolt.ts";
import type { FxTier } from "../present/engine-post.ts";
import type { WorldStage } from "../present/engine-world.ts";
import { LampHaze } from "../present/lamp-haze.ts";
import type { ViewDistance } from "../present/player-quality.ts";
import { Rain, type RainLight } from "../present/rain.ts";
import { RainCover } from "../present/rain-cover.ts";

/** What the weather's drawing needs of the engine. */
type WeatherHost = {
  readonly scene: THREE.Scene;
  readonly stage: WorldStage;
  readonly camera: THREE.PerspectiveCamera;
  readonly view: Pick<ViewDistance, "setHaze">;
  /** WebGPU draws the page. */
  readonly gpu: boolean;
  /** The course's props as placed: its lamps and shelters. */
  placed(): readonly Placed[];
  /** New programs came into the scene. */
  queueWarm(): void;
  /** Lightning struck this far (m) from the listener. */
  thunder(distance: number): void;
  /** `told` hears of every post of the course that is broken or stands again. */
  followPosts(told: (index: number, broken: boolean) => void): void;
  /** The player asked his system for less motion: flashes are faint. */
  reduceMotion(): boolean;
};

/** What the weather draws with. */
type WeatherArt = { cover: RainCover; rain: Rain; lamps: LampHaze; bolt: Bolt };

/** A flash fades to a third in this long (s): one pulse, gone in half a second, never a flicker. */
const FLASH_FADE_S = 0.12;
const FLASH_GONE = 0.01;
/** How much weaker the farthest stroke's flash is than one overhead (shares), and what is left of any for less motion. */
const FLASH_LOSS = 0.7;
const FAINT_FLASH = 0.25;

/** A headlamp beam starts this far (m) ahead of a car's middle and over its wheels, and dips this much. */
const BEAM = { ahead: 1.9, up: 0.65, dip: 0.06 } as const;

/** The fog density of the thickest fog (what stands 60 m off is all but gone) and of the heaviest rain. */
const FOG_DENSITY = 0.028;
const RAIN_DENSITY = 0.005;
/** The heaviest rain shows a lamp's light as this share of the thickest fog does. */
const RAIN_HAZE = 0.35;
/** Snow is this much quieter than rain that falls as hard. */
const SNOW_HUSH = 0.9;

/** The open world's weather as it is seen and heard: made with the city, taken down with it. Under a clear sky it draws nothing and works nothing out. */
export class EngineWeather {
  /** How hard it rains as it is heard (0 to 1; snow hardly is), and whether a roof is over the eye. */
  rain = 0;
  sheltered = false;
  /** How hard anything falls. */
  private falls = 0;
  private readonly host: WeatherHost;
  private art: WeatherArt | null = null;
  /** The lightning's light now (0 to 1), and whether its bolt is seen. */
  private flash = 0;
  private hasBolt = false;
  /** What hangs in the air for a lamp to light (0 to 1). */
  private haze = 0;
  private readonly beam = { at: new THREE.Vector3(), along: new THREE.Vector3() };
  private readonly air: { sky: THREE.Color; lamps: number; beam: RainLight["beam"] } = { sky: new THREE.Color(), lamps: 0, beam: null };

  constructor(host: WeatherHost) {
    this.host = host;
  }

  /** The weather moved to `now` over the city of `map`, or went with it (null). */
  draw(now: Weather | null, map: OpenWorldMap | null): void {
    this.host.stage.setWeather(now);
    this.falls = now?.rain ?? 0;
    this.rain = this.falls * (1 - SNOW_HUSH * (now?.flakes ?? 0));
    const fog = now?.fog ?? 0;
    this.haze = Math.max(fog, RAIN_HAZE * this.falls);
    // By the square: the first of the fog is a haze, the last of it closes in.
    this.host.view.setHaze(FOG_DENSITY * fog * fog + RAIN_DENSITY * this.falls);
    if (now === null || map === null) {
      this.sheltered = false;
      this.light(0);
      this.dropArt();
      return;
    }
    this.art ??= this.makeArt(map);
    this.art.rain.set(now.rain, now.wind, now.flakes);
    this.art.lamps.set(this.haze * this.host.stage.lamps);
  }

  /** Lightning strikes: a flash by how far off it is, its bolt when it is near enough, and its thunder. */
  strike({ x, z, hasBolt }: Stroke): void {
    if (this.art === null) return;
    const { camera } = this.host;
    const distance = hypot2(x - camera.position.x, z - camera.position.z);
    const strength = 1 - FLASH_LOSS * Math.min(1, distance / STROKE_REACH);
    this.hasBolt = hasBolt;
    if (hasBolt) this.art.bolt.strike(x, z, camera.position);
    this.light(strength * (this.host.reduceMotion() ? FAINT_FLASH : 1));
    this.host.thunder(distance);
  }

  private light(strength: number): void {
    if (strength === this.flash) return;
    this.flash = strength;
    this.host.stage.setFlash(strength);
    // The bolt outlives the light it sheds.
    if (this.hasBolt) this.art?.bolt.glow(Math.sqrt(strength));
  }

  /** Once a drawn frame, after the camera has moved. `height`: the picture's (px); `inCabin`: the eye is in a car; `car`: the watched car, whose headlamps light the rain. `wallDt`: the page's own seconds, which a flash fades by and the eye moves by. */
  frame(dt: number, wallDt: number, tier: FxTier, height: number, inCabin: boolean, car: THREE.Object3D | null): void {
    if (this.flash > 0) this.fade(wallDt);
    if (this.art === null || this.haze === 0) return;
    const { camera, stage } = this.host;
    this.art.lamps.set(this.haze * stage.lamps);
    if (this.falls === 0) return;
    const eye = camera.position;
    this.sheltered = this.art.cover.topAt(eye.x, eye.z) > eye.y;
    const { air, beam } = this;
    air.sky.copy(stage.haze);
    air.lamps = stage.lamps;
    air.beam = null;
    // shortcut: the watched car's headlamps alone light the rain, broken or not; take the lamp pool's spots when other cars' beams should show.
    if (car !== null && stage.night) {
      beam.along.set(0, -BEAM.dip, 1).applyQuaternion(car.quaternion).normalize();
      beam.at.set(0, BEAM.up, BEAM.ahead).applyQuaternion(car.quaternion).add(car.position);
      air.beam = beam;
    }
    const pixel = (2 * detTan(THREE.MathUtils.degToRad(camera.fov) / 2)) / height;
    this.art.rain.frame(camera, dt, wallDt, tier, stage.phone, pixel, inCabin, air);
  }

  private fade(wallDt: number): void {
    const left = this.flash * Math.exp(-wallDt / FLASH_FADE_S);
    this.light(left < FLASH_GONE ? 0 : left);
  }

  private makeArt(map: OpenWorldMap): WeatherArt {
    const { scene, gpu } = this.host;
    const placed = this.host.placed();
    const cover = new RainCover(map.halfX, map.halfZ, (map.roofs ?? []).map(({ roof }) => roof), homeFrontages(map.places), placed);
    const rain = new Rain(cover);
    const bolt = new Bolt();
    scene.add(rain.mesh, bolt.mesh);
    const lamps = new LampHaze(scene, placed, gpu);
    this.host.followPosts((index, broken) => lamps.follow(index, broken));
    this.host.queueWarm();
    return { cover, rain, lamps, bolt };
  }

  private dropArt(): void {
    if (this.art === null) return;
    this.host.scene.remove(this.art.rain.mesh, this.art.bolt.mesh);
    this.art.bolt.dispose();
    this.art.rain.dispose();
    this.art.cover.dispose();
    this.art.lamps.dispose();
    this.art = null;
  }
}
