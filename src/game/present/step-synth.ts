import { Biquad, filtered, rngOf, scaledToPeak, whiteNoise } from "./ambient-dsp.ts";

/** What a step can sound like: one bank of rendered variations each. */
export const STEP_BANKS = ["gravel", "concrete", "sand", "carpet", "stone", "asphalt", "dirt"] as const;
export type StepBank = (typeof STEP_BANKS)[number];

/** The bank a ground surface (`SURFACE_IDS`) steps on: loose soft ground shares the dirt bank, cobbles the stone one. */
export const SURFACE_STEP_BANK: Readonly<Record<string, StepBank>> = { asphalt: "asphalt", concrete: "concrete", cobble: "stone", dirt: "dirt", gravel: "gravel", grass: "dirt", sand: "sand", mud: "dirt" };

/** Variations of each bank, chosen by a seeded draw at each step; a phone holds fewer. */
export const STEP_VARIATIONS = 4;
export const STEP_VARIATIONS_PHONE = 2;

/** The heel strike (s) the references' residual measure drops: a step's own thump and click live here. */
export const HEEL_S = 0.03;
/** The residual's band edges (Hz), the eight bands of `StepReference.shares`. */
export const STEP_EDGES = [60, 120, 250, 500, 1000, 2000, 4000, 8000, 11000] as const;

/**
 * What the owner's CC0 step recordings measure per surface (the per-step residual after `HEEL_S`, each file normalised to its 99.5th percentile, 60 Hz high-passed):
 * `shares` the percent of the residual's energy in each `STEP_EDGES` band, `decayS` the time its envelope takes to fall 20 dB from its peak, `grainsPerS` its envelope's
 * distinct grains a second, `heelDb` the first `HEEL_S`'s RMS over the residual's. `measured` false: no recording of the surface (dirt and grass), so these sit between
 * the sand and carpet ones.
 */
type StepReference = { shares: readonly number[]; decayS: number; grainsPerS: number; heelDb: number; measured: boolean };

export const STEP_REFERENCE: Readonly<Record<StepBank, StepReference>> = {
  gravel: { shares: [0, 0.1, 5.5, 19.1, 34.7, 27.3, 11.3, 2.1], decayS: 0.042, grainsPerS: 45, heelDb: 10.6, measured: true },
  concrete: { shares: [4.1, 20.3, 19.3, 14.6, 6.6, 12.2, 18.8, 4.2], decayS: 0.064, grainsPerS: 18, heelDb: 14.9, measured: true },
  sand: { shares: [9.4, 4.7, 5.2, 15.9, 18.9, 11.6, 23.2, 11.1], decayS: 0.198, grainsPerS: 0, heelDb: 2.3, measured: true },
  carpet: { shares: [69.5, 18.5, 3.3, 3.1, 3.3, 1.4, 0.7, 0.1], decayS: 0.072, grainsPerS: 0, heelDb: 9.5, measured: true },
  stone: { shares: [17.5, 10.4, 16.8, 29.4, 12.4, 8.1, 2.4, 3.1], decayS: 0.022, grainsPerS: 5, heelDb: 24.6, measured: true },
  asphalt: { shares: [1.6, 1.4, 1.7, 3.9, 8.4, 20.9, 51.3, 10.9], decayS: 0.04, grainsPerS: 5, heelDb: 20.6, measured: true },
  dirt: { shares: [4.7, 2.4, 5.4, 17.5, 26.8, 19.4, 17.2, 6.6], decayS: 0.09, grainsPerS: 22, heelDb: 6, measured: false },
};

/**
 * How a bank is made to match its reference: the residual's envelope decay (s to fall 20 dB), the heel's click (extra gain over the residual's start, decaying in `CLICK_TAU_S`),
 * the thump under it (pitch, decay, gain against the residual's unit RMS), how many grains a second break the residual up and what share of it they are, and the bank's peak (0..1).
 */
type StepVoicing = { decayS: number; attackS: number; clickGain: number; thumpHz: number; thumpTauS: number; thumpGain: number; grainRate: number; grainShare: number; peak: number };

const STEP_VOICING: Readonly<Record<StepBank, StepVoicing>> = {
  gravel: { decayS: 0.075, attackS: 0.0008, clickGain: 0, thumpHz: 275, thumpTauS: 0.005, thumpGain: 0.05, grainRate: 110, grainShare: 0.35, peak: 0.8 },
  concrete: { decayS: 0.09, attackS: 0.0008, clickGain: 4, thumpHz: 226, thumpTauS: 0.013, thumpGain: 0.4, grainRate: 40, grainShare: 0.12, peak: 1 },
  sand: { decayS: 0.24, attackS: 0.03, clickGain: 0, thumpHz: 100, thumpTauS: 0.08, thumpGain: 0, grainRate: 0, grainShare: 0, peak: 0.6 },
  carpet: { decayS: 0.17, attackS: 0.0008, clickGain: 0, thumpHz: 76, thumpTauS: 0.08, thumpGain: 0.45, grainRate: 0, grainShare: 0, peak: 0.6 },
  stone: { decayS: 0.03, attackS: 0.0008, clickGain: 12, thumpHz: 70, thumpTauS: 0.018, thumpGain: 1.5, grainRate: 0, grainShare: 0, peak: 1 },
  asphalt: { decayS: 0.04, attackS: 0.0008, clickGain: 4.5, thumpHz: 79, thumpTauS: 0.007, thumpGain: 0.6, grainRate: 0, grainShare: 0, peak: 1 },
  dirt: { decayS: 0.12, attackS: 0.005, clickGain: 0, thumpHz: 90, thumpTauS: 0.03, thumpGain: 0.1, grainRate: 50, grainShare: 0.15, peak: 0.7 },
};

/** A step's longest tail (s), whatever a surface's decay says. */
const MAX_STEP_S = 0.5;
/** A buffer's last 5 ms fade out, so a cut tail never clicks. */
const FADE_OUT_S = 0.005;
const CLICK_TAU_S = 0.004;
const GRAIN_TAU_S = 0.0015;
/** A grain's amplitude is drawn from `GRAIN_AMP_LOW` to 1: its mean is the middle. */
const GRAIN_AMP_LOW = 0.4;
const GRAIN_MEAN_AMP = (1 + GRAIN_AMP_LOW) / 2;
/** Band-pass selectivity of each residual band (two stages): an octave band's own width. */
const BAND_Q = Math.SQRT2;
/** A variation's thump pitch moves by up to this share either way. */
const THUMP_DETUNE = 0.06;
/** Points of the frequency grid the bands' leakage is summed over, and the multiplicative updates that fit the band gains to it. */
const GRID = 512;
const FIT_ROUNDS = 80;

/** Samples of a bank's buffer at `rate`. */
export function stepSamples(bank: StepBank, rate: number): number {
  return Math.round(Math.min(MAX_STEP_S, HEEL_S + 2.5 * STEP_VOICING[bank].decayS) * rate);
}

/** `Biquad.band(centre, BAND_Q, rate)` twice over: its power gain at `hz`. */
function bandPower(centre: number, hz: number, rate: number): number {
  const w0 = (2 * Math.PI * centre) / rate;
  const alpha = Math.sin(w0) / (2 * BAND_Q);
  const a0 = 1 + alpha;
  const a1 = (-2 * Math.cos(w0)) / a0;
  const a2 = (1 - alpha) / a0;
  const w = (2 * Math.PI * hz) / rate;
  const re = 1 + a1 * Math.cos(w) + a2 * Math.cos(2 * w);
  const im = a1 * Math.sin(w) + a2 * Math.sin(2 * w);
  const one = ((alpha / a0) ** 2 * (2 - 2 * Math.cos(2 * w))) / (re * re + im * im);
  return one * one;
}

/** Power gains of the eight band filters whose noise, summed, puts `shares` of its energy in the eight bands: each filter's skirts reach its neighbours, so the plain shares would overshoot. */
function bandWeights(shares: readonly number[], rate: number): Float64Array {
  const bands = shares.length;
  const spill = new Float64Array(bands * bands);
  const top = Math.min(rate / 2, STEP_EDGES[bands]!);
  for (let k = 0; k < GRID; k++) {
    const hz = ((k + 0.5) * top) / GRID;
    let into = 0;
    while (into < bands - 1 && hz >= STEP_EDGES[into + 1]!) into++;
    if (hz < STEP_EDGES[0]!) continue;
    for (let b = 0; b < bands; b++) spill[into * bands + b]! += bandPower(Math.sqrt(STEP_EDGES[b]! * STEP_EDGES[b + 1]!), hz, rate);
  }
  const weight = Float64Array.from(shares, (s) => Math.max(s, 1e-3));
  const heard = new Float64Array(bands);
  for (let round = 0; round < FIT_ROUNDS; round++) {
    for (let j = 0; j < bands; j++) {
      heard[j] = 0;
      for (let b = 0; b < bands; b++) heard[j]! += spill[j * bands + b]! * weight[b]!;
    }
    for (let b = 0; b < bands; b++) {
      let want = 0;
      let got = 0;
      for (let j = 0; j < bands; j++) {
        want += spill[j * bands + b]! * shares[j]!;
        got += spill[j * bands + b]! * heard[j]!;
      }
      weight[b]! *= want / Math.max(got, 1e-30);
    }
  }
  return weight;
}

/** Renders step `variation` of `bank` into `out` (length `stepSamples`): a heel thump and click over a residual of band-limited noise shaped to the reference's shares, decaying as it did and broken into grains. Seeded. Allocates: run once at load. */
export function renderStep(bank: StepBank, variation: number, rate: number, out: Float32Array): void {
  const v = STEP_VOICING[bank];
  const { shares } = STEP_REFERENCE[bank];
  const n = out.length;
  const rng = rngOf(0x5e7 + STEP_BANKS.indexOf(bank) * 131 + variation * 7919);
  const weights = bandWeights(shares, rate);
  const residual = new Float32Array(n);
  for (let band = 0; band < shares.length; band++) {
    if (shares[band]! <= 0) continue;
    const centre = Math.sqrt(STEP_EDGES[band]! * STEP_EDGES[band + 1]!);
    // Each band has noise of its own: bands cut from one noise would add coherently where their skirts overlap.
    const one = filtered(whiteNoise(n, rng), Biquad.band(centre, BAND_Q, rate), Biquad.band(centre, BAND_Q, rate));
    const gain = Math.sqrt(weights[band]!);
    for (let i = 0; i < n; i++) residual[i]! += one[i]! * gain;
  }
  let power = 0;
  for (let i = 0; i < n; i++) power += residual[i]! * residual[i]!;
  const unit = 1 / Math.sqrt(power / n);
  const tau = v.decayS / Math.LN10;
  const grains = new Float32Array(n);
  /** The grain train's expected level, so a step that happens to have few grains is not renormalised into spikes. */
  const mean = v.grainRate * GRAIN_MEAN_AMP * GRAIN_TAU_S;
  if (v.grainRate > 0) {
    for (let t = 0; ; ) {
      t += -Math.log(1 - rng()) / v.grainRate;
      const at = Math.round(t * rate);
      if (at >= n) break;
      const amp = GRAIN_AMP_LOW + (1 - GRAIN_AMP_LOW) * rng();
      for (let k = 0; at + k < n && k < 8 * GRAIN_TAU_S * rate; k++) grains[at + k]! += amp * Math.exp(-k / (GRAIN_TAU_S * rate));
    }
  }
  const hz = v.thumpHz * (1 + (rng() * 2 - 1) * THUMP_DETUNE);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const rise = Math.min(1, t / v.attackS);
    const env = (1 + v.clickGain * Math.exp(-t / CLICK_TAU_S)) * Math.exp(-Math.max(0, t - HEEL_S) / tau);
    const grain = v.grainRate > 0 ? 1 - v.grainShare + (v.grainShare * grains[i]!) / mean : 1;
    out[i] = rise * (residual[i]! * unit * env * grain + v.thumpGain * Math.sin(2 * Math.PI * hz * t) * Math.exp(-t / v.thumpTauS));
  }
  const fade = Math.round(FADE_OUT_S * rate);
  for (let k = 0; k < fade && k < n; k++) out[n - 1 - k]! *= k / fade;
  scaledToPeak(out, v.peak);
}

/** A step in place sounds at this share of a sprint's. */
const STILL_GAIN = 0.2;
/** A step fades from this far (m) on, and is at half this much (m) farther: the camera trails the player, so his own are well under full too. */
const NEAR_M = 1.275;
const REF_M = 1.7;
/** A step heard from farther than this (m) is dropped. */
export const STEP_HEARD_M = 25.5;

/** Loudness (0..1) of a step at a root speed (m/s): a shuffle in place is quiet, a walk about half, a sprint full; it rises with the speed. */
export function stepGain(speed: number, sprintSpeed: number): number {
  const share = Math.min(1, Math.max(0, speed / sprintSpeed));
  return STILL_GAIN + (1 - STILL_GAIN) * Math.sqrt(share);
}

/** Gain left of a step heard from `distance` m. */
export function stepDistanceGain(distance: number): number {
  const beyond = Math.max(0, distance - NEAR_M) / REF_M;
  return 1 / (1 + beyond * Math.sqrt(beyond));
}
