import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setTimeout as sleep } from "node:timers/promises";
import "../kernel/rapier-node.test-util.ts";
import { CROWD_TIER_SCALE, POPULATION, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { setGround } from "../world/ground.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

const LINK_SEED = 0xbeef;
/** A load that is still going when the row ends (ms). */
const LOAD_PENDING_MS = 600_000;
/** Frames' worth of seconds for the director to make the crowd the new seed asks for. */
const SETTLE_S = 0.5;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let engine: CrashEngine;
/** Seeds already used: each row's crowd is made by a seed of its own (a crowd keeps its tier while its seed does). */
let seeds = 0;

beforeAll(async () => {
  stubBrowser();
  globalThis.location.hash = `#scene=openworld&seed=${LINK_SEED.toString(16)}`;
  engine = await bootEngine({ device: "desktop" });
  runSeconds(engine, SETTLE_S);
});
afterAll(() => {
  engine.dispose();
  setGround(null);
});

/** The open world's crowd made afresh, as a new run's seed makes it: its link key and its capacity. */
function freshCrowd(): { seed: number; key: number | undefined; count: number } {
  const seed = LINK_SEED + ++seeds;
  engine["sceneSeed"] = seed;
  runSeconds(engine, SETTLE_S);
  const director = engine["openWorld"];
  return { seed, key: director.link()?.seed, count: director["crowd"]!.poses.count };
}

describe("given the real engine on a desktop in the open world", () => {
  it("when Ultra is picked and has not finished loading, then the crowd made at once is the Ultra size", () => {
    // A load still going when the crowd is made (its timer holds nothing open).
    const loading = vi.spyOn(engine, "loadUltra").mockReturnValue(sleep(LOAD_PENDING_MS, false, { ref: false }));
    try {
      void engine.setFxTier("ultra");
      expect(engine["cine"].tier, "control: Ultra has not switched in").not.toBe("ultra");
      const { seed, key, count } = freshCrowd();
      expect(key, "the link's key carries the Ultra tier").toBe(POPULATION_TIER.ultra * CROWD_TIER_SCALE + seed);
      expect(count, "capacity at least the Ultra population").toBeGreaterThanOrEqual(POPULATION[POPULATION_TIER.ultra]);
    } finally {
      loading.mockRestore();
    }
  });

  it("when the pick of Ultra fails to load, then a crowd made afterwards is the desktop's", async () => {
    const loading = vi.spyOn(engine, "loadUltra").mockResolvedValue(false);
    try {
      await engine.setFxTier("ultra");
      expect(engine["cine"].tier, "control: the tier stays").not.toBe("ultra");
      const { seed, key, count } = freshCrowd();
      expect(key, "the link's key carries the desktop tier").toBe(POPULATION_TIER.desktop * CROWD_TIER_SCALE + seed);
      expect(count, "capacity under the Ultra population").toBeLessThan(POPULATION[POPULATION_TIER.ultra]);
    } finally {
      loading.mockRestore();
    }
  });
});
