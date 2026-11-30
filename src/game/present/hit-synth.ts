import { TOP_SHARE } from "./ambient-dsp.ts";

export type SoundMat = "steel" | "fibreglass" | "glass" | "plastic" | "rubber" | "concrete" | "asphalt" | "gravel" | "sand" | "dirt" | "mud" | "grass" | "wood" | "hay" | "foliage" | "stone" | "water";

export const SOUND_MATS: readonly SoundMat[] = ["steel", "fibreglass", "glass", "plastic", "rubber", "concrete", "asphalt", "gravel", "sand", "dirt", "mud", "grass", "wood", "hay", "foliage", "stone", "water"];

export const MAT_INDEX: Record<SoundMat, number> = Object.fromEntries(SOUND_MATS.map((mat, at) => [mat, at])) as Record<SoundMat, number>;

/** The sample rate banks are rendered at: sharp hits keep their energy under 10 kHz, and half the rate is half the memory. */
export const BANK_RATE = 22050;
export const HIT_VARIATIONS = 3;
export type HitSize = 0 | 1 | 2;
export const HIT_SIZE_LIST: readonly HitSize[] = [0, 1, 2];

const SIZE_SECONDS = [0.12, 0.32, 0.8] as const;
/** Closing speeds (m/s) where a tick becomes a hit and a hit a crash. */
export const TICK_MAX = 2.5;
export const HIT_MAX = 9;
/** A pane that cracks or shatters on its own sounds as a glass-on-glass hit at these closing speeds (m/s): a hit-sized one, the crack, and a crash-sized one, the shatter. */
export const PANE_CRACK_IMPULSE = 8;
export const PANE_SHATTER_IMPULSE = 16;
/** Below this closing speed (m/s) nothing is heard. */
export const MIN_IMPULSE = 0.35;
const FULL_IMPULSE = 25;
const PEAK_AT_FULL = 0.9;
const LOUDNESS_EXPONENT = 0.6;
const REFERENCE_DISTANCE = 12;
const DISTANCE_EXPONENT = 1.3;
const CLEAR_CUTOFF_HZ = 20000;
const FAR_CUTOFF_FALL_M = 60;
const FAR_CUTOFF_FLOOR_HZ = 700;

export function hitSize(impulse: number): HitSize {
  return impulse < TICK_MAX ? 0 : impulse < HIT_MAX ? 1 : 2;
}

/** Peak level (0-1) of a hit at `impulse`; rises with it everywhere, so a bigger hit is never quieter. */
export function hitGain(impulse: number): number {
  const level = PEAK_AT_FULL * Math.pow(impulse / FULL_IMPULSE, LOUDNESS_EXPONENT);
  return level > PEAK_AT_FULL ? PEAK_AT_FULL : level;
}

/** Gain left of a sound heard from `distance` m. */
export function distanceGain(distance: number): number {
  return 1 / (1 + Math.pow(distance / REFERENCE_DISTANCE, DISTANCE_EXPONENT));
}

/** Lowpass cutoff (Hz) of a sound heard from `distance` m: air takes the top first. */
export function distanceCutoff(distance: number): number {
  const hz = CLEAR_CUTOFF_HZ * Math.exp(-distance / FAR_CUTOFF_FALL_M);
  return hz < FAR_CUTOFF_FLOOR_HZ ? FAR_CUTOFF_FLOOR_HZ : hz;
}

export function hitSamples(size: HitSize, rate: number): number {
  return Math.round(SIZE_SECONDS[size] * rate);
}

/** Two words mixed into one unsigned 32-bit hash. */
export function hash32(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 13;
  return h >>> 0;
}

/** xorshift32: the same sequence in every browser and in node. */
export class Rng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }
  next(): number {
    let x = this.state;
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    this.state = x;
    return x / 4294967296;
  }
  /** Log-uniform between `lo` and `hi`. */
  log(lo: number, hi: number): number {
    return lo * Math.pow(hi / lo, this.next());
  }
}

type Mode = readonly [hz: number, amp: number, tau: number];
type DebrisKind = "grit" | "ping" | "tinkle" | "rustle" | "splash" | "bubble";
interface Debris {
  kind: DebrisKind;
  level: number;
  lo: number;
  hi: number;
  /** Seconds over which the grain rate has fallen to a third. */
  tau: number;
  /** Grains a second at the start (a crash's). */
  rate: number;
  /** Shortest and longest ring (s) of one grain. */
  ping: readonly [number, number];
  /** Share of a rustle's amplitude that flutters. */
  rough: number;
}
interface Spec {
  /** 0 soft to 1 hard: how bright and sharp the contact is. */
  hard: number;
  /** Body note (Hz). */
  body: number;
  /** 0 ringing to 1 dead: how fast the body note dies. */
  damp: number;
  crack: readonly [number, number];
  ring: number;
  modes: readonly Mode[];
  debris: Debris | null;
}

const grit = (level: number, lo: number, hi: number, tau: number, rate: number, ping: readonly [number, number]): Debris => ({ kind: "grit", level, lo, hi, tau, rate, ping, rough: 0 });
const rustle = (level: number, lo: number, hi: number, tau: number, rough: number): Debris => ({ kind: "rustle", level, lo, hi, tau, rate: 0, ping: [0, 0], rough });

/** Engineering guesses, tuned against measured centroids and decays of the renders, not published constants. */
const SPEC: Record<SoundMat, Spec> = {
  steel: { hard: 1, body: 120, damp: 0.6, crack: [600, 3000], ring: 0.6, modes: [[135, 0.7, 0.04], [215, 0.6, 0.035], [330, 0.55, 0.03], [520, 0.5, 0.025], [800, 0.4, 0.02]], debris: null },
  fibreglass: { hard: 0.62, body: 100, damp: 0.75, crack: [450, 1500], ring: 0, modes: [], debris: null },
  glass: { hard: 0.95, body: 240, damp: 0.6, crack: [4000, 10500], ring: 0, modes: [], debris: null },
  plastic: { hard: 0.6, body: 180, damp: 0.7, crack: [1800, 6000], ring: 0.55, modes: [[720, 1, 0.05], [1480, 0.6, 0.035], [2400, 0.4, 0.02]], debris: null },
  rubber: { hard: 0.22, body: 85, damp: 0.9, crack: [400, 1800], ring: 0.08, modes: [[420, 1, 0.04]], debris: null },
  concrete: { hard: 0.7, body: 95, damp: 0.75, crack: [1200, 4500], ring: 0.35, modes: [[520, 1, 0.05], [1100, 0.7, 0.03], [2000, 0.5, 0.02]], debris: grit(0.3, 800, 4000, 0.25, 90, [0.0008, 0.0025]) },
  asphalt: { hard: 0.55, body: 80, damp: 0.8, crack: [800, 4200], ring: 0.12, modes: [[520, 1, 0.04], [1100, 0.6, 0.025]], debris: grit(0.35, 1000, 4500, 0.3, 90, [0.0008, 0.003]) },
  gravel: { hard: 0.4, body: 100, damp: 0.85, crack: [1200, 5000], ring: 0, modes: [], debris: grit(0.6, 1200, 5500, 0.4, 220, [0.0006, 0.002]) },
  sand: { hard: 0.15, body: 70, damp: 0.92, crack: [500, 2200], ring: 0, modes: [], debris: rustle(0.35, 400, 2200, 0.22, 0.4) },
  dirt: { hard: 0.35, body: 65, damp: 0.92, crack: [400, 2200], ring: 0, modes: [], debris: grit(0.55, 600, 4200, 0.22, 80, [0.001, 0.004]) },
  mud: { hard: 0.1, body: 55, damp: 0.96, crack: [200, 900], ring: 0, modes: [], debris: { kind: "bubble", level: 0.5, lo: 150, hi: 600, tau: 0.25, rate: 40, ping: [0.02, 0.05], rough: 0 } },
  grass: { hard: 0.1, body: 60, damp: 0.95, crack: [400, 1800], ring: 0, modes: [], debris: rustle(0.3, 500, 2600, 0.15, 0.7) },
  wood: { hard: 0.6, body: 150, damp: 0.6, crack: [700, 3200], ring: 0.85, modes: [[280, 1, 0.09], [640, 0.75, 0.06], [1150, 0.5, 0.04], [1900, 0.3, 0.03]], debris: grit(0.15, 2000, 5000, 0.15, 30, [0.002, 0.008]) },
  hay: { hard: 0.06, body: 50, damp: 0.97, crack: [200, 900], ring: 0, modes: [], debris: rustle(0.3, 200, 650, 0.25, 0.9) },
  foliage: { hard: 0.05, body: 45, damp: 0.97, crack: [500, 2500], ring: 0, modes: [], debris: rustle(0.35, 600, 3200, 0.3, 0.6) },
  stone: { hard: 0.92, body: 110, damp: 0.65, crack: [2000, 8500], ring: 0.35, modes: [[520, 1, 0.05], [1100, 0.6, 0.03]], debris: grit(0.25, 2000, 7000, 0.2, 50, [0.001, 0.004]) },
  water: { hard: 0.02, body: 90, damp: 0.95, crack: [400, 2000], ring: 0, modes: [], debris: { kind: "splash", level: 0.5, lo: 500, hi: 3800, tau: 0.3, rate: 60, ping: [0.02, 0.04], rough: 0.5 } },
};

/** The thud every hit opens with: the sub note (Hz, kept to `THUD_MIN_HZ`-`THUD_MAX_HZ`), how long it rings (s) and its level, by size: longer and lower the bigger the hit. */
const THUD_HZ = [105, 80, 58] as const;
const THUD_TAU = [0.03, 0.06, 0.22] as const;
const THUD_LEVEL = [0.4, 0.35, 0.3] as const;
/** How much louder the sub note is than the level the boom, rattle and the rest are set against, by size: a crash is deep. */
const SUB_GAIN = [1, 1, 1.5] as const;
/** The strike's share of the sub note's level: it falls quickly, so the loudest of the low end is the first of the sound. */
const STRIKE_SHARE = 1.2;
const THUD_MIN_HZ = 50;
const THUD_MAX_HZ = 120;
/** Over the sub note a panel's boom, where a real crash holds most of its weight: its note (Hz, kept to `BOOM_MIN_HZ`-`BOOM_MAX_HZ`), its ring (s) and its level against the thud's. */
const BOOM_HZ = [260, 200, 165] as const;
const BOOM_TAU = [0.025, 0.05, 0.09] as const;
const BOOM_LEVEL = [0.9, 1.9, 2.4] as const;
const BOOM_MIN_HZ = 120;
const BOOM_MAX_HZ = 350;
/** A car body's loose parts landing after a hit: this many short noise bursts over this long (s), by size (their band is the body's `parts`). */
const PARTS_BURSTS = [0, 8, 18] as const;
const PARTS_SPAN = [0, 0.2, 0.65] as const;
/** The body's long rattle under the boom, 120-500 Hz: its decay (s) and its level against the thud's, by size. */
const RATTLE_TAU = [0.04, 0.12, 0.25] as const;
const RATTLE_LEVEL = [0.3, 0.9, 1.3] as const;
/** Glass on anything but a car's steel thuds this much of a body's thud: its sound is the shatter. A car's steel hitting a window thuds in full. */
const GLASS_THUD = 1.5;
/** A car body's crunch is this much of itself where glass is in the pair: the shatter leads. */
const GLASS_CRUNCH = 0.25;
/** A car's steel hitting a window thuds this much harder than steel on steel: the glass's shatter would bury it. */
const WINDOW_THUD = 1.3;
/** The pane's own sound holds this much of the energy of the rest of a glass pair's buffer (the thud, the partner's sound), by role, so every partner and variation keeps one balance. */
const CRACK_ENERGY = 3;
const SHATTER_ENERGY = 2.2;
/** A car hitting a window thuds first (`WINDOW_THUD`): its pane sounds this much of a pane's own. */
const WINDOW_PANE = 0.32;
/** The thud a pane's shatter keeps of a hit's: the pane's crack or the hit that broke it already thudded. */
const SHATTER_THUD = 0.5;
/** A glass pair peaks at this share of what its hardness would: a pane is quieter than steel on steel (-5 dB). */
const GLASS_PEAK = 0.55;
/**
 * A pane's two sounds, one buffer each (`paneRole`), after the patent US 5,117,220 (a damped vibration near 200 Hz, then the shatter at lower energy) and real panes (a 187 Hz line under a bright break):
 * the crack is the hum (`HUM_HZ`, falling over `HUM_TAU`) with a crackle of tiny ticks (`CRACK_TICKS` over `CRACK_SPAN` s); the shatter opens with that hum and a sparser crackle (`LEAD` s, `LEAD_TICKS`), then shards (`SHARD_PIECES` over `SHARD_SPAN` s, mostly
 * 2-4 kHz: the real top is 8 kHz and over, the game's is lower) and the tinkle of the pieces falling, thinning over `TINKLE_TAU` s. A ring's pitch stays in its band, so the level of each band is its own constant.
 */
const TICK_BAND = [2150, 3800] as const;
const LOW_BAND = [2300, 3700] as const;
const HIGH_BAND = [4400, 6400] as const;
const AIR_BAND = [8300, 9400] as const;
const HUM_HZ = 190;
const HUM_TAU = [0.03, 0.07, 0.1] as const;
const HUM_AMP = [0.05, 0.02, 0.02] as const;
/** The break of a pane (glass on glass at crash size) is the one pane sound with a long, clear hum: it has the headroom in the top that a car's window crack lacks. */
const HUM_CRASH_AMP = 0.1;
const HUM_CRASH_TAU = 0.15;
const TICK_TAU = 0.0015;
const TICK_AMP = 0.5;
const CRACK_SPAN = [0.02, 0.05, 0.08] as const;
const CRACK_TICKS = [6, 18, 36] as const;
const CRACK_HIGH = 0.3;
/** The shatter's lead-in and pieces (`LEAD`...`TINKLE_PIECES`) are never read at size 1: glass on glass there is the crack. */
const LEAD = [0, 0.07, 0.1] as const;
const LEAD_TICKS = [0, 8, 12] as const;
const LEAD_AMP = 0.3;
const SHARD_SPAN = [0.015, 0.03, 0.05] as const;
const SHARD_PIECES = [30, 90, 160] as const;
const SHARD_TAU = 0.003;
const SHARD_LOW = 1;
const SHARD_HIGH = 0.3;
const SHARD_AIR = 0.12;
const AIR_PIECES = [4, 12, 20] as const;
const TINKLE_TAU = [0.03, 0.08, 0.2] as const;
const TINKLE_PIECES = [6, 24, 48] as const;
const TINKLE_PING_TAU = 0.008;
const TINKLE_LOW = 0.5;
const TINKLE_HIGH = 0.15;
/** What makes a glass pair's three variations differ: when the crackle runs (x its span), how many ticks and pieces, and where they ring (x their pitch), and how much of the top (4 kHz and over) they hold (x its level). */
const GLASS_VARIATION = [
  { time: 1.3, count: 1.25, pitch: 0.95, top: 0.8 },
  { time: 1, count: 1, pitch: 1, top: 1 },
  { time: 0.7, count: 0.75, pitch: 1.05, top: 1.25 },
] as const;
/** The low knock noise under the thud's note, as a share of its level. */
const KNOCK_SHARE = 0.35;
/** The material's own sound starts this long (s) after the thud, by size. */
const MATERIAL_LAG = [0.004, 0.007, 0.011] as const;
/** What a car's body is made of, as it crunches: the noise bursts of its crumple (how many by size, over how long (s), in which band (Hz)) and how much of the thud, boom and rattle each size keeps. Steel is the sheet metal of a bumper, a wheel or a frame; fibreglass the panels of most bodies: a dull crack and a clatter of loose bits, a lighter low end, no ring. */
interface Body {
  crumple: readonly [number, number, number];
  span: readonly [number, number, number];
  band: readonly [number, number];
  parts: readonly [number, number];
  thud: readonly [number, number, number];
  boom: readonly [number, number, number];
  rattle: readonly [number, number, number];
  /** How hard a crash of this body is squashed (`finish`): a lower knee rounds off more of its loudest peaks. */
  squash: number;
}
const BODY: Partial<Record<SoundMat, Body>> = {
  steel: { crumple: [2, 5, 9], span: [0.03, 0.08, 0.15], band: [450, 3000], parts: [500, 4000], thud: [1, 1, 1], boom: [1, 1, 1], rattle: [1, 1, 1], squash: 1 },
  fibreglass: { crumple: [6, 9, 26], span: [0.04, 0.1, 0.3], band: [300, 1400], parts: [300, 1500], thud: [0.4, 0.4, 1], boom: [0.8, 0.8, 0.9], rattle: [0.5, 0.5, 0.6], squash: 0.64 },
};
const CRACK_LEVEL = [1, 0.7, 0.5] as const;
const CRACK_TAU = [0.0025, 0.004, 0.006] as const;
const RING_LEVEL = [0.7, 1, 1] as const;
const RING_TAU = [0.6, 1, 1.5] as const;
const RING_PITCH = [1.08, 1, 0.9] as const;
const DEBRIS_LEVEL = [0.25, 0.7, 1] as const;
const DEBRIS_RATE = [0.3, 0.8, 1.2] as const;
const RING_AMP = 0.16;
const THUD_AMP = 0.5;
const CRACK_AMP = 0.6;
const CRUNCH_AMP = 0.3;
const MAX_GRAINS = 400;
/** A grain stops being drawn once its ring has fallen this far below its start (-80 dB). */
const RING_FLOOR = 1e-4;

function onePole(hz: number, rate: number): number {
  return 1 - Math.exp((-2 * Math.PI * hz) / rate);
}

/** Damped sine bursts at `hz` from sample `at`: r^n sin(wn) by recurrence, the same decay everywhere. */
export function ringAt(out: Float32Array, rate: number, at: number, hz: number, amp: number, tau: number): void {
  if (hz >= rate * TOP_SHARE || at >= out.length) return;
  const decay = Math.exp(-1 / (tau * rate));
  const w = (2 * Math.PI * hz) / rate;
  const c = 2 * decay * Math.cos(w);
  const d2 = decay * decay;
  let y2 = 0;
  let y1 = amp * decay * Math.sin(w);
  const end = Math.min(out.length, at + Math.ceil(tau * rate * -Math.log(RING_FLOOR)));
  if (at + 1 < out.length) out[at + 1]! += y1;
  for (let n = at + 2; n < end; n++) {
    const y = c * y1 - d2 * y2;
    out[n]! += y;
    y2 = y1;
    y1 = y;
  }
}

/** Band-limited noise of `dur` s from `t0` into `out`, decaying with `tau`, its level fluttering by `rough` (0 steady). */
export function noiseBand(out: Float32Array, rate: number, t0: number, dur: number, lo: number, hi: number, amp: number, tau: number, rng: Rng, rough: number): void {
  const at = Math.floor(t0 * rate);
  const n = Math.min(out.length - at, Math.floor(dur * rate));
  const high = onePole(hi, rate);
  const low = onePole(lo, rate);
  const flutter = onePole(70, rate);
  const scale = Math.min(12, Math.sqrt(((rate / 2) * 3) / Math.max(50, hi - lo)));
  const decay = Math.exp(-1 / (tau * rate));
  let a = 0;
  let b = 0;
  let base = 0;
  let wobble = 0;
  let env = amp * scale;
  for (let i = 0; i < n; i++) {
    a += high * (rng.next() * 2 - 1 - a);
    b += high * (a - b);
    base += low * (b - base);
    wobble += flutter * (rng.next() * 2 - 1 - wobble);
    const mod = rough > 0 ? 1 - rough + rough * Math.min(1, Math.abs(wobble) * 6) : 1;
    out[at + i]! += (b - base) * env * mod;
    env *= decay;
  }
}

/** A sine falling from `from` to `to` Hz (glide time constant `glide`) and dying with `tau`, from `t0`. */
export function thump(out: Float32Array, rate: number, t0: number, from: number, to: number, glide: number, tau: number, amp: number): void {
  const at = Math.floor(t0 * rate);
  const n = Math.min(out.length - at, Math.ceil(tau * rate * 7));
  let phase = 0;
  // exp(-t/glide) and exp(-t/tau) by recurrence: one multiply a sample each, not two exp calls.
  const glideStep = Math.exp(-1 / (glide * rate));
  const tauStep = Math.exp(-1 / (tau * rate));
  const twoPiOverRate = (2 * Math.PI) / rate;
  let glideEnv = 1;
  let tauEnv = 1;
  for (let i = 0; i < n; i++) {
    phase += twoPiOverRate * (to + (from - to) * glideEnv);
    const attack = i < 12 ? i / 12 : 1;
    out[at + i]! += Math.sin(phase) * amp * attack * tauEnv;
    glideEnv *= glideStep;
    tauEnv *= tauStep;
  }
}

/** A sine sweeping `from` to `to` Hz over `dur` s from `t0` under a smooth envelope. */
export function chirp(out: Float32Array, rate: number, t0: number, from: number, to: number, dur: number, amp: number): void {
  const at = Math.floor(t0 * rate);
  const n = Math.min(out.length - at, Math.floor(dur * rate));
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    phase += (2 * Math.PI * (from + (to - from) * u)) / rate;
    out[at + i]! += Math.sin(phase) * amp * Math.sin(Math.PI * u) * (1 - u);
  }
}

function crumple(out: Float32Array, rate: number, rng: Rng, count: number, amp: number, lo: number, hi: number, t0: number, span: number): void {
  for (let k = 0; k < count; k++) noiseBand(out, rate, t0 + rng.next() * span, 0.04, lo, hi, amp * (0.4 + 0.6 * rng.next()), 0.012, rng, 0);
}

function grains(out: Float32Array, rate: number, debris: Debris, size: HitSize, rng: Rng, t0: number): void {
  const seconds = Math.min(out.length / rate, t0 + debris.tau * 4);
  const perSecond = debris.rate * DEBRIS_RATE[size];
  const amp = debris.level * DEBRIS_LEVEL[size] * RING_AMP * 2;
  let t = t0;
  for (let count = 0; count < MAX_GRAINS; count++) {
    const lambda = perSecond * Math.exp(-(t - t0) / debris.tau);
    if (lambda < 1) return;
    t += -Math.log(1 - rng.next()) / lambda;
    if (t >= seconds) return;
    const level = amp * (0.3 + 0.7 * rng.next() * rng.next());
    const at = Math.floor(t * rate);
    if (debris.kind === "bubble") chirp(out, rate, t, rng.log(debris.lo, debris.hi), rng.log(debris.lo, debris.hi) * 2.5, rng.log(debris.ping[0], debris.ping[1]), level * 1.5);
    else ringAt(out, rate, at, rng.log(debris.lo, debris.hi), level, rng.log(debris.ping[0], debris.ping[1]));
  }
}

function debrisLayer(out: Float32Array, rate: number, debris: Debris, size: HitSize, rng: Rng, t0: number): void {
  const level = debris.level * DEBRIS_LEVEL[size];
  if (debris.kind === "rustle" || debris.kind === "splash") {
    noiseBand(out, rate, t0 + 0.004, debris.tau * 4, debris.lo, debris.hi, level * 0.45, debris.tau, rng, debris.rough);
    if (debris.kind === "splash") grains(out, rate, { ...debris, kind: "bubble", lo: 300, hi: 1200 }, size, rng, t0);
    return;
  }
  grains(out, rate, debris, size, rng, t0);
}

function ringLayer(out: Float32Array, rate: number, spec: Spec, partnerHard: number, size: HitSize, rng: Rng, t0: number): void {
  const level = RING_AMP * spec.ring * (0.3 + 0.7 * partnerHard) * RING_LEVEL[size];
  const stretch = (0.55 + 0.45 * partnerHard) * RING_TAU[size];
  const at = Math.floor(t0 * rate);
  for (let k = 0; k < spec.modes.length; k++) {
    const [hz, amp, tau] = spec.modes[k]!;
    ringAt(out, rate, at, hz * RING_PITCH[size] * (1 + (rng.next() - 0.5) * 0.05), level * amp, tau * stretch);
  }
}

/** The golden ratio's fractional part: stepping by it covers [0, 1) evenly whatever the count. */
const GOLDEN_STEP = 0.6180339887498949;

/**
 * `count` short rings (`tau` s) over `span` s from `t0`, their times and pitches spread evenly with a little jitter (so every variation holds the same balance of energy, whatever its count),
 * pitches log-spaced in `band` Hz (x `pitch`; stepped by the golden ratio's fractional part, which covers [0, 1) evenly whatever the count), the whole level `amp` (so a band's energy is `amp` squared however many rings share it); `fall` > 0 thins them out in time, the density falling to a third in `fall` s.
 */
function pings(out: Float32Array, rate: number, rng: Rng, t0: number, span: number, count: number, band: readonly [number, number], pitch: number, tau: number, amp: number, fall: number): void {
  if (count < 1 || amp <= 0) return;
  const gain = amp / Math.sqrt(count);
  const shrink = fall > 0 ? 1 - Math.exp(-span / fall) : 0;
  const start = rng.next();
  for (let k = 0; k < count; k++) {
    const u = (k + 0.3 + 0.4 * rng.next()) / count;
    const t = fall > 0 ? -fall * Math.log(1 - u * shrink) : span * u;
    const hz = pitch * band[0] * Math.pow(band[1] / band[0], (start + k * GOLDEN_STEP) % 1);
    ringAt(out, rate, Math.floor((t0 + t) * rate), hz, gain * (0.85 + 0.15 * rng.next()), tau);
  }
}

/** What a pane did, as a sound: it cracked (a hit on it, or its own crack) or it shattered (the break and the tinkle of the pieces). */
type PaneRole = "crack" | "shatter";

/** The role of glass `a` on `b` at `size`: a pane's own events are glass on glass, a crack at `PANE_CRACK_IMPULSE` (a hit) and a shatter at `PANE_SHATTER_IMPULSE` (a crash), a loose piece landing a smaller shatter; anything else hitting glass makes it crack. */
function paneRole(a: SoundMat, b: SoundMat, size: HitSize): PaneRole {
  if (a !== "glass" || b !== "glass") return "crack";
  return size === 1 ? "crack" : "shatter";
}

/** A pane's sound from `t0` on, by `role`, each variation with its own timing, counts and pitch, and each variation's hum its own pitch (the seeded `rng`). Adds to `out`. */
function glassBreak(out: Float32Array, rate: number, size: HitSize, variation: number, rng: Rng, t0: number, role: PaneRole): void {
  const v = GLASS_VARIATION[variation % GLASS_VARIATION.length]!;
  const crash = role === "shatter" && size === 2;
  ringAt(out, rate, Math.floor(t0 * rate), HUM_HZ * (0.9 + 0.2 * rng.next()), crash ? HUM_CRASH_AMP : HUM_AMP[size], crash ? HUM_CRASH_TAU : HUM_TAU[size]);
  if (role === "crack") {
    const span = CRACK_SPAN[size] * v.time;
    const ticks = Math.round(CRACK_TICKS[size] * v.count);
    pings(out, rate, rng, t0, span, ticks, TICK_BAND, v.pitch, TICK_TAU, TICK_AMP, 0);
    pings(out, rate, rng, t0, span, ticks, HIGH_BAND, v.pitch, TICK_TAU, CRACK_HIGH * v.top, 0);
    return;
  }
  const lead = LEAD[size] * v.time;
  pings(out, rate, rng, t0, lead, Math.round(LEAD_TICKS[size] * v.count), TICK_BAND, v.pitch, TICK_TAU, LEAD_AMP, 0);
  const at = t0 + lead;
  const pieces = Math.round(SHARD_PIECES[size] * v.count);
  pings(out, rate, rng, at, SHARD_SPAN[size], pieces, LOW_BAND, v.pitch, SHARD_TAU, SHARD_LOW, 0);
  pings(out, rate, rng, at, SHARD_SPAN[size], pieces, HIGH_BAND, v.pitch, SHARD_TAU, SHARD_HIGH * v.top, 0);
  pings(out, rate, rng, at, SHARD_SPAN[size], Math.round(AIR_PIECES[size] * v.count), AIR_BAND, v.pitch, SHARD_TAU, SHARD_AIR * v.top, 0);
  const fall = Math.round(TINKLE_PIECES[size] * v.count);
  pings(out, rate, rng, at + SHARD_SPAN[size], 4 * TINKLE_TAU[size], fall, LOW_BAND, v.pitch, TINKLE_PING_TAU, TINKLE_LOW, TINKLE_TAU[size]);
  pings(out, rate, rng, at + SHARD_SPAN[size], 4 * TINKLE_TAU[size], fall, HIGH_BAND, v.pitch, TINKLE_PING_TAU, TINKLE_HIGH * v.top, TINKLE_TAU[size]);
}

/** A soft pair's peak is this floor and a hard one's is the floor plus the span: hay on hay is not as loud as steel on steel. */
const PAIR_LEVEL_FLOOR = 0.35;
const PAIR_LEVEL_SPAN = 0.65;

/** Levels `out` to peak `level` and fades its end; `squash` (a share of the peak, 0 for none) first rounds off the loudest peaks: a car's crash is squashed so that its strongest few milliseconds (the sub note, the boom and the first bursts landing together) do not set a peak the rest of it cannot reach. */
export function finish(out: Float32Array, rate: number, level: number, squash: number): void {
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]!));
  if (squash > 0 && peak > 0) {
    const knee = squash * peak;
    peak = 0;
    for (let i = 0; i < out.length; i++) {
      out[i] = knee * Math.tanh(out[i]! / knee);
      peak = Math.max(peak, Math.abs(out[i]!));
    }
  }
  const fade = Math.max(Math.floor(0.012 * rate), Math.floor(out.length * 0.1));
  const gain = peak > 0 ? level / peak : 0;
  for (let i = 0; i < out.length; i++) {
    const left = out.length - i;
    out[i]! *= gain * (left < fade ? Math.sin((Math.PI / 2) * (left / fade)) : 1);
  }
}

/** Renders one hit of `a` on `b` into `out` (zeroed, `hitSamples(size, rate)` long), its peak set by how hard the pair is: a low thud first, then the material's sound (a car body's crunch, a glass shatter, a ground's grit), at every size. */
export function renderHit(a: SoundMat, b: SoundMat, size: HitSize, variation: number, rate: number, out: Float32Array): void {
  const first = SPEC[a];
  const second = SPEC[b];
  const rng = new Rng(hash32(hash32(MAT_INDEX[a] * SOUND_MATS.length + MAT_INDEX[b], size * 8 + variation), 0x5eed1));
  out.fill(0);
  const hard = Math.sqrt(first.hard * second.hard);
  const damp = Math.max(first.damp, second.damp);
  // A car's body is steel (a bumper, a wheel, the frame) or fibreglass (its panels); a pair of the same kind crunches once, a mixed pair both ways at less.
  const bodies = [BODY[a], b === a ? undefined : BODY[b]].filter((body): body is Body => body !== undefined);
  const car = bodies.length > 0;
  const mean = (pick: (body: Body) => number): number => (car ? bodies.reduce((sum, body) => sum + pick(body), 0) / bodies.length : 1);
  const hasGlass = a === "glass" || b === "glass";
  const glass = hasGlass && !car;
  const lag = MATERIAL_LAG[size];
  const spread = 0.85 + 0.3 * rng.next();
  const sub = Math.min(THUD_MAX_HZ, Math.max(THUD_MIN_HZ, THUD_HZ[size] * Math.sqrt(Math.sqrt(first.body * second.body) / 100) * spread));
  const thudTau = THUD_TAU[size] * (1.3 - 0.5 * damp);
  // A panel's lighter thud is for panel on panel and ground; a window's shatter would bury it, so a window meets a full one.
  const thud = THUD_AMP * THUD_LEVEL[size] * (hasGlass ? 1 : mean((body) => body.thud[size]!)) * (glass ? GLASS_THUD : 1) * (car && hasGlass ? WINDOW_THUD : 1) * (hasGlass && paneRole(a, b, size) === "shatter" ? SHATTER_THUD : 1);
  const deep = thud * (hasGlass ? 1 : SUB_GAIN[size]);
  thump(out, rate, 0, sub * 1.5, sub, 0.02, thudTau, deep);
  // The strike itself: the same note, quick to fall, so the loudest of the low end is the first of the sound.
  thump(out, rate, 0, sub * 1.8, sub * 1.1, 0.012, thudTau * 0.3, deep * STRIKE_SHARE);
  const boom = Math.min(BOOM_MAX_HZ, Math.max(BOOM_MIN_HZ, BOOM_HZ[size] * Math.sqrt(Math.sqrt(first.body * second.body) / 100) * spread));
  thump(out, rate, 0, boom * 1.1, boom, 0.015, BOOM_TAU[size] * (1.3 - 0.5 * damp), thud * BOOM_LEVEL[size] * mean((body) => body.boom[size]!));
  noiseBand(out, rate, 0, 3 * thudTau, 50, 260, deep * KNOCK_SHARE, thudTau, rng, 0);
  noiseBand(out, rate, lag, 4 * RATTLE_TAU[size], 260, 520, thud * RATTLE_LEVEL[size] * mean((body) => body.rattle[size]!), RATTLE_TAU[size], rng, 0);
  const sharper = first.hard >= second.hard ? first : second;
  if (hard > 0.05 && !hasGlass) noiseBand(out, rate, lag, 0.03, sharper.crack[0], sharper.crack[1] * (0.5 + 0.5 * hard), CRACK_AMP * Math.pow(hard, 1.3) * CRACK_LEVEL[size], CRACK_TAU[size], rng, 0);
  const crunch = CRUNCH_AMP * (hasGlass ? GLASS_CRUNCH : 1);
  if (size > 0) noiseBand(out, rate, lag, 0.15, 250, 3200, crunch * (0.3 + 0.7 * hard) * (size === 2 ? 1 : 0.4), 0.07, rng, 0);
  if (car) {
    for (const body of bodies) {
      crumple(out, rate, rng, body.crumple[size]!, crunch * hard * (bodies.length > 1 ? 0.7 : 1), body.band[0], body.band[1], lag, body.span[size]!);
      if (size > 0) crumple(out, rate, rng, PARTS_BURSTS[size], crunch * hard * 0.25, body.parts[0], body.parts[1], lag + 0.05, PARTS_SPAN[size]);
    }
  } else if (size > 0 && hard > 0.4 && !hasGlass) crumple(out, rate, rng, size === 2 ? 5 : 2, crunch * hard, 600, 4000, lag, 0.15);
  // A pane's own sound is the pane's (`glassBreak`): the partner's ring and grit would only move the balance of its top.
  if (!hasGlass) {
    ringLayer(out, rate, first, second.hard, size, rng, lag);
    ringLayer(out, rate, second, first.hard, size, rng, lag);
    if (first.debris !== null) debrisLayer(out, rate, first.debris, size, rng, lag);
    if (second.debris !== null) debrisLayer(out, rate, second.debris, size, rng, lag);
  }
  if (hasGlass) {
    // The pane's own sound is set against the rest of the buffer's energy, so every partner and variation holds the same balance.
    const role = paneRole(a, b, size);
    const pane = new Float32Array(out.length);
    glassBreak(pane, rate, size, variation, rng, lag, role);
    let rest = 0;
    let broken = 0;
    for (let i = 0; i < out.length; i++) {
      rest += out[i]! * out[i]!;
      broken += pane[i]! * pane[i]!;
    }
    const gain = broken > 0 ? Math.sqrt(((role === "crack" ? CRACK_ENERGY : SHATTER_ENERGY) * (car ? WINDOW_PANE : 1) * rest) / broken) : 0;
    for (let i = 0; i < out.length; i++) out[i]! += pane[i]! * gain;
  }
  finish(out, rate, (PAIR_LEVEL_FLOOR + PAIR_LEVEL_SPAN * hard) * (hasGlass ? GLASS_PEAK : 1), car && size === 2 ? mean((part) => part.squash) : 0);
}

type ScrapeKind = number;
export const SCRAPE_KINDS = 8;
/** Steel on paving: a grind. Steel on loose ground: a crunch. Steel on steel: a scratch. */
const KIND_GRIND = 0;
const KIND_CRUNCH = 1;
const KIND_RUMBLE = 2;
const KIND_SKID = 3;
const KIND_GLASS = 4;
const KIND_RUSTLE = 5;
const KIND_CREAK = 6;
const KIND_SCRATCH = 7;

const LOOSE: Partial<Record<SoundMat, true>> = { gravel: true, sand: true, dirt: true, mud: true };
const VEGETATION: Partial<Record<SoundMat, true>> = { hay: true, foliage: true, grass: true, water: true };

/** The sides of a car's panels: two of them sliding on each other scratch. */
const PANEL: Partial<Record<SoundMat, true>> = { steel: true, fibreglass: true, plastic: true };

/** Which loop two sliding materials grind with. */
export function scrapeKind(a: SoundMat, b: SoundMat): ScrapeKind {
  if (a === "glass" || b === "glass") return KIND_GLASS;
  if (VEGETATION[a] === true || VEGETATION[b] === true) return KIND_RUSTLE;
  if (a === "wood" || b === "wood") return KIND_CREAK;
  if (a === "rubber" || b === "rubber") return LOOSE[a] === true || LOOSE[b] === true ? KIND_RUMBLE : KIND_SKID;
  if (PANEL[a] === true && PANEL[b] === true) return KIND_SCRATCH;
  return LOOSE[a] === true || LOOSE[b] === true ? KIND_CRUNCH : KIND_GRIND;
}

interface ScrapeSpec {
  bed: readonly [lo: number, hi: number, level: number];
  /** Share of the bed's level that flutters (0 steady, 1 breaks up fully). */
  flutter: number;
  rumble: number;
  stick: { count: number; lo: number; hi: number; tau: number; level: number };
  /** Grains a second, their band (Hz) and level; `burst`: each is a very short unpitched noise burst (a grain of gravel) instead of a ringing sine. */
  grit: { rate: number; lo: number; hi: number; level: number; burst?: boolean };
  /** Cutoff (Hz) at full speed, and the gain at full speed and force. */
  cutoff: number;
  gain: number;
}

const NO_STICK = { count: 0, lo: 0, hi: 0, tau: 0, level: 0 } as const;

/** The band (Hz) of a sliding sound's low body: nothing under it, where a loop's noise ran as a sub-bass "static" the length of a drag. */
const RUMBLE_BAND = [220, 480] as const;

const SCRAPE: Record<number, ScrapeSpec> = {
  [KIND_GRIND]: { bed: [250, 1700, 0.25], flutter: 0.8, rumble: 0.45, stick: NO_STICK, grit: { rate: 120, lo: 500, hi: 1500, level: 0.3 }, cutoff: 4500, gain: 0.55 },
  [KIND_CRUNCH]: { bed: [150, 1000, 0.2], flutter: 0.6, rumble: 0.5, stick: NO_STICK, grit: { rate: 300, lo: 1000, hi: 3500, level: 0.6, burst: true }, cutoff: 6000, gain: 0.42 },
  [KIND_RUMBLE]: { bed: [300, 1600, 0.1], flutter: 0.5, rumble: 0.5, stick: NO_STICK, grit: { rate: 260, lo: 800, hi: 3500, level: 0.25 }, cutoff: 2500, gain: 0.55 },
  [KIND_SKID]: { bed: [1500, 5500, 0.14], flutter: 0.5, rumble: 0.08, stick: { count: 14, lo: 700, hi: 1500, tau: 0.03, level: 0.25 }, grit: { rate: 0, lo: 0, hi: 0, level: 0 }, cutoff: 6000, gain: 0.35 },
  [KIND_GLASS]: { bed: [3000, 9500, 0.12], flutter: 0.5, rumble: 0, stick: { count: 30, lo: 3500, hi: 8000, tau: 0.008, level: 0.35 }, grit: { rate: 160, lo: 4000, hi: 9500, level: 0.3 }, cutoff: 11000, gain: 0.3 },
  [KIND_RUSTLE]: { bed: [600, 4500, 0.2], flutter: 0.5, rumble: 0, stick: NO_STICK, grit: { rate: 140, lo: 1500, hi: 4500, level: 0.15 }, cutoff: 4500, gain: 0.35 },
  [KIND_CREAK]: { bed: [500, 3000, 0.1], flutter: 0.5, rumble: 0.05, stick: { count: 10, lo: 300, hi: 1200, tau: 0.03, level: 0.4 }, grit: { rate: 40, lo: 1500, hi: 4000, level: 0.1 }, cutoff: 4000, gain: 0.35 },
  [KIND_SCRATCH]: { bed: [900, 3000, 0.25], flutter: 0.9, rumble: 0.12, stick: NO_STICK, grit: { rate: 90, lo: 1500, hi: 3500, level: 0.2 }, cutoff: 5000, gain: 0.75 },
};

export function scrapeCutoff(kind: ScrapeKind): number {
  return SCRAPE[kind]!.cutoff;
}

export function scrapeGain(kind: ScrapeKind): number {
  return SCRAPE[kind]!.gain;
}

const SCRAPE_SECONDS = 1;
export const SCRAPE_VARIATIONS = 2;

export function scrapeSamples(rate: number): number {
  return Math.round(SCRAPE_SECONDS * rate);
}

/** Wraps a ringing event past the loop's end back to its start, so the loop has no seam. */
function loopRing(out: Float32Array, rate: number, at: number, hz: number, amp: number, tau: number, scratch: Float32Array): void {
  ringAt(scratch, rate, at, hz, amp, tau);
  const end = Math.min(scratch.length, at + Math.ceil(tau * rate * -Math.log(RING_FLOOR)));
  for (let i = at; i < end; i++) {
    out[i < out.length ? i : i - out.length]! += scratch[i]!;
    scratch[i] = 0;
  }
}

/** A grain of gravel: an unpitched noise burst this long (s), dying with this time constant (s). */
const GRAIN_S = 0.004;
const GRAIN_TAU = 0.001;

/** A grain at sample `at`, wrapped past the loop's end back to its start like a ring. */
function loopGrain(out: Float32Array, rate: number, at: number, lo: number, hi: number, amp: number, rng: Rng, scratch: Float32Array): void {
  noiseBand(scratch, rate, at / rate, GRAIN_S, lo, hi, amp, GRAIN_TAU, rng, 0);
  const end = Math.min(scratch.length, at + Math.ceil(GRAIN_S * rate));
  for (let i = at; i < end; i++) {
    out[i < out.length ? i : i - out.length]! += scratch[i]!;
    scratch[i] = 0;
  }
}

/** Renders one seamless second of a sliding sound into `out` (`scrapeSamples` long), peak 1: a noise bed, a low rumble, stick-slip bursts and grit. */
export function renderScrapeLoop(kind: ScrapeKind, variation: number, rate: number, out: Float32Array): void {
  const spec = SCRAPE[kind]!;
  const rng = new Rng(hash32(0x5c4a9e + kind, variation + 1));
  const n = out.length;
  const pass = new Float32Array(n * 2);
  noiseBand(pass, rate, 0, 2 * SCRAPE_SECONDS, spec.bed[0], spec.bed[1], spec.bed[2], 1e9, rng, spec.flutter);
  if (spec.rumble > 0) noiseBand(pass, rate, 0, 2 * SCRAPE_SECONDS, RUMBLE_BAND[0], RUMBLE_BAND[1], spec.rumble, 1e9, rng, 0.8);
  for (let i = 0; i < n; i++) out[i] = pass[n + i]!;
  const tail = new Float32Array(n * 2);
  const { stick, grit: pits } = spec;
  for (let k = 0; k < stick.count; k++) {
    const at = Math.floor(((k + 0.3 * rng.next()) / stick.count) * n);
    loopRing(out, rate, at, rng.log(stick.lo, stick.hi), stick.level * (0.4 + 0.6 * rng.next()), stick.tau * (0.6 + 0.8 * rng.next()), tail);
  }
  const grains = Math.round(pits.rate * SCRAPE_SECONDS);
  for (let k = 0; k < grains; k++) {
    const at = Math.floor(rng.next() * n);
    const amp = pits.level * (0.3 + 0.7 * rng.next() * rng.next());
    if (pits.burst === true) loopGrain(out, rate, at, pits.lo, pits.hi, amp, rng, tail);
    else loopRing(out, rate, at, rng.log(pits.lo, pits.hi), amp, rng.log(0.0008, 0.003), tail);
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]!));
  const gain = peak > 0 ? 1 / peak : 0;
  for (let i = 0; i < n; i++) out[i]! *= gain;
}

/** The sides a recorded hit always has: a car's steel or fibreglass or glass, a tyre's rubber. Every pair with one of them has its own bank; other pairs borrow. */
const BODY_SIDES: Partial<Record<SoundMat, true>> = { steel: true, fibreglass: true, rubber: true, glass: true };
/** Fibreglass has a row of its own only against a partner at least this hard (or another car side): a panel on hay, sand or water borrows the steel row of that surface, to keep the bank's memory. */
const PANEL_OWN_HARD = 0.3;

/** The bank pair that sounds for `a` on `b`: itself when a car's side is in it (a panel's only against a hard enough partner, `PANEL_OWN_HARD`; on softer ground it takes the steel row), else a rubber thump with the harder of the two. */
export function bankKey(a: SoundMat, b: SoundMat): readonly [SoundMat, SoundMat] {
  const ownRow = (side: SoundMat, other: SoundMat): boolean => BODY_SIDES[side] === true && (side !== "fibreglass" || BODY_SIDES[other] === true || SPEC[other].hard >= PANEL_OWN_HARD);
  if (ownRow(a, b) || ownRow(b, a)) return MAT_INDEX[a] <= MAT_INDEX[b] ? [a, b] : [b, a];
  // A panel on soft ground crumples and clatters as steel does there, only softer: it takes the steel row of that surface.
  if (a === "fibreglass") return bankKey("steel", b);
  if (b === "fibreglass") return bankKey("steel", a);
  return bankKey("rubber", SPEC[a].hard >= SPEC[b].hard ? a : b);
}

