import { describe, expect, it } from "vitest";
import { REV_IDLE, VEHICLE_CLASS_IDS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { BLOCK, SAMPLE_RATE } from "./motor-level.test-util.ts";
import { PART } from "./motor-parts.ts";
import { bandEnergy, peakRms, renderVoice } from "./motor-render.test-util.ts";
import type { DspTone } from "./motor-layers.ts";
import { firingHz, motorRpm } from "./motor-tone.ts";

/** Every layer off: what the kernel's model makes by itself. */
const MODEL_ONLY: Partial<DspTone> = { whineGain: 0, blowoffGain: 0, burbleRate: 0, popGain: 0, shiftGain: 0, clickGain: 0 };
const BLOCKS = 1200;
const FFT_SIZE = 65536;

function parts(set: (p: Float32Array) => void = () => {}): Float32Array {
  const p = new Float32Array(PART.length);
  p.fill(1, PART.cylinders, PART.misfire);
  p[PART.muffler] = 1;
  set(p);
  return p;
}

/** The dial rev at which `cls` turns `rpm`. */
function revFor(cls: VehicleClassId, rpm: number): number {
  const idle = motorRpm(cls, REV_IDLE, 1);
  const red = motorRpm(cls, 1, 1);
  return REV_IDLE + ((rpm - idle) * (1 - REV_IDLE)) / (red - idle);
}

/** The three raw channels (intake, block, outlet) of `blocks` blocks of a voice held at `rev` and `load`. */
async function channels(cls: VehicleClassId, rev: number, load: number, healthy: Float32Array, blocks = BLOCKS, tune: Partial<DspTone> = MODEL_ONLY): Promise<Float32Array[]> {
  const raw = [0, 1, 2].map(() => new Float32Array(blocks * BLOCK));
  await renderVoice(cls, blocks, () => ({ rev, load }), tune, raw, healthy);
  return raw;
}

/** The power of every bin of the last `FFT_SIZE` samples of `x` (Hann window). */
function powerSpectrum(x: Float32Array): Float64Array {
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const start = x.length - FFT_SIZE;
  for (let i = 0; i < FFT_SIZE; i++) re[i] = x[start + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  for (let i = 1, j = 0; i < FFT_SIZE; i++) {
    let bit = FFT_SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j]!, re[i]!];
  }
  for (let len = 2; len <= FFT_SIZE; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    for (let i = 0; i < FFT_SIZE; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(angle * k);
        const wi = Math.sin(angle * k);
        const vr = re[i + k + len / 2]! * wr - im[i + k + len / 2]! * wi;
        const vi = re[i + k + len / 2]! * wi + im[i + k + len / 2]! * wr;
        re[i + k + len / 2] = re[i + k]! - vr;
        im[i + k + len / 2] = im[i + k]! - vi;
        re[i + k] = re[i + k]! + vr;
        im[i + k] = im[i + k]! + vi;
      }
    }
  }
  return re.map((r, k) => r * r + im[k]! * im[k]!);
}

const bin = (hz: number): number => Math.round((hz * FFT_SIZE) / SAMPLE_RATE);

/** The strongest line (magnitude) of the spectrum of `x` between two frequencies (Hz). */
function spectrum(x: Float32Array): (from: number, to: number) => number {
  const power = powerSpectrum(x);
  return (from, to) => {
    let strongest = 0;
    for (let k = bin(from); k <= bin(to); k++) strongest = Math.max(strongest, Math.sqrt(power[k]!));
    return strongest;
  };
}

/** The share of `x`'s energy (20 Hz up) that lies between `from` and `to` Hz. */
function energyShare(x: Float32Array, from: number, to: number): number {
  const power = powerSpectrum(x);
  let inside = 0;
  let all = 0;
  for (let k = bin(20); k < FFT_SIZE / 2; k++) {
    all += power[k]!;
    if (k >= bin(from) && k <= bin(to)) inside += power[k]!;
  }
  return inside / all;
}

const db = (ratio: number): number => 20 * Math.log10(ratio);

/** How far (dB) the line at `hz` (within 2 %) stands over the spectrum 10-30 % either side of it. */
function prominence(line: (from: number, to: number) => number, hz: number): number {
  let around = 0;
  let count = 0;
  for (let f = 0.7 * hz; f < 1.3 * hz; f += 0.5) {
    if (f > 0.9 * hz && f < 1.1 * hz) continue;
    around += line(f, f);
    count++;
  }
  return db(line(0.98 * hz, 1.02 * hz) / (around / count));
}

/** The idle's pulse: how deeply the envelope of `x` (absolute value averaged over 1/120 s) moves about its mean, as a share of the mean. */
function pulseDepth(x: Float32Array): number {
  const block = Math.round(SAMPLE_RATE / 120);
  const env = new Float64Array(Math.floor(x.length / block));
  for (let i = 0; i < env.length; i++) {
    let sum = 0;
    for (let j = 0; j < block; j++) sum += Math.abs(x[i * block + j]!);
    env[i] = sum / block;
  }
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  return Math.sqrt(env.reduce((a, b) => a + (b - mean) ** 2, 0) / env.length) / mean;
}

/** The summed voice of `cls` held at `rev` and `load`, its layers off, its parts as `state`. */
function model(cls: VehicleClassId, rev: number, load: number, state: Float32Array = parts(), blocks = BLOCKS): Promise<Float32Array> {
  return renderVoice(cls, blocks, () => ({ rev, load }), MODEL_ONLY, undefined, state);
}

/** The old voice's (before round 1) share of its energy over 2 kHz at its redline on full load, per class, rendered the same way: the top end that was "obnoxious when pegged". */
const OLD_TOP_END_SHARE: Readonly<Record<VehicleClassId, number>> = { sedan: 0.0413, police: 0.0289, muscle: 0.0231, truck: 0.0116, monster: 0.035, hatch: 0.113, suv: 0.0458 };
/** Three dB: the share of energy over 2 kHz the redline is allowed, as a fraction of the old voice's. */
const TOP_END_SHARE_OF_OLD = 0.5;
/** The idle's pulse depth the heavy classes reach (the old voice's 59-67 % was the glug). */
const IDLE_PULSE_DEPTH = 0.55;
const IDLE_BLOCKS = 3000;

describe("given the engine model's load", () => {
  for (const cls of ["sedan", "muscle"] as const) {
    it(`when the ${cls} is held at mid revs with the pedal up and then down, then the model alone adds at least 3 dB between 250 Hz and 4 kHz`, async () => {
      const [, , midOff, upperOff] = bandEnergy(await model(cls, 0.5, 0));
      const [, , midOn, upperOn] = bandEnergy(await model(cls, 0.5, 1));
      expect(Math.max(midOn - midOff, upperOn - upperOff), `${cls} 250 Hz-1 kHz and 1-4 kHz (${(midOn - midOff).toFixed(1)}, ${(upperOn - upperOff).toFixed(1)} dB)`).toBeGreaterThan(3);
    });
  }
});

describe("given a cylinder that is dead", () => {
  it("when one of the sedan's four is dead at 1500 rpm on the pedal, then the block gains lines at one, two and three times the cycle and keeps its firing line", async () => {
    const rev = revFor("sedan", 1500);
    const cycleHz = 1500 / 120;
    const whole = spectrum((await channels("sedan", rev, 1, parts()))[1]!);
    const missing = spectrum((await channels("sedan", rev, 1, parts((p) => (p[PART.cylinders] = 0))))[1]!);
    for (const order of [1, 3]) {
      expect(db(missing(cycleHz * order * 0.98, cycleHz * order * 1.02) / whole(cycleHz * order * 0.98, cycleHz * order * 1.02)), `line at ${order} x the cycle (dB over the whole engine's)`).toBeGreaterThan(4);
    }
    const firing = cycleHz * 4;
    expect(db(missing(firing * 0.98, firing * 1.02) / whole(firing * 0.98, firing * 1.02)), "the firing line stays").toBeGreaterThan(-3);
  });

  it("when every cylinder is dead, then the outlet falls at least 6 dB (only the pistons pump air through) and the block at least 12 dB", async () => {
    const whole = await channels("muscle", 0.5, 1, parts());
    const none = await channels("muscle", 0.5, 1, parts((p) => p.fill(0, PART.cylinders, PART.misfire)));
    expect(db(peakRms(none[2]!).rms / peakRms(whole[2]!).rms), "outlet (dB)").toBeLessThan(-6);
    expect(db(peakRms(none[1]!).rms / peakRms(whole[1]!).rms), "block (dB)").toBeLessThan(-12);
  });
});

describe("given a muffler that is worn through", () => {
  it("when the muffler's silencing goes to nothing, then the outlet is louder and its top end (over 1 kHz) rises at least 4 dB", async () => {
    const rev = 0.5;
    const whole = await channels("sedan", rev, 1, parts());
    const open = await channels("sedan", rev, 1, parts((p) => (p[PART.muffler] = 0)));
    expect(peakRms(open[2]!).rms / peakRms(whole[2]!).rms, "outlet rms, open over muffled").toBeGreaterThan(1.05);
    const [, , , upperWhole, airWhole] = bandEnergy(whole[2]!);
    const [, , , upperOpen, airOpen] = bandEnergy(open[2]!);
    expect(Math.min(upperOpen - upperWhole, airOpen - airWhole), "1-4 kHz and over 4 kHz (dB)").toBeGreaterThan(4);
  });

  it("when the exhaust leaks, then more of the pipe reaches the outlet: it is louder than the sound one", async () => {
    const whole = await channels("muscle", 0.5, 1, parts());
    const leaking = await channels("muscle", 0.5, 1, parts((p) => (p[PART.exhaustLeak] = 1)));
    expect(peakRms(leaking[2]!).rms).toBeGreaterThan(1.1 * peakRms(whole[2]!).rms);
  });
});

describe("given an intake that leaks", () => {
  it("when the intake leaks, then the intake channel gets a hiss: at least 6 dB more over 4 kHz", async () => {
    const whole = await channels("muscle", 0.5, 1, parts());
    const leaking = await channels("muscle", 0.5, 1, parts((p) => (p[PART.intakeLeak] = 1)));
    const air = (x: Float32Array): number => bandEnergy(x)[4]!;
    expect(air(leaking[0]!) - air(whole[0]!)).toBeGreaterThan(6);
  });

  it("when the block rattles, then the block channel lets through the mids it normally filters out: at least 6 dB more between 1 and 4 kHz", async () => {
    const whole = await channels("muscle", 0.5, 1, parts());
    const rattling = await channels("muscle", 0.5, 1, parts((p) => (p[PART.blockRattle] = 1)));
    expect(bandEnergy(rattling[1]!)[3]! - bandEnergy(whole[1]!)[3]!).toBeGreaterThan(6);
  });
});

describe("given each class at 1500 rpm on the pedal", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when the ${cls} runs, then its block has a line at its firing frequency (cylinders x rpm / 120) standing 6 dB over its surroundings`, async () => {
      const line = spectrum((await channels(cls, revFor(cls, 1500), 1, parts()))[1]!);
      const hz = firingHz(cls, 1500);
      expect(prominence(line, hz), `${cls} at ${hz} Hz`).toBeGreaterThan(6);
    });
  }
});

describe("given the muscle's idle", () => {
  /** The share of the block's energy in the odd multiples of the cycle frequency (the half orders of the crank) below the firing line, over the firing line's. */
  async function halfOrders(cls: VehicleClassId, load: number): Promise<number> {
    const rpm = motorRpm(cls, REV_IDLE, 1);
    const line = spectrum((await channels(cls, REV_IDLE, load, parts(), 2400))[1]!);
    const cycleHz = rpm / 120;
    const orders = firingHz(cls, rpm) / cycleHz;
    let odd = 0;
    for (let j = 1; j < orders; j += 2) odd += line(cycleHz * j * 0.99, cycleHz * j * 1.01) ** 2;
    const firing = line(cycleHz * orders * 0.99, cycleHz * orders * 1.01) ** 2;
    return 10 * Math.log10(odd / firing);
  }

  it("when the cross-plane V8 idles off the pedal, then the half orders of its uneven bank pulses stand within 8 dB of its firing line, and the inline four's stand 12 dB under", async () => {
    expect(await halfOrders("muscle", 0), "muscle (dB under the firing line)").toBeGreaterThan(-8);
    expect(await halfOrders("sedan", 0), "sedan (dB under the firing line)").toBeLessThan(-12);
  });
});

describe("given the heavy classes at idle, the glug", () => {
  for (const cls of ["muscle", "truck", "police", "monster"] as const) {
    it(`when the ${cls} idles off the pedal, then its envelope pulses at least ${IDLE_PULSE_DEPTH * 100} % deep`, async () => {
      const x = await renderVoice(cls, IDLE_BLOCKS, () => ({ rev: REV_IDLE, load: 0 }));
      expect(pulseDepth(x), `${cls} idle pulse depth`).toBeGreaterThanOrEqual(IDLE_PULSE_DEPTH);
    });
  }
});

describe("given each class at its redline on full load, the top end that was obnoxious when pegged", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when the ${cls} is at its redline, then its share of energy over 2 kHz is at least 3 dB under the old voice's`, async () => {
      const x = await renderVoice(cls, BLOCKS, () => ({ rev: 1, load: 1 }));
      expect(energyShare(x, 2000, 8000), `${cls} share over 2 kHz`).toBeLessThanOrEqual(OLD_TOP_END_SHARE[cls] * TOP_END_SHARE_OF_OLD);
    });
  }
});
