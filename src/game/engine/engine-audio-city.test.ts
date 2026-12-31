import { describe, expect, it, vi } from "vitest";
import { EFFECT, effectRate, effectSamples, renderEffect } from "../present/effect-synth.ts";
import { bandShare } from "../present/hit-bands.test-util.ts";
import { recorded } from "../present/hit-sound-fixtures.test-util.ts";
import { rmsOf } from "../present/hit-sound.test-util.ts";
import { AudioEffects } from "./engine-audio-effects.ts";

vi.mock("../present/audio-render-remote.ts", async () => (await import("../present/audio-render-remote.test-util.ts")).syncRemote());

const EYE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1.6, 0, 1];

/** The levels and lowpasses (Hz) of the voices that a club's strike and a cracked pane `away` m from the camera start. */
function heardFrom(away: number, { isOn = true, isWalled = false } = {}): { level: number; cutoff: number }[] {
  const { ctx, sound } = recorded();
  const effects = new AudioEffects({ effect: (e) => sound.effect(e), hit: (e) => sound.hit(e, 0, 1.6, 0), scrape: () => {} }, { eye: () => (isOn ? EYE : null), wallBetween: () => isWalled });
  effects.cityEffect(EFFECT.clubStrike, 1, away, 1.6, 0);
  effects.cityHit("glass", "glass", 8, away, 1.6, 0);
  return ctx.sources.map((source) => ({ level: source.sentTo!.gain.at(10), cutoff: source.sentTo!.sentTo!.frequency.at(10) }));
}

describe("given something that happens in the city", () => {
  it("when it is farther away, then it is heard more quietly, and from the other end of the city not at all", () => {
    const [near, far] = [heardFrom(5), heardFrom(60)];
    expect(near, "both sounds near by").toHaveLength(2);
    for (const [at, { level }] of far.entries()) expect(level, `sound ${at}, far over near`).toBeLessThan(near[at]!.level / 4);
    expect(heardFrom(500)).toHaveLength(0);
  });

  it("when a building stands between, then it is quieter and duller", () => {
    const [open, walled] = [heardFrom(10), heardFrom(10, { isWalled: true })];
    expect(walled, "still heard").toHaveLength(2);
    for (const [at, { level, cutoff }] of walled.entries()) {
      expect(level, `sound ${at}: level`).toBeLessThan(open[at]!.level / 2);
      expect(cutoff, `sound ${at}: lowpass`).toBeLessThan(open[at]!.cutoff / 4);
    }
  });

  it("when sound is off, then nothing starts", () => {
    expect(heardFrom(5), "control: with sound on").toHaveLength(2);
    expect(heardFrom(5, { isOn: false })).toHaveLength(0);
  });
});

describe("given a golf club that meets its ball", () => {
  it("when the strike is heard, then a dry thwack is over in 10 ms and a bright ring is left that is gone within a quarter of a second", () => {
    const rate = effectRate(EFFECT.clubStrike);
    const strike = new Float32Array(effectSamples(EFFECT.clubStrike));
    renderEffect(EFFECT.clubStrike, strike);
    const [dry, ring, tail] = [strike.subarray(0, 0.01 * rate), strike.subarray(0.012 * rate, 0.1 * rate), strike.subarray(0.2 * rate)];
    expect(rmsOf(dry), "the thwack over the ring").toBeGreaterThan(2 * rmsOf(ring));
    expect(rmsOf(ring), "the ring, against the thwack").toBeGreaterThan(0.15 * rmsOf(dry));
    expect(bandShare(ring, rate, 3000, 8000), "the ring's share over 3 kHz").toBeGreaterThan(0.9);
    expect(tail.length, "control: a tail to read").toBeGreaterThan(0.04 * rate);
    expect(rmsOf(tail), "what is left of the ring").toBeLessThan(0.1 * rmsOf(ring));
  });
});
