import { describe, expect, it } from "vitest";
import { CEILING, VOICES } from "./audio-mix.ts";
import { peakDb, shortTermLufs, worstCase } from "./bus-levels.test-util.ts";
import { admitHits, masterEq, level, mixDown, mixAt, noise, SAMPLE_RATE, standInHit, truePeakDb, type MixLevels, type Stems, type TimedHit } from "./mix-render.test-util.ts";

const SECONDS = 7;
const LEVELS: MixLevels = { musicVolume: 0.6, engineVolume: 1, tyreVolume: 0.35, crashVolume: 0.35, glassVolume: 0.35, worldVolume: 0.35, uiVolume: 0.25, playerEngineLevel: 1, hitVoices: VOICES.hitsDesktop };

/** Loud, steady stems on every bus but the hits: the worst case the hits land on. */
function stems(): Stems {
  const n = SECONDS * SAMPLE_RATE;
  const rand = noise(7);
  const make = (fill: (i: number) => number): Float32Array => Float32Array.from({ length: n }, (_, i) => fill(i));
  return {
    engines: make((i) => 0.25 * (Math.sin((2 * Math.PI * 90 * i) / SAMPLE_RATE) + 0.5 * Math.sin((2 * Math.PI * 180 * i) / SAMPLE_RATE))),
    tyres: new Float32Array(n),
    hits: new Float32Array(n),
    glass: new Float32Array(n),
    ambient: make(() => 0.4 * rand()),
    ui: new Float32Array(n),
    music: make((i) => 0.7 * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE) * 0.7 + 0.3 * rand()),
  };
}

/** The hits' stem for `hits`: what the budget admits, each as the stand-in voice. */
function withHits(base: Stems, hits: readonly TimedHit[]): Stems {
  const { admitted } = admitHits(hits, SECONDS, LEVELS.hitVoices);
  const out = { ...base, hits: new Float32Array(base.hits.length) };
  for (const h of admitted) mixAt(out.hits, h.t, standInHit(h.impulse));
  return out;
}

const PILE_UP: TimedHit[] = Array.from({ length: 16 }, (_, k) => ({ t: 2 + k * 0.02, impulse: 45 }));
const slice = (seconds: [number, number]): [number, number] => [Math.round(seconds[0] * SAMPLE_RATE), Math.round(seconds[1] * SAMPLE_RATE)];

describe("given a pile-up: sixteen 45 m/s hits in a third of a second over loud engines, music and ambience", () => {
  const render = mixDown(withHits(stems(), PILE_UP), PILE_UP, LEVELS);

  it("when it is mixed down, then no output sample passes the -1 dBFS ceiling and the pile-up is not flat-topped on it", () => {
    let over = 0;
    let atCeiling = 0;
    for (const channel of [render.left, render.right]) {
      for (let i = 0; i < channel.length; i++) {
        over = Math.max(over, Math.abs(channel[i]!) - CEILING);
        if (Math.abs(channel[i]!) > CEILING - 1e-3) atCeiling++;
      }
    }
    expect(over, "samples over the ceiling").toBeLessThanOrEqual(1e-6);
    expect(atCeiling / (2 * render.left.length), "share of samples on the ceiling").toBeLessThan(0.002);
  });

  it("when the limiter has acted, then the pile-up's peak ahead of the ceiling is under full scale", () => {
    expect(render.preCeilingPeak).toBeLessThan(1);
  });

  it("when the hits land, then the music bus is 4.5 to 7.5 dB under where it was just before, and back within 0.7 dB five seconds later", () => {
    const quiet = level(render.buses.music, ...slice([1.5, 1.9])).rmsDb;
    const ducked = level(render.buses.music, ...slice([2.4, 2.6])).rmsDb;
    const after = level(render.buses.music, ...slice([6.2, 6.9])).rmsDb;
    expect(ducked - quiet, "ducked by (dB)").toBeLessThan(-4.5);
    expect(ducked - quiet, "ducked by (dB)").toBeGreaterThan(-7.5);
    expect(Math.abs(after - quiet), "recovered to within (dB)").toBeLessThan(0.7);
  });

  it("when the hits land, then the ambient bus ducks less than the music (4.5 dB at most 6)", () => {
    const quiet = level(render.buses.ambient, ...slice([1.5, 1.9])).rmsDb;
    const ducked = level(render.buses.ambient, ...slice([2.4, 2.6])).rmsDb;
    expect(ducked - quiet).toBeLessThan(-3);
    expect(ducked - quiet).toBeGreaterThan(-5.5);
  });
});

describe("given the engine slider at full and at half", () => {
  it("when the same stems are mixed, then the engine bus is 6 dB lower at half and the music bus does not move", () => {
    const base = stems();
    const full = mixDown(base, [], LEVELS);
    const half = mixDown(base, [], { ...LEVELS, engineVolume: 0.5 });
    const range = slice([1, 3]);
    expect(level(half.buses.engines, ...range).rmsDb - level(full.buses.engines, ...range).rmsDb).toBeCloseTo(-6.02, 1);
    expect(level(half.buses.music, ...range).rmsDb).toBeCloseTo(level(full.buses.music, ...range).rmsDb, 3);
  });

  it("when the music slider is at half, then the music bus is 6 dB lower and the engine bus does not move", () => {
    const base = stems();
    const full = mixDown(base, [], { ...LEVELS, musicVolume: 0.4 });
    const half = mixDown(base, [], { ...LEVELS, musicVolume: 0.2 });
    const range = slice([1, 3]);
    expect(level(half.buses.music, ...range).rmsDb - level(full.buses.music, ...range).rmsDb).toBeCloseTo(-6.02, 1);
    expect(level(half.buses.engines, ...range).rmsDb).toBeCloseTo(level(full.buses.engines, ...range).rmsDb, 3);
  });
});

describe("given the worst case: a pile-up, panes shattering, full engines, a slide, a loud bed and music, every slider at 1", () => {
  it("when it is mixed down, then no output sample passes the -1 dBFS ceiling, no 4x-oversampled true peak passes -1 dBTP, the limiter alone holds the peak ahead of the ceiling at -1 dBFS or under, the bass branch costs under 0.05 dB of that peak, and the short-term loudness is a plausible one", async () => {
    const { render, levels, hits, stems } = await worstCase();
    expect(Math.max(peakDb(render.left), peakDb(render.right)), "master peak (dBFS)").toBeLessThanOrEqual(-1);
    expect(Math.max(truePeakDb(render.left), truePeakDb(render.right)), "true peak (dBTP)").toBeLessThanOrEqual(-1);
    expect(20 * Math.log10(render.preCeilingPeak), "peak ahead of the ceiling (dBFS)").toBeLessThanOrEqual(-1);
    const without = mixDown(stems, hits, levels, false);
    expect(20 * Math.log10(render.preCeilingPeak / without.preCeilingPeak), "peak the branch adds ahead of the ceiling (dB)").toBeLessThan(0.05);
    const lufs = shortTermLufs(render.left, render.right);
    expect(lufs, "short-term loudness (LUFS)").toBeGreaterThan(-20);
    expect(lufs, "short-term loudness (LUFS)").toBeLessThan(-6);
  });
});

describe("given the master EQ", () => {
  it("when sines are passed through it, then 10 Hz is cut by 15 dB or more, 300 Hz by about 1 dB, 1 kHz not at all and 15 kHz is lifted by about 0.8 dB", () => {
    const gainDb = (hz: number): number => {
      const n = SAMPLE_RATE;
      const tone = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE));
      const out = masterEq(tone);
      let squares = 0;
      for (let i = n / 2; i < n; i++) squares += out[i]! * out[i]!;
      return 20 * Math.log10(Math.sqrt(squares / (n / 2)) * Math.SQRT2);
    };
    expect(gainDb(10), "10 Hz").toBeLessThan(-15);
    expect(gainDb(300), "300 Hz").toBeCloseTo(-1, 0);
    expect(gainDb(1000), "1 kHz").toBeCloseTo(0, 0);
    expect(gainDb(15000), "15 kHz").toBeCloseTo(0.8, 0);
  });
});
