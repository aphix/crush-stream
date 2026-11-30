import { describe, expect, it, vi } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { distanceGain, hitGain, TICK_MAX } from "./hit-synth.ts";
import { EFFECT, EFFECT_KINDS, EFFECT_PEAK, effectRate, effectSamples, renderEffect } from "./effect-synth.ts";
import { type EffectEvent, HitSound } from "./hit-sound.ts";
import { bandShare } from "./hit-bands.test-util.ts";
import { FakeContext, FakeNode, centroidOf, peakOf, rmsOf } from "./hit-sound.test-util.ts";

// The bank is rendered on this thread, at once, so a sound is ready as it is made.
vi.mock("./audio-render-remote.ts", async () => (await import("./audio-render-remote.test-util.ts")).syncRemote());

function rendered(kind: number): Float32Array {
  const out = new Float32Array(effectSamples(kind));
  renderEffect(kind, out);
  return out;
}

/** A recording context with a sound on it, its listener at the origin. */
function recorded(): { ctx: FakeContext; sound: HitSound } {
  const ctx = new FakeContext(true);
  const sound = new HitSound(ctx, new FakeNode(true));
  while (!sound.bankReady) sound.frame(0, 0, 0, 0);
  return { ctx, sound };
}

describe("given the effects' one-shots", () => {
  it("when every kind is rendered, then each is audible, finite and peaks at one", () => {
    for (let kind = 0; kind < EFFECT_KINDS; kind++) {
      const x = rendered(kind);
      expect(x.every(Number.isFinite), `kind ${kind}: finite`).toBe(true);
      expect(peakOf(x), `kind ${kind}: peak`).toBeCloseTo(1, 5);
      expect(rmsOf(x), `kind ${kind}: rms`).toBeGreaterThan(0.05);
    }
  });

  it("when a body's thud is rendered on paving, loose ground and grass, then each holds 85 to 99% of its energy at 60-500 Hz and under 2.5% below 40 Hz, and it is duller the softer the surface", () => {
    const centroids: number[] = [];
    for (const kind of [EFFECT.thudHard, EFFECT.thudLoose, EFFECT.thudSoft]) {
      const x = rendered(kind);
      expect(bandShare(x, effectRate(kind), 60, 500), `kind ${kind}: share at 60-500 Hz`).toBeGreaterThanOrEqual(0.85);
      expect(bandShare(x, effectRate(kind), 60, 500), `kind ${kind}: share at 60-500 Hz`).toBeLessThanOrEqual(0.99);
      expect(bandShare(x, effectRate(kind), 0, 40), `kind ${kind}: share under 40 Hz`).toBeLessThanOrEqual(0.025);
      centroids.push(centroidOf(x, effectRate(kind)));
    }
    expect(centroids[0]!, "paving over loose ground").toBeGreaterThan(centroids[1]!);
    expect(centroids[1]!, "loose ground over grass").toBeGreaterThan(centroids[2]!);
  });

  it("when the suspension's and the hinges' sounds and the knock are set against an impact, then none peaks above the lightest hit's (a tick at the tick's top speed)", () => {
    for (const kind of [EFFECT.squeak, EFFECT.rattle, EFFECT.knock, EFFECT.creak, EFFECT.dink]) expect(EFFECT_PEAK[kind]!, `kind ${kind}`).toBeLessThanOrEqual(hitGain(TICK_MAX));
  });

  it("when the sparks, the dink and the squeak are rendered, then they sit over 2 kHz in centroid, and the knock and the thud under it", () => {
    for (const kind of [EFFECT.spark, EFFECT.squeak, EFFECT.dink]) expect(centroidOf(rendered(kind), effectRate(kind)), `kind ${kind}`).toBeGreaterThan(2000);
    for (const kind of [EFFECT.knock, EFFECT.thudHard]) expect(centroidOf(rendered(kind), effectRate(kind)), `kind ${kind}`).toBeLessThan(2000);
  });

  // mutation: sed -i 's/ringAt(out, rate, at, resonances\[r\]!/ringAt(out, rate, at, resonances[0]!/' src/game/present/effect-synth.ts
  it("when the squeak is read in 30 ms windows, then no window puts over 60% of its energy in one 100 Hz band and each has at least 3 such bands holding 5% or more: a spread of harmonics, not a swept tone", () => {
    const x = rendered(EFFECT.squeak);
    const rate = effectRate(EFFECT.squeak);
    const size = Math.round(0.03 * rate);
    const whole = rmsOf(x);
    let read = 0;
    for (let at = 0; at + size <= x.length; at += size >> 1) {
      const window = x.subarray(at, at + size);
      if (rmsOf(window) < 0.1 * whole) continue;
      read++;
      let strongest = 0;
      let bands = 0;
      for (let lo = 150; lo < 6000; lo += 50) {
        const share = bandShare(window, rate, lo, lo + 100);
        strongest = Math.max(strongest, share);
        if ((lo - 150) % 100 === 0 && share >= 0.05) bands++;
      }
      expect(strongest, `window at ${(at / rate).toFixed(3)} s: strongest 100 Hz band`).toBeLessThanOrEqual(0.6);
      expect(bands, `window at ${(at / rate).toFixed(3)} s: bands of 5% or more`).toBeGreaterThanOrEqual(3);
    }
    expect(read, "windows read").toBeGreaterThan(5);
  });
});

const _effect: EffectEvent = { kind: 0, strength: 0, x: 0, y: 0, z: 0, seed: 0 };

/** Asks `sound` for an effect through the one reused event, as the game does. */
function effectOn(sound: HitSound, kind: number, strength: number, x: number, y: number, z: number, seed: number): void {
  _effect.kind = kind;
  _effect.strength = strength;
  _effect.x = x;
  _effect.y = y;
  _effect.z = z;
  _effect.seed = seed;
  sound.effect(_effect);
}

describe("given an effect asked of the hit sound", () => {
  const gainOf = (ctx: FakeContext): number => ctx.sources[0]!.sentTo!.gain.at(1);

  it("when it is asked at a strength, then one voice plays at the kind's peak times the strength and the distance's share, and half the strength is half the level", () => {
    const { ctx, sound } = recorded();
    effectOn(sound, EFFECT.dink, 1, 6, 0, 0, 3);
    expect(ctx.sources, "one voice").toHaveLength(1);
    expect(gainOf(ctx), "its level").toBeCloseTo(EFFECT_PEAK[EFFECT.dink]! * distanceGain(6), 6);
    const half = recorded();
    effectOn(half.sound, EFFECT.dink, 0.5, 6, 0, 0, 3);
    expect(gainOf(half.ctx), "at half strength").toBeCloseTo(gainOf(ctx) / 2, 6);
  });

  it("when it is asked with no strength, or from past the hearing range, then nothing plays", () => {
    const { ctx, sound } = recorded();
    effectOn(sound, EFFECT.snap, 0, 4, 0, 0, 1);
    effectOn(sound, EFFECT.snap, 1, 500, 0, 0, 1);
    expect(ctx.sources).toHaveLength(0);
  });

  it("when it is asked near and far, then the far one is quieter, and the voice is placed where the effect was", () => {
    const { ctx, sound } = recorded();
    effectOn(sound, EFFECT.knock, 1, 5, 2, -3, 1);
    effectOn(sound, EFFECT.knock, 1, 80, 0, 0, 1);
    const [near, far] = ctx.sources;
    expect(near!.sentTo!.gain.at(1), "near over far").toBeGreaterThan(far!.sentTo!.gain.at(1) * 3);
    const panner = near!.sentTo!.sentTo!.sentTo!;
    expect([panner.positionX.value, panner.positionY.value, panner.positionZ.value], "its place").toEqual([5, 2, -3]);
  });

  it("when the presented time runs at half speed, then the effect plays at half its pitch, near a tenth of its detune", () => {
    const { ctx, sound } = recorded();
    sound.frame(1 / FRAME_HZ, 0, 0, 0, 0.5);
    effectOn(sound, EFFECT.creak, 1, 5, 0, 0, 1);
    expect(ctx.sources[0]!.playbackRate.value).toBeGreaterThan(0.45);
    expect(ctx.sources[0]!.playbackRate.value).toBeLessThan(0.55);
  });

  it("when effects are asked on, then a call allocates only the boxed numbers it passes to the audio API", () => {
    const ctx = new FakeContext(false);
    const sound = new HitSound(ctx, new FakeNode(false));
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    const run = (call: number): void => {
      ctx.currentTime = call * 0.05;
      effectOn(sound, call % EFFECT_KINDS, 0.3 + 0.1 * (call % 7), 3 + (call % 13), 0, (call % 5) * 2, call);
      sound.frame(0.05, 0, 0, 0);
    };
    let next = 0;
    const bytes = untilQuiet(() => {
      const from = next;
      next += 4000;
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) run(call);
      }, { fn: "effect", file: "hit-sound.ts" }) / 4000;
    }, 128);
    expect(bytes, "bytes an effect call").toBeLessThanOrEqual(128);
  });
});
