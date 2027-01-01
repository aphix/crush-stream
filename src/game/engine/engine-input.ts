import * as THREE from "three";
import { recoverInPlace } from "../vehicle/car-drive.ts";
import { CarDamage } from "./car-damage.ts";
import Stats from "three/addons/libs/stats.module.js";
import { timeTierWork } from "../kernel/tier-work.ts";
import { glRendererOf } from "../present/game-renderer.ts";
import { PISTON_DEFAULTS, PISTON_IDS } from "../scenes/piston-rig.ts";
import { RAM_DEFAULTS } from "../scenes/door-rig.ts";
import { INITIAL_HUD, KNOB_RANGES, type CityLook } from "../hud/hud-store.ts";
import { blankWalkIntent, readWalkIntent } from "./engine-walk-input.ts";
import { SCENE_TIME_MAX, WATCHES_ABOVE } from "./fast-time.ts";
import { SETTING_IDS, type SettingId } from "../hud/settings-changes.ts";
import { armKill, carClass, HANDLING, killClass } from "../vehicle/vehicle-classes.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { cleanName, DRIVER_CARS, type DriverCar, type SubmitContext, type TimeOfDay } from "../match/types.ts";
import { driverCarApplies } from "../match/driver-pick.ts";
import { gaugeLevel } from "../match/car-view.ts";
import { FX_TIERS, type FxTier } from "../present/engine-post.ts";
import { RIM_LIGHT } from "../present/rim-light.ts";
import { CONTOUR_SMOOTHING } from "../vehicle/normal-smooth.ts";
import { MATERIAL_STRENGTH } from "../vehicle/material-class.ts";
import { CANDY_STRENGTH } from "../vehicle/car-candy.ts";
import { finishForTier } from "../vehicle/car-finish.ts";
import type { SkyMode } from "../present/sky-dome.ts";
import type { DrawDistance, RenderScale, ShadowQuality } from "../present/player-quality.ts";
import { RENDERER, RENDERER_IN_ROOM, WEBGPU_REFUSED, type RendererKind } from "../kernel/renderer-kind.ts";
import { requestGpuAdapter } from "../present/gpu-adapter.ts";
import { gpuTrails } from "../present/gpu-trail.ts";
import { stationIdOrDefault } from "../present/music-manifest.ts";
import { KNOBS, type KnobId } from "../hud/knobs.ts";
import { loadUltra as fetchUltra } from "../present/ultra/load.ts";
import { boostPadButton, gameKey } from "../vehicle/drive-input.ts";
import { MINIGAME_MODE } from "../scenes/minigame-constants.ts";
import type { SceneId } from "../scenes/scene-id.ts";
import type { WeatherChoice } from "../world/openworld/weather.ts";
import { LAST_TEN_KEY, RADIO_KEYS, SCENE_KEY_SCENES, SEAT_KEYS, TETHER_KEYS } from "./engine-keys.ts";
import { LET_GO_BUTTONS } from "./engine-onfoot.ts";
import { MouseLook } from "./mouse-look.ts";
import { PadHold } from "./pad-hold.ts";
import { PAD_BUTTON, type PadState, type TouchPad } from "../vehicle/gamepad.ts";
import { FOOT_RESET_HOLD, FOOT_RESET_SHOWN, ResetHold } from "../hud/reset-hold.ts";
import type { BenchParts } from "./bench-measure.ts";
import { DETAIL_LEVELS } from "../present/car-detail.ts";
import { EngineRigs } from "./engine-rigs.ts";
import { SETTING_KEY } from "./constants.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

/** The pad's Back held this long (s) is the capture tool's press. */
const LAST_TEN_HOLD_S = 0.5;

/** The pad's button that sends the camera off to watch others and brings it back; on foot the two that are its camera and its let-go bring it back too. */
const WATCH_BUTTON = 1 << PAD_BUTTON.up;
const WATCH_BACK_BUTTONS = (1 << PAD_BUTTON.east) | (1 << PAD_BUTTON.back);
/** D-pad up held this long (s) brings up the open world's map; a shorter press is a tap. */
const MAP_HOLD_S = 0.3;
/** The senses' key held this long (s) brings them up; a shorter press is a tap. */
const SENSE_HOLD_S = 0.15;
/** The buttons that leave the map, and all of those that are its own while it is up. */
const MAP_LEAVE_BUTTONS = (1 << PAD_BUTTON.east) | (1 << PAD_BUTTON.up);
const MAP_BUTTONS = MAP_LEAVE_BUTTONS | (1 << PAD_BUTTON.left) | (1 << PAD_BUTTON.right);

/** The pad bit `readIntent` reads as Boost (0 if none), for a press shorter than a frame that only `pad.pressed` keeps. */
const BOOST_PAD_BUTTON = boostPadButton();
const BOOST_PAD_MASK = BOOST_PAD_BUTTON === null ? 0 : 1 << BOOST_PAD_BUTTON;

/** A press that misses every hull still follows the car whose centre shows this near it (share of the canvas width): the derby's far, small cars. */
const PICK_NEAR = 0.03;
/** A pad's trigger pulled further than this is a hand on the controls. */
const HAND_ON_TRIGGER = 0.1;

/** The panel `Stats` opens on (its panels in order: 0 frames per second, 1 ms per frame, 2 heap MB; a click on the panel cycles them). */
const STATS_FPS_PANEL = 0;

/** The page the engine runs in: it builds the engine again on another renderer, and tells the player why one cannot be had. */
export type RendererPage = { build(kind: RendererKind): void; refuse(reason: string): void };

/**
 * Player input: keyboard, gamepad, pointer picks and the HUD's commands and settings.
 */
export abstract class EngineInput extends EngineRigs {
  protected abstract tickInner(now: number): void;
  /** The last FX pick is Ultra (a pick of another tier, or Auto, while it loads cancels the switch). */
  protected ultraWanted = false;
  /** Counts the picks of Ultra: a warm-up and its switch belong to the pick that started them, not to an earlier one still stepping. */
  private ultraPicks = 0;
  private ultraLoad: Promise<boolean> | null = null;
  private readonly pickAt = new THREE.Vector3();

  /**
   * Fast-forward for probes: the exact per-frame path of `tick` on a synthetic clock, synchronously (so the rAF loop
   * cannot interleave). Only the last frame (or every frame with `render`) draws, so a screenshot after it shows the state.
   */
  advance(seconds: number, opts: { frameDt?: number; render?: boolean } = {}): void {
    this.mustStand();
    const dt = (opts.frameDt ?? 1 / FRAME_HZ) * 1000;
    const frames = Math.max(1, Math.round((seconds * 1000) / dt));
    const real = this.last;
    let t = real;
    this.advanceDt = opts.frameDt ?? 1 / FRAME_HZ;
    try {
      for (let i = 0; i < frames; i++) {
        t += dt;
        this.skipDraw = !opts.render && i < frames - 1;
        this.frame(t);
      }
    } finally {
      this.skipDraw = false;
      this.advanceDt = null;
      this.last = performance.now();
    }
  }

  /**
   * Throws once this engine is disposed. A bench outlives the engine it drives when a lost device puts another in its place: it would time frames that do nothing, post them,
   * and load its course under the new engine's cars, as the ground is the page's.
   */
  private mustStand(): void {
    if (this.disposed) throw new Error("Crush Stream: this engine was replaced");
  }

  /** The protected parts the `?bench=` pages time (`engine-bench.ts`). */
  benchParts(): BenchParts {
    this.mustStand();
    return { renderer: this.renderer, adapterName: this.webgpu?.adapterName ?? null, cine: this.cine, scene: this.scene, camera: this.camera, sun: this.sun, race: this.race, seat: this.seat, live: () => this.live(), detail: this.detail, governor: this.detailGov, quality: this.quality, world: this.world, ragdoll: this.ragdolls, sky: this.stage.sky };
  }

  /** The touch HUD's stick and buttons; merged into the pad on every poll, so every pad path takes them. */
  get touch(): TouchPad {
    return this.pad.touch;
  }

  togglePlay(): void {
    // The host owns the scene: on a netplay client the scene actions are no-ops (viewing toggles stay local).
    if (this.net.client) return;
    this.playing = !this.playing;
    this.tryUnlockAudio();
    this.emitHud();
  }

  toggleLoop(): void {
    this.looping = !this.looping;
    this.emitHud();
  }

  toggleRig(): void {
    this.showRig = !this.showRig;
    for (const car of this.live()) car.setRigVisible(this.showRig);
    this.ragdolls.debug.set(this.showRig, this.showParticles);
    this.emitHud();
  }

  toggleParticles(): void {
    this.showParticles = !this.showParticles;
    for (const car of this.live()) car.deform.setParticlesVisible(this.showParticles, car.group);
    this.ragdolls.debug.set(this.showRig, this.showParticles);
    this.emitHud();
  }

  toggleLastTen(): void {
    this.showLastTen = !this.showLastTen;
    this.race.keepsLast = this.showLastTen;
    // A recording with a gap in it replays nothing: free roam's and the derby's start anew.
    if (this.race.phase === null) this.race.recorder.end();
    this.emitHud();
  }

  /** The key, the pad and the button on screen all end here. */
  abstract captureLastTen(): void;

  toggleTrackDebug(): void {
    this.showTrackDebug = !this.showTrackDebug;
    this.race.setTrackDebug(this.showTrackDebug);
    this.emitHud();
  }

  toggleThoughts(): void {
    this.showThoughts = !this.showThoughts;
    this.emitHud();
  }

  toggleSociety(): void {
    this.showSociety = !this.showSociety;
    this.emitHud();
  }

  /** The society panel's stat was picked (`PEOPLE_STATS`, -1: none): its list and Q/E go from who has most of it to who has least. */
  sortPeople(stat: number): void {
    this.peopleStat = stat;
    this.emitHud();
  }

  toggleOrbit(): void {
    this.autoRotate = !this.autoRotate;
    this.emitHud();
  }

  toggleSlomo(): void {
    this.autoSlomo = !this.autoSlomo;
    if (!this.autoSlomo) {
      if (this.clock.userTimeScale == null) {
        this.clock.targetScale = 1;
      }
    }
    this.emitHud();
  }

  toggleAudio(): void {
    this.audioOn = !this.audioOn;
    this.tryUnlockAudio();
    this.audio.setOn(this.audioOn && this.speed <= WATCHES_ABOVE);
    this.emitHud();
  }

  /** Whether the sound was on when a bench took it over; null: none has. */
  private soundBefore: boolean | null = null;

  /** The bench's sound: on or off with nothing let through to the speakers, or (null) the player's own put back as the bench found it. The first `true` must come from a tap. */
  setBenchSound(on: boolean | null): void {
    this.soundBefore ??= this.audioOn;
    if (on !== null) void this.audio.mute(true);
    if (this.audioOn !== (on ?? this.soundBefore)) this.toggleAudio();
    if (on !== null) return;
    void this.audio.mute(false);
    this.soundBefore = null;
  }

  /** The audio clock (s): 0 until the first sound. */
  benchSoundClock(): number {
    return this.audio.clock;
  }

  /**
   * Cinematic FX quality (`FX_TIERS`): off and minimal draw straight to the canvas; minimal adds tyre marks and the crash cam, low / high / ultra the
   * post chain. The user's pick turns the auto tier off. A pick of Ultra switches once it is loaded and warmed (`pickUltra`), a few frames later:
   * the promise resolves then (at once for the other tiers).
   */
  setFxTier(tier: FxTier): Promise<void> {
    this.ultraWanted = tier === "ultra";
    if (tier === "ultra" && this.cine.tier !== "ultra") return (this.ultraPicking = this.pickUltra());
    this.autoFx.auto = false;
    this.cine.setTier(tier);
    this.emitHud();
    return Promise.resolve();
  }

  /** The auto tier back on (the HUD's "auto"): the next frame applies its tier. */
  setFxAuto(): void {
    this.ultraWanted = false;
    this.autoFx.resume(this.cine.tier);
    this.emitHud();
  }

  protected rendererPage: RendererPage | null = null;
  onRendererPick(page: RendererPage): void {
    this.rendererPage = page;
  }

  /** Takes `kind` as the pick where the engine can be built again on it; not in a room, which would end with this engine, unless the player `leavesRoom` with it (a link to another). */
  protected takeRenderer(kind: RendererKind, leavesRoom = false): boolean {
    if (kind === this.rendererPick) return false;
    const held = this.net.role !== "off" && !leavesRoom;
    if (kind === RENDERER.webgpu && (held || this.webgpuRefused !== null)) {
      this.rendererPage?.refuse(this.webgpuRefused ?? RENDERER_IN_ROOM);
      return false;
    }
    if (held) return false;
    this.rendererPick = kind;
    return true;
  }

  /** The player's Renderer; whether `kind` is the one in force after it. The browser is asked for an adapter here and not at load, so a WebGL player's start asks nothing and a pick it cannot give costs no scene. */
  async setRenderer(kind: RendererKind): Promise<boolean> {
    if (kind === RENDERER.webgpu && this.rendererPick !== kind && this.webgpuRefused === null && (await requestGpuAdapter()) === null) this.webgpuRefused = WEBGPU_REFUSED.noDevice;
    if (this.disposed) return false;
    const taken = this.takeRenderer(kind);
    // The `#` names the pick before the page builds the engine that reads it.
    this.emitHud();
    if (taken) this.rendererPage?.build(kind);
    return this.rendererPick === kind;
  }

  /** The player's Draw distance (Auto: the scene's own far plane and fog); the FX tier's Auto and the governors keep running. */
  setDrawDistance(value: DrawDistance): void {
    this.quality.setDraw(value);
    this.emitHud();
  }

  /** The player's Render scale (Auto: the governed rung); nothing else changes. */
  setRenderScale(value: RenderScale): void {
    this.quality.setScale(value);
    this.emitHud();
  }

  /** The player's Shadows (Auto: 1024² over ±24 m); nothing else changes. */
  setShadows(value: ShadowQuality): void {
    this.quality.setShadow(value);
    this.emitHud();
  }

  /** This browser's saved knobs (`CrashLab`, at boot and on every change; stored text, anything else is Auto): a knob the page's URL set keeps it. */
  setSavedQuality(draw: string, scale: string, shadow: string): void {
    this.quality.setSaved(draw, scale, shadow);
    this.emitHud();
  }

  /** True once the Ultra look is loaded (the bench awaits it before its Ultra arm). Fetches it on the first call; false, logged, when that fails. */
  loadUltra(): Promise<boolean> {
    if (this.cine.ultra !== null) return Promise.resolve(true);
    this.ultraLoad ??= fetchUltra({ renderer: this.renderer, scene: this.scene, stage: this.stage, phone: this.cine.marks.phone, queueWarm: () => this.queueWarm(), alive: () => !this.disposed })
      .then((handle) => {
        if (handle === null) return false;
        if (this.disposed) {
          handle.dispose();
          return false;
        }
        this.cine.ultra = handle;
        return true;
      })
      .finally(() => void (this.ultraLoad = null));
    return this.ultraLoad;
  }

  /**
   * A pick of Ultra: load it (its first pick), link and draw its programs while the frames draw the current look (`warmUltra`: the scene
   * may hold content Ultra never wore since its last pick), then switch if it is still the player's last pick and still the loaded look.
   */
  private async pickUltra(): Promise<void> {
    const pick = ++this.ultraPicks;
    const current = (): boolean => this.ultraWanted && this.ultraPicks === pick;
    this.fxLoading = true;
    this.emitHud();
    await this.loadUltra();
    const ultra = this.cine.ultra;
    // A load that failed leaves the tier (CINEMATIC.md): the pick is dropped, so nothing keeps reading it as Ultra (the open world's population).
    if (current() && ultra === null) this.ultraWanted = false;
    if (current() && ultra !== null) await this.warmUltra(ultra, current);
    if (this.ultraPicks === pick) this.fxLoading = false;
    if (current() && ultra !== null && this.cine.ultra === ultra && this.cine.tier !== "ultra") {
      this.autoFx.auto = false;
      this.cine.setTier("ultra");
    }
    this.emitHud();
  }

  /** The HUD's cel look: a strength (clamped) holds it on under the scene-switch pulse, null is Auto (the pulse alone). */
  setCelLook(value: number | null): void {
    this.celLook = value === null || !Number.isFinite(value) ? null : THREE.MathUtils.clamp(value, KNOB_RANGES.cel.min, KNOB_RANGES.cel.max);
    this.emitHud();
  }

  /** The HUD's procedural sky: a cloud cover (clamped) draws it in place of the picture, null is the picture. */
  setProceduralSky(value: number | null): void {
    this.proceduralSky = value === null || !Number.isFinite(value) ? null : THREE.MathUtils.clamp(value, KNOB_RANGES.psky.min, KNOB_RANGES.psky.max);
    this.stage.setProceduralSky(this.proceduralSky);
    this.emitHud();
  }

  /** The HUD's halftone: a strength holds the dots on; 0 and null are off (the URL then carries nothing). */
  setHalftone(value: number | null): void {
    this.halftone = value === null || !Number.isFinite(value) || value <= 0 ? null : Math.min(value, KNOB_RANGES.dots.max);
    this.cine.post.dots = this.halftone ?? 0;
    this.emitHud();
  }

  /** The HUD's hatching: a strength holds the pencil lines on; 0 and null are off. */
  setHatching(value: number | null): void {
    this.hatching = value === null || !Number.isFinite(value) || value <= 0 ? null : Math.min(value, KNOB_RANGES.hatch.max);
    this.cine.post.hatch = this.hatching ?? 0;
    this.emitHud();
  }

  /** The HUD's rim light on people: a strength holds it on; 0 and null are off. */
  setRimLight(value: number | null): void {
    this.rimLight = value === null || !Number.isFinite(value) || value <= 0 ? null : Math.min(value, KNOB_RANGES.rim.max);
    RIM_LIGHT.value = this.rimLight ?? 0;
    this.emitHud();
  }

  /** The HUD's Minds: true or false pins Needle's thoughts on or off, null is Auto (`mindsAuto`). */
  setMinds(value: boolean | null): void {
    this.minds = value;
    this.emitHud();
  }

  /** The HUD's Voices: on, the model that speaks is loaded once. */
  setSpeech(on: boolean): void {
    this.speech = on;
    this.emitHud();
  }

  /** One of the settings of the open world's compass and minimap. */
  setCityLook(look: Partial<CityLook>): void {
    Object.assign(this.cityLook, look);
    this.emitHud();
  }

  /** The Minds' Auto: on for a desktop at the finish tiers (high, ultra); a phone or a software rasterizer cannot spare a 23 MB model and a core. */
  protected mindsAuto(): boolean {
    return this.deviceClass === "desktop" && finishForTier(this.cine.tier);
  }

  /** The HUD's material strength (0 = old uniform reflections, 1 = default, 2 = twice): every class's reflection cut and grain. */
  setMaterialStrength(value: number): void {
    this.materialStrength = THREE.MathUtils.clamp(value, KNOB_RANGES.material.min, KNOB_RANGES.material.max);
    MATERIAL_STRENGTH.value = this.materialStrength;
    this.emitHud();
  }

  /** The HUD's car contour smoothing (0 = off, 1 = default, 2 = twice the passes): how round a car's facets are drawn, intact or crushed. */
  setContourStrength(value: number): void {
    this.contourStrength = THREE.MathUtils.clamp(value, KNOB_RANGES.contour.min, KNOB_RANGES.contour.max);
    CONTOUR_SMOOTHING.value = this.contourStrength;
    this.emitHud();
  }

  /** The HUD's candy paint (0 = plain, 1 = default, 2 = twice) on car exteriors. */
  setCandyStrength(value: number): void {
    this.candyStrength = THREE.MathUtils.clamp(value, KNOB_RANGES.candy.min, KNOB_RANGES.candy.max);
    CANDY_STRENGTH.value = this.candyStrength;
    this.emitHud();
  }

  /** The pacer's `lost` at the last frame: what a frame gave up is the difference. */
  private lostSeen = 0;
  /** A bench step is running: the FX tier, the detail rung and Auto's render scale hold where the step put them; only the bench's own arms change a setting. */
  private adaptiveHeld = false;

  /** Holds (or frees) every self-adjusting setting (`fxFrame`'s three governors) for a bench step, so a card's numbers never come from a setting that moved at an unrecorded time. */
  holdAdaptive(on: boolean): void {
    this.adaptiveHeld = on;
  }


  /** Per frame after boot: the auto FX tier and, while it is automatic, a running match's distance-detail rung and Auto render scale's rung (on WebGPU whatever the tier: `PlayerQuality.govern`), from how full the frame is; `lostSimS` is the pacer's running total of sim time given up (s). */
  protected fxFrame(wallDt: number, lostSimS: number): void {
    this.chooseEnvironment();
    this.stage.setSkyTier(this.cine.tier);
    const p = this.race.phase;
    const matchTime = p === "grid" || p === "countdown" || p === "racing" ? this.race.time : this.derbyMode && this.derby.active && this.derby.winnerId === null ? this.derby.time : null;
    const lost = lostSimS - this.lostSeen;
    this.lostSeen = lostSimS;
    const gpuMs = this.cine.gpuMs();
    timeTierWork(this.autoFx.auto);
    // A fast frame is filled to its brim with the city's beats: how long it takes says nothing of the picture.
    if (this.adaptiveHeld || this.eyeDt !== null) return;
    const matching = this.showOpenWorld || (matchTime !== null && matchTime >= 0);
    if (this.autoFx.auto) {
      const level = this.detailGov.frame(wallDt * 1000, lost * 1000, this.workMs, this.renderMs, gpuMs, matching);
      if (level !== null) {
        console.info(`Crush Stream detail auto: ${DETAIL_LEVELS[level]!.far} m`);
        this.detail.setLevel(level);
      }
    }
    if (this.quality.govern(wallDt * 1000, this.workMs, this.renderMs, gpuMs, matching, this.autoFx.auto)) {
      console.info(`Crush Stream render scale auto: ${this.quality.pixelRatio}`);
      this.emitHud();
    }
    // The FX tier alone switches the tier-gated present work on (`tierWorkMs`), so it alone is judged with it as render; the detail and scale governors read the draw.
    const tier = this.autoFx.frame(wallDt * 1000, this.workMs, this.renderMs + this.tierWorkMs, gpuMs, matchTime, this.tierWorkMs);
    if (tier === null) return;
    const fx = this.autoFx;
    console.info(`Crush Stream FX auto: ${tier} (last window ${fx.fps.toFixed(1)} fps, ${(fx.busy * 100).toFixed(0)} % of the render budget; render ${(fx.renderShare * 100).toFixed(0)} % and sim ${(fx.simShare * 100).toFixed(0)} % of the frame budget)`);
    this.cine.setTier(tier);
    this.emitHud();
  }

  cycleFxTier(): void {
    this.setFxTier(FX_TIERS[(FX_TIERS.indexOf(this.cine.tier) + 1) % FX_TIERS.length]!);
  }

  /** The frame-time panel over the canvas (`\` or `?stats=1`): three's `Stats`, fed by `frame`, so every loop that runs frames (the page's own, `advance`, the bench's) reads it. */
  protected stats: Stats | null = null;

  /** One frame of the loop: `tickInner` timed by the stats panel when it is up. The one path `tick`, `advance` and the bench's frames share. */
  protected frame(now: number): void {
    this.stats?.begin();
    try {
      this.tickInner(now);
    } finally {
      this.stats?.end();
    }
  }

  /** The panel the page shows (an index into `Stats`' panels: 0 FPS, 1 ms, 2 heap), or null with the panel down: the share URL's `stats=`. A click on the panel changes it. */
  statsPanel(): number | null {
    if (this.stats === null) return null;
    const shown = Array.from(this.stats.dom.children).findIndex((c) => (c as HTMLElement).style.display !== "none");
    return Math.max(0, shown);
  }

  /** The frame-time panel up on `panel` (clamped to the panels this browser has: the heap one is Chromium's), or down for null. The HUD publishes, so the URL follows. */
  setStats(panel: number | null): void {
    if (panel === null) {
      this.stats?.dom.remove();
      this.stats = null;
    } else {
      if (this.stats === null) {
        this.stats = new Stats();
        this.stats.dom.style.left = "calc(50% - 40px)";
        // The panel's own click handler cycles its panels first; the URL follows the one it lands on.
        this.stats.dom.addEventListener("click", () => this.emitHud());
        (this.canvas.parentElement ?? document.body).appendChild(this.stats.dom);
      }
      this.stats.showPanel(Math.min(panel, this.stats.dom.children.length - 1));
    }
    this.emitHud();
  }

  toggleStats(): void {
    this.setStats(this.stats === null ? STATS_FPS_PANEL : null);
  }

  setNight(on: boolean): void {
    this.stage.setNight(on);
    this.smoke.shade = this.cine.tyreSmoke.shade = this.stage.smokeShade;
    if (this.scene.environment) this.scene.environmentIntensity = this.stage.envIntensity;
    this.emitHud();
  }

  setWet(on: boolean): void {
    this.stage.setWet(on);
    this.emitHud();
  }

  /** The weather over the city, a course or the derby, held or (auto) the city's own and clear elsewhere; in a room the host's pick is everybody's. In a campaign round whose course has a weather of its own the pick is that round's. */
  setWeather(choice: WeatherChoice): void {
    if (this.net.client) return;
    if (!this.race.pickRoundWeather(choice)) this.weather = choice;
    this.emitHud();
  }

  /** The Sky setting: a race's sky picture auto (by FX tier: none on minimal and off), always (the plain gradient at least) or never. */
  setSky(mode: SkyMode): void {
    this.stage.setSky(mode);
    this.emitHud();
  }

  /** The bench's time of day for the race in play (null: the race's own), set on the stage as the race sets it; the next course load takes the race's own again. */
  setBenchTime(time: TimeOfDay | null): void {
    this.stage.setTime(time ?? this.race.rules.timeOfDay);
  }

  toggleDeformMode(): void {
    this.deformMode = this.deformMode === "shape" ? "lattice" : "shape";
    // A wreck the open world keeps stays on the solver that dented it until it is next put back: the other one would pull its dents out.
    for (const car of this.live()) if (!this.showOpenWorld || !car.deform.massActive) car.deform.setMode(this.deformMode);
    this.tryUnlockAudio();
    this.restartField();
    this.emitHud();
  }
  setSquash(value: number): void {
    this.squash = THREE.MathUtils.clamp(value, KNOB_RANGES.squash.min, KNOB_RANGES.squash.max);
    for (const car of this.live()) car.deform.squash = this.squash;
    this.emitHud();
  }

  setBuckle(value: number): void {
    this.buckle = THREE.MathUtils.clamp(value, KNOB_RANGES.buckle.min, KNOB_RANGES.buckle.max);
    for (const car of this.live()) car.deform.buckle = this.buckle;
    this.emitHud();
  }

  setFxDensity(value: number): void {
    this.fxDensity = THREE.MathUtils.clamp(value, KNOB_RANGES.fxDensity.min, KNOB_RANGES.fxDensity.max);
    this.emitHud();
  }

  setMusicVolume(value: number): void {
    this.musicVolume = THREE.MathUtils.clamp(value, KNOB_RANGES.musicVolume.min, KNOB_RANGES.musicVolume.max);
    this.pushVolumes();
    this.emitHud();
  }

  setEngineVolume(value: number): void {
    this.engineVolume = THREE.MathUtils.clamp(value, KNOB_RANGES.engineVolume.min, KNOB_RANGES.engineVolume.max);
    this.pushVolumes();
    this.emitHud();
  }

  setTyreVolume(value: number): void {
    this.tyreVolume = THREE.MathUtils.clamp(value, KNOB_RANGES.tyreVolume.min, KNOB_RANGES.tyreVolume.max);
    this.pushVolumes();
    this.emitHud();
  }

  setCrashVolume(value: number): void {
    this.crashVolume = THREE.MathUtils.clamp(value, KNOB_RANGES.crashVolume.min, KNOB_RANGES.crashVolume.max);
    this.pushVolumes();
    this.emitHud();
  }

  setGlassVolume(value: number): void {
    this.glassVolume = THREE.MathUtils.clamp(value, KNOB_RANGES.glassVolume.min, KNOB_RANGES.glassVolume.max);
    this.pushVolumes();
    this.emitHud();
  }

  setWorldVolume(value: number): void {
    this.worldVolume = THREE.MathUtils.clamp(value, KNOB_RANGES.worldVolume.min, KNOB_RANGES.worldVolume.max);
    this.pushVolumes();
    this.emitHud();
  }

  setUiVolume(value: number): void {
    this.uiVolume = THREE.MathUtils.clamp(value, KNOB_RANGES.uiVolume.min, KNOB_RANGES.uiVolume.max);
    this.pushVolumes();
    this.emitHud();
  }

  /** The seven sliders to the audio buses. */
  protected pushVolumes(): void {
    this.audio.setVolumes({ music: this.musicVolume, engines: this.engineVolume, tyres: this.tyreVolume, crashes: this.crashVolume, glass: this.glassVolume, world: this.worldVolume, interface: this.uiVolume });
  }

  /** This browser's saved radio station (`CrashLab`, at boot and on every change; stored text, anything unknown is the default station). */
  setStation(saved: string): void {
    this.audio.setStation(stationIdOrDefault(saved));
  }

  /** Arcade (0) ↔ realistic (1): grip and drift assists in applyDrive, and when every car's drivetrain dies. */
  setRealism(value: number): void {
    HANDLING.realism = THREE.MathUtils.clamp(value, KNOB_RANGES.realism.min, KNOB_RANGES.realism.max);
    for (const car of this.cars) armKill(car.deform, killClass(car), HANDLING.realism, this.derbyMode ? "derby" : "default");
    this.emitHud();
  }

  /** Gamepad rumble on or off (a hit, a hard landing, a slide); an effect already playing runs out (0.4 s at most). */
  setRumble(on: boolean): void {
    this.rumble = on;
    this.emitHud();
  }

  /** The boost zoom blur on or off (a boost of the car the view follows, driven or watched, at the FX tiers that draw it); an ease already running plays out. */
  setBoostZoom(on: boolean): void {
    this.boostZoom = on;
    this.emitHud();
  }

  /** The turns ahead called in a race, on or off. */
  setTurns(on: boolean): void {
    this.showTurns = on;
    this.emitHud();
  }

  /** The street mirrored in the cars on or off (Ultra on WebGPU draws it). */
  setReflections(on: boolean): void {
    this.reflections = on;
    this.emitHud();
  }

  /** Puddles on wet pavement on or off (Ultra on WebGPU draws them). */
  setPuddles(on: boolean): void {
    this.puddles = on;
    this.emitHud();
  }

  /** The Debug slider `id` (`KNOBS`) to `value`, clamped to its range; the camera and the solver read it live, the HUD and the share URL follow. */
  setKnob(id: KnobId, value: number): void {
    const knob = KNOBS.find((k) => k.id === id);
    if (!knob || !Number.isFinite(value)) return;
    knob.set(THREE.MathUtils.clamp(value, knob.min, knob.max));
    this.emitHud();
  }

  /** Several Debug sliders at once (a camera preset): each as `setKnob` sets it, with one HUD publish and one URL write for all of them. */
  setKnobs(values: Partial<Record<KnobId, number>>): void {
    for (const k of KNOBS) {
      const v = values[k.id];
      if (v !== undefined && Number.isFinite(v)) k.set(THREE.MathUtils.clamp(v, k.min, k.max));
    }
    this.emitHud();
  }

  /** The player's car (slot 0; every car in the Stack) becomes the `DRIVER_CARS` entry `id`; the field respawns and the camera follows it. In the open world it is brought to him instead (`driveThePick`). */
  setPlayerCar(id: string): void {
    const type = DRIVER_CARS.find((c) => c.id === id);
    if (this.net.client || !type) return;
    this.seatPlayerCar(type);
    if (this.showOpenWorld) this.driveThePick();
    else {
      this.randomizeAndReset();
      this.seat.focus(0);
    }
    this.emitHud();
  }

  /** The last car pick `setDriver` saw (null before the first) and whether the page's `#` named a car (`attachShare`). */
  private driverCar: string | null = null;
  protected linkNamedCar = false;

  /**
   * The player's pick from the race setup (the HUD keeps it in localStorage and sends it at boot and
   * on every change): the name on the race standings and netplay seats ("" → "You"), and the car
   * type (`DRIVER_CARS` id; unknown → the first) slot 0 is built as (`driverCarApplies`: a `#` that named a car wins at
   * boot). A new car re-parks the field with the run's own seed, so the pick never re-rolls a shared link's layout; in the open world it is brought to him,
   * but for the saved pick at boot, which starts the city with that car on his start seat.
   */
  setDriver(name: string, car: string): void {
    this.race.playerName = cleanName(name) || "You";
    const boot = this.driverCar === null;
    const applies = driverCarApplies(this.driverCar, car, this.linkNamedCar);
    this.driverCar = car;
    const type = DRIVER_CARS.find((c) => c.id === car) ?? DRIVER_CARS[0]!;
    if (this.net.client || !applies || !this.seatPlayerCar(type)) return;
    if (this.showOpenWorld && !boot) this.driveThePick();
    else {
      this.pinnedSeed = this.sceneSeed;
      try {
        this.randomizeAndReset();
      } finally {
        this.pinnedSeed = null;
      }
    }
    this.emitHud();
  }

  /** The open world's pick: he is at the wheel of his own car near where he is, unless he is climbing in or out, in custody or another player's passenger (it then waits by where his old one stood). */
  private driveThePick(): void {
    if (this.onFoot.resetsToCar) this.onFoot.resetIntoCar(true);
  }

  /** Slot 0 (in the Stack every slot) is rebuilt as `type`; true when that rebuilt a car. The open world runs on, so there the new body stands on the road by where the old one stood. */
  private seatPlayerCar(type: DriverCar): boolean {
    this.playerCar = type;
    if (this.showStack) return this.retypeCars();
    const old = this.cars[0];
    if (!old || (carClass(old) === type.cls && old.style.id === type.style)) return false;
    const { x, z } = old.group.position;
    this.rebuildCar(0);
    if (this.showOpenWorld && !this.race.placeNear(0, x, z, old.yaw)) this.race.resetLobbyCar(0);
    return true;
  }

  setCarCount(n: number): void {
    if (this.net.client) return;
    // A scene with its own field (race, range, stack, Lab, garage, showcase) sets its own count; the sandbox slider must not reshape it.
    if (this.ownsField) return;
    this.ensureCars(n);
    this.sandboxCars = this.carCount;
    this.tryUnlockAudio();
    this.randomizeAndReset();
    this.emitHud();
  }

  setSpeedRange(min: number, max: number): void {
    const a = Number.isFinite(min) ? THREE.MathUtils.clamp(min, KNOB_RANGES.speed.min, KNOB_RANGES.speed.max) : 0;
    const b = Number.isFinite(max) ? THREE.MathUtils.clamp(max, KNOB_RANGES.speed.min, KNOB_RANGES.speed.max) : 32;
    this.speedMin = Math.min(a, b);
    this.speedMax = Math.max(a, b);
    this.emitHud();
  }

  setTimeScale(value: number | null): void {
    this.timeSetting = value == null || !Number.isFinite(value) ? null : THREE.MathUtils.clamp(value, KNOB_RANGES.timeScale.min, KNOB_RANGES.timeScale.max);
    this.applyTime();
    this.emitHud();
  }

  /** Where the setting was last applied: in a room, in the open world alone, or in another scene. */
  private timePlace = "";

  /** The time setting holds anew where he has come to another place: always 1 in a room, whole beats in the open world alone (`speed`), up to `SCENE_TIME_MAX` elsewhere. */
  protected followTime(): void {
    const place = this.net.inRoom ? "room" : this.showOpenWorld ? "city" : "elsewhere";
    if (place === this.timePlace) return;
    this.timePlace = place;
    if (this.timeSetting !== null) this.applyTime();
  }

  private applyTime(): void {
    const { timeSetting: set, clock } = this;
    const speed = set !== null && set > 1 && this.showOpenWorld && !this.net.inRoom ? set : 1;
    if (speed !== this.speed) {
      const wasSilent = this.speed > WATCHES_ABOVE;
      this.speed = speed;
      this.fast.reset();
      const isWatching = speed > WATCHES_ABOVE;
      this.quality.setHurried(isWatching);
      if (isWatching !== wasSilent) this.audio.setOn(this.audioOn && !isWatching);
    }
    clock.userTimeScale = set === null ? null : this.net.inRoom || speed > 1 ? 1 : Math.min(set, SCENE_TIME_MAX);
    clock.targetScale = clock.timeScale = clock.userTimeScale ?? 1;
  }

  private readonly handIntent = blankWalkIntent();

  /** He has a hand on the car's or the walker's controls (the free camera's keys are none): any game key, a button, a trigger or a stick of the pad, the touch controls, fire or aim. */
  private hasHandOnControls(): boolean {
    if (this.view.flying || (this.seat.mode !== "drive" && !this.onFoot.active)) return false;
    const { arms } = this.onFoot;
    const { state, touch } = this.pad;
    if (this.keys.size > 0 || arms.isFiring || arms.aiming || state.held !== 0 || state.rx !== 0 || state.ry !== 0) return true;
    const { forward, strafe } = readWalkIntent(this.keys, state, touch, this.handIntent);
    return forward !== 0 || strafe !== 0 || state.rt > HAND_ON_TRIGGER || state.lt > HAND_ON_TRIGGER;
  }

  /** While he only watches, a hand on the controls is normal speed at once. */
  protected takeInHand(): void {
    if (this.speed > WATCHES_ABOVE && this.hasHandOnControls()) this.setTimeScale(null);
  }

  toggleCapture(): void {
    this.captureTrace = !this.captureTrace;
    if (this.captureTrace && this.trace.samples.length === 0) this.beginTrace();
    this.emitHud();
  }

  /** One setting back to its default (`INITIAL_HUD`) through the setter the HUD uses; every other setting stays as it is. */
  resetSetting(id: SettingId): void {
    const D = INITIAL_HUD;
    switch (id) {
      case "loop":
        if (this.looping !== D.looping) this.toggleLoop();
        break;
      case "slomo":
        if (this.autoSlomo !== D.autoSlomo) this.toggleSlomo();
        break;
      case "orbit":
        if (this.autoRotate !== D.autoRotate) this.toggleOrbit();
        break;
      case "audio":
        if (this.audioOn !== D.audioOn) this.toggleAudio();
        break;
      case SETTING_KEY.night:
        this.setNight(D.night);
        break;
      case SETTING_KEY.wet:
        this.setWet(D.wet);
        break;
      case SETTING_KEY.weather:
        this.weather = D.weather;
        this.setWeather(D.weather);
        break;
      case SETTING_KEY.sky:
        this.setSky(D.sky);
        break;
      case SETTING_KEY.fx:
        this.setFxAuto();
        break;
      case "cel":
        this.setCelLook(D.celLook);
        break;
      case "psky":
        this.setProceduralSky(D.proceduralSky);
        break;
      case SETTING_KEY.halftone:
        this.setHalftone(D.halftone);
        break;
      case "hatch":
        this.setHatching(D.hatching);
        break;
      case "rim":
        this.setRimLight(D.rimLight);
        break;
      case "minds":
        this.setMinds(D.minds);
        break;
      case "speech":
        this.setSpeech(D.speech);
        break;
      case "compass":
      case "compassFriends":
      case "minimap":
      case "northUp":
        this.setCityLook({ [id]: D[id] });
        break;
      case "materials":
        this.setMaterialStrength(D.materialStrength);
        break;
      case "contours":
        this.setContourStrength(D.contourStrength);
        break;
      case "candy":
        this.setCandyStrength(D.candyStrength);
        break;
      case "ts":
        this.setTimeScale(D.userTimeScale);
        break;
      case "car":
        if (this.playerCar.id !== D.playerCar) this.setPlayerCar(D.playerCar);
        break;
      case SETTING_KEY.realism:
        this.setRealism(D.realism);
        break;
      case "rumble":
        this.setRumble(D.rumble);
        break;
      case "turns":
        this.setTurns(D.showTurns);
        break;
      case "bzoom":
        this.setBoostZoom(D.boostZoom);
        break;
      case SETTING_KEY.renderer:
        void this.setRenderer(D.renderer);
        break;
      case "refl":
        this.setReflections(D.reflections);
        break;
      case "puddle":
        this.setPuddles(D.puddles);
        break;
      case "cars":
        this.setCarCount(D.carCount);
        break;
      case "spawn":
        this.setSpeedRange(D.speedMin, D.speedMax);
        break;
      case "stroke":
        this.setSquash(D.squash);
        break;
      case "wrinkle":
        this.setBuckle(D.buckle);
        break;
      case "fxd":
        this.setFxDensity(D.fxDensity);
        break;
      case "music":
        this.setMusicVolume(D.musicVolume);
        break;
      case "engines":
        this.setEngineVolume(D.engineVolume);
        break;
      case "tyreSound":
        this.setTyreVolume(D.tyreVolume);
        break;
      case "crashes":
        this.setCrashVolume(D.crashVolume);
        break;
      case "glass":
        this.setGlassVolume(D.glassVolume);
        break;
      case "world":
        this.setWorldVolume(D.worldVolume);
        break;
      case "interface":
        this.setUiVolume(D.uiVolume);
        break;
      case "deform":
        if (this.deformMode !== D.deformMode) this.toggleDeformMode();
        break;
      case "rig":
        if (this.showRig !== D.showRig) this.toggleRig();
        break;
      case "particles":
        if (this.showParticles !== D.showParticles) this.toggleParticles();
        break;
      case "capture":
        if (this.captureTrace) this.toggleCapture();
        break;
      case "trackDebug":
        if (this.showTrackDebug !== D.showTrackDebug) this.toggleTrackDebug();
        break;
      case "lastTen":
        if (this.showLastTen !== D.showLastTen) this.toggleLastTen();
        break;
      case "thoughts":
        if (this.showThoughts !== D.showThoughts) this.toggleThoughts();
        break;
      case "society":
        if (this.showSociety !== D.showSociety) this.toggleSociety();
        break;
      case "most":
        this.sortPeople(D.peopleStat);
        break;
      default:
        this.setKnob(id, D[id]);
        break;
    }
  }

  resetDefaults(): void {
    this.playing = INITIAL_HUD.playing;
    for (const id of SETTING_IDS) this.resetSetting(id);
    this.showBarrier = INITIAL_HUD.showBarrier;
    this.showBalls = INITIAL_HUD.showBalls;
    this.showRamps = INITIAL_HUD.showRamps;
    if (this.sceneId !== "fleet" && !this.race.active) this.applyScene("fleet");
    this.pistons.setConfig(PISTON_DEFAULTS);
    this.doorRig.kph = RAM_DEFAULTS.kph;
    this.doorRig.kg = RAM_DEFAULTS.kg;
    this.doorRig.side = INITIAL_HUD.doors.side;
    this.view.userFramed = false;
    this.setDerby(false);
    // The open world's field is its traffic's.
    if (!this.showOpenWorld) this.ensureCars(INITIAL_HUD.carCount);
    this.sandboxCars = INITIAL_HUD.carCount;
    this.followSceneTypes();
    this.tryUnlockAudio();
    this.restartField();
    this.emitHud();
  }

  copyTraceJson(): string {
    if (!this.trace.initial) this.trace.snapshotInitial(this.traceSetup(), this.live());
    if (!this.captureTrace) {
      const json = this.trace.setupJson(this.traceSetup());
      this.emitHud();
      return json;
    }
    return this.trace.traceJson(this.traceSetup());
  }

  /**
   * What the Submit button sends: the capture the JSON button would copy (same record), with the scene's context. Null unless a
   * capture is on and has recorded samples; the button is drawn under the same rule (`captureSubmitShown`).
   */
  submitCapture(): { payload: object; context: SubmitContext } | null {
    if (!this.captureTrace || this.trace.samples.length === 0) return null;
    return { payload: this.trace.traceRecord(this.traceSetup()), context: this.submitContext() };
  }

  /** The scene and the flat settings every submission carries (the trace's own knobs: what a result depends on). */
  submitContext(): SubmitContext {
    const s = this.traceSetup();
    const glRenderer = glRendererOf(this.renderer);
    if (glRenderer !== null) this.cine.post.glErrors.read(glRenderer.getContext());
    const [gpuTrail, gpuTrailBefore] = gpuTrails();
    return {
      scene: s.scene,
      settings: {
        seed: s.seed,
        night: s.night,
        wet: s.wet,
        realism: Math.round(s.realism * 1000) / 1000,
        fxTier: s.fxTier,
        fxAuto: this.autoFx.auto,
        glErrors: this.cine.post.glErrors.count, glError: this.cine.post.glErrors.last,
        renderer: this.rendererPick,
        gpuTrail: gpuTrail ?? null,
        gpuTrailBefore: gpuTrailBefore ?? null,
        loop: s.loop,
        autoSlomo: s.autoSlomo,
        userTimeScale: s.userTimeScale,
        deformMode: s.deformMode,
        playerClass: s.playerClass,
        carCount: s.carCount,
        viewW: s.viewW,
        viewH: s.viewH,
        pixelRatio: Math.round(s.pixelRatio * 100) / 100,
        drawDistance: this.quality.draw,
        renderScale: this.quality.scale,
        shadowQuality: this.quality.shadow,
      },
    };
  }

  /** The scene from its start, the open world's city and clock included: the page API's (`window.__crush.reset()`, benches and captures). The player's button is `playerReset`. */
  reset(): void {
    if (this.net.client) return;
    this.tryUnlockAudio();
    this.randomizeAndReset();
    this.emitHud();
  }

  /** The HUD's Reset button: what R does in the open world (his car fresh near where he is, the city and its clock running on), the scene from its start everywhere else. A guest's is a tap of the touch pad's reset button in every scene, so it asks his host for what R does and is refused where R is. */
  playerReset(): void {
    this.tryUnlockAudio();
    if (this.net.client) {
      this.touch.tapped |= 1 << PAD_BUTTON.down;
      return;
    }
    this.restartField();
    this.emitHud();
  }

  /** The field starts over: every car in every scene but the open world, where only the player's car does, as R would. A guest's cars are the host's, whose next snapshot puts them back. */
  private restartField(): void {
    if (!this.showOpenWorld || this.net.client) this.randomizeAndReset();
    else this.requestRespawn();
  }
  /** Mouse look (pointer lock on the canvas): raw movement looks round like a held drag; any loss of the lock pauses a run. */
  protected readonly mouseLook = new MouseLook({
    move: (dx, dy) => {
      this.view.lookBy(dx, dy);
    },
    changed: () => {
      this.view.locked = this.mouseLook.on;
      this.emitHud();
    },
    lost: () => this.pauseRun(),
  });
  private lookScene: SceneId = "fleet";

  /** The toggle key and the HUD button: a fine pointer and no menu or reel only. Call inside the user gesture. */
  toggleMouseLook(): void {
    if (this.mouseLook.on) {
      this.mouseLook.exit();
      return;
    }
    if (this.race.menuOpen || !window.matchMedia("(pointer: fine)").matches) return;
    this.lookScene = this.sceneId;
    this.mouseLook.request(this.canvas);
  }

  /** The same pause Esc and the pad's Start give: a race, Survival (a race) or the derby's clock. Once: a paused run ignores it. */
  private pauseRun(): void {
    if (this.race.active) this.raceCommand({ type: "pause" });
    else if (this.derbyMode && this.derby.active && this.derby.winnerId === null && this.playing) this.togglePlay();
  }

  protected onKey = (e: KeyboardEvent): void => {
    // In the free view Ctrl sinks (`readFreeInput`): its keydown, and any key chorded with it (Ctrl+W while flying forward), is the
    // game's there, held and kept from the browser (Ctrl+S, Ctrl+D). Chrome still closes the tab on Ctrl+W outside fullscreen keyboard lock.
    if (this.view.flying && e.ctrlKey && !e.metaKey && !e.altKey && !this.race.menuOpen) {
      e.preventDefault();
      this.keys.add(e.code);
      return;
    }
    if (!gameKey(e)) return;
    if (e.code === LAST_TEN_KEY && this.showLastTen) {
      e.preventDefault();
      if (!e.repeat) this.captureLastTen();
      return;
    }
    // A race menu owns the keyboard (and the pad) through the HUD.
    if (this.race.menuOpen) return;
    // Not a game key (no chord, no seat action): only ever asks for the lock, inside this keydown (the user gesture).
    if (e.code === SEAT_KEYS.mouseLook) {
      e.preventDefault();
      if (!e.repeat) this.toggleMouseLook();
      return;
    }
    this.keys.add(e.code);
    // Here, not at the next frame alone: a tap can be over by then.
    this.takeInHand();
    const driving = this.seat.mode === "drive";
    if ((this.seat.mode !== "global" || this.view.flying) && (e.code.startsWith("Arrow") || e.code === SEAT_KEYS.flyUp || e.code === SEAT_KEYS.flyDown)) e.preventDefault();
    // Every Space keydown, repeats included: an unprevented repeat arms a focused HUD button and the release clicks it.
    if (e.code === "Space" || (e.code === SEAT_KEYS.senses && this.showOpenWorld)) e.preventDefault();
    if (e.repeat) return;
    if (this.mapKey(e.code)) return;
    if (this.watchKey(e.code)) return;
    if (this.tetherKey(e)) return;
    if ((e.code === RADIO_KEYS.next || e.code === RADIO_KEYS.toggle) && this.tuneRadio(e.code === RADIO_KEYS.next)) return;
    if (this.onFoot.key(e)) return;
    // The Konami code in a race brings out its course's secret (the keys still do their own jobs).
    if (this.race.active && this.konami.press(e.code)) this.race.revealSecret(this.canvas.parentElement ?? this.canvas);
    if (this.race.active && this.raceKey(e.code)) return;
    const scene = SCENE_KEY_SCENES[e.code];
    if (scene !== undefined) {
      e.preventDefault(); // Slash would open Firefox's quick find
      // Z lies beside W A S D: in the city a slip of the hand would end the visit, so only the scene bar leaves it.
      if (!this.showOpenWorld) this.setScene(scene);
    } else if (e.code === "Space") {
      // In the free view Space rises (`readFreeInput`), so it does not pause there.
      if (!driving && !this.view.flying) this.togglePlay();
    } else if (e.code === SEAT_KEYS.stepOut) {
      if (!this.view.leaveFree()) this.seat.esc();
      this.emitHud();
    } else if (e.code === SEAT_KEYS.camera) {
      this.cycleCamera();
    } else if (e.code === SEAT_KEYS.previousCar || e.code === SEAT_KEYS.nextCar) {
      if (!this.cycleAutoSubject(e.code === SEAT_KEYS.nextCar ? 1 : -1)) this.seat.cycle(e.code === SEAT_KEYS.nextCar ? 1 : -1, this.carCount);
      this.emitHud();
    } else if (e.code === SEAT_KEYS.reset) {
      e.preventDefault();
      if (driving) this.recoverDriven();
      else this.reset();
    } else if (e.code === "KeyL") {
      this.toggleLoop();
    } else if (e.code === "KeyG") {
      this.toggleRig();
    } else if (e.code === "KeyP") {
      this.toggleParticles();
    } else if (e.code === "KeyB") {
      this.toggleBarrier();
    } else if (e.code === "KeyK") {
      this.toggleBalls();
    } else if (e.code === "Period") {
      this.toggleRamps();
    } else if (this.showDoors && /^Digit[1-9]$/.test(e.code)) {
      const n = Number(e.code.slice(5));
      if (n <= 3) this.fireDoorRam(n === 1 ? "mirror" : n === 2 ? "overOpen" : "shut");
      else if (n === 4) this.toggleDoorOpen();
      else if (n === 5) this.setDoorConfig({ side: this.doorRig.side < 0 ? 1 : -1 });
      else this.fireDoorRam(n === 6 ? "panelPush" : n === 7 ? "panelPull" : n === 8 ? "lidPop" : "lidTear");
    } else if (this.showPistons && /^Digit[0-8]$/.test(e.code)) {
      const n = Number(e.code.slice(5));
      this.firePiston(n === 0 ? PISTON_IDS.length : n - 1);
    } else if (this.showShowcase && /^(?:Digit|Numpad)[0-9]$/.test(e.code)) {
      this.showcase!.key(Number(e.code.slice(-1)), this.view.hoverX, this.view.hoverY);
    } else if (e.code === "KeyO") {
      this.toggleOrbit();
    } else if (e.code === "KeyM") {
      this.toggleSlomo();
    } else if (e.code === "KeyU") {
      this.toggleAudio();
    } else if (e.code === "KeyY") {
      this.toggleDeformMode();
    } else if (e.code === "KeyJ") {
      this.toggleCapture();
    } else if (e.code === "KeyF") {
      this.cycleFxTier();
    } else if (e.code === "Backslash") {
      this.toggleStats();
    } else if (e.code === "KeyH") {
      this.setNight(!this.stage.night);
    }
  };

  /**
   * Keys during a race (no menu up). True when consumed. Race keys always work; the sandbox's hotkeys
   * only in the full view (H), so the focus view can't be knocked out of the race by a stray key.
   */
  private raceKey(code: string): boolean {
    if (code === SEAT_KEYS.stepOut) {
      if (!this.view.leaveFree()) this.raceCommand({ type: "pause" });
      else this.emitHud();
      return true;
    }
    if (code === SEAT_KEYS.reset) {
      // Acts on the release of a tap or the end of a hold (`stepReset`); the edge covers a press shorter than a frame.
      this.resetKeyed = true;
      return true;
    }
    if (code === SEAT_KEYS.previousCar || code === SEAT_KEYS.nextCar) {
      if (!this.cycleAutoSubject(code === SEAT_KEYS.nextCar ? 1 : -1)) this.race.cycle(code === SEAT_KEYS.nextCar ? 1 : -1);
      this.emitHud();
      return true;
    }
    if (code === SEAT_KEYS.camera) {
      this.cycleCamera();
      return true;
    }
    if ((code === SEAT_KEYS.dayBack || code === SEAT_KEYS.dayForward) && this.skipDay(code === SEAT_KEYS.dayForward ? 1 : -1)) return true;
    if (code === SEAT_KEYS.raceView) {
      this.raceCommand({ type: "fullUi", on: !this.race.fullUi });
      return true;
    }
    if (code === "Backslash") {
      this.toggleStats();
      return true;
    }
    return !this.race.fullUi;
  }

  /** The watch key, and what Q, E and the camera key are while the camera is off watching: true when `code` was one. */
  private watchKey(code: string): boolean {
    if (code === SEAT_KEYS.watch || (code === SEAT_KEYS.camera && this.autoCamOn && this.onFoot.active)) return this.toggleWatch();
    if (!this.autoCamOn || (code !== SEAT_KEYS.previousCar && code !== SEAT_KEYS.nextCar)) return false;
    this.cycleAutoSubject(code === SEAT_KEYS.nextCar ? 1 : -1);
    this.emitHud();
    return true;
  }

  /** The next song on the radio of the car he sits in, or that radio off or on; false in a car without one. */
  private tuneRadio(isNext: boolean): boolean {
    const radio = this.carRadio;
    if (radio === null || radio.state() === null) return false;
    if (isNext) radio.next();
    else radio.toggle();
    this.emitHud();
    return true;
  }

  /** The tether's cut key, its let-go key while a first end is held, and its reel while a cable of his is out (read held, in `pollInput`): true when `e` was it, kept from every other job of that key. */
  private tetherKey(e: KeyboardEvent): boolean {
    if (e.code === TETHER_KEYS.letGo) return this.tether.letGo();
    if (e.code === TETHER_KEYS.retract) return this.tether.cablesOut() > 0;
    if (e.code !== TETHER_KEYS.cut) return false;
    this.tether.cut();
    e.preventDefault();
    return true;
  }

  protected onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  /** Keys released while the tab is unfocused never send keyup; drop them all. */
  protected onBlur = (): void => {
    this.keys.clear();
    this.footResetHeld = -1;
    this.senseHeld = -1;
  };

  /** The reset control at the wheel (R, D-pad ↓, the thumb pad's button) from press to release: a tap resets as it did, a hold puts the car back with its damage kept. */
  private readonly resetHold = new ResetHold();
  /** Seconds a reset press made on foot has been held; negative with none, so one left over from the wheel, a pause or a lost focus never counts. */
  private footResetHeld = -1;
  /** R went down since the last poll (a press shorter than a frame still counts). */
  private resetKeyed = false;

  /** Once per frame: keys + pad → seat intent and the rear-view hold; pad button presses → seat / scene actions. */
  protected pollInput(wallDt: number): void {
    const pad = this.pad.poll();
    if (this.showLastTen) this.holdForLastTen(pad, wallDt);
    // A menu or a scene switch ends mouse look cleanly (the pointer comes back).
    if (this.mouseLook.on && (this.race.menuOpen || this.sceneFade.pending !== null || this.sceneId !== this.lookScene)) this.mouseLook.exit();
    // Held, not toggled: C, R3 or the touch button looks back until released.
    this.view.rear = !this.race.menuOpen && (this.keys.has(SEAT_KEYS.lookBack) || (pad.held & (1 << PAD_BUTTON.r3)) !== 0);
    this.tether.holdReel((this.keys.has(TETHER_KEYS.retract) && !this.autoCamOn) || ((pad.held & (1 << PAD_BUTTON.right)) !== 0 && !this.cityMap.isOpen));
    // Polled every frame so button edges stay fresh; a race menu reads the pad itself through the HUD.
    if (this.race.menuOpen) {
      this.mapTookMouse = false;
      this.showMap(false);
      this.senseHeld = -1;
      this.sensing(false);
      this.stepReset(false, false, wallDt);
      return;
    }
    this.mapPad(pad, wallDt);
    this.stepSenses(wallDt);
    this.seat.detached = this.view.flying || this.onFoot.active;
    this.seat.boostLocked = this.minigameMode === MINIGAME_MODE.longJump;
    if (this.seat.sample(this.keys, pad)) this.emitHud();
    this.minigames.sampleBoost(this.seat.intent.boost, (pad.pressed & BOOST_PAD_MASK) !== 0, this.elapsedWall + wallDt);
    this.stepReset(this.race.active && (!this.onFoot.active || this.onFoot.resetsToCar), (pad.held & (1 << PAD_BUTTON.down)) !== 0, wallDt, (pad.pressed & (1 << PAD_BUTTON.down)) !== 0);
    // The cable's buttons are the radio's while no cable is out.
    if (this.tether.cablesOut() > 0) {
      if ((pad.pressed & (1 << PAD_BUTTON.left)) !== 0) this.tether.cut();
    } else {
      if ((pad.pressed & (1 << PAD_BUTTON.left)) !== 0 && !this.tuneRadio(false)) this.tether.cut();
      if ((pad.pressed & (1 << PAD_BUTTON.right)) !== 0) this.tuneRadio(true);
    }
    if ((pad.pressed & ~pad.touched & WATCH_BUTTON) !== 0) this.toggleWatch();
    const letsGo = this.onFoot.lettingGo(pad.pressed, pad.touched) && this.tether.letGo();
    const given = letsGo ? pad.pressed & ~LET_GO_BUTTONS : pad.pressed;
    const hit = this.onFoot.active && this.autoCamOn ? this.watchPad(given) : given;
    if (hit === 0) return;
    if (this.onFoot.padPress(hit, pad.touched)) {
      this.emitHud();
      return;
    }
    if (this.race.active) {
      this.racePad(hit);
      return;
    }
    const driving = this.seat.mode === "drive";
    if ((hit & (1 << PAD_BUTTON.start)) !== 0) this.togglePlay();
    if ((hit & (1 << PAD_BUTTON.back)) !== 0 && !this.view.leaveFree()) this.seat.esc();
    if ((hit & (1 << PAD_BUTTON.lb)) !== 0 && !this.cycleAutoSubject(-1)) this.seat.cycle(-1, this.carCount);
    if ((hit & (1 << PAD_BUTTON.rb)) !== 0 && !this.cycleAutoSubject(1)) this.seat.cycle(1, this.carCount);
    if ((hit & (1 << PAD_BUTTON.east)) !== 0) this.cycleCamera();
    if (driving && (hit & (1 << PAD_BUTTON.down)) !== 0) this.recoverDriven();
    this.emitHud();
  }

  private readonly lastTenHold = new PadHold(PAD_BUTTON.back, LAST_TEN_HOLD_S);

  /** While the capture tool is on, Back held captures. */
  private holdForLastTen(pad: PadState, wallDt: number): void {
    if (this.lastTenHold.step(pad, wallDt)) this.captureLastTen();
  }

  /** In the open world D-pad up held brings up the map; a tap of it watches others. */
  private readonly mapHold = new PadHold(PAD_BUTTON.up, MAP_HOLD_S);
  /** The mouse was the game's when the map came up: it goes back to it. */
  private mapTookMouse = false;

  /** Seconds the senses' key has been held (-1: it is up). */
  private senseHeld = -1;

  /** The senses' key once a frame: held long enough the senses are up until it is let go; let go sooner it is a tap. */
  private stepSenses(wallDt: number): void {
    const isDown = this.showOpenWorld && !this.cityMap.isOpen && this.keys.has(SEAT_KEYS.senses);
    if (isDown) this.senseHeld = Math.max(0, this.senseHeld) + wallDt;
    else {
      if (this.senseHeld >= 0 && this.senseHeld < SENSE_HOLD_S && this.playing) this.onFoot.arms.swap();
      this.senseHeld = -1;
    }
    this.sensing(this.senseHeld >= SENSE_HOLD_S);
  }

  private sensing(on: boolean): void {
    if (this.cityMap.isSensing === on) return;
    this.cityMap.isSensing = on;
    this.emitHud();
  }

  /** The open world's full map up or away; nothing without a city. Call inside the user gesture: a mouse the game had is let go for the map. */
  showMap(up: boolean): void {
    if (up === this.cityMap.isOpen || !this.cityMap.show(up)) return;
    if (up) {
      this.mapTookMouse = this.mouseLook.on;
      this.mouseLook.exit();
    } else if (this.mapTookMouse) this.toggleMouseLook();
    this.emitHud();
  }

  /** The map's key, and Esc while it is up: true when `code` was one. */
  private mapKey(code: string): boolean {
    const { isOpen } = this.cityMap;
    if (!this.showOpenWorld || (code !== SEAT_KEYS.map && !(isOpen && code === SEAT_KEYS.stepOut))) return false;
    this.showMap(!isOpen);
    return true;
  }

  /** The map on the pad: up while D-pad up is held long enough; in it D-pad left and right pick a place and B or D-pad up leaves, and nothing else hears of those. */
  private mapPad(pad: PadState, wallDt: number): void {
    if (!this.showOpenWorld) return;
    if (!this.cityMap.isOpen) {
      if (this.mapHold.step(pad, wallDt)) this.showMap(true);
      return;
    }
    const pressed = pad.pressed & ~pad.touched & MAP_BUTTONS;
    pad.pressed &= ~pressed;
    if ((pressed & (1 << PAD_BUTTON.left)) !== 0) this.cityMap.step(-1);
    if ((pressed & (1 << PAD_BUTTON.right)) !== 0) this.cityMap.step(1);
    if ((pressed & MAP_LEAVE_BUTTONS) !== 0) this.showMap(false);
    else if (pressed !== 0) this.emitHud();
  }

  /** On foot, the camera off watching: the buttons `hit` that are the watching's act on it, the rest are returned. */
  private watchPad(hit: number): number {
    if ((hit & (1 << PAD_BUTTON.lb)) !== 0) this.cycleAutoSubject(-1);
    if ((hit & (1 << PAD_BUTTON.rb)) !== 0) this.cycleAutoSubject(1);
    if ((hit & WATCH_BACK_BUTTONS) !== 0) this.toggleWatch();
    return hit & ~(WATCH_BACK_BUTTONS | (1 << PAD_BUTTON.lb) | (1 << PAD_BUTTON.rb));
  }

  /**
   * A race's reset control, once per frame: R, the pad's D-pad ↓ and the thumb pad's button are one control. A tap resets as it
   * did (repaired, after its pause) on the release; a hold (`RESET_HOLD`) puts the car back at once, damage kept, whatever the
   * race's reset rule (no-reset races too). The prompt's tap (`edge` with no hold) is a tap. On foot only the HUD's Reset is one (`footResetDue`).
   */
  private stepReset(race: boolean, padDown: boolean, wallDt: number, edge = false): void {
    const keyed = this.resetKeyed;
    this.resetKeyed = false;
    const down = this.keys.has(SEAT_KEYS.reset) || padDown;
    // Of the HUD's Reset there is an edge and nothing held.
    const isClick = edge && !padDown;
    const footDue = this.footResetDue(race && this.onFoot.active && this.playing, keyed || edge, down, wallDt);
    this.onFoot.resetHold = this.footResetHeld < FOOT_RESET_SHOWN ? 0 : gaugeLevel(this.footResetHeld / FOOT_RESET_HOLD);
    if (this.onFoot.active) {
      this.resetHold.cancel(down);
      if (footDue || (race && isClick)) this.requestRespawn();
    } else if (!race) {
      this.resetHold.cancel();
    } else {
      const act = this.resetHold.step(down || keyed, wallDt);
      if (act === "tap") this.requestRespawn();
      else if (act === "hold") this.requestHoldReset();
      else if (isClick) this.requestRespawn();
    }
    this.race.holdFill = this.resetHold.fill;
  }

  /** Whether the reset control, `pressed` on foot, has now been held for `FOOT_RESET_HOLD` in one go; true once a press. A slip would lose him his place. */
  private footResetDue(offered: boolean, pressed: boolean, down: boolean, wallDt: number): boolean {
    if (!offered || !down) this.footResetHeld = -1;
    else if (pressed) this.footResetHeld = 0;
    else if (this.footResetHeld >= 0) this.footResetHeld += wallDt;
    if (this.footResetHeld < FOOT_RESET_HOLD) return false;
    this.footResetHeld = -1;
    return true;
  }

  /** Pad buttons during a race (no menu up): Start / Back pause, LB/RB spectate, B view, D-pad ↓ respawn. */
  private racePad(hit: number): void {
    const press = (b: number) => (hit & (1 << b)) !== 0;
    // Through raceCommand: a client may not pause (the host runs the race), so it can't get stuck in a pause it can't leave.
    const backed = press(PAD_BUTTON.back) && this.view.leaveFree();
    if (press(PAD_BUTTON.start) || (press(PAD_BUTTON.back) && !backed)) this.raceCommand({ type: "pause" });
    if (press(PAD_BUTTON.lb) && !this.cycleAutoSubject(-1)) this.race.cycle(-1);
    if (press(PAD_BUTTON.rb) && !this.cycleAutoSubject(1)) this.race.cycle(1);
    if (press(PAD_BUTTON.east)) this.cycleCamera();
    this.emitHud();
  }

  /**
   * View (V / B, the HUD camera button): the on-foot views while the player is out of his car, the driven car's chase view, or the followed car's spectator cam (the rigs' too: the orbit is
   * their default), the free view last among them. The whole field has no car to cycle round: View flies free from it and back. The
   * garage has one view, its own orbit round what is being painted.
   */
  cycleCamera(): void {
    if (this.showGarage) return;
    if (this.onFoot.active) this.onFoot.cycleView();
    else if (this.cycleAutoCamera()) this.emitHud();
    else if (this.seat.mode === "drive") this.seat.cycleView();
    else if (this.seat.mode === "follow") this.view.cycleSpec(this.followsInChaseView);
    else if (!this.view.leaveFree()) this.view.enterFree();
    this.emitHud();
  }

  /** R / D-pad down while driving: the driven car back on its wheels (`recoverCar`). */
  protected recoverDriven(): void {
    const car = this.seat.carIndex < this.carCount ? this.cars[this.seat.carIndex] : undefined;
    if (car) this.recoverCar(car);
  }

  /**
   * Press R for `car`, the player's or a derby AI's: back on its wheels where it stands, at rest and
   * repaired. In a derby only a flipped car that still runs may, and its damage stays: no free heal.
   */
  protected recoverCar(car: DeformableCar): void {
    car.refreshBasis();
    if (!this.mayRecover(car)) return;
    const setUpright = (): void => {
      recoverInPlace(car, (c) => this.mayRecover(c), this.derbyMode);
      this.dressCar(car);
    };
    if (this.derbyMode) this.righted.carry(car, setUpright);
    else setUpright();
  }

  /** The scratch a flipped derby car's damage is carried in while it is set upright. */
  private readonly righted = new CarDamage();

  /**
   * The car a press at (`clientX`, `clientY`) lands on, -1 for none: the nearest hull the ray from the eye crosses, else (a small far car
   * the pointer just missed) the car whose centre shows within `PICK_NEAR` of the canvas width of it. Read at the press, against the
   * world the player was looking at: a car moves on while the button is down.
   */
  protected carAt(clientX: number, clientY: number): number {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return -1;
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const cars = this.live();
    const hits = this.raycaster.intersectObjects(
      cars.map((c) => c.group),
      true,
    );
    for (const hit of hits) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj) {
        const idx = obj.userData.carIndex;
        if (typeof idx === "number" && idx >= 0 && idx < this.carCount) return idx;
        obj = obj.parent;
      }
    }
    let best = -1;
    let bestSq = (PICK_NEAR * rect.width) ** 2;
    for (const car of cars) {
      const idx = car.group.userData.carIndex;
      if (typeof idx !== "number" || idx < 0 || idx >= this.carCount) continue;
      this.pickAt.copy(car.group.position).project(this.camera);
      if (this.pickAt.z > 1) continue;
      const dx = (this.pickAt.x - this.ndc.x) * 0.5 * rect.width;
      const dy = (this.pickAt.y - this.ndc.y) * 0.5 * rect.height;
      const sq = dx * dx + dy * dy;
      if (sq < bestSq) {
        bestSq = sq;
        best = idx;
      }
    }
    return best;
  }

  /** Follow car `index` (HUD board click). Leaves drive mode; a fresh pedal press takes the wheel again. */
  watchCar(index: number): void {
    if (index < 0 || index >= this.carCount) return;
    if (this.race.active) this.race.watch(index);
    else this.seat.focus(index);
    this.emitHud();
  }
}
