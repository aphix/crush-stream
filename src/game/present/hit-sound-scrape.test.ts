import { describe, expect, it, vi } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { HitSound, type SoundMat } from "./hit-sound.ts";
import { bandShare } from "./hit-bands.test-util.ts";
import { recorded, scrapeOn } from "./hit-sound-fixtures.test-util.ts";
import { FakeContext, FakeNode, centroidOf, mixRecording, rmsOf } from "./hit-sound.test-util.ts";
import { BANK_RATE } from "./hit-synth.ts";
import { renderScrapeLoop, SCRAPE_VARIATIONS, scrapeKind, scrapeSamples } from "./scrape-synth.ts";

vi.mock("./audio-render-remote.ts", async () => (await import("./hit-bank-stand-in.test-util.ts")).workerStandIn());

/** The bytes a scrape call may allocate: a scrape passes a few non-integer numbers to the audio API, each a boxed double (16 B) the API's own calls need. */
const SCRAPE_BOUND_B = 16;

describe("given a car sliding on the ground", () => {
  /** A contact `id` sliding at `speed` and `force` for `seconds`, called each frame, mixed. */
  function slid(a: SoundMat, b: SoundMat, speed: number, force: number, seconds = 1.5): Float32Array {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < seconds * 60; frame++) {
      ctx.currentTime = frame / 60;
      scrapeOn(sound, 7, speed, force, 5, 0, 0, a, b);
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
    return mixRecording(ctx, seconds, BANK_RATE).subarray(Math.round(0.7 * BANK_RATE));
  }

  it("when steel scrapes concrete at 3, 8 and 15 m/s, then it is louder and brighter the faster it goes", () => {
    const [slow, mid, fast] = [3, 8, 15].map((speed) => slid("steel", "concrete", speed, 1));
    expect(rmsOf(mid!), "8 over 3: level").toBeGreaterThan(rmsOf(slow!));
    expect(rmsOf(fast!), "15 over 8: level").toBeGreaterThan(rmsOf(mid!));
    expect(centroidOf(fast!, BANK_RATE), "15 over 3: brightness").toBeGreaterThan(centroidOf(slow!, BANK_RATE));
  });

  it("when steel scrapes concrete at 10 m/s with 500 N and then 6000 N, then the harder press is louder", () => {
    expect(rmsOf(slid("steel", "concrete", 10, 1))).toBeGreaterThan(rmsOf(slid("steel", "concrete", 10, 0.25)) * 1.3);
  });

  it("when the contact stops being called, then its loop fades and is stopped within a third of a second", () => {
    const { ctx, sound } = recorded();
    scrapeOn(sound, 3, 10, 1, 5, 0, 0, "steel", "concrete");
    const loop = ctx.sources[0]!;
    const gain = loop.sentTo!.gain;
    for (let frame = 0; frame < 30; frame++) {
      ctx.currentTime = frame / 60;
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
    expect(loop.stopAt, "stopped").toBeLessThan(Infinity);
    expect(gain.at(0.5), "faded to nothing").toBeLessThan(1e-3);
  });

  it("when two contacts slide, then each has its own loop and a repeated id keeps its loop", () => {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 3; frame++) {
      scrapeOn(sound, 1, 8, 0.7, 5, 0, 0, "steel", "concrete");
      scrapeOn(sound, 2, 8, 0.7, 6, 0, 0, "rubber", "gravel");
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
    expect(ctx.sources, "two loops").toHaveLength(2);
  });

  it("when scrape calls run with the contact sliding, then they allocate nothing a call", () => {
    const ctx = new FakeContext(false);
    const sound = new HitSound(ctx, new FakeNode(false));
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    const run = (call: number): void => {
      ctx.currentTime = call / 60;
      scrapeOn(sound, 1, 4 + (call % 9), 0.3 + 0.1 * (call % 5), 5, 0, 0, "rubber", "gravel");
      scrapeOn(sound, 2, 6 + (call % 5), 0.5, 6, 0, 0, "steel", "asphalt");
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    };
    let next = 0;
    const bytes = untilQuiet(() => {
      const from = next;
      next += 2000;
      // The whole run counts: V8 inlines `scrape` into it, and the profiler, which sees no frame of an inlined function, would read 0 whatever it allocates.
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) run(call);
      }) / 4000;
    }, SCRAPE_BOUND_B);
    expect(bytes, "bytes a scrape call").toBeLessThanOrEqual(SCRAPE_BOUND_B);
  });
});

describe("given the scrape loops", () => {
  const rate = BANK_RATE;

  function loopOf(a: SoundMat, b: SoundMat): Float32Array {
    const out = new Float32Array(scrapeSamples(rate));
    renderScrapeLoop(scrapeKind(a, b), 0, rate, out);
    return out;
  }

  it("when each pair class is looked up, then steel on steel scratches, steel on paving grinds, steel on loose ground crunches, rubber on loose ground rumbles, and glass, plants and wood have their own", () => {
    expect(scrapeKind("steel", "concrete")).toBe(scrapeKind("steel", "asphalt"));
    expect(scrapeKind("steel", "concrete")).toBe(scrapeKind("steel", "stone"));
    expect(scrapeKind("steel", "gravel")).toBe(scrapeKind("steel", "sand"));
    expect(scrapeKind("rubber", "gravel")).toBe(scrapeKind("rubber", "dirt"));
    expect(new Set([scrapeKind("steel", "steel"), scrapeKind("steel", "concrete"), scrapeKind("steel", "gravel"), scrapeKind("rubber", "gravel"), scrapeKind("rubber", "asphalt"), scrapeKind("glass", "steel"), scrapeKind("hay", "steel"), scrapeKind("wood", "steel")]).size).toBe(8);
  });

  it("when steel's scratch, grind and crunch loops are rendered, then each has at most 20% of its energy over 4 kHz, the grind and the crunch at most 6% under 120 Hz (no sub-bass static), and their spectral centroids are at least a third of an octave apart", () => {
    const kinds = { scratch: [["steel", "steel"]], grind: [["steel", "concrete"], ["steel", "asphalt"], ["steel", "stone"]], crunch: [["steel", "gravel"], ["steel", "dirt"], ["steel", "sand"]] } as const;
    const centroids: Record<string, number[]> = { scratch: [], grind: [], crunch: [] };
    for (const [name, pairs] of Object.entries(kinds)) {
      for (const [a, b] of pairs) {
        for (let variation = 0; variation < SCRAPE_VARIATIONS; variation++) {
          const x = new Float32Array(scrapeSamples(rate));
          renderScrapeLoop(scrapeKind(a, b), variation, rate, x);
          const label = `${name}: ${a} on ${b}, variation ${variation}`;
          expect(bandShare(x, rate, 4000, Infinity), `${label}: share over 4 kHz`).toBeLessThanOrEqual(0.2);
          if (name !== "scratch") expect(bandShare(x, rate, 0, 120), `${label}: share under 120 Hz`).toBeLessThanOrEqual(0.06);
          centroids[name]!.push(centroidOf(x, rate));
        }
      }
    }
    const third = 2 ** (1 / 3);
    for (const [p, q] of [["scratch", "grind"], ["grind", "crunch"], ["scratch", "crunch"]] as const) {
      for (const hz of centroids[p]!) {
        for (const other of centroids[q]!) expect(Math.max(hz, other) / Math.min(hz, other), `${p} (${hz.toFixed(0)} Hz) against ${q} (${other.toFixed(0)} Hz)`).toBeGreaterThanOrEqual(third);
      }
    }
  });

  it("when a car's panels slide, then panel on panel scratches, panel on paving grinds and panel on loose ground crunches, as steel does", () => {
    expect(scrapeKind("fibreglass", "fibreglass")).toBe(scrapeKind("steel", "steel"));
    expect(scrapeKind("fibreglass", "steel")).toBe(scrapeKind("steel", "steel"));
    expect(scrapeKind("fibreglass", "concrete")).toBe(scrapeKind("steel", "concrete"));
    expect(scrapeKind("fibreglass", "gravel")).toBe(scrapeKind("steel", "gravel"));
  });

  it("when the crunch loop is rendered, then it has grains and not only a rumble: at least 10% of its energy at 1.5-5 kHz (the old loop's: 3%) and at most 90% under 1 kHz", () => {
    for (const [a, b] of [["steel", "gravel"], ["steel", "dirt"], ["steel", "sand"]] as const) {
      for (let variation = 0; variation < SCRAPE_VARIATIONS; variation++) {
        const x = new Float32Array(scrapeSamples(rate));
        renderScrapeLoop(scrapeKind(a, b), variation, rate, x);
        expect(bandShare(x, rate, 1500, 5000), `${a} on ${b}, variation ${variation}: share at 1.5-5 kHz`).toBeGreaterThanOrEqual(0.1);
        expect(bandShare(x, rate, 0, 1000), `${a} on ${b}, variation ${variation}: share under 1 kHz`).toBeLessThanOrEqual(0.9);
      }
    }
  });

  it("when every loop is rendered, then it is audible, finite and has no step at its seam", () => {
    for (const [a, b] of [["steel", "concrete"], ["steel", "gravel"], ["rubber", "gravel"], ["rubber", "asphalt"], ["glass", "steel"], ["hay", "steel"], ["wood", "steel"]] as const) {
      const x = loopOf(a, b);
      expect(x.every(Number.isFinite), `${a}/${b}: finite`).toBe(true);
      expect(rmsOf(x), `${a}/${b}: rms`).toBeGreaterThan(0.02);
      const seam = Math.abs(x[x.length - 1]! - x[0]!);
      expect(seam, `${a}/${b}: step at the seam against the loop's rms`).toBeLessThan(rmsOf(x) * 6);
    }
  });
});

describe("given a scrape by surface pair", () => {
  const rate = BANK_RATE;

  /** The shares of a pair's loop under 320 Hz, at 320-1000, 1000-3000 and over 3 kHz, per variation. */
  function shares(a: SoundMat, b: SoundMat, variation: number): readonly [number, number, number, number] {
    const x = new Float32Array(scrapeSamples(rate));
    renderScrapeLoop(scrapeKind(a, b), variation, rate, x);
    return [bandShare(x, rate, 0, 320), bandShare(x, rate, 320, 1000), bandShare(x, rate, 1000, 3000), bandShare(x, rate, 3000, Infinity)];
  }

  it("when metal scrapes asphalt, metal, gravel, dirt and grass, then each pair has its own spectrum: asphalt's grind holds a third at 320-1000 Hz, metal on metal over a fifth over 3 kHz, loose ground's crunch 15% under 320 Hz and 5% over 3 kHz, and grass's rustle over 40% over 3 kHz and under 15% under 1 kHz", () => {
    for (let variation = 0; variation < SCRAPE_VARIATIONS; variation++) {
      const [asphalt, steel, gravel, dirt, grass] = [shares("steel", "asphalt", variation), shares("steel", "steel", variation), shares("steel", "gravel", variation), shares("steel", "dirt", variation), shares("steel", "grass", variation)];
      expect(asphalt[1], `asphalt ${variation}: share at 320-1000 Hz`).toBeGreaterThanOrEqual(0.33);
      expect(steel[3], `steel ${variation}: share over 3 kHz`).toBeGreaterThanOrEqual(0.2);
      expect(steel[1], `steel ${variation}: share at 320-1000 Hz`).toBeLessThanOrEqual(0.25);
      for (const loose of [gravel, dirt]) {
        expect(loose[0], `loose ground ${variation}: share under 320 Hz`).toBeGreaterThanOrEqual(0.15);
        expect(loose[3], `loose ground ${variation}: share over 3 kHz`).toBeGreaterThanOrEqual(0.05);
      }
      expect(grass[3], `grass ${variation}: share over 3 kHz`).toBeGreaterThanOrEqual(0.4);
      expect(grass[0] + grass[1], `grass ${variation}: share under 1 kHz`).toBeLessThanOrEqual(0.15);
    }
  });

  it("when every pair of those surfaces is compared, then no two share a loop kind but metal on gravel and on dirt, and their centroids are at least a quarter octave apart", () => {
    const pairs = [["steel", "asphalt"], ["steel", "steel"], ["steel", "gravel"], ["steel", "grass"]] as const;
    expect(new Set(pairs.map(([a, b]) => scrapeKind(a, b))).size).toBe(4);
    expect(scrapeKind("steel", "dirt")).toBe(scrapeKind("steel", "gravel"));
    const quarter = 2 ** 0.25;
    const centroids = pairs.map(([a, b]) => {
      const x = new Float32Array(scrapeSamples(rate));
      renderScrapeLoop(scrapeKind(a, b), 0, rate, x);
      return centroidOf(x, rate);
    });
    for (let i = 0; i < centroids.length; i++) {
      for (let j = i + 1; j < centroids.length; j++) expect(Math.max(centroids[i]!, centroids[j]!) / Math.min(centroids[i]!, centroids[j]!), `${pairs[i]!.join("/")} against ${pairs[j]!.join("/")}`).toBeGreaterThanOrEqual(quarter);
    }
  });
});

describe("given a car dragged along the ground", () => {
  /** A panel (fibreglass) or steel dragged on `b` at `speed` for a second and a half, called each frame, heard through the sound's gain and lowpass; the last second. */
  function dragged(a: SoundMat, b: SoundMat, speed: number): Float32Array {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 90; frame++) {
      ctx.currentTime = frame / FRAME_HZ;
      scrapeOn(sound, 1, speed, 0.6, 5, 0, 0, a, b);
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
    return mixRecording(ctx, 1, BANK_RATE, 0.5);
  }

  it("when a panel is dragged over asphalt and steel over dirt at 4, 9 and 15 m/s, then at most 4% of the sound is under 60 Hz, 10% under 120 Hz and 50% under 320 Hz: no sub-bass static the length of the drag", () => {
    for (const [a, b] of [["fibreglass", "asphalt"], ["steel", "dirt"]] as const) {
      for (const speed of [4, 9, 15]) {
        const x = dragged(a, b, speed);
        expect(bandShare(x, BANK_RATE, 0, 60), `${a} on ${b} at ${speed} m/s: share under 60 Hz`).toBeLessThanOrEqual(0.04);
        expect(bandShare(x, BANK_RATE, 0, 120), `${a} on ${b} at ${speed} m/s: share under 120 Hz`).toBeLessThanOrEqual(0.1);
        expect(bandShare(x, BANK_RATE, 0, 320), `${a} on ${b} at ${speed} m/s: share under 320 Hz`).toBeLessThanOrEqual(0.5);
      }
    }
  });
});

describe("given scrape calls with changing arguments", () => {
  /** Calls scrape for contact 1 once a frame with the given materials, `frames` times from frame `from`. */
  function scraping(sound: HitSound, ctx: FakeContext, a: SoundMat, b: SoundMat, from: number, frames: number): void {
    for (let frame = from; frame < from + frames; frame++) {
      ctx.currentTime = frame / FRAME_HZ;
      scrapeOn(sound, 1, 8, 0.8, 5, 0, 0, a, b);
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
    }
  }

  it("when a contact id's materials change and stay changed, then after three frames the new pair's loop starts and the old one fades out within 15 ms", () => {
    const { ctx, sound } = recorded();
    scraping(sound, ctx, "steel", "concrete", 0, 5);
    scraping(sound, ctx, "rubber", "gravel", 5, 2);
    expect(ctx.sources, "the old loop still plays after two frames").toHaveLength(1);
    scraping(sound, ctx, "rubber", "gravel", 7, 1);
    expect(ctx.sources, "two loops").toHaveLength(2);
    const old = ctx.sources[0]!;
    expect(old.stopAt, "stops 15 ms after the switch").toBeCloseTo(7 / FRAME_HZ + 0.015, 6);
    expect(old.sentTo!.gain.at(7 / FRAME_HZ + 0.012), "faded by then").toBeLessThan(0.05 * old.sentTo!.gain.at(7 / FRAME_HZ));
    expect(ctx.sources[1]!.buffer, "another loop").not.toBe(old.buffer);
  });

  it("when a contact flips between two kinds every frame, then it keeps its one loop", () => {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 40; frame++) scraping(sound, ctx, frame % 2 === 0 ? "steel" : "rubber", frame % 2 === 0 ? "concrete" : "gravel", frame, 1);
    expect(ctx.sources).toHaveLength(1);
  });

  it("when the id is negative, then nothing plays", () => {
    const { ctx, sound } = recorded();
    scrapeOn(sound, -1, 8, 0.8, 5, 0, 0, "steel", "concrete");
    expect(ctx.sources).toHaveLength(0);
  });

  it("when the same scrape is heard from 5 m and from 155 m by the listener frame() was given, then the far one is quieter", () => {
    const level = (listenerX: number): number => {
      const { ctx, sound } = recorded();
      for (let frame = 0; frame < 90; frame++) {
        ctx.currentTime = frame / FRAME_HZ;
        sound.frame(1 / FRAME_HZ, listenerX, 0, 0);
        scrapeOn(sound, 2, 12, 1, 5, 0, 0, "steel", "concrete");
      }
      return rmsOf(mixRecording(ctx, 1.5, BANK_RATE).subarray(Math.round(0.7 * BANK_RATE)));
    };
    expect(level(155)).toBeLessThan(level(0) * 0.5);
  });
});
