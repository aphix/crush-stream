import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { bandShare } from "./hit-bands.test-util.ts";
import { BANK_RATE } from "./hit-synth.ts";
import { HEEL_S, renderStep, STEP_BANKS, STEP_EDGES, STEP_HEARD_M, STEP_REFERENCE, STEP_VARIATIONS, stepDistanceGain, stepGain, stepSamples, SURFACE_STEP_BANK, type StepBank } from "./step-synth.ts";
import { RUN_SPEED, SPRINT_SPEED, WALK_SPEED } from "./walker-locomotion.ts";

/** The reference measure's residual: this long (s) from the end of the heel, its envelope read in blocks of `BLOCK_S`, the decay from the peak in the first `PEAK_BLOCKS`. */
const RESIDUAL_S = 0.22;
const BLOCK_S = 0.002;
const PEAK_BLOCKS = 20;
/** How far a rendered bank may sit from its reference: points of band share, a factor on the 20 dB decay, dB of heel over residual. */
const BAND_POINTS = 7;
const DECAY_FACTOR = 1.35;
const HEEL_DB = 4;
const SPEEDS = [0, WALK_SPEED, RUN_SPEED, SPRINT_SPEED] as const;

function rendered(bank: StepBank, variation: number): Float32Array {
  const out = new Float32Array(stepSamples(bank, BANK_RATE));
  renderStep(bank, variation, BANK_RATE, out);
  return out;
}

const variations = (bank: StepBank): Float32Array[] => Array.from({ length: STEP_VARIATIONS }, (_, variation) => rendered(bank, variation));
const heelAt = Math.round(HEEL_S * BANK_RATE);

/** The residual as the reference measure reads it: `RESIDUAL_S` from the heel's end, silence where the buffer has ended. */
function residualOf(step: Float32Array): Float32Array {
  const out = new Float32Array(Math.round(RESIDUAL_S * BANK_RATE));
  out.set(step.subarray(heelAt, heelAt + out.length));
  return out;
}
const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
const db = (amplitude: number): number => 20 * Math.log10(Math.max(amplitude, 1e-9));

/** The percent of the residual's energy above 60 Hz in each reference band. */
function bandPercent(residual: Float32Array): number[] {
  const all = bandShare(residual, BANK_RATE, STEP_EDGES[0], STEP_EDGES[STEP_EDGES.length - 1]! + 100);
  return Array.from({ length: STEP_EDGES.length - 1 }, (_, band) => (100 * bandShare(residual, BANK_RATE, STEP_EDGES[band]!, STEP_EDGES[band + 1]!)) / all);
}

/** Seconds from the residual's peak (in its first 40 ms) for its 2 ms RMS envelope to fall 20 dB. */
function twentyDbS(residual: Float32Array): number {
  const block = Math.round(BLOCK_S * BANK_RATE);
  const envelope: number[] = [];
  for (let at = 0; at + block <= residual.length; at += block) {
    let squares = 0;
    for (let i = 0; i < block; i++) squares += residual[at + i]! ** 2;
    envelope.push(Math.sqrt(squares / block));
  }
  const top = Math.max(...envelope.slice(0, PEAK_BLOCKS));
  const from = envelope.indexOf(top);
  const fell = envelope.findIndex((level, at) => at >= from && db(level) < db(top) - 20);
  return ((fell < 0 ? envelope.length : fell) - from) * BLOCK_S;
}

const rms = (x: Float32Array): number => Math.sqrt(x.reduce((sum, value) => sum + value * value, 0) / x.length);

describe("given each surface's bank rendered at the bank rate", () => {
  for (const bank of STEP_BANKS) {
    const reference = STEP_REFERENCE[bank];
    const steps = variations(bank);

    it(`when the ${bank} step's residual after the heel is measured in the reference's eight bands, then each band's share is within ${BAND_POINTS} points of the reference's`, () => {
      const bands = Array.from({ length: reference.shares.length }, (_, band) => mean(steps.map((step) => bandPercent(residualOf(step))[band]!)));
      for (let band = 0; band < bands.length; band++) expect(Math.abs(bands[band]! - reference.shares[band]!), `${bank} ${STEP_EDGES[band]}-${STEP_EDGES[band + 1]} Hz: ${bands[band]!.toFixed(1)}% against ${reference.shares[band]}%`).toBeLessThanOrEqual(BAND_POINTS);
    });

    it(`when the ${bank} step's residual envelope is read, then it falls 20 dB within a factor of ${DECAY_FACTOR} of the reference's time`, () => {
      const seconds = mean(steps.map((step) => twentyDbS(residualOf(step))));
      expect(seconds / reference.decayS, `${bank}: ${(seconds * 1000).toFixed(0)} ms against ${reference.decayS * 1000} ms`).toBeGreaterThan(1 / DECAY_FACTOR);
      expect(seconds / reference.decayS, `${bank}: ${(seconds * 1000).toFixed(0)} ms against ${reference.decayS * 1000} ms`).toBeLessThan(DECAY_FACTOR);
    });

    it(`when the ${bank} step's heel is read against its residual, then it stands within ${HEEL_DB} dB of the reference's`, () => {
      const level = mean(steps.map((step) => db(rms(step.subarray(0, heelAt))) - db(rms(residualOf(step)))));
      expect(Math.abs(level - reference.heelDb), `${bank}: ${level.toFixed(1)} dB against ${reference.heelDb} dB`).toBeLessThanOrEqual(HEEL_DB);
    });
  }

  it("when a bank is rendered twice, then every sample agrees, its variations differ from each other, and its peak is in 0.3 to 1", () => {
    for (const bank of STEP_BANKS) {
      const [first, second] = variations(bank);
      expect(firstMismatch(rendered(bank, 0), first!), `${bank} again`).toBeUndefined();
      expect(firstMismatch(second, first!), `${bank}'s second variation against its first`).toBeDefined();
      const peak = Math.max(...first!.map(Math.abs));
      expect(peak > 0.3 && peak <= 1.0001, `${bank}'s peak ${peak}`).toBe(true);
    }
  });

  it("when a bank is rendered, then every sample is finite and its last one is silent", () => {
    for (const bank of STEP_BANKS) for (const step of variations(bank)) expect(step.every(Number.isFinite) && step[step.length - 1] === 0, `${bank}`).toBe(true);
  });
});

describe("given the ground's surfaces", () => {
  it("when each surface the ground has is asked, then it has a bank: loose soft ground the dirt one, cobbles the stone one, the others their own", () => {
    for (const id of SURFACE_IDS) expect(STEP_BANKS.includes(SURFACE_STEP_BANK[id]!), `${id}`).toBe(true);
    expect([SURFACE_STEP_BANK.grass, SURFACE_STEP_BANK.dirt, SURFACE_STEP_BANK.mud, SURFACE_STEP_BANK.cobble, SURFACE_STEP_BANK.gravel, SURFACE_STEP_BANK.sand, SURFACE_STEP_BANK.asphalt, SURFACE_STEP_BANK.concrete].join(" ")).toBe("dirt dirt dirt stone gravel sand asphalt concrete");
  });
});

describe("given a foot's speed and its distance", () => {
  it("when a step is asked at standing, a walk, a run and a sprint, then its level rises with the speed, a shuffle in place is heard, and a sprint is full", () => {
    const levels = SPEEDS.map((speed) => stepGain(speed, SPRINT_SPEED));
    for (let at = 1; at < levels.length; at++) expect(levels[at]!, `speed ${SPEEDS[at]} against ${SPEEDS[at - 1]}`).toBeGreaterThan(levels[at - 1]!);
    expect(levels[0], "standing").toBeGreaterThan(0);
    expect(levels[3], "sprint").toBeCloseTo(1, 9);
  });

  it("when a step is heard at 1, 3, 5 and 10 m and at the limit of hearing, then it is full close by, under a quarter where the camera trails the player, hardly there at 10 m, and next to nothing at the limit", () => {
    expect(stepDistanceGain(1)).toBe(1);
    expect(stepDistanceGain(3)).toBeLessThan(1);
    expect(stepDistanceGain(5)).toBeGreaterThan(0.2);
    expect(stepDistanceGain(5)).toBeLessThan(1 / 4);
    expect(stepDistanceGain(10)).toBeLessThan(0.09);
    expect(stepDistanceGain(10)).toBeGreaterThan(stepDistanceGain(STEP_HEARD_M));
    expect(stepDistanceGain(STEP_HEARD_M)).toBeLessThan(1 / 20);
  });
});
