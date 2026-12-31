import { hypot3 } from "../kernel/physics-core.js";
import { slowRate } from "./audio-mix.ts";
import { type SoundBuffer, type SoundContext, type SoundFilter, type SoundGain, type SoundNode, type SoundPanner, type SoundSource } from "./hit-sound.ts";
import { BANK_RATE, distanceCutoff, hash32 } from "./hit-synth.ts";
import { DISTANCE_MODEL, PANNING_MODEL } from "./motor-sound.ts";
import { renderStep, STEP_BANKS, STEP_HEARD_M, STEP_VARIATIONS, STEP_VARIATIONS_PHONE, stepDistanceGain, stepGain, stepSamples } from "./step-synth.ts";
import { SPRINT_SPEED } from "./walker-locomotion.ts";

/** Steps sounding at once: two feet, a walking crowd near him, the tails of the last few. */
const VOICES = 8;
/** A step too quiet to hear (peak, 0..1) is dropped. */
const AUDIBLE = 0.003;
/** A step's pitch moves by up to this share either way by a seeded draw, and a sprint's rises by this share over a walk's. */
const DETUNE = 0.05;
const SPEED_PITCH = 0.06;
/** No step is brighter than this low-pass (Hz), however near: hard floors have most of their level above it, which grates step after step. */
const STEP_CLEAR_HZ = 3800;
/** A step's level moves down by up to this share by a seeded draw. */
const GAIN_SPREAD = 0.25;
/** A voice taken from a quieter step fades out this long (s) and the new step waits for it; the fade's time constant (s). */
const STEAL_HOLD_S = 0.012;
const STEAL_TAU_S = 0.003;

/**
 * Footsteps: every bank of `step-synth.ts` rendered once at load, played through a pool of `VOICES` voices (gain, lowpass, panner into `out`). The panner only places the step: its
 * own distance gain and lowpass apply the distance, so it is applied once. A step allocates the one source a Web Audio one-shot needs.
 */
export class StepSound {
  private readonly ctx: SoundContext;
  private readonly variations: number;
  private readonly buffers: SoundBuffer[] = [];
  private readonly voiceGain: SoundGain[] = [];
  private readonly voiceFilter: SoundFilter[] = [];
  private readonly voicePanner: SoundPanner[] = [];
  private readonly voiceSource: (SoundSource | null)[] = [];
  private readonly voiceEnd = new Float64Array(VOICES);
  /** A stolen voice's old source, disconnected once its fade-out has ended. */
  private readonly voiceOld: (SoundSource | null)[] = new Array<SoundSource | null>(VOICES).fill(null);
  private readonly voiceOldEnd = new Float64Array(VOICES);
  private readonly voicePeak = new Float64Array(VOICES);
  /** The presented-time rate (1 real time); each step plays at its `slowRate`. Set once a frame. */
  rate = 1;
  private serial = 0;
  private readonly listener: ArrayLike<number>;

  constructor(ctx: SoundContext, out: SoundNode, listener: ArrayLike<number>, desktop = true) {
    this.ctx = ctx;
    this.listener = listener;
    this.variations = desktop ? STEP_VARIATIONS : STEP_VARIATIONS_PHONE;
    for (const bank of STEP_BANKS) {
      for (let variation = 0; variation < this.variations; variation++) {
        const buffer = ctx.createBuffer(1, stepSamples(bank, BANK_RATE), BANK_RATE);
        renderStep(bank, variation, BANK_RATE, buffer.getChannelData(0));
        this.buffers.push(buffer);
      }
    }
    for (let voice = 0; voice < VOICES; voice++) {
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const panner = ctx.createPanner();
      panner.panningModel = PANNING_MODEL;
      panner.distanceModel = DISTANCE_MODEL;
      panner.rolloffFactor = 0;
      gain.connect(filter).connect(panner).connect(out);
      this.voiceGain.push(gain);
      this.voiceFilter.push(filter);
      this.voicePanner.push(panner);
      this.voiceSource.push(null);
    }
  }

  /** A foot of root speed `speed` m/s touches down at (x, y, z) on bank `bank` (an index of `STEP_BANKS`). False when it is too far or too quiet to hear, or every voice is louder. */
  step(bank: number, speed: number, x: number, y: number, z: number): boolean {
    const distance = hypot3(x - this.listener[12]!, y - this.listener[13]!, z - this.listener[14]!);
    if (distance > STEP_HEARD_M) return false;
    const seed = hash32(this.serial++, bank * 4096 + ((x * 8) | 0) * 31 + ((z * 8) | 0));
    const peak = stepGain(speed, SPRINT_SPEED) * stepDistanceGain(distance) * (1 - (((seed >>> 16) & 255) / 255) * GAIN_SPREAD);
    if (peak < AUDIBLE) return false;
    const now = this.ctx.currentTime;
    const voice = this.claim(now, peak);
    if (voice < 0) return false;
    const hold = this.voiceSource[voice] === null ? 0 : STEAL_HOLD_S;
    if (hold > 0) {
      this.dropOld(voice);
      this.voiceOld[voice] = this.voiceSource[voice]!;
      this.voiceOldEnd[voice] = now + hold;
      this.voiceSource[voice] = null;
    }
    const base = 1 + (((seed >>> 8) & 255) / 255 - 0.5) * 2 * DETUNE + SPEED_PITCH * Math.min(1, speed / SPRINT_SPEED);
    const rate = slowRate(this.rate);
    const buffer = this.buffers[bank * this.variations + (seed % this.variations)]!;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = base * rate;
    const panner = this.voicePanner[voice]!;
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;
    source.connect(this.voiceGain[voice]!);
    const at = now + hold;
    this.voiceGain[voice]!.gain.setValueAtTime(peak, at);
    this.voiceFilter[voice]!.frequency.setValueAtTime(Math.min(STEP_CLEAR_HZ, distanceCutoff(distance)), at);
    source.start(at);
    this.voiceSource[voice] = source;
    this.voiceEnd[voice] = at + buffer.duration / (base * rate);
    this.voicePeak[voice] = peak;
    return true;
  }

  /** A free voice; else the quietest still sounding if it is under `peak`, faded out; -1 when all outrank the step. */
  private claim(now: number, peak: number): number {
    let weakest = -1;
    let weakestPeak = Infinity;
    for (let voice = 0; voice < VOICES; voice++) {
      if (this.voiceOld[voice] !== null && this.voiceOldEnd[voice]! <= now) this.dropOld(voice);
      if (this.voiceEnd[voice]! <= now) {
        this.release(voice);
        return voice;
      }
      if (this.voicePeak[voice]! < weakestPeak) {
        weakest = voice;
        weakestPeak = this.voicePeak[voice]!;
      }
    }
    if (weakestPeak >= peak) return -1;
    this.voiceSource[weakest]!.stop(now + STEAL_HOLD_S);
    this.voiceGain[weakest]!.gain.setTargetAtTime(0, now, STEAL_TAU_S);
    return weakest;
  }

  private release(voice: number): void {
    const old = this.voiceSource[voice]!;
    if (old === null) return;
    old.disconnect();
    this.voiceSource[voice] = null;
  }

  private dropOld(voice: number): void {
    const old = this.voiceOld[voice]!;
    if (old === null) return;
    old.disconnect();
    this.voiceOld[voice] = null;
  }

  dispose(): void {
    for (let voice = 0; voice < VOICES; voice++) {
      this.release(voice);
      this.dropOld(voice);
    }
  }
}
