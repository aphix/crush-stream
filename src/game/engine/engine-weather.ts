import * as THREE from "three";
import { detTan } from "../kernel/det-tan-core.js";
import { hypot2 } from "../kernel/physics-core.js";
import type { Placed } from "../world/placements.ts";
import { STROKE_REACH, type Stroke, type Weather } from "../world/openworld/weather.ts";
import { Bolt } from "../present/bolt.ts";
import { FIGURE_TIME } from "../present/dummy-jiggle.ts";
import type { FxTier } from "../present/engine-post.ts";
import type { WorldStage } from "../present/engine-world.ts";
import { LampHaze } from "../present/lamp-haze.ts";
import type { ViewDistance } from "../present/player-quality.ts";
import { Rain, type RainLight, WIND_ALONG, WIND_SPEED } from "../present/rain.ts";
import type { RainCover } from "../present/rain-cover.ts";
import type { DarkAt } from "../vehicle/street-lamps.ts";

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

/** The weather over the city, a course or the derby as it is seen and heard: made as it comes, taken down with the place. Under a clear sky it draws nothing and works nothing out. */
export class EngineWeather {
  /** How hard it rains as it is heard (0 to 1; snow hardly is), and whether a roof is over the eye. */
  rain = 0;
  sheltered = false;
  /** How hard anything falls. */
  private falls = 0;
  /** How fast (m/s) the wind blows; hair and hems feel it while anything falls and no roof is over the eye. */
  private wind = 0;
  private readonly host: WeatherHost;
  private art: WeatherArt | null = null;
  /** The lightning's light now (0 to 1), and whether its bolt is seen. */
  private flash = 0;
  private hasBolt = false;
  /** What hangs in the air for a lamp to light (0 to 1). */
  private haze = 0;
  private isDark: DarkAt | null = null;
  private readonly beam = { at: new THREE.Vector3(), along: new THREE.Vector3() };
  private readonly air: { sky: THREE.Color; lamps: number; beam: RainLight["beam"] } = { sky: new THREE.Color(), lamps: 0, beam: null };

  constructor(host: WeatherHost) {
    this.host = host;
  }

  /** The weather moved to `now`. `cover`: draws what the rain falls on, asked for once a place. */
  draw(now: Weather, cover: () => RainCover): void {
    this.host.stage.setWeather(now);
    this.falls = now.rain;
    this.rain = this.falls * (1 - SNOW_HUSH * now.flakes);
    const { fog } = now;
    this.haze = Math.max(fog, RAIN_HAZE * this.falls);
    // By the square: the first of the fog is a haze, the last of it closes in.
    this.host.view.setHaze(FOG_DENSITY * fog * fog + RAIN_DENSITY * this.falls);
    this.art ??= this.makeArt(cover());
    this.art.rain.set(now.rain, now.wind, now.flakes);
    this.wind = now.wind * WIND_SPEED;
    if (this.falls === 0) FIGURE_TIME.wind.set(0, 0);
    this.art.lamps.set(this.haze * this.host.stage.lamps);
  }

  /** The weather is gone, or the place it was over. */
  clear(): void {
    const { stage, view } = this.host;
    stage.setWeather(null);
    view.setHaze(0);
    this.falls = this.rain = this.haze = 0;
    this.sheltered = false;
    FIGURE_TIME.wind.set(0, 0);
    this.light(0);
    this.dropArt();
  }

  /** The lamps where `isDark` says so light no air, until told again. */
  darken(isDark: DarkAt): void {
    this.isDark = isDark;
    this.art?.lamps.darken(isDark);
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
    FIGURE_TIME.wind.set(WIND_ALONG[0], WIND_ALONG[1]).multiplyScalar(this.sheltered ? 0 : this.wind);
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

  private makeArt(cover: RainCover): WeatherArt {
    const { scene, gpu } = this.host;
    const placed = this.host.placed();
    const rain = new Rain(cover);
    const bolt = new Bolt();
    scene.add(rain.mesh, bolt.mesh);
    const lamps = new LampHaze(scene, placed, gpu);
    this.host.followPosts((index, broken) => lamps.follow(index, broken));
    if (this.isDark !== null) lamps.darken(this.isDark);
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
