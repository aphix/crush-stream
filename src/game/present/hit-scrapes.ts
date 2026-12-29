import { hypot3 } from "../kernel/physics-core.js";
import { clamp01 } from "../kernel/scalar.ts";
import type { HitBank } from "./hit-bank.ts";
import type { ScrapeEvent, SoundContext, SoundFilter, SoundGain, SoundNode, SoundPanner, SoundSource } from "./hit-sound.ts";
import { distanceCutoff, distanceGain, hash32, MAT_INDEX, SOUND_MATS } from "./hit-synth.ts";
import { SCRAPE_VARIATIONS, scrapeCutoff, scrapeGain } from "./scrape-synth.ts";
import { DISTANCE_MODEL, PANNING_MODEL } from "./motor-sound.ts";

/** Where the listener is, the slow-time rate and the frame's length: one array `HitSound` writes and the loops read, so no double crosses a call. */
export const FRAME_X = 0;
export const FRAME_Y = 1;
export const FRAME_Z = 2;
export const FRAME_RATE = 3;
export const FRAME_DT = 4;
export const FRAME_FIELDS = 5;
/** A sound further than this (m) from the listener is not heard. */
export const HEARD_M = 400;

const MAX_SCRAPES = 6;
/** A scrape slot's `scrapeId` when it is unused, and when its loop is fading out. */
const SCRAPE_FREE = -1;
const SCRAPE_DYING = -2;
/** A contact's new kind of loop starts once it has been asked for this many frames running, and the old loop fades with this time constant (s) and stops this long (s) after. */
const KIND_HOLD_FRAMES = 3;
const KIND_FADE_TAU_S = 0.003;
const KIND_FADE_STOP_S = 0.015;
/** The sliding speed (m/s) a scrape is at its full pitch and brightness from. Its level goes on rising to this many times that speed (30 m/s): the road's roar does too, and a dragging bumper sank under it. */
const SCRAPE_FULL_SPEED = 15;
const SCRAPE_LOUDEST_SHARE = 2;
const SCRAPE_FADE_S = 0.25;
const SCRAPE_TAU_S = 0.03;
const SCRAPE_CHANGE = 0.05;
const SCRAPE_RATE_MIN = 0.6;
const SCRAPE_RATE_SPAN = 1;

/** A gain into a lowpass into a panner into `out`: the filter and the panner are pushed on their lists, the gain returned. The panner only places the sound (the hit's own distance gain and lowpass stay), so it has no rolloff. */
export function chainNodes(ctx: SoundContext, out: SoundNode, filters: SoundFilter[], panners: SoundPanner[]): SoundGain {
  const gain = ctx.createGain();
  // A biquad is a lowpass until told otherwise.
  const filter = ctx.createBiquadFilter();
  const panner = ctx.createPanner();
  panner.panningModel = PANNING_MODEL;
  panner.distanceModel = DISTANCE_MODEL;
  panner.rolloffFactor = 0;
  gain.connect(filter).connect(panner).connect(out);
  filters.push(filter);
  panners.push(panner);
  return gain;
}

/** Sends the voice or scrape slot `at`'s panner to the glass bus or the main one, only when it changes. */
export function routePanner(panner: SoundPanner, glass: boolean, routed: Uint8Array, at: number, out: SoundNode, glassOut: SoundNode): void {
  if (routed[at] === (glass ? 1 : 0)) return;
  routed[at] = glass ? 1 : 0;
  panner.disconnect();
  panner.connect(glass ? glassOut : out);
}

/** The looping scrape sounds: a fixed set of slots, each a looping buffer per sliding contact whose level, pitch and brightness follow speed and force (0-1). */
export class ScrapeLoops {
  private readonly ctx: SoundContext;
  private readonly bank: HitBank;
  private readonly shared: Float64Array;
  private readonly out: SoundNode;
  private readonly glassOut: SoundNode;
  private readonly scrapeId = new Int32Array(MAX_SCRAPES).fill(SCRAPE_FREE);
  private readonly scrapeKindOf = new Uint8Array(MAX_SCRAPES);
  /** The kind a contact has been asking for instead of its loop's, and for how many frames running. */
  private readonly scrapePending = new Uint8Array(MAX_SCRAPES);
  private readonly scrapeHeld = new Uint8Array(MAX_SCRAPES);
  private readonly scrapeTouched = new Uint8Array(MAX_SCRAPES);
  private readonly scrapeIdle = new Float64Array(MAX_SCRAPES);
  private readonly scrapeLevel = new Float64Array(MAX_SCRAPES);
  private readonly scrapeRate = new Float64Array(MAX_SCRAPES);
  private readonly scrapeCut = new Float64Array(MAX_SCRAPES);
  private readonly scrapeSoundGain: SoundGain[] = [];
  private readonly scrapeFilter: SoundFilter[] = [];
  private readonly scrapePanner: SoundPanner[] = [];
  private readonly scrapeGlass = new Uint8Array(MAX_SCRAPES);
  private readonly scrapeSource: (SoundSource | null)[] = [];

  /** Builds the slots' node chains. `shared` is the `FRAME_*` array. */
  constructor(ctx: SoundContext, out: SoundNode, glassOut: SoundNode, bank: HitBank, shared: Float64Array) {
    this.ctx = ctx;
    this.out = out;
    this.glassOut = glassOut;
    this.bank = bank;
    this.shared = shared;
    for (let slot = 0; slot < MAX_SCRAPES; slot++) {
      const gain = chainNodes(ctx, out, this.scrapeFilter, this.scrapePanner);
      gain.gain.value = 0;
      this.scrapeSoundGain.push(gain);
      this.scrapeSource.push(null);
    }
  }

  /** A sliding contact `id`, called every frame it slides; `force` is 0 (no press) to 1 (hard). */
  scrape(e: ScrapeEvent): void {
    const { id, speed, force, x, y, z, a, b } = e;
    if (id < 0) return;
    const shared = this.shared;
    const distance = hypot3(x - shared[FRAME_X]!, y - shared[FRAME_Y]!, z - shared[FRAME_Z]!);
    const pair = MAT_INDEX[a] * SOUND_MATS.length + MAT_INDEX[b];
    let kind = this.bank.kindOf[pair]!;
    const now = this.ctx.currentTime;
    let slot = -1;
    for (let at = 0; at < MAX_SCRAPES; at++) if (this.scrapeId[at] === id) slot = at;
    if (slot >= 0 && this.scrapeKindOf[slot] !== kind) {
      // The old loop plays on until the new kind has held for a few frames, so a contact flipping between two does not restart each frame.
      this.scrapeHeld[slot] = this.scrapePending[slot] === kind ? this.scrapeHeld[slot]! + 1 : 1;
      this.scrapePending[slot] = kind;
      if (this.scrapeHeld[slot]! < KIND_HOLD_FRAMES) kind = this.scrapeKindOf[slot]!;
      else {
        this.fadeScrape(slot, now);
        slot = -1;
      }
    } else if (slot >= 0) this.scrapeHeld[slot] = 0;
    const speedShare = clamp01(speed / SCRAPE_FULL_SPEED);
    const levelShare = Math.min(SCRAPE_LOUDEST_SHARE, Math.max(0, speed / SCRAPE_FULL_SPEED));
    const forceShare = clamp01(force);
    const level = distance > HEARD_M ? 0 : scrapeGain(kind) * distanceGain(distance) * Math.pow(levelShare, 0.8) * (0.25 + 0.75 * Math.sqrt(forceShare));
    if (slot < 0) slot = this.startScrape(id, kind, level, now);
    if (slot < 0) return;
    routePanner(this.scrapePanner[slot]!, a === "glass" || b === "glass", this.scrapeGlass, slot, this.out, this.glassOut);
    const panner = this.scrapePanner[slot]!;
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;
    this.scrapeTouched[slot] = 1;
    this.scrapeIdle[slot] = 0;
    const rate = (SCRAPE_RATE_MIN + SCRAPE_RATE_SPAN * speedShare) * shared[FRAME_RATE]!;
    const cutoff = Math.min(distanceCutoff(distance), scrapeCutoff(kind) * (0.25 + 0.75 * speedShare * (0.5 + 0.5 * forceShare)));
    const source = this.scrapeSource[slot]!;
    if (Math.abs(level - this.scrapeLevel[slot]!) > SCRAPE_CHANGE * Math.max(level, this.scrapeLevel[slot]!, 0.01)) {
      this.scrapeSoundGain[slot]!.gain.setTargetAtTime(level, now, SCRAPE_TAU_S);
      this.scrapeLevel[slot] = level;
    }
    if (Math.abs(rate - this.scrapeRate[slot]!) > SCRAPE_CHANGE * rate) {
      source.playbackRate.setTargetAtTime(rate, now, SCRAPE_TAU_S);
      this.scrapeRate[slot] = rate;
    }
    if (Math.abs(cutoff - this.scrapeCut[slot]!) > SCRAPE_CHANGE * cutoff) {
      this.scrapeFilter[slot]!.frequency.setTargetAtTime(cutoff, now, SCRAPE_TAU_S);
      this.scrapeCut[slot] = cutoff;
    }
  }

  /** Once a game frame (its length in `FRAME_DT`): fades scrapes whose contact stopped sliding and frees their slot. */
  frame(): void {
    const dt = this.shared[FRAME_DT]!;
    const now = this.ctx.currentTime;
    for (let slot = 0; slot < MAX_SCRAPES; slot++) {
      const taken = this.scrapeId[slot]!;
      if (taken === SCRAPE_FREE) continue;
      if (taken === SCRAPE_DYING) {
        if (now >= this.scrapeIdle[slot]!) this.stopScrape(slot);
        continue;
      }
      if (this.scrapeTouched[slot] === 1) {
        this.scrapeTouched[slot] = 0;
        continue;
      }
      if (this.scrapeIdle[slot] === 0) {
        this.scrapeSoundGain[slot]!.gain.setTargetAtTime(0, now, SCRAPE_TAU_S);
        this.scrapeLevel[slot] = 0;
      }
      this.scrapeIdle[slot] = this.scrapeIdle[slot]! + dt;
      if (this.scrapeIdle[slot]! >= SCRAPE_FADE_S) this.stopScrape(slot);
    }
  }

  dispose(): void {
    for (let slot = 0; slot < MAX_SCRAPES; slot++) {
      if (this.scrapeId[slot] !== SCRAPE_FREE) this.stopScrape(slot);
      this.scrapeSoundGain[slot]!.disconnect();
      this.scrapeFilter[slot]!.disconnect();
      this.scrapePanner[slot]!.disconnect();
    }
  }

  /** A slot for contact `id`: a free one, else the quietest if `level` beats it; starts its loop. -1 when none, or when the loop is not rendered yet. */
  private startScrape(id: number, kind: number, level: number, now: number): number {
    const buffer = this.bank.scrapes[kind * SCRAPE_VARIATIONS + (id & (SCRAPE_VARIATIONS - 1))];
    if (!buffer) return -1;
    let slot = -1;
    let quietest = Infinity;
    for (let at = 0; at < MAX_SCRAPES; at++) {
      const taken = this.scrapeId[at]!;
      if (taken === SCRAPE_FREE) {
        slot = at;
        quietest = -1;
        break;
      }
      if (taken !== SCRAPE_DYING && this.scrapeLevel[at]! < quietest) {
        quietest = this.scrapeLevel[at]!;
        slot = at;
      }
    }
    if (slot < 0) return -1;
    if (this.scrapeId[slot] !== SCRAPE_FREE) {
      if (quietest >= level) return -1;
      this.stopScrape(slot);
    }
    const rate = this.shared[FRAME_RATE]!;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = rate;
    source.connect(this.scrapeSoundGain[slot]!);
    this.scrapeSoundGain[slot]!.gain.setValueAtTime(0, now);
    this.scrapeFilter[slot]!.frequency.setValueAtTime(scrapeCutoff(kind), now);
    source.start(now, (hash32(id, kind) / 4294967296) * buffer.duration);
    this.scrapeSource[slot] = source;
    this.scrapeId[slot] = id;
    this.scrapeKindOf[slot] = kind;
    this.scrapeLevel[slot] = 0;
    this.scrapeRate[slot] = rate;
    this.scrapeCut[slot] = scrapeCutoff(kind);
    this.scrapeTouched[slot] = 0;
    this.scrapeHeld[slot] = 0;
    this.scrapeIdle[slot] = 0;
    return slot;
  }

  private stopScrape(slot: number): void {
    const source = this.scrapeSource[slot]!;
    source.stop(this.ctx.currentTime);
    source.disconnect();
    this.scrapeSource[slot] = null;
    this.scrapeId[slot] = SCRAPE_FREE;
  }

  /** Lets a loop die away without a click: its gain falls over a few ms and it stops 15 ms on (`scrapeIdle` holds when), after which `frame` frees the slot. */
  private fadeScrape(slot: number, now: number): void {
    this.scrapeSoundGain[slot]!.gain.setTargetAtTime(0, now, KIND_FADE_TAU_S);
    this.scrapeSource[slot]!.stop(now + KIND_FADE_STOP_S);
    this.scrapeId[slot] = SCRAPE_DYING;
    this.scrapeIdle[slot] = now + KIND_FADE_STOP_S;
  }
}
