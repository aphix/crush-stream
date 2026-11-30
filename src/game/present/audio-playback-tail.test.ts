import { describe, expect, it } from "vitest";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { HIGHPASS, LOWPASS, REVERB, reverbImpulse, VOICES } from "./audio-mix.ts";
import { LAYERS, LAYER_RATE } from "./ambient-loops.ts";
import { layerLoop } from "./ambient-render.test-util.ts";
import { busReadings, momentaryDb } from "./bus-levels.test-util.ts";
import { bandpass, biquad, mixDown, SAMPLE_RATE, speakerHighpass, type MixLevels, type Stems } from "./mix-render.test-util.ts";

const SECONDS = 3;
const SAMPLES = SECONDS * SAMPLE_RATE;
/** The window of a tone the measurements read: after the first second, when the glue and limiter have settled. */
const SETTLED = SAMPLE_RATE;
const LEVELS: MixLevels = { musicVolume: 0.6, engineVolume: 1, tyreVolume: 0.35, crashVolume: 0.35, glassVolume: 0.35, worldVolume: 0.35, uiVolume: 0.25, playerEngineLevel: 1, hitVoices: VOICES.hitsDesktop };
/** A sine's peak at -30 dBFS (the engine bus at the default sliders, as `bus-levels` reads it), at -12 dBFS and at -6 dBFS (a loud engine). */
const MINUS_30 = 0.03;
const MINUS_12 = 0.25;
const MINUS_6 = 0.5;
/** 28 Hz is the EQ's rumble cut; 65 Hz is the top of the sub-bass the branch lifts; 80-125 Hz is where the branch's own band edges leak into the dry path. */
const SUB_TONES = [28, 32, 40, 50, 60, 65] as const;
const LEAK_TONES = [80, 90, 100, 110, 125] as const;
const dB = (power: number): number => 10 * Math.log10(power);

const rendered = new Map<string, Float32Array>();
/** A sine of `hz` at `peak` on the engine bus alone, through the whole master model, with or without the bass branch. */
function through(hz: number, peak: number, branch: boolean): Float32Array {
  const key = `${hz}:${peak}:${branch}`;
  if (!rendered.has(key)) {
    const none = (): Float32Array => new Float32Array(SAMPLES);
    const engines = Float32Array.from({ length: SAMPLES }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE));
    const stems: Stems = { engines, tyres: none(), hits: none(), glass: none(), ambient: none(), ui: none(), music: none() };
    rendered.set(key, mixDown(stems, [], LEVELS, branch).left);
  }
  return rendered.get(key)!;
}

/** The amplitude of `hz` in the settled part of `x`, over whole cycles. */
function amplitudeAt(x: Float32Array, hz: number): number {
  const length = Math.round((Math.floor(((x.length - SETTLED) * hz) / SAMPLE_RATE) * SAMPLE_RATE) / hz);
  let re = 0;
  let im = 0;
  for (let i = 0; i < length; i++) {
    const phase = (2 * Math.PI * hz * (SETTLED + i)) / SAMPLE_RATE;
    re += x[SETTLED + i]! * Math.cos(phase);
    im += x[SETTLED + i]! * Math.sin(phase);
  }
  return (2 * Math.hypot(re, im)) / length;
}

/** Harmonics 2 to 12 of `hz` against its fundamental. */
function thd(x: Float32Array, hz: number): number {
  let harmonics = 0;
  for (let k = 2; k <= 12; k++) harmonics += amplitudeAt(x, hz * k) ** 2;
  return Math.sqrt(harmonics) / amplitudeAt(x, hz);
}

const energy = (x: Float32Array): number => x.slice(SETTLED).reduce((sum, v) => sum + v * v, 0);

describe("given a 50 Hz tone on the engine bus at the master", () => {
  it("when it is mixed down with the bass branch, then its harmonics are 2 to 5 % of it at -30 dBFS, the engine bus's level, no more than 4 % when it is louder (-12 and -6 dBFS), and the master alone adds under 0.5 %", () => {
    for (const [peak, least, most] of [[MINUS_30, 2, 5], [MINUS_12, 0, 4], [MINUS_6, 0, 4]] as const) {
      const level = 20 * Math.log10(peak);
      expect(100 * thd(through(50, peak, false), 50), `${level.toFixed(0)} dBFS without the branch (%)`).toBeLessThan(0.5);
      const distortion = 100 * thd(through(50, peak, true), 50);
      expect(distortion, `${level.toFixed(0)} dBFS with the branch (%)`).toBeGreaterThanOrEqual(least);
      expect(distortion, `${level.toFixed(0)} dBFS with the branch (%)`).toBeLessThanOrEqual(most);
    }
  });
});

describe("given the sub-bass tones 28 to 65 Hz on the engine bus at the master", () => {
  it("when each is mixed down with the branch and without it, then its level changes by under 0.5 dB at -12 and -30 dBFS, and so does each tone from 80 to 125 Hz at -30 dBFS; at -30 dBFS the tones from 40 Hz up carry a 3rd harmonic of 0.8 % or more", () => {
    for (const [tones, peak] of [[SUB_TONES, MINUS_12], [SUB_TONES, MINUS_30], [LEAK_TONES, MINUS_30]] as const) {
      for (const hz of tones) {
        const shift = 20 * Math.log10(amplitudeAt(through(hz, peak, true), hz) / amplitudeAt(through(hz, peak, false), hz));
        expect(Math.abs(shift), `${hz} Hz at ${peak} peak: level shift (dB)`).toBeLessThan(0.5);
      }
    }
    for (const hz of SUB_TONES.filter((tone) => tone >= 40)) {
      const share = amplitudeAt(through(hz, MINUS_30, true), 3 * hz) / amplitudeAt(through(hz, MINUS_30, true), hz);
      expect(100 * share, `${hz} Hz: 3rd harmonic (% of the tone)`).toBeGreaterThanOrEqual(0.8);
    }
  });

  it("when they are heard through a laptop speaker model (highpass 150 Hz), then at -30 dBFS the energy of 30-60 Hz content rises by 0.1 dB or more at 12 dB an octave and by 3 dB or more at 24 dB an octave", () => {
    const tones = [30, 40, 50, 60];
    for (const [order, least] of [[2, 0.1], [4, 3]] as const) {
      const heard = (branch: boolean): number => tones.reduce((sum, hz) => sum + energy(speakerHighpass(through(hz, MINUS_30, branch), 150, order)), 0);
      expect(dB(heard(true) / heard(false)), `${12 * (order / 2)} dB an octave: rise (dB)`).toBeGreaterThanOrEqual(least);
    }
  });
});

/** Energy of the mono sum of two channels against the mean energy of the channels, in `hz`'s octave band (dB): 0 for unrelated channels, -3 for two thirds of the energy cancelling. */
function monoLossDb(left: Float32Array, right: Float32Array, hz: number, rate: number): number {
  const l = bandpass(left, hz, Math.SQRT2, rate);
  const r = bandpass(right, hz, Math.SQRT2, rate);
  let summed = 0;
  let separate = 0;
  for (let i = 0; i < l.length; i++) {
    summed += (l[i]! + r[i]!) ** 2 / 2;
    separate += (l[i]! ** 2 + r[i]! ** 2) / 2;
  }
  return dB(summed / separate);
}

const OCTAVES = [63, 125, 250, 500, 1000, 2000, 4000, 8000] as const;
/** The longest span of a bed loop read, in seconds (the two ears' loops are 26 s and 31 s long). */
const LOOP_READ_SECONDS = 8;

describe("given the stereo parts of the mix summed to mono", () => {
  it("when the shared reverb's two impulse channels are summed, then no octave band from 125 Hz to 8 kHz loses more than 3 dB", () => {
    const [left, right] = reverbImpulse(SAMPLE_RATE, REVERB.seconds, REVERB.seed);
    for (const hz of OCTAVES.filter((band) => band >= 125)) expect(monoLossDb(left, right, hz, SAMPLE_RATE), `${hz} Hz`).toBeGreaterThanOrEqual(-3);
  });

  it("when the two ears of each ambient bed loop are summed, then no octave band loses more than 3 dB, the mains hum's 60 Hz included", () => {
    for (const layer of LAYERS) {
      const rate = LAYER_RATE[layer];
      const length = Math.min(LOOP_READ_SECONDS * rate, layerLoop(layer, 0).length, layerLoop(layer, 1).length);
      for (const hz of OCTAVES.filter((band) => band < 0.4 * rate)) {
        expect(monoLossDb(layerLoop(layer, 0).slice(0, length), layerLoop(layer, 1).slice(0, length), hz, rate), `${layer} ${hz} Hz`).toBeGreaterThanOrEqual(-3);
      }
    }
  });
});

/** A small speaker or a phone: nothing under 400 Hz, nothing over 6 kHz. */
const SMALL_SPEAKER = { low: 400, high: 6000 } as const;
/** Under this loudest-400-ms level (dBFS) a bus is lost under the others on a small speaker, and the most (dB) one falls through it. */
const SMALL_SPEAKER_FLOOR = -50;
const SMALL_SPEAKER_LOSS = 10;
/** The most (dB) the engine's in-band level may sit under the median of the other buses'. */
const ENGINE_BAND_GAP = 6;

/** Each bus's reference sound at the default sliders: its loudest 400 ms (dBFS) before and after a 400 Hz-6 kHz band-pass. */
async function throughSmallSpeaker(): Promise<{ bus: string; full: number; heard: number }[]> {
  const butterworth = 20 * Math.log10(Math.SQRT1_2);
  return (await busReadings()).map((reading) => {
    const high = biquad(reading.samples, { type: HIGHPASS, frequency: SMALL_SPEAKER.low, gain: 0, q: butterworth }, reading.rate);
    const band = biquad(high, { type: LOWPASS, frequency: SMALL_SPEAKER.high, gain: 0, q: butterworth }, reading.rate);
    return { bus: reading.bus, full: reading.momentaryDb, heard: momentaryDb(band, reading.rate) + 20 * Math.log10(reading.gain) };
  });
}

describe("given each bus's reference sound at the default sliders through a 400 Hz-6 kHz band-pass", () => {
  it("when its loudest 400 ms is read, then each bus but the engine is at or over -50 dBFS and loses at most 10 dB", async () => {
    for (const { bus, full, heard } of await throughSmallSpeaker()) {
      if (bus === "engines") continue;
      expect(heard, `${bus} (dBFS)`).toBeGreaterThanOrEqual(SMALL_SPEAKER_FLOOR);
      expect(full - heard, `${bus}: loss (dB)`).toBeLessThanOrEqual(SMALL_SPEAKER_LOSS);
    }
  });

  todoRow(
    "when the engine's in-band level is read against the other buses', then it is within 6 dB of their median: a small speaker keeps the engine audible",
    "after the plan: the sedan engine's loudest 400 ms through the band-pass is -47.9 dBFS against -36.8 for the median of the other six buses, 11.2 dB under (bound 6 dB); the bass branch acts under about 500 Hz and does not reach it, so the engine's own harmonics above 400 Hz need lifting at the voice",
    async () => {
      const buses = await throughSmallSpeaker();
      const others = buses.filter((reading) => reading.bus !== "engines").map((reading) => reading.heard).sort((a, b) => a - b);
      const median = (others[(others.length - 1) >> 1]! + others[others.length >> 1]!) / 2;
      expect(median - buses.find((reading) => reading.bus === "engines")!.heard, "engine under the median of the other buses (dB)").toBeLessThanOrEqual(ENGINE_BAND_GAP);
    },
  );
});
