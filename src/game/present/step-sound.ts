import { hypot3 } from "../kernel/physics-core.js";
import { slowRate } from "./audio-mix.ts";
import { RATE_STEP, RATE_TAU_S, type SoundBuffer, type SoundContext, type SoundFilter, type SoundGain, type SoundNode, type SoundPanner, type SoundSource } from "./hit-sound.ts";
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
/** A step's level moves down by up to this share by a seeded draw. */
const GAIN_SPREAD = 0.25;
/** A voice taken from a quieter step fades out this long (s) and the new step waits for it; the fade's time constant (s). */
const STEAL_HOLD_S = 0.012;
const STEAL_TAU_S = 0.003;

/**
 * Footsteps: every bank of `step-synth.ts` rendered once into buffers at load (`STEP_VARIATIONS` of each, a phone fewer), and a pool of `VOICES` voices, each a gain, a lowpass and
 * a panner into `out`; a step takes a free voice (else the quietest one under it), a variation by a seeded draw, a level by its speed and its distance, and sounds at the foot's
 * place. The panner only places it (no rolloff: the step's own distance gain and lowpass stay, so distance is applied once). In slow time every voice plays slower and lower (`slowRate`).
 * A step allocates the one source a Web Audio one-shot needs and nothing else.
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
  private readonly voiceBase = new Float64Array(VOICES);
  private readonly voicePeak = new Float64Array(VOICES);
  private rate = 1;
  private serial = 0;
  private listenerX = 0;
  private listenerY = 0;
  private listenerZ = 0;

  constructor(ctx: SoundContext, out: SoundNode, desktop = true) {
    this.ctx = ctx;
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

  /** Once a frame, with the listener's place and the presented-time `rate`: spent voices are released, and in slow time the sounding ones follow it. */
  frame(lx: number, ly: number, lz: number, rate: number): void {
    this.listenerX = lx;
    this.listenerY = ly;
    this.listenerZ = lz;
    const now = this.ctx.currentTime;
    const r = slowRate(rate);
    if (Math.abs(r - this.rate) >= RATE_STEP || (r === 1 && this.rate !== 1)) this.followRate(r, now);
    for (let voice = 0; voice < VOICES; voice++) if (this.voiceEnd[voice]! <= now) this.release(voice);
  }

  /** A foot of root speed `speed` m/s touches down at (x, y, z) on bank `bank` (an index of `STEP_BANKS`). False when it is too far or too quiet to hear, or every voice is louder. */
  step(bank: number, speed: number, x: number, y: number, z: number): boolean {
    const distance = hypot3(x - this.listenerX, y - this.listenerY, z - this.listenerZ);
    if (distance > STEP_HEARD_M) return false;
    const seed = hash32(this.serial++, bank * 4096 + ((x * 8) | 0) * 31 + ((z * 8) | 0));
    const peak = stepGain(speed, SPRINT_SPEED) * stepDistanceGain(distance) * (1 - (((seed >>> 16) & 255) / 255) * GAIN_SPREAD);
    if (peak < AUDIBLE) return false;
    const now = this.ctx.currentTime;
    const voice = this.claim(now, peak);
    if (voice < 0) return false;
    const hold = this.voiceSource[voice] === null ? 0 : STEAL_HOLD_S;
    if (hold > 0) this.voiceSource[voice] = null;
    const base = 1 + (((seed >>> 8) & 255) / 255 - 0.5) * 2 * DETUNE + SPEED_PITCH * Math.min(1, speed / SPRINT_SPEED);
    const buffer = this.buffers[bank * this.variations + (seed % this.variations)]!;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = base * this.rate;
    const panner = this.voicePanner[voice]!;
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;
    source.connect(this.voiceGain[voice]!);
    const at = now + hold;
    this.voiceGain[voice]!.gain.setValueAtTime(peak, at);
    this.voiceFilter[voice]!.frequency.setValueAtTime(distanceCutoff(distance), at);
    source.start(at);
    this.voiceSource[voice] = source;
    this.voiceBase[voice] = base;
    this.voiceEnd[voice] = at + buffer.duration / (base * this.rate);
    this.voicePeak[voice] = peak;
    return true;
  }

  /** A free voice; else the quietest still sounding if it is under `peak`, faded out; -1 when all outrank the step. */
  private claim(now: number, peak: number): number {
    let weakest = -1;
    let weakestPeak = Infinity;
    for (let voice = 0; voice < VOICES; voice++) {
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

  /** A new slow-time rate: every voice still sounding moves to its own base rate times it, and its end moves with it. */
  private followRate(rate: number, now: number): void {
    for (let voice = 0; voice < VOICES; voice++) {
      const source = this.voiceSource[voice];
      if (source === null || this.voiceEnd[voice]! <= now) continue;
      source!.playbackRate.setTargetAtTime(this.voiceBase[voice]! * rate, now, RATE_TAU_S);
      this.voiceEnd[voice] = now + (this.voiceEnd[voice]! - now) * (this.rate / rate);
    }
    this.rate = rate;
  }

  dispose(): void {
    for (let voice = 0; voice < VOICES; voice++) this.release(voice);
  }
}
