import { BANK_RATE, chirp, finish, hash32, noiseBand, Rng, ringAt, thump } from "./hit-synth.ts";

/** The one-shots the game's effects ask for: sparks, scratch strokes, dents and crush, part snaps, bodies on a surface, suspension and hinges. */
export const EFFECT = { spark: 0, scratch: 1, bend: 2, snap: 3, thudHard: 4, thudLoose: 5, thudSoft: 6, squeak: 7, rattle: 8, knock: 9, creak: 10, dink: 11 } as const;
export const EFFECT_KINDS = 12;

/** Seconds each kind lasts. */
const SECONDS = [0.08, 0.15, 0.35, 0.2, 0.25, 0.25, 0.25, 0.22, 0.25, 0.2, 0.35, 0.25] as const;

/** The kinds with nothing above 5 kHz are rendered at half the bank's rate: the bank holds a fixed memory, and half the rate is half the bytes. */
const DULL = [false, false, true, false, true, true, true, false, true, true, true, false] as const;

/** Peak (0-1) of each kind at full strength: a hit at 25 m/s peaks at 0.9, so suspension and hinge sounds, and the bump stop's knock, sit under the lightest hit's. */
export const EFFECT_PEAK = [0.35, 0.3, 0.45, 0.6, 0.5, 0.5, 0.45, 0.12, 0.14, 0.22, 0.1, 0.16] as const;

/** Sample rate of a kind's buffer. */
export function effectRate(kind: number): number {
  return DULL[kind] === true ? BANK_RATE / 2 : BANK_RATE;
}

/** Samples of a kind's buffer at `effectRate`. */
export function effectSamples(kind: number): number {
  return Math.round(SECONDS[kind]! * effectRate(kind));
}

type Render = (out: Float32Array, rng: Rng, rate: number) => void;

/** The delay (s) of a spark's second, higher ping: a shower is two or three ticks, not one. */
const SPARK_ECHO_S = 0.015;

const spark: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.08, 3000, 9000, 1, 0.012, rng, 0);
  ringAt(out, rate, 0, rng.log(4000, 5000), 0.5, 0.01);
  ringAt(out, rate, Math.floor(SPARK_ECHO_S * rate), rng.log(5500, 7000), 0.35, 0.008);
};

const scratch: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.15, 1200, 3800, 1, 0.07, rng, 0.6);
  chirp(out, rate, 0, rng.log(1500, 1900), rng.log(2500, 3000), 0.12, 0.3);
};

const bend: Render = (out, rng, rate) => {
  for (let k = 0; k < 6; k++) {
    const at = Math.floor((k * 0.05 + 0.01 * rng.next()) * rate);
    ringAt(out, rate, at, 300 + 80 * k + 80 * rng.next(), 0.5 + 0.5 * rng.next(), 0.02);
    noiseBand(out, rate, at / rate, 0.04, 400, 1500, 0.25, 0.015, rng, 0);
  }
  thump(out, rate, 0, 150, 90, 0.08, 0.08, 0.3);
};

const snap: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.1, 800, 5000, 1, 0.006, rng, 0);
  ringAt(out, rate, 0, rng.log(1000, 1300), 0.6, 0.03);
  ringAt(out, rate, 0, rng.log(2200, 2600), 0.4, 0.02);
  thump(out, rate, 0, 180, 110, 0.03, 0.05, 0.4);
};

/** A body on a surface: a low thump and a band of body noise held between 60 and 500 Hz (the rest a faint upper click, as a recorded body's), brighter on paving and duller on grass. */
function thud(body: readonly [number, number], noise: number, ring: number, click: number): Render {
  return (out, rng, rate) => {
    thump(out, rate, 0, 130, 75, 0.03, 0.05, 1);
    noiseBand(out, rate, 0, 0.22, body[0], body[1], noise, 0.04, rng, 0);
    noiseBand(out, rate, 0, 0.05, 500, 1600, click, 0.01, rng, 0);
    if (ring > 0) ringAt(out, rate, 0, rng.log(200, 280), ring, 0.05);
  };
}

const squeak: Render = (out, rng, rate) => {
  chirp(out, rate, 0, rng.log(1600, 1900), rng.log(2300, 2700), 0.2, 1);
  chirp(out, rate, 0.03, rng.log(3300, 3600), rng.log(2800, 3100), 0.18, 0.35);
  noiseBand(out, rate, 0, 0.22, 2000, 5000, 0.08, 0.12, rng, 0.5);
};

const rattle: Render = (out, rng, rate) => {
  for (let k = 0; k < 4; k++) {
    const at = Math.floor((0.02 + k * 0.055 + 0.02 * rng.next()) * rate);
    noiseBand(out, rate, at / rate, 0.03, 300, 1800, 0.6 + 0.4 * rng.next(), 0.008, rng, 0);
    ringAt(out, rate, at, rng.log(220, 700), 0.5, 0.012);
  }
};

const knock: Render = (out, rng, rate) => {
  thump(out, rate, 0, 120, 70, 0.04, 0.05, 1);
  noiseBand(out, rate, 0, 0.05, 200, 900, 0.5, 0.01, rng, 0);
  ringAt(out, rate, 0, rng.log(300, 380), 0.4, 0.04);
};

const creak: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.35, 800, 2500, 0.15, 0.2, rng, 0.8);
  for (let k = 0; k < 7; k++) {
    const at = Math.floor((0.02 + k * 0.045 + 0.02 * rng.next()) * rate);
    ringAt(out, rate, at, 600 + 100 * k + 100 * rng.next(), 0.4 + 0.6 * rng.next(), 0.012);
  }
};

const dink: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.02, 2000, 6000, 0.6, 0.003, rng, 0);
  ringAt(out, rate, 0, rng.log(2300, 2600), 1, 0.06);
  ringAt(out, rate, 0, rng.log(3500, 3900), 0.6, 0.04);
  ringAt(out, rate, 0, rng.log(1400, 1600), 0.5, 0.08);
};

const RENDER: readonly Render[] = [spark, scratch, bend, snap, thud([120, 480], 0.5, 0.3, 0.5), thud([90, 360], 0.5, 0, 0.3), thud([80, 260], 0.4, 0, 0.18), squeak, rattle, knock, creak, dink];

/** Renders effect `kind` into `out` (`effectSamples(kind)` long, zeroed, at `effectRate(kind)`), peak 1. */
export function renderEffect(kind: number, out: Float32Array): void {
  RENDER[kind]!(out, new Rng(hash32(0xe5fec7, kind + 1)), effectRate(kind));
  finish(out, effectRate(kind), 1, 0);
}
