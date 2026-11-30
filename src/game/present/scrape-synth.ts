import { hash32, noiseBand, RING_FLOOR, Rng, ringAt, type SoundMat } from "./hit-synth.ts";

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
  grit: { perSecond: number; lo: number; hi: number; level: number; burst?: boolean };
  /** Cutoff (Hz) at full speed, and the gain at full speed and force. */
  cutoff: number;
  gain: number;
}

const NO_STICK = { count: 0, lo: 0, hi: 0, tau: 0, level: 0 } as const;

/** The band (Hz) of a sliding sound's low body: nothing under it, where a loop's noise ran as a sub-bass "static" the length of a drag. */
const RUMBLE_BAND = [220, 480] as const;

const SCRAPE: Record<number, ScrapeSpec> = {
  [KIND_GRIND]: { bed: [250, 1700, 0.25], flutter: 0.8, rumble: 0.45, stick: NO_STICK, grit: { perSecond: 120, lo: 500, hi: 1500, level: 0.3 }, cutoff: 4500, gain: 0.55 },
  [KIND_CRUNCH]: { bed: [150, 1000, 0.2], flutter: 0.6, rumble: 0.5, stick: NO_STICK, grit: { perSecond: 300, lo: 1000, hi: 3500, level: 0.6, burst: true }, cutoff: 6000, gain: 0.42 },
  [KIND_RUMBLE]: { bed: [300, 1600, 0.1], flutter: 0.5, rumble: 0.5, stick: NO_STICK, grit: { perSecond: 260, lo: 800, hi: 3500, level: 0.25 }, cutoff: 2500, gain: 0.55 },
  [KIND_SKID]: { bed: [1500, 5500, 0.14], flutter: 0.5, rumble: 0.08, stick: { count: 14, lo: 700, hi: 1500, tau: 0.03, level: 0.25 }, grit: { perSecond: 0, lo: 0, hi: 0, level: 0 }, cutoff: 6000, gain: 0.35 },
  [KIND_GLASS]: { bed: [3000, 9500, 0.12], flutter: 0.5, rumble: 0, stick: { count: 30, lo: 3500, hi: 8000, tau: 0.008, level: 0.35 }, grit: { perSecond: 160, lo: 4000, hi: 9500, level: 0.3 }, cutoff: 11000, gain: 0.3 },
  [KIND_RUSTLE]: { bed: [600, 4500, 0.2], flutter: 0.5, rumble: 0, stick: NO_STICK, grit: { perSecond: 140, lo: 1500, hi: 4500, level: 0.15 }, cutoff: 4500, gain: 0.35 },
  [KIND_CREAK]: { bed: [500, 3000, 0.1], flutter: 0.5, rumble: 0.05, stick: { count: 10, lo: 300, hi: 1200, tau: 0.03, level: 0.4 }, grit: { perSecond: 40, lo: 1500, hi: 4000, level: 0.1 }, cutoff: 4000, gain: 0.35 },
  [KIND_SCRATCH]: { bed: [900, 3000, 0.25], flutter: 0.9, rumble: 0.12, stick: NO_STICK, grit: { perSecond: 90, lo: 1500, hi: 3500, level: 0.2 }, cutoff: 5000, gain: 0.75 },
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
  const grains = Math.round(pits.perSecond * SCRAPE_SECONDS);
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
