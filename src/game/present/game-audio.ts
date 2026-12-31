import * as THREE from "three";
import { hypot3 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { AmbientBed } from "./ambient-bed.ts";
import { approach, audibleImpulse, BASS_BRANCH, bassCurve, BUS_FULL, busGain, BUTTERWORTH_4TH_Q_DB, ceilingCurve, CrashDuck, DEFAULT_VOLUMES, DUCK, duckGain, engineBusGain, engineDuck, GLUE_TRIM, HIGHPASS, HitMix, LOWPASS, MASTER_EQ, MASTER_GLUE, MASTER_LIMITER, musicGain, REVERB, reverbImpulse, SEND, SHOT, slowmoCutoff, VOICES, VoiceBudget, type Volumes } from "./audio-mix.ts";
import type { SkidMarks } from "./engine-marks.ts";
import { type EffectEvent, type HitEvent, HitSound, type ScrapeEvent } from "./hit-sound.ts";
import { bandpass, lowpass, MotorSound } from "./motor-sound.ts";
import { MusicPlayer } from "./music.ts";
import { DEFAULT_STATION, musicBase, type StationId } from "./music-manifest.ts";
import { VOICES_PARAM } from "./constants.ts";
import { StepSound } from "./step-sound.ts";
import { BarkSound } from "./bark-sound.ts";
import { SteadyAudioListener } from "./steady-audio.ts";
import { HornSound } from "./horn-sound.ts";
import { MOUTHS_HEARD, RADIOS_HEARD, type SpokenHeard, SpokenSound } from "./spoken-sound.ts";
import { type JingleCar, TruckJingle } from "./truck-jingle.ts";
import { TyreSound } from "./tyre-sound.ts";
import { UiSound } from "./ui-sound.ts";
import { WorldMusic, type WorldSong } from "./world-music.ts";

/** "playback" over "interactive": a larger output buffer, so a busy frame never starves the device. Network and Bluetooth outputs (Sonos) crackled
 *  under the game's load with the smallest buffer; the engine and crash sounds lose nothing a player hears. */
const LATENCY_HINT = "playback";
/** Time constant of the master gain ramp when audio is toggled. */
const MASTER_TAU_S = 0.05;
/** Time constant (s) of the engine bus's pause fade and of the slow-mo lowpass following the time rate. */
const BUS_TAU_S = 0.08;
/** The music's duck follows the engine fast enough to feel the throttle. */
const DUCK_TAU_S = 0.1;
/** The ambient bed under a pause: the world goes quiet, it does not stop. */
const PAUSED_AMBIENT = 0.35;
/** What the music gives up under a voice beside the ear. */
const TALK_DUCK = 0.7;
/** The duck's gains are re-sent only after the level moved this far: a duck is a few events a second, not one a frame. */
const DUCK_STEP = 0.01;
/** The camera's speed through the air follows its measured speed with this time constant (s): a frame's jitter is not a gust. */
const CAMERA_SPEED_TAU_S = 0.15;
/** A camera that moved faster than this (m/s), or farther than `CAMERA_JUMP_M` in one frame, was cut or reset, not driven: it is no wind. */
const CAMERA_JUMP_MS = 250;
/** The fastest car covers about this far (m) in a 30 fps frame; a farther step in one frame is a cut at any frame rate. */
const CAMERA_JUMP_M = 3;
/** A UI sound books its voice this long (s). */
const UI_LIFE_S = 0.5;
const MAX_VOICES = 8;
/** Engine voices without the override: each is up to 38 waveguides of simple per-sample maths. The phone figure is calibrated (docs/TOOLCHAIN.md). */
const DESKTOP_VOICES = 6;
const PHONE_VOICES = 3;

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

/** Where the player is, for the ambient bed, and the music of the world there: the engine fills one of these each frame. */
export type AmbientScene = { place: Parameters<AmbientBed["set"]>[0]; hour: number; indoors: boolean; party?: number; rain?: number; sheltered?: boolean; song?: WorldSong | null; iceCream?: JingleCar | null; air?: SpokenHeard | null; mouths?: readonly SpokenHeard[] | null };
/** A UI sound's name. */
export type UiName = Parameters<UiSound["play"]>[0];

/** The engine voice count: the `?voices=` override, else by device (the same desktop flag as the lamp pool). */
function voiceSlots(desktop: boolean): number {
  const asked = Number.parseInt(new URLSearchParams(window.location.search).get(VOICES_PARAM) ?? "", 10);
  if (Number.isNaN(asked)) return desktop ? DESKTOP_VOICES : PHONE_VOICES;
  return Math.min(MAX_VOICES, Math.max(0, asked));
}

/** A noise burst's samples: seeded, so every context gets the same one. */
function fillNoise(data: Float32Array): void {
  let s = 0x9e3779b9;
  for (let i = 0; i < data.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i] = (s / 2147483648 - 1) * (1 - i / data.length);
  }
}

/** The gunshots' decaying noise burst. */
function shotNoise(context: AudioContext): AudioBuffer {
  const noise = context.createBuffer(1, Math.round(context.sampleRate * SHOT.noiseS), context.sampleRate);
  fillNoise(noise.getChannelData(0));
  return noise;
}

/** A bus as the mix sets it: its gain follows a target. */
type GainBus = { gain: Pick<AudioParam, "setTargetAtTime"> };

/**
 * The one audio façade: a single AudioContext, the three listener on the camera, and the buses
 *
 *   engines -> engineBus -> slowmoFilter -> master        tyres -> tyreBus -> slowmoFilter        music -> musicBus -> master        WorldMusic -> worldBus -> master
 *   HitSound -> hitBus (glass pairs: glassBus) -> master          AmbientBed, StepSound, BarkSound, TruckJingle, HornSound -> ambientBus -> master          UiSound -> uiBus -> master
 *   hitBus, glassBus, ambientBus, uiBus -> their sends -> one convolver (the shared reverb) -> wet -> master
 *   master -> EQ (`MASTER_EQ`) -> glue -> trim -> limiter -> ceiling (-1 dBFS) -> outlet (`mute`) -> destination
 *   the EQ's rumble cut -> bass branch (lowpass, drive, soft curve, highpass, wet) -> glue
 *
 * The game's music and the world's (`WorldMusic`) share one slider and are never heard at once: the one fades out before the other comes in.
 * A crash ducks the music and the ambient bed (`CrashDuck`); each of the hit and UI buses admits a bounded number of voices (`VoiceBudget`).
 * Nothing is built until `unlock()` runs inside a user gesture. Audio is presentation: it reads the game, never writes it.
 */
export class GameAudio {
  readonly desktop: boolean;
  private readonly camera: THREE.PerspectiveCamera;
  private context: AudioContext | null = null;
  private listener: THREE.AudioListener | null = null;
  private master: GainNode | null = null;
  /** The last node before the speakers: 1, or 0 while `mute` holds it. */
  private outlet: GainNode | null = null;
  private muted = false;
  private engineBus: GainBus | null = null;
  private tyreBus: GainBus | null = null;
  private glassBus: GainBus | null = null;
  private slowmoFilter: { frequency: Pick<AudioParam, "setTargetAtTime"> } | null = null;
  private hitBus: GainNode | null = null;
  private ambientBus: GainBus | null = null;
  /** The camera's last place and its speed through the air (m/s, smoothed): the wind's, whatever camera it is (chase, free, replay, cabin). */
  private cameraX = 0;
  private cameraY = 0;
  private cameraZ = 0;
  private cameraSpeed = 0;
  private cameraSeen = false;
  private uiBus: GainNode | null = null;
  private musicBus: GainBus | null = null;
  private hits: Pick<HitSound, "hit" | "scrape" | "effect" | "frame" | "dispose"> | null = null;
  private ambient: Pick<AmbientBed, "set" | "setRain" | "thunder" | "frame" | "dispose"> | null = null;
  private steps: StepSound | null = null;
  private barks: BarkSound | null = null;
  private jingle: TruckJingle | null = null;
  private horns: HornSound | null = null;
  private air: SpokenSound | null = null;
  private mouths: readonly SpokenSound[] = [];
  /** How much of the ear a voice takes, as the music's level was last set for. */
  private sentTalk = 0;
  private ui: Pick<UiSound, "play" | "dispose"> | null = null;
  private motor: Pick<MotorSound, "update" | "playerLevel" | "releaseVoices" | "dispose"> | null = null;
  private tyres: TyreSound | null = null;
  /** The wheel state the skid marks read each frame (`SkidMarks.wheels`): what the tyre voices follow. */
  private readonly wheels: SkidMarks["wheels"];
  private music: MusicPlayer | null = null;
  private worldBus: GainBus | null = null;
  private world: WorldMusic | null = null;
  /** The game's music's share of its level beside the world's, as its bus last got it. */
  private gameShare = 1;
  /** `shotNoise`, filled with the graph so the first shot does not. */
  private noise: AudioBuffer | null = null;
  private on = false;
  private station: StationId = DEFAULT_STATION;
  /** Whether the game is running (not paused or held): a pause fades the engines out, the music plays on. */
  private live = true;
  /** Slider levels; the engine pushes the real ones with `setVolumes` right after construction. */
  private musicLevel = 0;
  private engineLevel = 0;
  private tyreLevel = DEFAULT_VOLUMES.tyres;
  private crashLevel = DEFAULT_VOLUMES.crashes;
  private glassLevel = DEFAULT_VOLUMES.glass;
  private worldLevel = DEFAULT_VOLUMES.world;
  private uiLevel = DEFAULT_VOLUMES.interface;
  /** The music's duck under the player's engine, from the last voice tick. */
  private enginesDuck = 1;
  /** Crashes duck the music and the ambient bed; `sentDuck` is the level their gains were last set for. */
  private readonly duck: CrashDuck;
  private sentDuck = 0;
  private readonly hitMix: HitMix;
  private readonly uiBudget = new VoiceBudget(VOICES.ui);
  private readonly onVisibility = (): void => {
    const context = this.context;
    if (!context) return;
    if (document.visibilityState === "hidden") {
      void context.suspend();
    } else if (this.on) {
      void context.resume();
    }
    this.playMusic();
  };

  constructor(camera: THREE.PerspectiveCamera, desktop: boolean, wheels: SkidMarks["wheels"]) {
    this.camera = camera;
    this.wheels = wheels;
    this.desktop = desktop;
    this.hitMix = new HitMix(desktop ? VOICES.hitsDesktop : VOICES.hitsPhone);
    this.duck = this.hitMix.duck;
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  get unlocked(): boolean {
    return this.context !== null;
  }

  /** Songs started so far (0 before the first) and the current one's "Artist – Title": the engine publishes both to the HUD's now-playing toast. */
  get trackSerial(): number {
    return (this.music?.serial ?? 0) + (this.world?.serial ?? 0);
  }

  get nowPlaying(): string {
    return (this.gameShare === 0 ? this.world : this.music)?.nowPlaying ?? "";
  }

  /** The audio clock (s): it moves only while the browser plays, and is 0 before the first `unlock`. */
  get clock(): number {
    return this.context?.currentTime ?? 0;
  }

  /**
   * Shuts the outlet, so all the sound is made and none is heard (a bench reads its cost): the last node, because a browser skips the compressors and filters after a gain of 0.
   * Shut at once; opened only when the sound has stopped, or for a player who has it on.
   */
  async mute(on: boolean): Promise<void> {
    this.muted = on;
    const { context, outlet } = this;
    if (!context || !outlet) return;
    if (on) {
      outlet.gain.value = 0;
      return;
    }
    if (!this.on) await context.suspend();
    if (!this.muted) outlet.gain.value = 1;
  }

  /** Builds the context and graph on the first call (a user gesture); later calls resume it. */
  unlock(): void {
    if (this.context) {
      void this.context.resume();
      if (this.isMusicWanted) this.world?.arm();
      return;
    }
    const Ctor = window.AudioContext || (window as WebkitWindow).webkitAudioContext;
    if (!Ctor) return;
    const context = new Ctor({ latencyHint: LATENCY_HINT });
    THREE.AudioContext.setContext(context);
    const listener = new SteadyAudioListener();
    this.camera.add(listener);

    const outlet = context.createGain();
    outlet.gain.value = this.muted ? 0 : 1;
    outlet.connect(context.destination);
    const master = masterChain(context, outlet);
    master.gain.value = this.on ? 1 : 0;

    const slowmoFilter = lowpass(context, slowmoCutoff(1));
    slowmoFilter.connect(master);
    const engineBus = context.createGain();
    engineBus.gain.value = this.live ? engineBusGain(this.engineLevel) : 0;
    engineBus.connect(slowmoFilter);
    const tyreBus = context.createGain();
    tyreBus.gain.value = this.live ? busGain(this.tyreLevel, BUS_FULL.tyres) : 0;
    tyreBus.connect(slowmoFilter);
    listener.gain.disconnect();
    listener.gain.connect(engineBus);
    const reverbIn = context.createGain();
    const room = context.createConvolver();
    const [left, right] = reverbImpulse(context.sampleRate, REVERB.seconds, REVERB.seed);
    const impulse = context.createBuffer(2, left.length, context.sampleRate);
    impulse.copyToChannel(left, 0);
    impulse.copyToChannel(right, 1);
    room.normalize = false;
    room.buffer = impulse;
    const roomWet = context.createGain();
    roomWet.gain.value = REVERB.wet;
    reverbIn.connect(room).connect(roomWet).connect(master);
    const sent = (bus: GainNode, send: number): GainNode => {
      bus.connect(master);
      const tap = context.createGain();
      tap.gain.value = send;
      bus.connect(tap).connect(reverbIn);
      return bus;
    };
    const hitBus = sent(context.createGain(), SEND.hits);
    hitBus.gain.value = busGain(this.crashLevel, BUS_FULL.hits);
    const glassBus = sent(context.createGain(), SEND.glass);
    glassBus.gain.value = busGain(this.glassLevel, BUS_FULL.glass);
    const ambientBus = sent(context.createGain(), SEND.ambient);
    ambientBus.gain.value = busGain(this.worldLevel, BUS_FULL.ambient);
    const uiBus = sent(context.createGain(), SEND.ui);
    uiBus.gain.value = busGain(this.uiLevel, BUS_FULL.ui);
    const musicBus = context.createGain();
    musicBus.gain.value = this.musicTarget();
    musicBus.connect(master);
    const worldBus = context.createGain();
    worldBus.gain.value = this.musicTarget();
    worldBus.connect(master);

    this.context = context;
    this.noise = shotNoise(context);
    this.listener = listener;
    this.master = master;
    this.outlet = outlet;
    this.engineBus = engineBus;
    this.tyreBus = tyreBus;
    this.glassBus = glassBus;
    this.slowmoFilter = slowmoFilter;
    this.hitBus = hitBus;
    this.ambientBus = ambientBus;
    this.uiBus = uiBus;
    this.musicBus = musicBus;
    this.worldBus = worldBus;
    const motor = new MotorSound(voiceSlots(this.desktop));
    this.motor = motor;
    this.tyres = new TyreSound(context, tyreBus, this.wheels.slip.length >> 2);
    this.hits = new HitSound(context, hitBus, this.desktop, glassBus);
    this.ambient = new AmbientBed(context, ambientBus);
    this.steps = new StepSound(context, ambientBus, this.camera.matrixWorld.elements, this.desktop);
    this.barks = new BarkSound(context, ambientBus, this.camera.matrixWorld.elements);
    this.jingle = new TruckJingle(context, ambientBus, this.camera.matrixWorld.elements);
    this.horns = new HornSound(context, ambientBus, this.camera.matrixWorld.elements);
    this.air = new SpokenSound(context, ambientBus, RADIOS_HEARD);
    this.mouths = Array.from({ length: MOUTHS_HEARD }, () => new SpokenSound(context, ambientBus, 0));
    this.ui = new UiSound(context, uiBus);
    motor.load(context, listener).catch((reason: Error) => console.warn("motor sound: unavailable", reason));
    this.music = new MusicPlayer(context, musicBus, musicBase(import.meta.env), this.station);
    this.world = new WorldMusic(context, worldBus, musicBase(import.meta.env));
    this.playMusic();
    void context.resume();
  }

  /** Audio on ramps the master up and resumes the context; off ramps it down and suspends. */
  setOn(on: boolean): void {
    this.on = on;
    const context = this.context;
    if (!context || !this.master) return;
    this.master.gain.setTargetAtTime(on ? 1 : 0, context.currentTime, MASTER_TAU_S);
    if (on) void context.resume();
    else void context.suspend();
    this.playMusic();
  }

  private get isMusicWanted(): boolean {
    return this.on && this.musicLevel > 0 && document.visibilityState !== "hidden";
  }

  /** Starts or stops the game's music and the world's, as sound, slider and page have it. Music at 0 is off, not silent: nothing streams, and the playlist holds its place instead of moving on unheard; so it does while the world's plays. */
  private playMusic(): void {
    if (!this.isMusicWanted) {
      this.world?.hush();
      this.gameShare = 1;
      if (this.context) this.sendDuck(this.context.currentTime, DUCK_TAU_S);
      this.music?.pause();
      return;
    }
    this.world?.arm();
    if (this.gameShare === 0) this.music?.pause();
    else this.music?.play();
  }

  /** The world's music under the ear this frame: the game's fades out before it and comes back after it, from the second it stopped at. */
  private crossMusic(dt: number, song: WorldSong | null, live: boolean, now: number): void {
    const { world } = this;
    if (world === null || !this.isMusicWanted) return;
    world.frame(dt, song, this.camera.matrixWorld.elements, live);
    const share = world.gameShare;
    if (share === this.gameShare) return;
    const wasHeard = this.gameShare > 0;
    this.gameShare = share;
    this.sendDuck(now, DUCK_TAU_S);
    if (share === 0) this.music?.pause();
    else if (!wasHeard) this.music?.play();
  }

  /** How the bass of the world's music swells (0 to 1), `dt` s after it was last asked; -1 while none is heard. */
  worldSwell(dt: number): number {
    return this.on && this.world !== null && this.world.share > 0 ? this.world.swell(dt) : -1;
  }

  /** The radio station the music plays (a MusicPlayer is built on the first `unlock()` with the one set by then); a change starts a fresh track on it. */
  setStation(station: StationId): void {
    this.station = station;
    this.music?.setStation(station);
  }

  /** The seven slider levels, each its own bus (music capped by `musicGain`; the others slider x full gain). The engine pushes them at construction and on every change. */
  setVolumes(levels: Volumes): void {
    this.musicLevel = levels.music;
    this.engineLevel = levels.engines;
    this.tyreLevel = levels.tyres;
    this.crashLevel = levels.crashes;
    this.glassLevel = levels.glass;
    this.worldLevel = levels.world;
    this.uiLevel = levels.interface;
    const context = this.context;
    if (!context || !this.musicBus || !this.engineBus) return;
    this.musicBus.gain.setTargetAtTime(this.musicTarget() * this.gameShare, context.currentTime, MASTER_TAU_S);
    this.worldBus?.gain.setTargetAtTime(this.musicTarget(), context.currentTime, MASTER_TAU_S);
    this.engineBus.gain.setTargetAtTime(this.live ? engineBusGain(levels.engines) : 0, context.currentTime, MASTER_TAU_S);
    this.tyreBus?.gain.setTargetAtTime(this.live ? busGain(levels.tyres, BUS_FULL.tyres) : 0, context.currentTime, MASTER_TAU_S);
    this.ambientBus?.gain.setTargetAtTime(this.ambientTarget(), context.currentTime, MASTER_TAU_S);
    this.hitBus?.gain.setTargetAtTime(busGain(levels.crashes, BUS_FULL.hits), context.currentTime, MASTER_TAU_S);
    this.glassBus?.gain.setTargetAtTime(busGain(levels.glass, BUS_FULL.glass), context.currentTime, MASTER_TAU_S);
    this.uiBus?.gain.setTargetAtTime(busGain(levels.interface, BUS_FULL.ui), context.currentTime, MASTER_TAU_S);
    this.playMusic();
  }

  /** The music's level, the game's and the world's: the slider under the player's engine and the crash duck. */
  private musicTarget(): number {
    return musicGain(this.musicLevel, this.enginesDuck, duckGain(this.duck.level, DUCK.musicDb)) * (1 - TALK_DUCK * this.sentTalk);
  }

  /** The ambient bus gain: the World slider under the crash duck, dimmed while paused. */
  private ambientTarget(): number {
    return busGain(this.worldLevel, BUS_FULL.ambient) * duckGain(this.duck.level, DUCK.ambientDb) * (this.live ? 1 : PAUSED_AMBIENT);
  }

  /** Sets the duck-driven buses (music, ambient) for the duck's level now; `tauS` is how fast they follow. */
  private sendDuck(now: number, tauS: number): void {
    this.sentDuck = this.duck.level;
    this.musicBus?.gain.setTargetAtTime(this.musicTarget() * this.gameShare, now, tauS);
    this.worldBus?.gain.setTargetAtTime(this.musicTarget(), now, tauS);
    this.ambientBus?.gain.setTargetAtTime(this.ambientTarget(), now, tauS);
  }

  /**
   * The per-frame seam (the engine calls it with audio on): moves the engine voices, the hit voices and the ambient bed, and on each voice tick sets the engine and tyre
   * buses (silent while `live` is false), the slow-mo lowpass from `rate`, and the music's duck under the player's engine; the crash duck follows its own level.
   * `rate` (the presented-time rate) also slows and pitches the hits, scrapes, tyres and ambient bed, to a floor; the music and the interface stay at normal speed.
   * `cars` are the ones drawn (the reel's, while it plays); `priority` is the car that always has a voice, and the one whose tyres squeal and land; `wheelsRead`: `cars` are the cars the skid marks' wheel pass read this frame (`SkidMarks.describes`; their wheel state is car x 4 + wheel), so every car's tyres sound, a reel's as a live race's; false when it holds no current state (a reel standing still), whose tyres are then silent but for landings.
   * `simRate` is the sim's own rate (0 on a frame it did not step), which times the landings.
   * The wind follows the camera's own speed through the air, whichever camera it is; `firstPerson` (inside the car) hears it more quietly and duller.
   */
  frame(dt: number, cars: readonly DeformableCar[], priority: DeformableCar | null, rate: number, live: boolean, scene: AmbientScene, firstPerson = false, wheelsRead = false, simRate = rate): void {
    const context = this.context;
    const motor = this.motor;
    if (!context || !motor || !this.engineBus || !this.slowmoFilter || !this.musicBus) return;
    const pauseChanged = live !== this.live;
    this.live = live;
    this.duck.step(dt);
    this.tyres?.frame(dt, cars, priority, firstPerson, this.camera, this.wheels, wheelsRead, rate, simRate);
    const at = this.camera.matrixWorld.elements;
    this.stepCameraSpeed(dt, at[12]!, at[13]!, at[14]!);
    this.hits?.frame(dt, at[12]!, at[13]!, at[14]!, rate);
    if (this.steps) this.steps.rate = rate;
    if (this.barks) this.barks.rate = rate;
    if (this.horns) this.horns.rate = rate;
    const now = context.currentTime;
    this.crossMusic(dt, scene.song ?? null, live, now);
    // The thud stands for a party's music, and for the club's where the real song is not heard.
    this.ambient?.set(scene.place, scene.hour, this.cameraSpeed, scene.indoors, firstPerson, (scene.party ?? 0) * (1 - (this.world?.share ?? 0)));
    this.ambient?.setRain(scene.rain ?? 0, firstPerson || scene.sheltered === true);
    this.ambient?.frame(dt, rate);
    this.jingle?.frame(dt, scene.iceCream ?? null, rate);
    this.hearAir(live ? (scene.air ?? null) : null, rate, now);
    for (let at = 0; at < this.mouths.length; at++) this.mouths[at]!.frame(live ? (scene.mouths?.[at] ?? null) : null, rate);
    if (motor.update(dt, cars, this.camera, priority, rate, this.engineLevel === 0, firstPerson)) {
      this.engineBus.gain.setTargetAtTime(live ? engineBusGain(this.engineLevel) : 0, now, BUS_TAU_S);
      this.tyreBus?.gain.setTargetAtTime(live ? busGain(this.tyreLevel, BUS_FULL.tyres) : 0, now, BUS_TAU_S);
      this.slowmoFilter.frequency.setTargetAtTime(slowmoCutoff(rate), now, BUS_TAU_S);
      this.enginesDuck = engineDuck(motor.playerLevel);
      this.sendDuck(now, DUCK_TAU_S);
    } else if (pauseChanged || Math.abs(this.duck.level - this.sentDuck) > DUCK_STEP || (this.duck.level === 0 && this.sentDuck !== 0)) this.sendDuck(now, DUCK_TAU_S);
  }

  /** The pirate radio, and the music's way of giving it room. */
  private hearAir(heard: SpokenHeard | null, rate: number, now: number): void {
    if (this.air === null) return;
    this.air.frame(heard, rate);
    // With the World slider down there is less of a voice, or none, to make room for.
    const talk = this.air.presence * Math.min(1, this.worldLevel / DEFAULT_VOLUMES.world);
    if (Math.abs(talk - this.sentTalk) <= DUCK_STEP && (talk > 0 || this.sentTalk === 0)) return;
    this.sentTalk = talk;
    this.sendDuck(now, DUCK_TAU_S);
  }

  /** The camera's speed through the air from its movement since the last frame, followed over `CAMERA_SPEED_TAU_S`; a jump past `CAMERA_JUMP_MS` (a cut, a reset) is not a speed. Allocates nothing. */
  private stepCameraSpeed(dt: number, x: number, y: number, z: number): void {
    const moved = this.cameraSeen ? hypot3(x - this.cameraX, y - this.cameraY, z - this.cameraZ) : 0;
    const speed = dt > 0 ? moved / dt : 0;
    this.cameraX = x;
    this.cameraY = y;
    this.cameraZ = z;
    this.cameraSeen = true;
    if (speed > CAMERA_JUMP_MS || moved > CAMERA_JUMP_M) return;
    this.cameraSpeed = approach(this.cameraSpeed, speed, dt, CAMERA_SPEED_TAU_S);
  }

  /** A scene reset: every engine voice fades out and frees its slot. */
  releaseVoices(): void {
    this.motor?.releaseVoices();
  }

  /** A hit: one heard from past `HEARD_MAX_M` is dropped; the rest take a hit voice if the budget has one and duck the music and ambience, both by the impulse as heard from here (`audibleImpulse`). */
  hit(e: HitEvent): void {
    const context = this.context;
    if (!context || !this.hits) return;
    const at = this.camera.matrixWorld.elements;
    const heard = audibleImpulse(e.impulse, e.x - at[12]!, e.y - at[13]!, e.z - at[14]!);
    const now = context.currentTime;
    if (heard <= 0 || !this.hitMix.admit(now, heard)) return;
    this.sendDuck(now, DUCK.attackTauS);
    this.hits.hit(e, at[12]!, at[13]!, at[14]!);
  }

  /** A contact `id` is sliding this frame at `speed` m/s under `force`; call it every frame it slides, a contact that stops being called fades out. */
  scrape(e: ScrapeEvent): void {
    this.hits?.scrape(e);
  }

  /** One of the game's effect sounds (`EFFECT`, `HitSound.effect`), on the Crashes bus: no duck, and a voice only where one is free or this outranks it. */
  effect(e: EffectEvent): void {
    this.hits?.effect(e);
  }

  /** A menu, HUD or event cue; the UI bus admits `VOICES.ui` at once. */
  playUi(name: UiName): void {
    const context = this.context;
    if (!context || !this.ui || !this.uiBudget.take(context.currentTime, 1, UI_LIFE_S)) return;
    this.ui.play(name);
  }

  /** Lightning struck `distance` m off: its thunder comes when its sound does (`AmbientBed.thunder`). */
  thunder(distance: number): void {
    this.ambient?.thunder(distance);
  }

  /** A gunshot: one short noise burst through a band-pass. */
  shot(kind: keyof typeof SHOT.hz): void {
    const context = this.context;
    if (!context || !this.noise || !this.hitBus) return;
    const t = context.currentTime;
    const noise = context.createBufferSource();
    noise.buffer = this.noise;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(SHOT.gain, t + SHOT.attackS);
    gain.gain.exponentialRampToValueAtTime(0.001, t + SHOT.s);
    noise.connect(bandpass(context, SHOT.hz[kind], SHOT.q)).connect(gain).connect(this.hitBus);
    noise.start(t);
    noise.stop(t + SHOT.s);
  }

  /** A foot touched down on step bank `bank` (an index of `STEP_BANKS`) at root speed `speed` m/s, at (x, y, z): a footstep on the World bus. */
  footstep(bank: number, speed: number, x: number, y: number, z: number): void {
    this.steps?.step(bank, speed, x, y, z);
  }

  /** A dog `size` times as big as a medium one barks once at (x, y, z), on the World bus. */
  bark(size: number, x: number, y: number, z: number): void {
    this.barks?.bark(size, x, y, z);
  }

  /** Car `car` at (x, y, z) honks its horn, on the World bus. */
  horn(car: number, x: number, y: number, z: number): void {
    this.horns?.honk(car, x, y, z);
  }

  dispose(): void {
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.listener) this.camera.remove(this.listener);
    this.cameraSeen = false;
    this.motor?.dispose();
    this.hits?.dispose();
    this.ambient?.dispose();
    this.steps?.dispose();
    this.barks?.dispose();
    this.jingle?.dispose();
    this.air?.dispose();
    for (const mouth of this.mouths) mouth.dispose();
    this.horns?.dispose();
    this.ui?.dispose();
    this.music?.dispose();
    this.world?.dispose();
    void this.context?.close();
    this.context = null;
    this.listener = null;
    this.master = null;
    this.outlet = null;
    this.engineBus = null;
    this.tyreBus = null;
    this.glassBus = null;
    this.slowmoFilter = null;
    this.hitBus = null;
    this.ambientBus = null;
    this.uiBus = null;
    this.musicBus = null;
    this.worldBus = null;
    this.world = null;
    this.motor = null;
    this.tyres = null;
    this.hits = null;
    this.ambient = null;
    this.ui = null;
    this.steps = null;
    this.barks = null;
    this.jingle = null;
    this.air = null;
    this.mouths = [];
    this.horns = null;
    this.music = null;
    this.on = false;
    this.duck.level = 0;
  }
}

/** A DynamicsCompressor set from one of the `audio-mix` presets. */
function dynamics(context: AudioContext, p: { threshold: number; knee: number; ratio: number; attack: number; release: number }): DynamicsCompressorNode {
  const node = context.createDynamicsCompressor();
  node.threshold.value = p.threshold;
  node.knee.value = p.knee;
  node.ratio.value = p.ratio;
  node.attack.value = p.attack;
  node.release.value = p.release;
  return node;
}

/** The bass branch from `from` (the EQ's rumble cut) into `into` (the glue): the dry path is untouched, the wet harmonics are summed with it. */
function bassBranch(context: AudioContext, from: AudioNode, into: AudioNode): void {
  // A 4th-order Butterworth is two biquads in series.
  const steep = (type: BiquadFilterType, hz: number): BiquadFilterNode[] =>
    BUTTERWORTH_4TH_Q_DB.map((q) => {
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = hz;
      filter.Q.value = q;
      return filter;
    });
  const lowpass = steep(LOWPASS, BASS_BRANCH.lowHz);
  const highpass = steep(HIGHPASS, BASS_BRANCH.highHz);
  const drive = context.createGain();
  drive.gain.value = BASS_BRANCH.drive;
  const shaper = context.createWaveShaper();
  shaper.curve = bassCurve(4097);
  // The input is lowpassed far under Nyquist: oversampling would only add latency the dry path does not have.
  shaper.oversample = "none";
  const wet = context.createGain();
  wet.gain.value = BASS_BRANCH.wet;
  [from, ...lowpass, drive, shaper, ...highpass, wet, into].reduce((a, b) => {
    a.connect(b);
    return b;
  });
}

/** The master chain into `out`: EQ, glue compressor, trim, limiter, ceiling, with the bass branch beside the EQ. Returns its input, a unity gain the buses feed. */
export function masterChain(context: AudioContext, out: AudioNode = context.destination): GainNode {
  const ceiling = context.createWaveShaper();
  ceiling.curve = ceilingCurve(4097);
  ceiling.oversample = "4x";
  ceiling.connect(out);
  const limiter = dynamics(context, MASTER_LIMITER);
  limiter.connect(ceiling);
  const trim = context.createGain();
  trim.gain.value = GLUE_TRIM;
  trim.connect(limiter);
  const glue = dynamics(context, MASTER_GLUE);
  glue.connect(trim);
  let next: AudioNode = glue;
  for (let at = MASTER_EQ.length - 1; at >= 0; at--) {
    const band = MASTER_EQ[at]!;
    const filter = context.createBiquadFilter();
    filter.type = band.type;
    filter.frequency.value = band.frequency;
    filter.gain.value = band.gain;
    filter.Q.value = band.q;
    filter.connect(next);
    next = filter;
  }
  bassBranch(context, next, glue);
  const master = context.createGain();
  master.connect(next);
  return master;
}
