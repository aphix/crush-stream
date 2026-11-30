import { describe, expect, it, vi } from "vitest";
import { HitSound } from "./hit-sound.ts";
import { bandShare, loudestWindow } from "./hit-bands.test-util.ts";
import { event, heard, panned, renderOf, scrapeOn, SIZES } from "./hit-sound-fixtures.test-util.ts";
import { FakeContext, FakeNode, centroidOf, peakOf } from "./hit-sound.test-util.ts";
import { BANK_RATE, HIT_VARIATIONS, hitSize, PANE_CRACK_IMPULSE, PANE_SHATTER_IMPULSE } from "./hit-synth.ts";

vi.mock("./audio-render-remote.ts", async () => (await import("./hit-bank-stand-in.test-util.ts")).workerStandIn());

describe("given hits and scrapes with glass in them", () => {
  /** A recorded sound with a main bus and a glass bus. */
  function twoBuses(): { ctx: FakeContext; sound: HitSound; main: FakeNode; glass: FakeNode } {
    const ctx = new FakeContext(true);
    const main = new FakeNode(true);
    const glass = new FakeNode(true);
    const sound = new HitSound(ctx, main, true, glass);
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    return { ctx, sound, main, glass };
  }

  it("when a steel hit and a glass hit land, then the steel one reaches the crash bus and the glass one the glass bus", () => {
    const { ctx, sound, main, glass } = twoBuses();
    sound.hit(event(6, "steel", "asphalt"), 0, 0, 0);
    sound.hit(event(6, "glass", "steel", 4, 1), 0, 0, 0);
    expect(ctx.sources, "both sounded").toHaveLength(2);
    expect(panned(ctx.sources[0]!).sentTo, "the steel hit's bus").toBe(main);
    expect(panned(ctx.sources[1]!).sentTo, "the glass hit's bus").toBe(glass);
  });

  it("when a voice that played glass is taken by a steel hit, then it goes back to the crash bus", () => {
    const { ctx, sound, main, glass } = twoBuses();
    for (let at = 0; at < 30; at++) sound.hit(event(6, "glass", "steel", 4, at), 0, 0, 0);
    ctx.currentTime = 5;
    sound.frame(0, 0, 0, 0);
    sound.hit(event(6, "steel", "asphalt"), 0, 0, 0);
    const last = ctx.sources[ctx.sources.length - 1]!;
    expect(panned(last).sentTo, "the steel hit's bus").toBe(main);
    expect(ctx.sources.some((source) => panned(source).sentTo === glass), "glass hits did reach the glass bus").toBe(true);
  });

  it("when a window scrapes on steel, then its loop goes to the glass bus; steel on asphalt goes to the crash bus", () => {
    const { ctx, sound, main, glass } = twoBuses();
    scrapeOn(sound, 1, 10, 0.8, 4, 0, 0, "glass", "steel");
    scrapeOn(sound, 2, 10, 0.8, 4, 0, 1, "steel", "asphalt");
    expect(ctx.sources, "two loops").toHaveLength(2);
    expect(panned(ctx.sources[0]!).sentTo, "the glass scrape's bus").toBe(glass);
    expect(panned(ctx.sources[1]!).sentTo, "the steel scrape's bus").toBe(main);
  });
});

/** The glass of `b8313e186`, measured there: the lowest spectral centroid (Hz) over every size and variation of glass on glass and of steel on glass. */
const OLD_GLASS_CENTROID: Record<string, number> = { glass: 5395, steel: 4871 };
const DB = (decibels: number): number => Math.pow(10, decibels / 20);

/** The time (s) the 2-8 kHz energy of `x` is centred on, read over 10 ms blocks. */
function energyCentre(x: Float32Array): number {
  const block = Math.round(0.01 * BANK_RATE);
  let weighted = 0;
  let total = 0;
  for (let at = 0; at + block <= x.length; at += block) {
    const part = x.subarray(at, at + block);
    const energy = bandShare(part, BANK_RATE, 2000, 8000) * part.reduce((sum, v) => sum + v * v, 0);
    weighted += (at / BANK_RATE + 0.005) * energy;
    total += energy;
  }
  return weighted / total;
}

describe("given a glass pane's sounds, rendered at every size and variation", () => {
  it("when the pane's own crack and break impulses are sized, then the crack is a hit-sized sound and the break a crash-sized one", () => {
    expect(hitSize(PANE_CRACK_IMPULSE), "the crack").toBe(1);
    expect(hitSize(PANE_SHATTER_IMPULSE), "the break").toBe(2);
  });

  it("when glass on glass is rendered at crash size, then a crackle of its top (2-8 kHz) ticks before the shatter: at least 1% of the band's energy before 45 ms, and the loudest 10 ms of the band after", () => {
    for (let variation = 0; variation < HIT_VARIATIONS; variation++) {
      const x = renderOf("glass", "glass", 2, variation);
      const crackle = x.subarray(Math.round(0.012 * BANK_RATE), Math.round(0.045 * BANK_RATE));
      const inBand = (part: Float32Array): number => bandShare(part, BANK_RATE, 2000, 8000) * part.reduce((sum, v) => sum + v * v, 0);
      expect(inBand(crackle) / inBand(x), `variation ${variation}: the crackle's share of the band's energy`).toBeGreaterThanOrEqual(0.01);
      expect(loudestWindow(x, BANK_RATE, 2000, 8000, 0.01).start, `variation ${variation}: where the shatter peaks (s)`).toBeGreaterThanOrEqual(0.045);
    }
  });

  it("when glass on glass is rendered at hit size, then it is the crack alone: its band's loudest 10 ms is within the first 40 ms", () => {
    for (let variation = 0; variation < HIT_VARIATIONS; variation++) expect(loudestWindow(renderOf("glass", "glass", 1, variation), BANK_RATE, 2000, 8000, 0.01).start, `variation ${variation}`).toBeLessThan(0.04);
  });

  it("when glass on glass and steel on glass are rendered at every size, then each centroid is at least 30% under the old glass's", () => {
    for (const other of ["glass", "steel"] as const) {
      for (const size of SIZES) {
        for (let variation = 0; variation < HIT_VARIATIONS; variation++) {
          expect(centroidOf(renderOf("glass", other, size, variation), BANK_RATE), `glass on ${other}, size ${size}, variation ${variation}`).toBeLessThanOrEqual(0.7 * OLD_GLASS_CENTROID[other]!);
        }
      }
    }
  });

  it("when glass on glass is rendered, then it is still brighter than steel on steel at hit size, and at least 40% of its energy is over 2 kHz", () => {
    for (let variation = 0; variation < HIT_VARIATIONS; variation++) {
      expect(centroidOf(renderOf("glass", "glass", 1, variation), BANK_RATE), `variation ${variation}`).toBeGreaterThan(centroidOf(renderOf("steel", "steel", 1, variation), BANK_RATE));
      expect(bandShare(renderOf("glass", "glass", 1, variation), BANK_RATE, 2000, Infinity), `variation ${variation}`).toBeGreaterThanOrEqual(0.4);
    }
  });

  it("when glass on glass is rendered at crash size, then its pre-break hum (150-250 Hz) holds at least 20% of its first 45 ms of energy in every variation", () => {
    for (let variation = 0; variation < HIT_VARIATIONS; variation++) {
      const first = renderOf("glass", "glass", 2, variation).subarray(0, Math.round(0.045 * BANK_RATE));
      expect(bandShare(first, BANK_RATE, 150, 250), `variation ${variation}: share of the first 45 ms at 150-250 Hz`).toBeGreaterThanOrEqual(0.2);
    }
  });

  it("when a pane breaks and a car's steel hits steel, both at the break's 16 m/s, then the glass peaks under the steel", () => {
    expect(peakOf(heard(PANE_SHATTER_IMPULSE, "glass", "glass")), "glass on glass").toBeLessThan(peakOf(heard(PANE_SHATTER_IMPULSE, "steel", "steel")) * DB(-4));
    expect(peakOf(heard(PANE_SHATTER_IMPULSE, "steel", "glass")), "steel on glass").toBeLessThan(peakOf(heard(PANE_SHATTER_IMPULSE, "steel", "steel")));
  });

  it("when the bank's three variations of glass on glass are rendered at hit and crash size, then each pair differs in spectrum (centroids at least 3% apart) and in envelope (the band's energy, 2-8 kHz, centred at least 4 ms apart)", () => {
    for (const size of [1, 2] as const) {
      const panes = Array.from({ length: HIT_VARIATIONS }, (_, variation) => renderOf("glass", "glass", size, variation));
      for (let a = 0; a < panes.length; a++) {
        for (let b = a + 1; b < panes.length; b++) {
          const [ca, cb] = [centroidOf(panes[a]!, BANK_RATE), centroidOf(panes[b]!, BANK_RATE)];
          expect(Math.abs(ca - cb) / Math.min(ca, cb), `size ${size}, variations ${a} and ${b}: centroid difference`).toBeGreaterThanOrEqual(0.03);
          expect(Math.abs(energyCentre(panes[a]!) - energyCentre(panes[b]!)), `size ${size}, variations ${a} and ${b}: envelope (s)`).toBeGreaterThanOrEqual(0.004);
        }
      }
    }
  });

  it("when twelve panes break at twelve places, then the sounds heard are not all one: at least four distinct centroids a 2% step apart", () => {
    const centroids = new Set<number>();
    for (let at = 0; at < 12; at++) centroids.add(Math.round(Math.log(centroidOf(heard(PANE_SHATTER_IMPULSE + at * 0.3, "glass", "glass", 3 + at * 1.7), BANK_RATE)) / Math.log(1.02)));
    expect(centroids.size).toBeGreaterThanOrEqual(4);
  });
});
