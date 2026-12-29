import { distanceGain } from "./hit-synth.ts";
import { MARK_SLIP } from "./engine-marks.ts";

/** The bus sits this far under the Music slider, since the music masters run hot. The slider goes to 1 like the others. */
const MUSIC_TRIM = 0.8;
/** How far the player's engine at full load pulls the music down: x(1 - 0.35). */
const ENGINE_DUCK_DEPTH = 0.35;
/** The slow-mo lowpass on the engine bus: closed to `SLOWMO_FLOOR_HZ` at standstill, open (20 kHz) at normal speed, following the square root of the rate. */
const SLOWMO_FLOOR_HZ = 700;
const SLOWMO_SPAN_HZ = 19300;

/**
 * The engine bus gain at a full slider. The engine law plays a voice at most -12 dBFS peak (`MOTOR_OUTPUT_GAIN`) and an idling or cruising one 3-18 dB under it, so the
 * default slider needs this lift for the player's engine to read at the other buses' level (-29.6 dBFS before the master chain).
 */
const ENGINE_FULL_GAIN = 2.5;

/** The engine bus gain: the slider (0..1), linear to `ENGINE_FULL_GAIN`. */
export function engineBusGain(volume: number): number {
  return Math.min(1, Math.max(0, volume)) * ENGINE_FULL_GAIN;
}

/**
 * Master chain: an EQ, then a gentle glue compressor (2:1, wide soft knee), a peak limiter, then a ceiling no sample passes. A browser
 * compressor adds make-up gain (about +3.6 dB for `MASTER_GLUE`), of which `GLUE_TRIM` takes back 4.7 dB: the master is net 1.1 dB quieter.
 */
export const MASTER_GLUE = { threshold: -12, knee: 12, ratio: 2, attack: 0.02, release: 0.3 } as const;
/** The trim sits 1.1 dB under the make-up gain's 3.6 (0.66) and the limiter threshold 0.6 dB under -3: the worst case's first transient gets through the limiter's attack, so only less level into it holds the peak under the ceiling. */
export const GLUE_TRIM = 0.58;
export const MASTER_LIMITER = { threshold: -3.6, knee: 0, ratio: 20, attack: 0.002, release: 0.1 } as const;

/** A highpass filter's Q is in dB in Web Audio: a Butterworth (1/sqrt 2) corner, no resonance. */
const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);
/** Two biquads in series make one 4th-order Butterworth when their Qs are these (in dB, as Web Audio reads them). */
export const BUTTERWORTH_4TH_Q_DB = [0.5412, 1.3066].map((q) => 20 * Math.log10(q)) as readonly number[];
/** The Web Audio filter type of every highpass in the mix (the master EQ's rumble cut, the engine voices' distance highpass). */
export const HIGHPASS = "highpass";
/**
 * The master EQ, ahead of the glue so the compressor reacts to the corrected signal and the limiter sees the final balance: a 28 Hz highpass (rumble only costs headroom),
 * -1 dB of low-mid mud at 300 Hz, +0.8 dB of air from 10 kHz: only moves a source could be found for. `q` is in the filter's own unit (dB for the highpass, linear
 * for the bell; a shelf has none in Web Audio, so its entry is unused).
 */
export const MASTER_EQ = [
  { type: HIGHPASS, frequency: 28, gain: 0, q: BUTTERWORTH_Q_DB },
  { type: "peaking", frequency: 300, gain: -1, q: 0.9 },
  { type: "highshelf", frequency: 10000, gain: 0.8, q: 1 },
] as const;

/**
 * The bass harmonic branch, tapped after the EQ's rumble cut and summed ahead of the glue: 4th-order lowpass, drive, soft curve, 4th-order highpass, wet. Small speakers lose the
 * sub-bass but keep its harmonics (the 3rd of 35 Hz is 105 Hz). `drive` x `curveK` bends the curve at the engine bus's real level (about -30 dBFS), and the steep filters keep the
 * branch out of 70-125 Hz. `wet` is the curve's full-scale output.
 */
export const BASS_BRANCH = { lowHz: 55, highHz: 105, drive: 16, wet: 10 ** (-42 / 20), curveK: 4 } as const;
/** The Web Audio filter type of every lowpass in the mix (the bass branch's band limit, the engine voices' mufflers); its counterpart is `HIGHPASS`. */
export const LOWPASS = "lowpass";

/** The branch's WaveShaper curve over inputs -1..1 (`n` points): tanh(`curveK` x) scaled to reach 1 at full scale. */
export function bassCurve(n: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(n * 4));
  const top = Math.tanh(BASS_BRANCH.curveK);
  for (let i = 0; i < n; i++) out[i] = Math.tanh(BASS_BRANCH.curveK * ((2 * i) / (n - 1) - 1)) / top;
  return out;
}
/** The output ceiling: -1 dBFS. */
export const CEILING = 10 ** (-1 / 20);
/** The ceiling curve is linear up to this share of the ceiling, then bends smoothly (tanh) onto it: no hard clip edge. */
const CEILING_KNEE = 0.8;

/**
 * The full gains of the buses under a slider; a bus's gain is its slider x its full gain (`busGain`). Set so the buses' reference sounds sit in one range with the
 * sliders at `TRIM_SLIDER` (0.35; tyres 0.35, ui 0.25): `glass` and `tyres` are over the crash and engine buses, `ambient` and `ui` are raised from their old trims. `tyres` shares the
 * engine bus's slow-mo lowpass. A bus with a reverb send (`SEND`) feeds it off the bus, so its slider at 0 silences the send too.
 */
export const TRIM_SLIDER = 0.35;
export const BUS_FULL = { hits: 0.48 / TRIM_SLIDER, glass: 0.78 / TRIM_SLIDER, tyres: 1.7, ambient: 0.33 / TRIM_SLIDER, ui: 0.18 / 0.25 } as const;

/** The seven sound sliders, each 0..1: one bus a kind of sound. */
export type Volumes = { music: number; engines: number; tyres: number; crashes: number; glass: number; world: number; interface: number };

/** The sliders as a new game has them: the owner's balance from the earlier build (crashes 0.35, glass 0.25, world 0.20, interface 0.25) raised 0.8 dB for the quieter master; engines and tyres sit 3 dB over it; music splits the difference between the Calm station's quiet passages level with the crashes and its median level with the engine, under the engine's duck (`bus-levels.test.ts`). */
export const DEFAULT_VOLUMES: Volumes = { music: 0.55, engines: 0.48, tyres: 0.54, crashes: 0.38, glass: 0.27, world: 0.22, interface: 0.27 };

/** A bus's gain: its slider (0..1, clamped) times its full gain. */
export function busGain(volume: number, full: number): number {
  return Math.min(1, Math.max(0, volume)) * full;
}

/** Each bus's send into the one shared reverb. */
export const SEND = { hits: 0.3, glass: 0.3, ambient: 0.06, ui: 0.12 } as const;

/** The slowest presented time (share of normal) that still slows and pitches a sound: below it nothing stops. */
const SLOW_RATE_FLOOR = 0.25;

/** The playback-rate factor of a sound heard in slow time: the presented-time `rate` clamped to `SLOW_RATE_FLOOR`..1. */
export function slowRate(rate: number): number {
  return Math.min(1, Math.max(SLOW_RATE_FLOOR, rate));
}

/** The one shared reverb: a stereo impulse `seconds` long, bright at the start and `dampHz` at its end, `wet` of the dry level; `earlyMs` taps of `earlyGain` give a room its first reflections. */
export const REVERB = { seconds: 0.9, wet: 0.5, brightHz: 6000, dampHz: 1500, seed: 0x2f6e2b1, earlyMs: [7, 13, 23, 31, 41, 53], earlyGain: 0.35 } as const;

/**
 * The crash duck of music (`musicDb`) and ambience (`ambientDb`): a hit under `minImpulse` (closing m/s) ducks nothing, one at `fullImpulse` ducks them fully. The
 * duck holds `holdS` s at full depth and lets go with time constant `releaseTauS`, so a pile-up's last hit sets how long it lasts.
 */
export const DUCK = { minImpulse: 4, fullImpulse: 40, musicDb: -6, ambientDb: -4.5, holdS: 0.45, releaseTauS: 0.35, attackTauS: 0.02 } as const;

/** The voices each bus lets sound at once, desktop and phone, and how many scrapes a frame passes on. */
export const VOICES = { hitsDesktop: 10, hitsPhone: 6, ui: 2, scrapes: 3 } as const;
/** A new voice must outrank the weakest running one by this factor to displace it. */
const STEAL_RATIO = 1.5;

/** A hit heard from further than this (m) is not admitted at all. */
const HEARD_MAX_M = 400;

/** A hit's impulse (closing m/s) as the listener hears it, from the offset (dx, dy, dz) m: scaled by distance, 0 beyond `HEARD_MAX_M`. */
export function audibleImpulse(impulse: number, dx: number, dy: number, dz: number): number {
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return distance > HEARD_MAX_M ? 0 : impulse * distanceGain(distance);
}

/** A gunshot: a noise burst through a band-pass (`hz` by gun), `s` s long, at `gain`, from the shared noise buffer. */
export const SHOT = { s: 0.09, gain: 0.45, q: 0.8, attackS: 0.012, noiseS: 0.55, hz: { pistol: 1800, shotgun: 700, rifle: 2600 } } as const;

/**
 * A tyre rolling on a sealed road (the road roar, through the same voices as the squeal): noise through a wide band (`q`) centred at `hzLow`, rising to `hzHigh` over `hzSpan` m/s from
 * `hzFrom` m/s (real tyre-road noise rises to about 1 kHz and falls above it, Sandberg CPX), at `gain` x `(speed / refSpeed) ^ exponent` (the CPX series: +15 dB
 * from 30 to 80 km/h, +7 dB more to 130, about 35 dB per decade of speed) up to `maxShare` of the reference, silent under `fromSpeed` m/s.
 */
export const ROAD = { gain: 0.073, refSpeed: 22, exponent: 1.75, maxShare: 3, fromSpeed: 1, q: 0.5, hzLow: 800, hzHigh: 1100, hzFrom: 8, hzSpan: 28 } as const;

/**
 * The focus car's tyres (masterclass 22:48, 31:18, 32:30), driven by what the skid marks, tyre smoke and spatter read (`SkidMarks.wheels`: per wheel slip, speed, the
 * surface under it, a bare hub's scrape), so a mark you see is a squeal you hear. They run through the engine bus, so the Engines slider, the pause fade and the slow-mo
 * lowpass carry them. Squeal: a looped noise through a narrow bandpass (`bandQ`: a squeal is nearly a tone) centred by the kind of slip (`squealHz`), wobbled `wobbleCents` at
 * `wobbleHz`, at up to `squealGain`, which sets it about 6 dB under the player's engine at full throttle (bandpassed noise carries little RMS); each sealed-surface wheel
 * adds its mark's ink (`markInk`: from the mark's own slip threshold), and `wheelsForFull` wheels at full ink are the full squeal; `fadeTau` s is the gain's time constant
 * (95% in 3x: ~75 ms). The pitch blends `hzSlide` and `hzSpin` by the drive's slide, lock and spin shares (`slideFrom`..`slideTo` of `drive.slide`, `lockShare` / `spinShare`).
 * Thud: a sine `thudStartHz` -> `thudEndHz` over `thudS` plus a lowpassed noise burst (`noiseHz`, `noiseS`, `noiseShare` of the sine), at `thudPerMs` per m/s of the fall, at most `thudMax`.
 */
export const TYRE = {
  // Real squeals (freesound 271337, 101347, 131385, CC0, measured): a burnout (wheelspin, near a standstill) rings at 1.3-1.38 kHz; two slides at speed at
  // about 0.8 kHz. So the pitch follows the kind of slip, not the ground speed (the NADS simulator's squeal has no pitch shift with speed); all are
  // nearly tones, so the band is narrow.
  squealGain: 0.93,
  hzSlide: 820,
  hzSpin: 1330,
  bandQ: 6,
  wobbleHz: 6,
  wobbleCents: 70,
  fadeTau: 0.025,
  wheelsForFull: 2,
  slideFrom: 0.3,
  slideTo: 0.9,
  lockShare: 0.8,
  spinShare: 0.8,
  thudStartHz: 60,
  thudEndHz: 35,
  thudS: 0.25,
  noiseHz: 400,
  noiseS: 0.12,
  noiseShare: 0.4,
  thudPerMs: 0.015,
  thudMax: 0.2,
} as const;

/**
 * A tyre on loose ground does not squeal: it scrubs, a rough wide band of noise (`q`) centred per surface (`hz`) at that surface's `level`, at most `gain`, its level
 * fluttering `grain` of itself (so it never falls under `1 - grain` of itself: no gaps) at about `grainHz`, the flutter's noise lowpassed at `grainSmoothHz` (grains, not a hiss). A wheel's scrub follows its mark's ink (`markInk`), and a wheel merely rolling there crunches at that
 * ground's `roll` share of its level by `rollSpeed` m/s (real tyres on gravel are heard rolling, freesound 251661 and 883056); the shares are set so rolling gravel sits about 12 dB
 * under the player's engine at full throttle, dirt 14, grass 17, sand 16, mud 19.
 */
export const SCRUB = {
  gain: 0.32,
  q: 0.8,
  grain: 0.3,
  grainHz: 30,
  grainSmoothHz: 30,
  // Real tyres on gravel (freesound 101347, 251661, 883056, CC0): a stop is broadband 0.5-4 kHz with its centroid at 1.3 kHz; rolling and pulling away sit
  // lower, 250 Hz-2 kHz (a slow tractor centred near 0.6 kHz, an electric car pulling away near 1 kHz).
  hz: { dirt: 700, gravel: 1000, grass: 900, sand: 1000, mud: 450 } as Readonly<Record<string, number>>,
  level: { dirt: 0.8, gravel: 1, grass: 0.6, sand: 0.7, mud: 0.6 } as Readonly<Record<string, number>>,
  roll: { dirt: 0.6, gravel: 0.6, grass: 0.6, sand: 0.5, mud: 0.7 } as Readonly<Record<string, number>>,
  rollSpeed: 15,
} as const;

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/** A wheel's skid-mark ink (0..1) from its slip (0..1): none up to the mark's own threshold (`MARK_SLIP`, from which `SkidMarks` stamps), then in step with the mark's darkness. */
export function markInk(slip: number): number {
  return clamp01((slip - MARK_SLIP) / (1 - MARK_SLIP));
}

/** The squeal's level (0..1): the square of the sealed-surface wheels' summed ink (`markInk`) over `TYRE.wheelsForFull` wheels at full ink, the full squeal. Four wheels slip at once, so without the square a hard corner is nearly as loud as a slide. */
export function squealLevel(inkSum: number): number {
  return clamp01(inkSum / TYRE.wheelsForFull) ** 2;
}

/** One loose-surface wheel's scrub (0..1): its ground's `looseLevel` times the greater of its mark's ink and its ground's rolling share (`looseRoll`, reached at `SCRUB.rollSpeed` m/s). */
export function scrubWheel(slip: number, speed: number, looseLevel: number, looseRoll: number): number {
  return looseLevel * Math.max(markInk(slip), looseRoll * clamp01(speed / SCRUB.rollSpeed));
}

/**
 * The squeal's bandpass centre (Hz) by what makes the tyre squeal: `hzSlide` for a slide or a locked brake, `hzSpin` for wheelspin, blended by their shares of
 * the squeal; `hzSlide` with no slip at all.
 */
export function squealHz(slide: number, lock: number, spin: number): number {
  const spinning = TYRE.spinShare * clamp01(spin);
  const sliding = Math.max(clamp01((slide - TYRE.slideFrom) / (TYRE.slideTo - TYRE.slideFrom)), TYRE.lockShare * clamp01(lock));
  const all = spinning + sliding;
  return all > 0 ? TYRE.hzSlide + ((TYRE.hzSpin - TYRE.hzSlide) * spinning) / all : TYRE.hzSlide;
}

/** The road roar's level (0..1 at `ROAD.refSpeed`, up to `ROAD.maxShare`): the sealed share of the standing wheels rolling at `speed` m/s; none off the ground or under `ROAD.fromSpeed`. */
export function roadLevel(speed: number, grounded: boolean, sealed: number): number {
  if (!grounded || speed < ROAD.fromSpeed) return 0;
  return sealed * Math.min(ROAD.maxShare, (speed / ROAD.refSpeed) ** ROAD.exponent);
}

/** The road roar's band centre (Hz) at `speed` m/s. */
export function roadHz(speed: number): number {
  return ROAD.hzLow + (ROAD.hzHigh - ROAD.hzLow) * clamp01((speed - ROAD.hzFrom) / ROAD.hzSpan);
}

/** The landing thud's peak gain for a landing at `fall` m/s of vertical speed. */
export function thudGain(fall: number): number {
  return Math.min(TYRE.thudMax, Math.max(0, fall) * TYRE.thudPerMs);
}

/** The ceiling's WaveShaper curve over inputs -1..1 (`n` points): unity below the knee, never past `CEILING`. */
export function ceilingCurve(n: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(n * 4));
  const k = CEILING * CEILING_KNEE;
  const span = CEILING - k;
  for (let i = 0; i < n; i++) {
    const x = (2 * i) / (n - 1) - 1;
    const a = Math.abs(x);
    out[i] = Math.sign(x) * (a <= k ? a : k + span * Math.tanh((a - k) / span));
  }
  return out;
}

/** The music bus gain: the slider, trimmed, under the engine duck and the crash duck (each 0..1). */
export function musicGain(volume: number, engineDuck: number, crashDuck: number): number {
  return Math.min(1, Math.max(0, volume)) * MUSIC_TRIM * engineDuck * crashDuck;
}

/** The music's duck for the player's engine at `playerLevel` (load x revs, 0..1). */
export function engineDuck(playerLevel: number): number {
  return 1 - ENGINE_DUCK_DEPTH * playerLevel;
}

/** The duck's depth (0..1) of a hit of `impulse` (closing m/s): none under `DUCK.minImpulse`, full from `DUCK.fullImpulse`. */
export function duckDepth(impulse: number): number {
  return clamp01((impulse - DUCK.minImpulse) / (DUCK.fullImpulse - DUCK.minImpulse));
}

/** A bus gain under a duck of `level` (0..1) that reaches `db` at full depth. */
export function duckGain(level: number, db: number): number {
  return 1 - level * (1 - 10 ** (db / 20));
}

/** The crash duck: a hit sets `level` to its depth, held for `DUCK.holdS`, then released with `DUCK.releaseTauS`; a weaker hit never shortens a stronger one's duck. */
export class CrashDuck {
  level = 0;
  private holdLeftS = 0;

  hit(impulse: number): void {
    const depth = duckDepth(impulse);
    if (depth <= 0) return;
    this.level = Math.max(this.level, depth);
    this.holdLeftS = Math.max(this.holdLeftS, DUCK.holdS * depth);
  }

  step(dt: number): void {
    if (this.holdLeftS > 0) {
      this.holdLeftS = Math.max(0, this.holdLeftS - dt);
      return;
    }
    this.level = this.level < 1e-4 ? 0 : approach(this.level, 0, dt, DUCK.releaseTauS);
  }
}

/** At most `size` voices at once; a new voice only displaces the weakest running one when it outranks it by `STEAL_RATIO`. Allocates nothing. */
export class VoiceBudget {
  private readonly until: Float64Array;
  private readonly weight: Float64Array;

  constructor(size: number) {
    this.until = new Float64Array(size);
    this.weight = new Float64Array(size);
  }

  /** Whether a voice of `priority` that sounds for `lifeS` from `now` may start, and books its slot. */
  take(now: number, priority: number, lifeS: number): boolean {
    let slot = -1;
    let weakest = -1;
    for (let i = 0; i < this.until.length; i++) {
      if (this.until[i]! <= now) {
        slot = i;
        break;
      }
      if (weakest < 0 || this.weight[i]! < this.weight[weakest]!) weakest = i;
    }
    if (slot < 0) {
      if (weakest < 0 || priority <= this.weight[weakest]! * STEAL_RATIO) return false;
      slot = weakest;
    }
    this.until[slot] = now + lifeS;
    this.weight[slot] = priority;
    return true;
  }
}

/** A hit voice is booked this long (s) at the least, and this much longer per m/s of impulse, to at most `maxS`. */
const HIT_LIFE = { baseS: 0.3, perImpulseS: 0.02, maxS: 1.2 } as const;

/** What a hit does to the mix: it needs a hit voice, and once admitted it ducks the music and ambience; both go by the hit's audible impulse (`audibleImpulse`), not its raw one. */
export class HitMix {
  readonly duck = new CrashDuck();
  private readonly budget: VoiceBudget;

  constructor(voices: number) {
    this.budget = new VoiceBudget(voices);
  }

  admit(now: number, impulse: number): boolean {
    if (!this.budget.take(now, impulse, Math.min(HIT_LIFE.maxS, HIT_LIFE.baseS + impulse * HIT_LIFE.perImpulseS))) return false;
    this.duck.hit(impulse);
    return true;
  }
}

/** The shared reverb's impulse (stereo, unit energy per channel): early taps, then seeded noise decaying -60 dB at `seconds` and darkening as it goes. */
export function reverbImpulse(sampleRate: number, seconds: number, seed: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const n = Math.round(sampleRate * seconds);
  const out: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(n), new Float32Array(n)];
  for (let c = 0; c < 2; c++) {
    const h = out[c]!;
    let s = (seed + c * 0x632be5ab) >>> 0 || 1;
    let lp = 0;
    for (let i = 0; i < n; i++) {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      const white = s / 2147483648 - 1;
      const t = i / n;
      const fc = REVERB.brightHz * (1 - t) + REVERB.dampHz * t;
      lp += (1 - Math.exp((-2 * Math.PI * fc) / sampleRate)) * (white - lp);
      h[i] = lp * Math.exp(-6.9 * t);
    }
    for (let k = 0; k < REVERB.earlyMs.length; k++) h[Math.round(((REVERB.earlyMs[k]! + c * 3.7) / 1000) * sampleRate)]! += REVERB.earlyGain * (k % 2 === 0 ? 1 : -1);
    let energy = 0;
    for (let i = 0; i < n; i++) energy += h[i]! * h[i]!;
    const scale = 1 / Math.sqrt(energy);
    for (let i = 0; i < n; i++) h[i] = h[i]! * scale;
  }
  return out;
}

/** The engine bus lowpass cutoff (Hz) at the presented-time `rate` (1 = normal, clamped to 0..1). */
export function slowmoCutoff(rate: number): number {
  return SLOWMO_FLOOR_HZ + SLOWMO_SPAN_HZ * Math.sqrt(Math.min(1, Math.max(0, rate)));
}

/** `current` moved toward `target` by `dt` seconds of a first-order lag with time constant `tauS`. */
export function approach(current: number, target: number, dt: number, tauS: number): number {
  return current + (target - current) * (1 - Math.exp(-dt / tauS));
}
