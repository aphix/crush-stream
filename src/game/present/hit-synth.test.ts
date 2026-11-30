import { describe, expect, it, vi } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import type { SoundMat } from "./hit-sound.ts";
import { bandShare, loudestWindow, thirdOctavePeakShare } from "./hit-bands.test-util.ts";
import { heard, renderOf, SIZES } from "./hit-sound-fixtures.test-util.ts";
import { centroidOf, peakOf, rmsOf } from "./hit-sound.test-util.ts";
import { BANK_RATE, hitGain, HIT_VARIATIONS, SOUND_MATS, type HitSize } from "./hit-synth.ts";

vi.mock("./audio-render-remote.ts", async () => (await import("./hit-bank-stand-in.test-util.ts")).workerStandIn());

describe("given every pair of materials rendered at every size", () => {
  it("when each is rendered, then it is audible, finite, whole and under clipping after its loudest gain", () => {
    for (let a = 0; a < SOUND_MATS.length; a++) {
      for (let b = a; b < SOUND_MATS.length; b++) {
        for (const size of SIZES) {
          const x = renderOf(SOUND_MATS[a]!, SOUND_MATS[b]!, size);
          const label = `${SOUND_MATS[a]}/${SOUND_MATS[b]} size ${size}`;
          expect(x.every(Number.isFinite), `${label}: finite`).toBe(true);
          expect(rmsOf(x), `${label}: rms`).toBeGreaterThan(0.02);
          expect(peakOf(x) * hitGain(1e6), `${label}: loudest peak`).toBeLessThan(1);
        }
      }
    }
  });

  it("when concrete, dirt and hay hit themselves, then their spectral centroids fall in that order at every size", () => {
    for (const size of SIZES) {
      const centroid = (mat: SoundMat): number => centroidOf(renderOf(mat, mat, size), BANK_RATE);
      const [concrete, dirt, hay] = [centroid("concrete"), centroid("dirt"), centroid("hay")];
      expect(concrete, `size ${size}: concrete over dirt`).toBeGreaterThan(dirt);
      expect(dirt, `size ${size}: dirt over hay`).toBeGreaterThan(hay);
    }
  });

  it("when glass is hit, then it is the brightest of the four and mud the darkest of the soft ones", () => {
    const centroid = (mat: SoundMat): number => centroidOf(renderOf(mat, mat, 1), BANK_RATE);
    expect(centroid("glass")).toBeGreaterThan(centroid("steel"));
    expect(centroid("mud")).toBeLessThan(centroid("hay"));
  });

  it("when the same pair is rendered three times, then it is the same each time, and its three variations differ", () => {
    const first = renderOf("steel", "concrete", 1, 0);
    expect(firstMismatch(renderOf("steel", "concrete", 1, 0), first), "rendered again").toBeUndefined();
    expect(firstMismatch(renderOf("steel", "concrete", 1, 1), first), "variation 1").toBeDefined();
    expect(firstMismatch(renderOf("steel", "concrete", 1, 2), renderOf("steel", "concrete", 1, 1)), "variation 2").toBeDefined();
  });
});

describe("given a car body's hit on steel, concrete and asphalt, rendered at every size and variation", () => {
  const variations = Array.from({ length: HIT_VARIATIONS }, (_, variation) => variation);

  it("when a tick, a hit and a crash are rendered, then each holds a thud's low end and not the top of keys: a tick at least 30% of its energy under 500 Hz and at most 30% over 2 kHz, a hit and a crash at least 45% and at most 25%", () => {
    for (const other of ["steel", "concrete", "asphalt", "stone"] as const) {
      for (const size of SIZES) {
        for (const variation of variations) {
          const x = renderOf("steel", other, size, variation);
          const label = `steel on ${other}, size ${size}, variation ${variation}`;
          expect(bandShare(x, BANK_RATE, 0, 500), `${label}: share under 500 Hz`).toBeGreaterThanOrEqual(size === 0 ? 0.3 : 0.45);
          expect(bandShare(x, BANK_RATE, 2000, Infinity), `${label}: share over 2 kHz`).toBeLessThanOrEqual(size === 0 ? 0.3 : 0.25);
        }
      }
    }
  });

  it("when a car's steel, fibreglass, glass or tyre hits anything at any size, then the loudest 20 ms under 250 Hz (the thud) begins before the loudest 20 ms over 1 kHz (the material) is over", () => {
    for (const car of ["steel", "fibreglass", "glass", "rubber"] as const) {
      for (const other of SOUND_MATS) {
        for (const size of SIZES) {
          for (const variation of variations) {
            const x = renderOf(car, other, size, variation);
            const thud = loudestWindow(x, BANK_RATE, 20, 250, 0.02);
            const material = loudestWindow(x, BANK_RATE, 1000, BANK_RATE / 2, 0.02);
            expect(thud.start, `${car} on ${other}, size ${size}, variation ${variation}: the thud starts (s) before the material's loudest 20 ms ends`).toBeLessThan(material.end);
          }
        }
      }
    }
  });

  it("when steel or fibreglass hits any material, then no one third-octave band over 1 kHz holds more than 35% of the energy over 1 kHz: a car body crunches and does not ring", () => {
    for (const car of ["steel", "fibreglass"] as const) {
      for (const other of SOUND_MATS) {
        for (const size of SIZES) {
          for (const variation of variations) {
            expect(thirdOctavePeakShare(renderOf(car, other, size, variation), BANK_RATE, 1000), `${car} on ${other}, size ${size}, variation ${variation}`).toBeLessThanOrEqual(0.35);
          }
        }
      }
    }
  });

  it("when a car's steel or fibreglass hits a window at any size, then at least 25% of the sound is under 500 Hz: the car thuds before the glass shatters", () => {
    for (const car of ["steel", "fibreglass"] as const) {
      for (const size of SIZES) {
        for (const variation of variations) expect(bandShare(renderOf(car, "glass", size, variation), BANK_RATE, 0, 500), `${car}, size ${size}, variation ${variation}`).toBeGreaterThanOrEqual(0.25);
      }
    }
  });

  it("when glass hits any material at any size, then at least 40% of its energy is over 2 kHz: the shatter stays bright", () => {
    for (const other of SOUND_MATS) {
      for (const size of SIZES) {
        for (const variation of variations) {
          expect(bandShare(renderOf("glass", other, size, variation), BANK_RATE, 2000, Infinity), `glass on ${other}, size ${size}, variation ${variation}`).toBeGreaterThanOrEqual(0.4);
        }
      }
    }
  });
});

describe("given a car's fibreglass panel hit, rendered at every size and variation", () => {
  const variations = Array.from({ length: HIT_VARIATIONS }, (_, variation) => variation);
  /** The share (0-1) of the buffers' energy in `lo`-`hi` Hz of `a` on `b`, least and greatest over the variations. */
  const shareRange = (a: SoundMat, b: SoundMat, size: HitSize, lo: number, hi: number): { least: number; most: number } => {
    const shares = variations.map((variation) => bandShare(renderOf(a, b, size, variation), BANK_RATE, lo, hi));
    return { least: Math.min(...shares), most: Math.max(...shares) };
  };

  it("when a tick or a hit of a panel on asphalt or concrete is rendered beside the same hit of steel, then the panel has more of its energy over 1 kHz and less under 250 Hz in every variation: lighter and brighter than a steel crash", () => {
    for (const other of ["asphalt", "concrete"] as const) {
      for (const size of [0, 1] as const) {
        for (const variation of variations) {
          const panel = renderOf("fibreglass", other, size, variation);
          const steel = renderOf("steel", other, size, variation);
          const label = `on ${other}, size ${size}, variation ${variation}`;
          expect(bandShare(panel, BANK_RATE, 1000, Infinity), `over 1 kHz ${label}`).toBeGreaterThan(bandShare(steel, BANK_RATE, 1000, Infinity));
          expect(bandShare(panel, BANK_RATE, 0, 250), `under 250 Hz ${label}`).toBeLessThan(bandShare(steel, BANK_RATE, 0, 250));
        }
      }
    }
  });

  it("when a tick or a hit of a panel is rendered on asphalt, concrete or another panel, then most of it is mid: at least 40% at 500 Hz-2 kHz (a real fibreglass scooter's two hits on asphalt: 51-62%, its thud here in the same buffer), and at most 30% of a tick and 25% of a hit over 2 kHz", () => {
    for (const other of ["asphalt", "concrete", "fibreglass"] as const) {
      for (const size of [0, 1] as const) {
        const mid = shareRange("fibreglass", other, size, 500, 2000);
        const top = shareRange("fibreglass", other, size, 2000, Infinity);
        expect(mid.least, `fibreglass on ${other}, size ${size}: share at 500 Hz-2 kHz`).toBeGreaterThanOrEqual(0.4);
        expect(top.most, `fibreglass on ${other}, size ${size}: share over 2 kHz`).toBeLessThanOrEqual(size === 0 ? 0.3 : 0.25);
      }
    }
  });

  it("when a crash of steel or of panels is rendered, then it is deep and weighty: at least 25% of its energy at 20-120 Hz and at least 25% at 120-500 Hz, in every variation (a real crash's low thud: 43% at 20-60 Hz; its weight at 120-500 Hz: 44%)", () => {
    for (const [a, b] of [["steel", "steel"], ["fibreglass", "fibreglass"], ["steel", "fibreglass"], ["fibreglass", "asphalt"], ["steel", "concrete"]] as const) {
      const deep = shareRange(a, b, 2, 20, 120);
      const weight = shareRange(a, b, 2, 120, 500);
      expect(deep.least, `${a} on ${b}: share at 20-120 Hz`).toBeGreaterThanOrEqual(0.25);
      expect(weight.least, `${a} on ${b}: share at 120-500 Hz`).toBeGreaterThanOrEqual(0.25);
    }
  });

  it("when a crash is heard at 4 m, then it is within 1 dB of -25.8 dB rms (the old crash's level) and 8 dB or more over the hit: its thud and boom do not set a peak the rest of it cannot reach", () => {
    for (const car of ["steel", "fibreglass"] as const) {
      const db = (x: Float32Array): number => 20 * Math.log10(rmsOf(x));
      const crash = db(heard(20, car, car));
      expect(crash, `${car} crash: rms (dB)`).toBeGreaterThan(-26.8);
      expect(crash, `${car} crash: rms (dB)`).toBeLessThan(-24.8);
      expect(crash - db(heard(6, car, car)), `${car}: crash over hit (dB)`).toBeGreaterThan(8);
    }
  });
});
