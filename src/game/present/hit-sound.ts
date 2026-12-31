import { hypot3 } from "../kernel/physics-core.js";
import { slowRate } from "./audio-mix.ts";
import { SPEED_OF_SOUND } from "./motor-layers.ts";
import { MAT, MATERIALS } from "../kernel/material-ids.ts";
import { clamp01 } from "../kernel/scalar.ts";
import { HitBank } from "./hit-bank.ts";
import { chainNodes, FRAME_DT, FRAME_FIELDS, FRAME_RATE, FRAME_X, FRAME_Y, FRAME_Z, HEARD_M, routePanner, ScrapeLoops } from "./hit-scrapes.ts";
import { distanceCutoff, distanceGain, hash32, hitGain, hitSize, MAT_INDEX, MIN_IMPULSE, SOUND_MATS, type SoundMat } from "./hit-synth.ts";
import { EFFECT_PEAK } from "./effect-synth.ts";

export type { SoundMat } from "./hit-synth.ts";

/** The slice of the Web Audio API a `HitSound` calls: a real `BaseAudioContext` and its nodes satisfy it, and so does a recording stand-in in node. */
interface SoundParam {
  value: number;
  setValueAtTime(value: number, time: number): unknown;
  setTargetAtTime(value: number, time: number, tau: number): unknown;
}
export interface SoundNode {
  connect(to: SoundNode): SoundNode;
  disconnect(): void;
}
export interface SoundGain extends SoundNode {
  gain: SoundParam;
}
export interface SoundFilter extends SoundNode {
  frequency: SoundParam;
}
export interface SoundPanner extends SoundNode {
  positionX: SoundParam;
  positionY: SoundParam;
  positionZ: SoundParam;
  panningModel: string;
  distanceModel: string;
  rolloffFactor: number;
}
export interface SoundBuffer {
  length: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}
export interface SoundSource extends SoundNode {
  buffer: SoundBuffer | null;
  loop: boolean;
  playbackRate: SoundParam;
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
}
export interface SoundContext {
  currentTime: number;
  createBuffer(channels: number, length: number, sampleRate: number): SoundBuffer;
  createGain(): SoundGain;
  createBiquadFilter(): SoundFilter;
  createPanner(): SoundPanner;
  createBufferSource(): SoundSource;
}

/** One contact: its closing speed (m/s), where it happened, and what met what. */
export interface HitEvent {
  impulse: number;
  x: number;
  y: number;
  z: number;
  a: SoundMat;
  b: SoundMat;
  /** A building stands between it and the listener: quieter and duller (absent: none is known of). */
  behindWall?: boolean;
}

/** One effect sound: its kind (`EFFECT`), strength 0-1, where it sounds, and the draw that picks its variation. */
export interface EffectEvent {
  kind: number;
  strength: number;
  x: number;
  y: number;
  z: number;
  seed: number;
  /** As `HitEvent.behindWall`. */
  behindWall?: boolean;
}

/** One sliding contact: its id, speed (m/s), press 0-1, where it is, and what slides on what. */
export interface ScrapeEvent {
  id: number;
  speed: number;
  force: number;
  x: number;
  y: number;
  z: number;
  a: SoundMat;
  b: SoundMat;
}

/** What each material role of the catalog sounds like. */
const ROLE_MAT: Record<string, SoundMat> = {
  none: "plastic",
  "sheet-metal": "steel",
  metal: "steel",
  "cast-metal": "steel",
  chrome: "steel",
  plastic: "plastic",
  foam: "hay",
  paper: "plastic",
  paint: "concrete",
  soft: "hay",
  fabric: "hay",
  rubber: "rubber",
  leather: "rubber",
  skin: "rubber",
  hair: "rubber",
  glass: "glass",
  ceramic: "glass",
  concrete: "concrete",
  stone: "stone",
  cobble: "stone",
  asphalt: "asphalt",
  dirt: "dirt",
  gravel: "gravel",
  grass: "grass",
  sand: "sand",
  wood: "wood",
  foliage: "foliage",
  water: "water",
  liquid: "water",
};

const SURFACE_MAT: Record<string, SoundMat> = { asphalt: "asphalt", concrete: "concrete", cobble: "stone", dirt: "dirt", gravel: "gravel", grass: "grass", sand: "sand", mud: "mud" };

/** The sound of a catalog material by its `MAT` name; an unknown name sounds like plastic. */
export function propSoundMat(material: string): SoundMat {
  const id = MAT[material as keyof typeof MAT];
  if (id === undefined) return "plastic";
  return material.includes("MUD") ? "mud" : (ROLE_MAT[MATERIALS[id]![2]] ?? "plastic");
}

/** The sound of a ground surface by its id; an unknown surface sounds like dirt. */
export function surfaceSoundMat(surfaceId: string): SoundMat {
  return SURFACE_MAT[surfaceId] ?? "dirt";
}

const ARG_GAIN = 0;
const ARG_RATE = 1;
const ARG_START = 2;
const ARG_DISTANCE = 3;
const ARG_PRIORITY = 4;
const ARG_NOW = 5;
const ARG_HOLD = 6;
const ARG_X = 7;
const ARG_Y = 8;
const ARG_Z = 9;
const ARG_GLASS = 10;
/** The playing voices follow a change of the slow-time rate with this time constant (s), once it has moved this much. */
const RATE_TAU_S = 0.05;
const RATE_STEP = 0.01;
const MAX_VOICES = 24;
/** Below this peak (after distance) a hit is not worth a voice. */
const AUDIBLE = 0.004;
/** What a building in the way leaves of a sound's level, and the distance (m) it is as dull as from there at least. */
const WALL_GAIN = 0.35;
const WALL_DULL_M = 180;
const MAX_DELAY_S = 0.6;
const MAX_JITTER_S = 0.008;
const DETUNE = [0.1, 0.07, 0.05] as const;
const GAIN_SPREAD = 0.3;
const SECOND_LAYER_GAIN = 0.45;
const SECOND_LAYER_PITCH = 0.8;
const SECOND_LAYER_DELAY_S = 0.03;
const SECOND_LAYER_SPREAD_S = 0.09;
const SECOND_LAYER_PRIORITY = 0.4;
/** A voice taken from another fades over about 2 ms (time constant) and the new sound starts 10 ms in, so the cut does not click. */
const STEAL_TAU_S = 0.0007;
const STEAL_HOLD_S = 0.01;
const DEFLAM_SLOTS = 16;
const DEFLAM_S = 0.04;
const DEFLAM_GROWTH = 1.25;
const DEFLAM_CELL_M = 1.5;

/**
 * Impact and scrape sound by material pair, size and place. The bank of mono buffers is rendered in a worker after construction (`HitBank`: the main thread only
 * wraps each finished buffer in an audio buffer; hits whose buffer has not arrived are skipped); a hit picks one by pair, size and a seeded hash and plays it detuned, delayed by distance and filtered by it.
 * Voices are a fixed pool ranked by peak times the share of the sound left; a scrape is a looping buffer per contact (`ScrapeLoops`) whose level and brightness follow speed and force (0-1).
 */
export class HitSound {
  private readonly ctx: SoundContext;
  private readonly bank: HitBank;
  private readonly loops: ScrapeLoops;
  private readonly voiceGain: SoundGain[] = [];
  private readonly voiceFilter: SoundFilter[] = [];
  /** Per voice: the panner that places it at its contact, the base playback rate (its own detune, before slow time), and whether it is routed to the glass bus. */
  private readonly voicePanner: SoundPanner[] = [];
  private readonly voiceBase = new Float64Array(MAX_VOICES);
  private readonly voiceGlass = new Uint8Array(MAX_VOICES);
  private readonly voiceSource: (SoundSource | null)[] = [];
  private readonly voiceStart = new Float64Array(MAX_VOICES);
  private readonly voiceEnd = new Float64Array(MAX_VOICES);
  private readonly voicePriority = new Float64Array(MAX_VOICES);
  private readonly deflamKey = new Int32Array(DEFLAM_SLOTS);
  private readonly deflamAt = new Float64Array(DEFLAM_SLOTS).fill(-Infinity);
  private readonly deflamImpulse = new Float64Array(DEFLAM_SLOTS);
  private deflamNext = 0;
  /** The sound a hit hands to `play` and `claim`: doubles kept in an array are not boxed to cross each call. */
  private readonly args = new Float64Array(11);
  /** The listener's place, the slow-time rate (`slowRate`) every voice's playback rate is scaled by, and the frame's length (`FRAME_*`), shared with `loops`. */
  private readonly shared = new Float64Array(FRAME_FIELDS);
  private readonly out: SoundNode;
  private readonly glassOut: SoundNode;
  private serial = 0;

  /** Builds the voice pools and plans the bank; the buffers are rendered off the main thread. `desktop` false keeps a phone's bank smaller. Voices of a pair with glass in it go to `glassOut` (default `out`). */
  constructor(ctx: SoundContext, out: SoundNode, desktop = true, glassOut: SoundNode = out) {
    this.ctx = ctx;
    this.out = out;
    this.glassOut = glassOut;
    this.shared[FRAME_RATE] = 1;
    this.bank = new HitBank(ctx, desktop);
    for (let voice = 0; voice < MAX_VOICES; voice++) {
      this.voiceGain.push(chainNodes(ctx, out, this.voiceFilter, this.voicePanner));
      this.voiceSource.push(null);
    }
    this.loops = new ScrapeLoops(ctx, out, glassOut, this.bank, this.shared);
    this.bank.start();
  }

  /** Bytes of rendered buffers held so far. */
  get bankBytes(): number {
    return this.bank.renderedBytes;
  }

  /** Whether every buffer of the bank is rendered. */
  get bankReady(): boolean {
    return this.bank.ready;
  }

  /** One of the game's effect sounds (`EFFECT`) at `e.strength` 0-1, placed at (e.x, e.y, e.z): its peak is its kind's (`EFFECT_PEAK`) times the strength and the distance's share, so the quiet kinds stay under any hit and never displace one; `e.seed` picks the variation. Read from the event, so no double crosses the call. */
  effect(e: EffectEvent): void {
    const { kind, strength, x, y, z, seed } = e;
    const shared = this.shared;
    const distance = hypot3(x - shared[FRAME_X]!, y - shared[FRAME_Y]!, z - shared[FRAME_Z]!);
    if (distance > HEARD_M) return;
    const peak = EFFECT_PEAK[kind]! * clamp01(strength) * distanceGain(distance) * (e.behindWall === true ? WALL_GAIN : 1);
    if (peak < AUDIBLE) return;
    const buffer = this.bank.effects[kind];
    if (!buffer) return;
    const args = this.args;
    args[ARG_NOW] = this.ctx.currentTime;
    args[ARG_DISTANCE] = e.behindWall === true ? Math.max(distance, WALL_DULL_M) : distance;
    args[ARG_X] = x;
    args[ARG_Y] = y;
    args[ARG_Z] = z;
    args[ARG_GLASS] = 0;
    args[ARG_PRIORITY] = peak;
    args[ARG_GAIN] = peak;
    args[ARG_RATE] = 1 + (((hash32(seed, kind) >>> 8) & 255) / 255 - 0.5) * 0.1;
    args[ARG_START] = args[ARG_NOW] + Math.min(distance / SPEED_OF_SOUND, MAX_DELAY_S);
    this.play(buffer);
  }

  /** A contact at `e` heard from (lx, ly, lz). */
  hit(e: HitEvent, lx: number, ly: number, lz: number): void {
    if (e.impulse < MIN_IMPULSE) return;
    const shared = this.shared;
    shared[FRAME_X] = lx;
    shared[FRAME_Y] = ly;
    shared[FRAME_Z] = lz;
    const distance = hypot3(e.x - lx, e.y - ly, e.z - lz);
    if (distance > HEARD_M) return;
    const peak = hitGain(e.impulse) * distanceGain(distance) * (e.behindWall === true ? WALL_GAIN : 1);
    if (peak < AUDIBLE) return;
    const bank = this.bank;
    const pair = MAT_INDEX[e.a] * SOUND_MATS.length + MAT_INDEX[e.b];
    let size = hitSize(e.impulse);
    let base = bank.rowOf[pair]! * bank.rowStride + size * bank.variations;
    if (bank.hits[base] === null && size === 2) {
      size = 1;
      base -= bank.variations;
    }
    if (bank.hits[base] === null) return;
    const args = this.args;
    args[ARG_NOW] = this.ctx.currentTime;
    if (this.deflam(pair, e)) return;
    const seed = hash32(this.serial++, hash32(((e.x * 4) | 0) ^ Math.imul((e.z * 4) | 0, 0x1f3d5b79), (e.impulse * 1024) | 0));
    const spread = ((seed >>> 8) & 255) / 255 - 0.5;
    args[ARG_DISTANCE] = e.behindWall === true ? Math.max(distance, WALL_DULL_M) : distance;
    args[ARG_X] = e.x;
    args[ARG_Y] = e.y;
    args[ARG_Z] = e.z;
    args[ARG_GLASS] = e.a === "glass" || e.b === "glass" ? 1 : 0;
    args[ARG_PRIORITY] = peak;
    args[ARG_GAIN] = peak * (1 - (((seed >>> 24) & 255) / 255) * GAIN_SPREAD);
    args[ARG_RATE] = 1 + spread * 2 * DETUNE[size];
    args[ARG_START] = args[ARG_NOW]! + Math.min(distance / SPEED_OF_SOUND, MAX_DELAY_S) + (((seed >>> 16) & 255) / 255) * MAX_JITTER_S;
    if (!this.play(bank.hits[base + (seed % bank.variations)] ?? bank.hits[base]!) || size !== 2) return;
    const tick = bank.rowOf[pair]! * bank.rowStride;
    args[ARG_START] = args[ARG_START]! + SECOND_LAYER_DELAY_S + (((seed >>> 12) & 127) / 127) * SECOND_LAYER_SPREAD_S;
    args[ARG_GAIN] = args[ARG_GAIN]! * SECOND_LAYER_GAIN;
    args[ARG_RATE] = SECOND_LAYER_PITCH * (1 - spread * 0.1);
    args[ARG_PRIORITY] = peak * SECOND_LAYER_PRIORITY;
    const echo = bank.hits[tick + ((seed >>> 4) % bank.variations)] ?? bank.hits[tick];
    if (echo) this.play(echo);
  }

  /** A sliding contact `id`, called every frame it slides; `force` is 0 (no press) to 1 (hard). */
  scrape(e: ScrapeEvent): void {
    this.loops.scrape(e);
  }

  /** Once a game frame, with the listener's place and the presented-time `rate`: fades scrapes whose contact stopped sliding and frees their slot, releases spent hit voices; in slow time every voice plays slower and lower. */
  frame(dt: number, lx: number, ly: number, lz: number, rate = 1): void {
    const shared = this.shared;
    shared[FRAME_X] = lx;
    shared[FRAME_Y] = ly;
    shared[FRAME_Z] = lz;
    shared[FRAME_DT] = dt;
    const now = this.ctx.currentTime;
    const r = slowRate(rate);
    if (Math.abs(r - shared[FRAME_RATE]!) >= RATE_STEP || (r === 1 && shared[FRAME_RATE] !== 1)) this.followRate(r, now);
    for (let voice = 0; voice < MAX_VOICES; voice++) if (this.voiceEnd[voice]! <= now) this.release(voice);
    this.loops.frame();
  }

  dispose(): void {
    this.bank.cancel();
    for (let voice = 0; voice < MAX_VOICES; voice++) {
      this.voiceSource[voice]?.stop(this.ctx.currentTime);
      this.release(voice);
      this.voiceGain[voice]!.disconnect();
      this.voiceFilter[voice]!.disconnect();
      this.voicePanner[voice]!.disconnect();
    }
    this.loops.dispose();
  }

  /** Hit voices sounding or scheduled now. */
  activeVoices(): number {
    let count = 0;
    for (let voice = 0; voice < MAX_VOICES; voice++) if (this.voiceEnd[voice]! > this.ctx.currentTime) count++;
    return count;
  }

  /** Whether a hit at this pair and place already sounded within `DEFLAM_S` at about this strength: a held contact calls every step. */
  private deflam(pair: number, e: HitEvent): boolean {
    const now = this.args[ARG_NOW]!;
    const key = hash32(pair, hash32(Math.floor(e.x / DEFLAM_CELL_M), Math.floor(e.z / DEFLAM_CELL_M))) | 0;
    for (let slot = 0; slot < DEFLAM_SLOTS; slot++) {
      if (this.deflamKey[slot] !== key || now - this.deflamAt[slot]! >= DEFLAM_S) continue;
      if (e.impulse < this.deflamImpulse[slot]! * DEFLAM_GROWTH) return true;
      this.deflamAt[slot] = now;
      this.deflamImpulse[slot] = e.impulse;
      return false;
    }
    const slot = this.deflamNext;
    this.deflamNext = (slot + 1) % DEFLAM_SLOTS;
    this.deflamKey[slot] = key;
    this.deflamAt[slot] = now;
    this.deflamImpulse[slot] = e.impulse;
    return false;
  }

  private release(voice: number): void {
    const old = this.voiceSource[voice]!;
    if (old === null) return;
    old.disconnect();
    this.voiceSource[voice] = null;
  }

  /**
   * A voice for the sound in `args`: a free one, else the one with the least peak-times-share-left if that is under the new peak, faded out over a few ms (and `ARG_HOLD` says
   * the new sound waits for it); -1 when all outrank it.
   */
  private claim(): number {
    const now = this.args[ARG_NOW]!;
    this.args[ARG_HOLD] = 0;
    let weakest = -1;
    let weakestRank = Infinity;
    for (let voice = 0; voice < MAX_VOICES; voice++) {
      const end = this.voiceEnd[voice]!;
      if (end <= now) {
        this.release(voice);
        return voice;
      }
      const rank = this.voicePriority[voice]! * Math.min(1, (end - now) / (end - this.voiceStart[voice]!));
      if (rank < weakestRank) {
        weakest = voice;
        weakestRank = rank;
      }
    }
    if (weakestRank >= this.args[ARG_PRIORITY]!) return -1;
    this.voiceSource[weakest]!.stop(now + STEAL_HOLD_S);
    this.voiceGain[weakest]!.gain.setTargetAtTime(0, now, STEAL_TAU_S);
    this.voiceSource[weakest] = null;
    this.args[ARG_HOLD] = STEAL_HOLD_S;
    return weakest;
  }

  /** A new slow-time rate: every voice still sounding moves to its own base rate times it, and its end moves with it. */
  private followRate(rate: number, now: number): void {
    const before = this.shared[FRAME_RATE]!;
    for (let voice = 0; voice < MAX_VOICES; voice++) {
      const source = this.voiceSource[voice];
      if (source === null || this.voiceEnd[voice]! <= now) continue;
      source.playbackRate.setTargetAtTime(this.voiceBase[voice]! * rate, now, RATE_TAU_S);
      // Only what is left of the voice after it starts stretches: a scheduled voice's wait before it starts is wall time.
      const from = Math.max(now, this.voiceStart[voice]!);
      this.voiceEnd[voice] = from + (this.voiceEnd[voice]! - from) * (before / rate);
    }
    this.shared[FRAME_RATE] = rate;
  }

  /** Plays `buffer` on a voice with the sound `hit` left in `args`. */
  private play(buffer: SoundBuffer): boolean {
    const args = this.args;
    const voice = this.claim();
    if (voice < 0) return false;
    const rate = this.shared[FRAME_RATE]!;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = args[ARG_RATE]! * rate;
    routePanner(this.voicePanner[voice]!, args[ARG_GLASS] === 1, this.voiceGlass, voice, this.out, this.glassOut);
    const panner = this.voicePanner[voice]!;
    panner.positionX.value = args[ARG_X]!;
    panner.positionY.value = args[ARG_Y]!;
    panner.positionZ.value = args[ARG_Z]!;
    this.voiceBase[voice] = args[ARG_RATE]!;
    source.connect(this.voiceGain[voice]!);
    const at = args[ARG_NOW]! + args[ARG_HOLD]!;
    this.voiceGain[voice]!.gain.setValueAtTime(args[ARG_GAIN]!, at);
    this.voiceFilter[voice]!.frequency.setValueAtTime(distanceCutoff(args[ARG_DISTANCE]!), at);
    const start = args[ARG_START]! + args[ARG_HOLD]!;
    source.start(start);
    this.voiceSource[voice] = source;
    this.voiceStart[voice] = start;
    this.voiceEnd[voice] = start + buffer.duration / (args[ARG_RATE]! * rate);
    this.voicePriority[voice] = args[ARG_PRIORITY]!;
    return true;
  }
}
