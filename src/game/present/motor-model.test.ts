import { describe, expect, it } from "vitest";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { REV_IDLE, VEHICLE_CLASS_IDS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { BLOCK, SAMPLE_RATE } from "./motor-level.test-util.ts";
import { PART } from "./motor-parts.ts";
import { bandEnergy, peakRms, renderVoice } from "./motor-render.test-util.ts";
import type { DspTone } from "./motor-layers.ts";
import { firingHz, KERNEL_CFG, motorRpm, toneMessage } from "./motor-tone.ts";

/** Every layer off: what the kernel's model makes by itself. */
const MODEL_ONLY: Partial<DspTone> = { whineGain: 0, blowoffGain: 0, burbleRate: 0, popGain: 0, shiftGain: 0, clickGain: 0 };
const BLOCKS = 1200;
/** The idle glug's depth at the engine's firing rate (`firingDepth`): a real V8 at idle (a Chevrolet Caprice recording) reads 0.17-0.27 by the same measure, and every cylinder of a healthy engine fires. */
const IDLE_FIRING_DEPTH = 0.17;
const IDLE_BLOCKS = 3000;
/** Each class's share of audible energy (20 Hz up) in 150 Hz-1.5 kHz, [idle off the pedal, redline on full load], of the shipped voice (same worklet path, last 65536 samples, Hann, mean of three windows). */
const SHIPPED_BAND_SHARES = {
  sedan: [0.0261, 0.7451],
  police: [0.0241, 0.7991],
  muscle: [0.0375, 0.6274],
  truck: [0.0314, 0.2593],
  monster: [0.0272, 0.2176],
  hatch: [0.0371, 0.5465],
  suv: [0.0863, 0.6312],
} as const;
const FFT_SIZE = 65536;
const ENVELOPE_BLOCK = 110;

/** The summed voice of `cls` held at `rev` and `load`, its layers off, its parts as `state`. */
function model(cls: VehicleClassId, rev: number, load: number, state: Float32Array = parts(), blocks = BLOCKS): Promise<Float32Array> {
  return renderVoice(cls, blocks, () => ({ rev, load }), MODEL_ONLY, undefined, state);
}

/** The shipped voice's share of energy over 2 kHz at its redline on full load (same measure as above): the top end that was obnoxious when pegged. */
const OLD_TOP_END_SHARE: Readonly<Record<VehicleClassId, number>> = { sedan: 0.0532, police: 0.0239, muscle: 0.0147, truck: 0.0109, monster: 0.0352, hatch: 0.1205, suv: 0.0472 };
/** The share of energy over 2 kHz the redline is allowed, as a fraction of the shipped voice's: 3 dB under, for every class. */
const TOP_END_SHARE_OF_OLD = 0.5;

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

/** The power of every bin of the last `size` samples of `x` (Hann window). */
function powerSpectrum(x: Float32Array, size = FFT_SIZE): Float64Array {
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const start = x.length - size;
  for (let i = 0; i < size; i++) re[i] = x[start + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j]!, re[i]!];
  }
  for (let len = 2; len <= size; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    for (let i = 0; i < size; i += len) {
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

/** The strongest line (magnitude) of the spectrum of the last `size` samples of `x` (sampled at `rate`) between two frequencies (Hz). */
function spectrum(x: Float32Array, size = FFT_SIZE, rate = SAMPLE_RATE): (from: number, to: number) => number {
  const power = powerSpectrum(x, size);
  const bin = (hz: number): number => Math.round((hz * size) / rate);
  return (from, to) => {
    let strongest = 0;
    for (let k = bin(from); k <= bin(to); k++) strongest = Math.max(strongest, Math.sqrt(power[k]!));
    return strongest;
  };
}

/** The share of `x`'s energy (20 Hz up) that lies between `from` and `to` Hz. */
function energyShare(x: Float32Array, from: number, to: number): number {
  const power = powerSpectrum(x);
  const bin = (hz: number): number => Math.round((hz * FFT_SIZE) / SAMPLE_RATE);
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

/** The idle's pulse at the cycle rate: the greater of its depths at rpm/120 and rpm/60 (a pattern that repeats every 720 degrees of the crank). */
function cycleDepth(x: Float32Array, rpm: number): number {
  return Math.max(firingDepth(x, rpm / 120), firingDepth(x, rpm / 60));
}

/** The idle's pulse at the firing rate `hz`: the envelope of `x` (absolute value averaged over 110 samples), its modulation index there (twice the line over the mean). */
function firingDepth(x: Float32Array, hz: number): number {
  const length = 1 << Math.floor(Math.log2(Math.floor(x.length / ENVELOPE_BLOCK)));
  const env = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let j = 0; j < ENVELOPE_BLOCK; j++) sum += Math.abs(x[i * ENVELOPE_BLOCK + j]!);
    env[i] = sum / ENVELOPE_BLOCK;
  }
  const mean = env.reduce((a, b) => a + b, 0) / length;
  const line = spectrum(env.map((v) => v - mean), length, SAMPLE_RATE / ENVELOPE_BLOCK);
  return (4 * line(0.95 * hz, 1.05 * hz)) / length / mean;
}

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
    it(`when the ${cls} idles off the pedal, then its envelope pulses at its firing rate at least ${IDLE_FIRING_DEPTH} deep, as a real V8's does`, async () => {
      const x = await renderVoice(cls, IDLE_BLOCKS, () => ({ rev: REV_IDLE, load: 0 }));
      expect(firingDepth(x, firingHz(cls, motorRpm(cls, REV_IDLE, 1))), `${cls} idle pulse depth at the firing rate`).toBeGreaterThanOrEqual(IDLE_FIRING_DEPTH);
    });
  }

  for (const cls of ["muscle", "monster"] as const) {
    it(`when one cylinder of the ${cls} is dead at idle, then its idle differs from the healthy one: the cycle-rate lines (one and three times the cycle) rise at least 3 dB`, async () => {
      const rev = REV_IDLE;
      const cycleHz = motorRpm(cls, rev, 1) / 120;
      const whole = spectrum((await channels(cls, rev, 0, parts(), 2400))[1]!, 131072);
      const missing = spectrum((await channels(cls, rev, 0, parts((p) => (p[PART.cylinders + 1] = 0)), 2400))[1]!, 131072);
      const rise = Math.max(...[1, 3].map((order) => db(missing(cycleHz * order * 0.97, cycleHz * order * 1.03) / whole(cycleHz * order * 0.97, cycleHz * order * 1.03))));
      expect(rise, `${cls} cycle-rate lines, dead over healthy (dB)`).toBeGreaterThan(3);
    });
  }

  for (const cls of ["muscle", "truck", "police", "monster"] as const) {
    it(`when the healthy ${cls} idles, then its summed voice pulses at the cycle rate (rpm/120 and rpm/60) less than half as deep as at its firing rate: no healthy cylinder lopes`, async () => {
      const rpm = motorRpm(cls, REV_IDLE, 1);
      const x = await renderVoice(cls, IDLE_BLOCKS, () => ({ rev: REV_IDLE, load: 0 }));
      expect(cycleDepth(x, rpm), `${cls} cycle-rate depth`).toBeLessThan(firingDepth(x, firingHz(cls, rpm)) / 2);
    });

    it(`when each cylinder of the ${cls} is killed in turn at idle, then the summed voice's cycle-rate depth is at least twice the healthy engine's: the dead cylinder is heard`, async () => {
      const rpm = motorRpm(cls, REV_IDLE, 1);
      const healthy = cycleDepth(await renderVoice(cls, IDLE_BLOCKS, () => ({ rev: REV_IDLE, load: 0 }), {}, undefined, parts()), rpm);
      for (let k = 0; k < 8; k++) {
        const dead = cycleDepth(await renderVoice(cls, IDLE_BLOCKS, () => ({ rev: REV_IDLE, load: 0 }), {}, undefined, parts((p) => (p[PART.cylinders + k] = 0))), rpm);
        expect(dead / healthy, `${cls} without cylinder ${k}: cycle-rate depth over the healthy engine's`).toBeGreaterThanOrEqual(2);
      }
    });
  }
});

describe("given each class at its redline on full load, the top end that was obnoxious when pegged", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when the ${cls} is at its redline, then its share of energy over 2 kHz is at least 3 dB under the shipped voice's`, async () => {
      const x = await renderVoice(cls, BLOCKS, () => ({ rev: 1, load: 1 }));
      expect(energyShare(x, 2000, 8000), `${cls} share over 2 kHz`).toBeLessThanOrEqual(OLD_TOP_END_SHARE[cls] * TOP_END_SHARE_OF_OLD);
    });
  }
});

/** How far (dB) under the shipped voice's share a class's model may fall in that band: render-to-render noise only. */
const SMALL_SPEAKER_TOLERANCE_DB = 0.5;

describe("given a small speaker that plays only 150 Hz to 1.5 kHz", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when the ${cls} idles and revs to its redline, then its energy between 150 Hz and 1.5 kHz, level-matched, is within ${SMALL_SPEAKER_TOLERANCE_DB} dB of the shipped voice's or above it`, async () => {
      for (const [at, plan] of [{ rev: REV_IDLE, load: 0 }, { rev: 1, load: 1 }].entries()) {
        const x = await renderVoice(cls, BLOCKS, () => ({ rev: plan.rev, load: plan.load }));
        const dbUnder = 10 * Math.log10(energyShare(x, 150, 1500) / SHIPPED_BAND_SHARES[cls][at]!);
        expect(dbUnder, `${cls} ${at === 0 ? "idle" : "redline"}: share of 150 Hz-1.5 kHz against the shipped voice's (dB)`).toBeGreaterThanOrEqual(-SMALL_SPEAKER_TOLERANCE_DB);
      }
    });
  }
});

/** The heavy classes' share of audible energy in 28-65 Hz, [idle off the pedal, dial 0.5 at load 0.7, redline on full load], of the shipped voice (measured as `SHIPPED_BAND_SHARES`). */
const SHIPPED_LOW_SHARES = {
  police: [0.6196, 0.0972, 0.1372],
  muscle: [0.7977, 0.3292, 0.3141],
  truck: [0.4729, 0.4867, 0.2151],
  monster: [0.9041, 0.4023, 0.0391],
} as const;
const LOW_END_TOLERANCE_DB = 3;
const LOW_END_PLANS = [{ name: "idles off the pedal", rev: REV_IDLE, load: 0 }, { name: "runs at mid revs and load", rev: 0.5, load: 0.7 }, { name: "runs at its redline", rev: 1, load: 1 }] as const;
/** The shipped voice's band came from a fixed thump; the model has only its cycle-rate lines (rpm/120 Hz and its odd multiples, from the uneven bank pulses) there, and no filler layer stands in. */
const REDLINE_LOW_REASON = "at the redline only the cycle-rate line (rpm/120 Hz) is in 28-65 Hz";
const MID_LOW_REASON = "at mid revs the cycle-rate lines carry a smaller share of 28-65 Hz than the shipped voice's thump";
const LOW_END_OPEN: Readonly<Record<string, Partial<Record<(typeof LOW_END_PLANS)[number]["name"], string>>>> = {
  police: { "runs at its redline": REDLINE_LOW_REASON },
  muscle: { "runs at mid revs and load": MID_LOW_REASON, "runs at its redline": REDLINE_LOW_REASON },
  truck: { "runs at mid revs and load": MID_LOW_REASON, "runs at its redline": REDLINE_LOW_REASON },
  monster: { "runs at mid revs and load": MID_LOW_REASON, "runs at its redline": REDLINE_LOW_REASON },
};

describe("given the heavy classes, whose beef is their low end", () => {
  for (const cls of ["police", "muscle", "truck", "monster"] as const) {
    for (const [at, plan] of LOW_END_PLANS.entries()) {
      todoRow(`when the ${cls} ${plan.name}, then its energy between 28 and 65 Hz, level-matched, is within ${LOW_END_TOLERANCE_DB} dB of the shipped voice's or above it`, LOW_END_OPEN[cls]?.[plan.name], async () => {
        const x = await renderVoice(cls, BLOCKS, () => plan);
        const dbUnder = 10 * Math.log10(energyShare(x, 28, 65) / SHIPPED_LOW_SHARES[cls][at]!);
        expect(dbUnder, `${cls} ${plan.name}: share of 28-65 Hz against the shipped voice's (dB)`).toBeGreaterThanOrEqual(-LOW_END_TOLERANCE_DB);
      });
    }
  }
});

describe("given the cross-plane V8 classes' firing orders", () => {
  /** Each bank's gaps between firings (crank degrees, in firing order, wrapping the 720-degree cycle) from the kernel's tuning of `cls`. */
  function bankGaps(cls: VehicleClassId): number[][] {
    const { cfg } = toneMessage(cls, SAMPLE_RATE);
    const cylinders = cfg[KERNEL_CFG.cylinders]!;
    const gaps: number[][] = [[], []];
    for (const bank of [0, 1]) {
      const at = Array.from({ length: cylinders }, (_, k) => k).filter((k) => cfg[KERNEL_CFG.bank + k] === bank).map((k) => cfg[KERNEL_CFG.fire + k]! * 720);
      for (let k = 0; k < at.length; k++) gaps[bank]!.push(((at[(k + 1) % at.length]! - at[k]! + 720) % 720) || 720);
    }
    return gaps;
  }

  for (const cls of ["police", "muscle", "truck", "monster"] as const) {
    it(`when the ${cls}'s cylinders are read in firing order, then the banks fire L R R L R L L R at 90 degrees a step and each bank's gaps are 270, 180, 90 and 180 degrees`, () => {
      const { cfg } = toneMessage(cls, SAMPLE_RATE);
      const banks = Array.from({ length: 8 }, (_, k) => cfg[KERNEL_CFG.bank + k]).join("");
      expect(banks, "bank of each firing, in order").toBe("01101001");
      for (const gaps of bankGaps(cls)) expect(gaps.slice().sort((a, b) => a - b), "one bank's gaps, sorted").toEqual([90, 180, 180, 270]);
      expect(bankGaps(cls)[0]!.join(), "the first bank's gaps, in order from its first firing").toBe("270,180,90,180");
    });
  }

  it("when the inline four is read the same way, then its one bank fires every 180 degrees", () => {
    expect(bankGaps("sedan")[0]!.join()).toBe("180,180,180,180");
  });
});
