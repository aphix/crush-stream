import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { runJob } from "./ambient-jobs.ts";
import { renderOffThread } from "./audio-render-remote.ts";
import { FakeContext, FakeNode } from "./hit-sound.test-util.ts";
import { HitSound } from "./hit-sound.ts";
import { BANK_RATE, hitSamples, renderHit, renderScrapeLoop, scrapeSamples } from "./hit-synth.ts";
import { EFFECT, EFFECT_KINDS, effectSamples, renderEffect } from "./effect-synth.ts";

/** Resolves once `done` says so, polling on timers (a node has no worker, so `renderOffThread` runs its jobs a timer task each). */
async function until(done: () => boolean): Promise<void> {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 1));
}

describe("given hit bank jobs", () => {
  // mutation: sed -i 's/renderHit(job.a, job.b, job.size, job.variation, BANK_RATE, out);/renderHit(job.a, job.b, job.size, job.variation + 1, BANK_RATE, out);/' src/game/present/ambient-jobs.ts
  it("when a hit job and a scrape job are run, then their samples equal the direct renders", () => {
    const hit = runJob({ kind: "hit", a: "steel", b: "fibreglass", size: 2, variation: 1 });
    const direct = new Float32Array(hitSamples(2, BANK_RATE));
    renderHit("steel", "fibreglass", 2, 1, BANK_RATE, direct);
    expect(firstMismatch(hit, direct), "hit").toBeUndefined();
    const scrape = runJob({ kind: "scrape", scrape: 1, variation: 0 });
    const loop = new Float32Array(scrapeSamples(BANK_RATE));
    renderScrapeLoop(1, 0, BANK_RATE, loop);
    expect(firstMismatch(scrape, loop), "scrape").toBeUndefined();
  });

  // mutation: sed -i 's/renderEffect(job.effect, out);/renderEffect((job.effect + 1) % 9, out);/' src/game/present/ambient-jobs.ts
  it("when an effect job is run for each kind, then its samples equal the direct render, and a sound whose bank arrived plays an effect from it", async () => {
    for (let kind = 0; kind < EFFECT_KINDS; kind++) {
      const direct = new Float32Array(effectSamples(kind));
      renderEffect(kind, direct);
      expect(firstMismatch(runJob({ kind: "effect", effect: kind }), direct), `kind ${kind}`).toBeUndefined();
    }
    const ctx = new FakeContext(true);
    const sound = new HitSound(ctx, new FakeNode(true), false);
    await until(() => sound.bankReady);
    sound.effect(EFFECT.thudHard, 1, 4, 0, 0, 1);
    expect(ctx.sources, "one voice").toHaveLength(1);
  });

  it("when a batch goes through renderOffThread, then each job's samples arrive once and equal the direct render", async () => {
    const jobs = [
      { kind: "hit", a: "glass", b: "glass", size: 1, variation: 2 },
      { kind: "hit", a: "steel", b: "steel", size: 0, variation: 0 },
    ] as const;
    const got: (Float32Array | null)[] = [];
    renderOffThread(jobs, (_job, data) => got.push(data));
    await until(() => got.length === jobs.length);
    const glass = new Float32Array(hitSamples(1, BANK_RATE));
    renderHit("glass", "glass", 1, 2, BANK_RATE, glass);
    expect(firstMismatch(got[0]!, glass), "the first job").toBeUndefined();
    const steel = new Float32Array(hitSamples(0, BANK_RATE));
    renderHit("steel", "steel", 0, 0, BANK_RATE, steel);
    expect(firstMismatch(got[1]!, steel), "the second job").toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(got.length, "no job arrives twice").toBe(2);
  });
});

describe("given a sound whose bank is rendered by renderOffThread", () => {
  it("when its bank has arrived, then a steel hit plays from a buffer equal to the direct render", async () => {
    const ctx = new FakeContext(true);
    const sound = new HitSound(ctx, new FakeNode(true), false);
    expect(sound.bankReady, "nothing synthesised in the constructor").toBe(false);
    await until(() => sound.bankReady);
    sound.hit({ impulse: 6, x: 4, y: 0, z: 0, a: "steel", b: "steel" }, 0, 0, 0);
    expect(ctx.sources, "one voice").toHaveLength(1);
    const played = ctx.sources[0]!.buffer!;
    const direct = new Float32Array(hitSamples(1, BANK_RATE));
    const variations = [0, 1].map((variation) => {
      renderHit("steel", "steel", 1, variation, BANK_RATE, direct);
      return firstMismatch(played.data, direct);
    });
    expect(variations.includes(undefined), "the buffer is one of the steel/steel hit variations").toBe(true);
  }, 60000);
});
