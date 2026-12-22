import { describe, expect, it, vi } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { MATERIALS, MAT } from "../kernel/material-ids.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import type { Within } from "../kernel/alloc-sample.test-util.ts";
import { HitSound, propSoundMat, surfaceSoundMat, type HitEvent, type SoundMat } from "./hit-sound.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { event, heard, panned, recorded, scrapeOn } from "./hit-sound-fixtures.test-util.ts";
import { FakeContext, FakeNode, mixRecording, peakOf, rmsOf } from "./hit-sound.test-util.ts";
import { BANK_RATE, SOUND_MATS } from "./hit-synth.ts";

vi.mock("./audio-render-remote.ts", async () => (await import("./hit-bank-stand-in.test-util.ts")).workerStandIn());

/** Calls a read drives, and the bytes a call may allocate: a hit passes a few non-integer numbers to the audio API, each a boxed double (16 B) the API's own calls need. */
const CALLS = 4000;
const HIT_BOUND_B = 128;
const FRAME_BOUND_B = 16;
/** Frames a hit in the frames' own read. */
const HIT_EVERY = 64;

describe("given the catalog's materials and the ground's surfaces", () => {
  const expected: Record<string, SoundMat> = { TYRE: "rubber", HAY: "hay", CRATE_WOOD: "wood", GLASS: "glass", DUMPSTER_STEEL: "steel", JERSEY_CONCRETE: "concrete", ROAD_MUD: "mud", TERRAIN_GRAVEL: "gravel", CONIFER_FOLIAGE: "foliage", ROCK: "stone", WATER: "water", ROAD_ASPHALT: "asphalt", PATCH_SAND: "sand", ROAD_GRASS: "grass", ROAD_DIRT: "dirt", CONE_BODY: "plastic", BUMPER_CHROME: "steel" };

  it("when named, then known materials sound as what they are made of", () => {
    for (const [name, mat] of Object.entries(expected)) expect(propSoundMat(name), name).toBe(mat);
  });

  it("when every material is mapped, then each role of the catalog has a sound of its own, and only plain plastic falls back to plastic", () => {
    const plasticRoles = new Set(["none", "plastic", "paper"]);
    for (const name of Object.keys(MAT)) {
      const role = MATERIALS[MAT[name as keyof typeof MAT]]![2];
      const mat = propSoundMat(name);
      expect(SOUND_MATS, name).toContain(mat);
      if (!plasticRoles.has(role)) expect(mat, `${name} (${role}) is not the plastic fallback`).not.toBe("plastic");
    }
    expect(propSoundMat("NOT_A_MATERIAL"), "unknown name").toBe("plastic");
  });

  it("when each ground surface is named, then it sounds as its own material, cobble as stone", () => {
    for (const id of SURFACE_IDS) expect(surfaceSoundMat(id), id).toBe(id === "cobble" ? "stone" : id);
  });
});

describe("given a pile-up of twenty cars", () => {
  /** `cars` cars each landing `hits` hits at once, at their own spots, `impulse` m/s each. */
  function pileUp(sound: HitSound, cars: number, hits: number, impulse: number): void {
    for (let car = 0; car < cars; car++) {
      for (let hit = 0; hit < hits; hit++) sound.hit(event(impulse + hit * 0.3, hit % 2 === 0 ? "fibreglass" : "glass", "fibreglass", 3 + car * 1.7, 2 + hit * 1.3), 0, 0, 0);
    }
  }

  it("when 20 cars land ten hits each in one frame, then no more than 24 voices sound and the quietest are the ones dropped", () => {
    const { ctx, sound } = recorded();
    pileUp(sound, 20, 10, 6);
    expect(ctx.sounding(), "sources sounding").toBeLessThanOrEqual(24);
    expect(sound.activeVoices(), "voices held").toBeLessThanOrEqual(24);
    sound.hit(event(30, "fibreglass", "fibreglass", 2, 1), 0, 0, 0);
    expect(ctx.sources.some((source) => source.buffer!.duration > 0.5), "the big crash took a voice from the quiet ones").toBe(true);
    expect(ctx.sounding(), "still capped").toBeLessThanOrEqual(24);
  });

  it("when the pile-up goes on for three seconds, then every frame stays within the cap and the mix stays finite and audible", () => {
    const { ctx, sound } = recorded();
    for (let frame = 0; frame < 180; frame++) {
      ctx.currentTime = frame / 60;
      sound.frame(1 / FRAME_HZ, 0, 0, 0);
      if (frame % 6 === 0) pileUp(sound, 20, 2, 4 + (frame % 11));
      expect(ctx.sounding(), `frame ${frame}`).toBeLessThanOrEqual(24);
    }
    const mix = mixRecording(ctx, 3.5, BANK_RATE);
    expect(mix.every(Number.isFinite)).toBe(true);
    expect(rmsOf(mix)).toBeGreaterThan(0.02);
    expect(peakOf(mix), "the unlimited pile-up stays within the master limiter's reach").toBeLessThan(1.6);
  });

  it("when twenty hits of one pair and size land at twenty places, then at least fifteen differ in buffer, pitch or level", () => {
    const { ctx, sound } = recorded();
    for (let car = 0; car < 20; car++) sound.hit(event(7, "steel", "steel", 3 + car * 2.1, car * 0.7), 0, 0, 0);
    const seen = new Set<string>();
    for (const source of ctx.sources) seen.add(`${source.buffer!.data[40]!.toFixed(5)}|${source.playbackRate.value.toFixed(4)}|${source.sentTo!.gain.at(1).toFixed(4)}`);
    expect(seen.size).toBeGreaterThanOrEqual(15);
  });

  it("when a held contact calls the same hit every step, then it sounds once, and a harder one in the same place sounds again", () => {
    const { ctx, sound } = recorded();
    for (let step = 0; step < 5; step++) {
      ctx.currentTime = step * 0.008;
      sound.hit(event(5, "steel", "concrete"), 0, 0, 0);
    }
    expect(ctx.sources, "one hit for the held contact").toHaveLength(1);
    sound.hit(event(15, "steel", "concrete"), 0, 0, 0);
    expect(ctx.sources.length, "the harder hit sounds").toBeGreaterThan(1);
  });
});

describe("given the hit path after load", () => {
  /** Bytes a call of `within` (all of the run without it) allocates over a driven run, once V8 has compiled it. */
  function perCall(run: (sound: HitSound, ctx: FakeContext, call: number) => void, bound: number, within?: Within): number {
    const ctx = new FakeContext(false);
    const sound = new HitSound(ctx, new FakeNode(false));
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    let next = 0;
    return untilQuiet(() => {
      const from = next;
      next += CALLS;
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) run(sound, ctx, call);
      }, within) / CALLS;
    }, bound);
  }

  const shared = event(9, "steel", "asphalt");

  const drive = (sound: HitSound, ctx: FakeContext, call: number): void => {
    ctx.currentTime = call * 0.05;
    shared.x = 3 + (call % 13);
    shared.z = (call % 7) * 2;
    shared.impulse = 1 + (call % 30);
    sound.hit(shared, 0, 0, 0);
    sound.frame(0.05, 0, 0, 0);
  };

  /** Frames with a hit among them once in `HIT_EVERY`, whose voice they release: the hit's own bytes are then a small part of a frame's bound. */
  const driveFrames = (sound: HitSound, ctx: FakeContext, call: number): void => {
    ctx.currentTime = call * 0.05;
    if (call % HIT_EVERY === 0) sound.hit(shared, 0, 0, 0);
    sound.frame(0.05, 0, 0, 0);
  };

  it("when hits and frames run on, then a hit costs only the boxed numbers it passes to the audio API, and a frame almost nothing", () => {
    expect(perCall(drive, HIT_BOUND_B, { fn: "hit", file: "hit-sound.ts" }), "bytes a hit").toBeLessThanOrEqual(HIT_BOUND_B);
    // The whole run counts: V8 inlines `frame` into it, and the profiler, which sees no frame of an inlined function, would read 0 whatever it allocates.
    expect(perCall(driveFrames, FRAME_BOUND_B), "bytes a frame").toBeLessThanOrEqual(FRAME_BOUND_B);
  });
});

describe("given voices held by crashes", () => {
  /** A crash of `impulse` m/s 5 m from the listener, round the compass by `turn`. */
  const crashAt = (turn: number, impulse = 20): HitEvent => event(impulse, "steel", "steel", 5 * Math.cos(turn), 5 * Math.sin(turn));

  it("when sixty crashes fill the voices and an equal crash lands 0.5 s later, then it takes a voice from the fading ones", () => {
    const { ctx, sound } = recorded();
    for (let car = 0; car < 60; car++) sound.hit(crashAt(car * 0.45), 0, 0, 0);
    const before = ctx.sources.length;
    ctx.currentTime = 0.5;
    sound.hit(crashAt(0.2), 0, 0, 0);
    expect(ctx.sources.length, "the fresh crash was played").toBeGreaterThan(before);
  });

  it("when a louder hit takes a full voice, then the old sound fades within milliseconds and the new one starts 10 ms after the steal", () => {
    const { ctx, sound } = recorded();
    for (let car = 0; car < 30; car++) sound.hit(event(1, "steel", "steel", 5 * Math.cos(car), 5 * Math.sin(car)), 0, 0, 0);
    ctx.currentTime = 0.01;
    const before = ctx.sources.length;
    sound.hit(crashAt(0.3, 25), 0, 0, 0);
    const fresh = ctx.sources[before]!;
    expect(fresh.startAt, "the new sound waits out the fade").toBeGreaterThanOrEqual(0.02);
    const faded = ctx.sources.find((source) => Math.abs(source.stopAt - 0.02) < 1e-9)!;
    expect(faded.sentTo!.gain.at(0.016), "the old sound's gain 6 ms in").toBeLessThan(0.01);
  });

  it("when hay hits hay and steel hits steel at the same speed, then the hay is quieter", () => {
    expect(rmsOf(heard(9, "hay", "hay"))).toBeLessThan(rmsOf(heard(9, "steel", "steel")));
  });
});

describe("given the game runs in slow time", () => {
  /** The playback rate the first hit's voice has, after a frame at the presented-time `rate` and a 6 m/s steel hit. */
  function hitRateAt(rate: number): number {
    const { ctx, sound } = recorded();
    sound.frame(0, 0, 0, 0, rate);
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    return ctx.sources[0]!.playbackRate.value;
  }

  it("when the time rate is 0.5, then a hit plays at half the rate it has at normal speed, its own detune kept", () => {
    const normal = hitRateAt(1);
    expect(normal, "the hit's own detune").not.toBe(1);
    expect(hitRateAt(0.5)).toBeCloseTo(normal * 0.5, 9);
  });

  it("when the game is nearly stopped, then a hit plays at a quarter of its normal rate and no lower", () => {
    expect(hitRateAt(0.01)).toBeCloseTo(hitRateAt(1) * 0.25, 9);
  });

  it("when a voice is sounding and the time rate falls to 0.5, then it slows to half its rate", () => {
    const { ctx, sound } = recorded();
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    const before = ctx.sources[0]!.playbackRate.value;
    sound.frame(0, 0, 0, 0, 0.5);
    expect(ctx.sources[0]!.playbackRate.at(1)).toBeCloseTo(before * 0.5, 6);
  });

  it("when a scrape slides at 0.5, then its loop runs at half the rate it has at normal speed", () => {
    const slide = (rate: number): number => {
      const { ctx, sound } = recorded();
      sound.frame(0, 0, 0, 0, rate);
      scrapeOn(sound, 1, 10, 0.8, 4, 0, 0, "steel", "asphalt");
      return ctx.sources[0]!.playbackRate.at(1);
    };
    expect(slide(0.5)).toBeCloseTo(slide(1) * 0.5, 6);
  });

  it("when a voice that starts 0.3 s from now has the time rate go from 0.25 to 1, then its wait is unchanged and only its length after the start shrinks to a quarter", () => {
    const { ctx, sound } = recorded();
    sound.frame(0, 0, 0, 0, 0.25);
    sound.hit(event(20, "steel", "steel", 100), 0, 0, 0);
    expect(ctx.sources.length, "the hit sounded").toBeGreaterThan(0);
    const starts = Array.from(sound["voiceStart"]);
    const ends = Array.from(sound["voiceEnd"]);
    sound.frame(0, 0, 0, 0, 1);
    let checked = 0;
    for (let voice = 0; voice < starts.length; voice++) {
      if (sound["voiceSource"][voice] === null || starts[voice]! <= 0) continue;
      checked++;
      expect(sound["voiceStart"][voice], `voice ${voice}'s start`).toBe(starts[voice]);
      expect(sound["voiceEnd"][voice]! - starts[voice]!, `voice ${voice}'s length after its start (s)`).toBeCloseTo((ends[voice]! - starts[voice]!) * 0.25, 9);
    }
    expect(checked, "voices read").toBeGreaterThan(0);
  });

  it("when the time rate comes back to 1 from 0.995 (under the follow step), then a sounding voice is aimed at exactly its own base rate", () => {
    const { ctx, sound } = recorded();
    sound.hit(event(6, "steel", "steel"), 0, 0, 0);
    const base = ctx.sources[0]!.playbackRate.value;
    sound.frame(0, 0, 0, 0, 0.5);
    sound.frame(0, 0, 0, 0, 0.995);
    expect(ctx.sources[0]!.playbackRate.value, "at 0.995").toBeCloseTo(base * 0.995, 9);
    sound.frame(0, 0, 0, 0, 1);
    expect(ctx.sources[0]!.playbackRate.value, "at exactly its base rate").toBe(base);
  });
});

describe("given hits placed at their contacts", () => {
  it("when a hit lands 4 m to the listener's left, then its panner stands there, and it only places the sound: equal-power pan, no rolloff", () => {
    const { ctx, sound } = recorded();
    sound.hit(event(6, "steel", "steel", -4, 0), 0, 0, 0);
    const panner = panned(ctx.sources[0]!);
    expect(firstMismatch([panner.positionX.value, panner.positionY.value, panner.positionZ.value], [-4, 0, 0])).toBeUndefined();
    expect(panner.panningModel).toBe("equalpower");
    expect(panner.rolloffFactor, "the hit's own distance gain is not applied twice").toBe(0);
  });

  it("when a hundred hits and scrapes land round the listener, then no panner is made after the pool is: a slot's panner is reused", () => {
    const ctx = new FakeContext(true);
    const made = vi.spyOn(ctx, "createPanner");
    const sound = new HitSound(ctx, new FakeNode(true));
    while (!sound.bankReady) sound.frame(0, 0, 0, 0);
    const pool = made.mock.calls.length;
    for (let at = 0; at < 100; at++) {
      sound.hit(event(6, "steel", "asphalt", 8 * Math.cos(at), 8 * Math.sin(at)), 0, 0, 0);
      scrapeOn(sound, at % 5, 10, 0.8, 8 * Math.cos(at), 0, 8 * Math.sin(at), "steel", "asphalt");
    }
    expect(pool, "a panner a voice and a scrape slot").toBe(30);
    expect(made.mock.calls.length, "panners after the hits").toBe(pool);
  });
});
