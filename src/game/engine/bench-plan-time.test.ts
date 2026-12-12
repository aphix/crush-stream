import { describe, expect, it } from "vitest";
import { BETWEEN_STEPS_S, extendedPlanS, planText, quickPlanS } from "./bench-plan-time.ts";
import { MATRIX_SCALES, matrixCells, QUICK } from "./bench-measure.ts";
import { DEFAULT_MAPS, ULTRA_AVAILABLE } from "./bench-loop.ts";

/** The bound the owner set for the default bench: a game's built-in benchmark, 2-4 minutes. */
const QUICK_BOUND_S = 240;
/** One extended cycle as the owner's desktop loop took it on 2026-10-18 (build c83d90c9, eight pages, `.bench/durations.mjs`: 2542 s of page time, before the quality A/Bs): a page may not be longer than its share of that, but for what it adds. */
const EXTENDED_BEFORE_S = 2542;
const MEASURED_PAGES = 8;
/** What the extended bench's two quality A/Bs (draw distance, shadows) and the three full-sweep stops add to a cycle of those eight pages, as planned: 8 pages × 2 knobs × 2 arms × 1 round (`BENCH.qualityCycles`) × (5 s block + 3.5 s typical settle) = 272 s, plus 3 stops × 3 s (`BENCH.sweepS`) = 9 s. */
const QUALITY_ABS_S = 281;
/** What the time-of-day A/B adds to a page, as planned: 3 arms × 1 round (`BENCH.timeCycles`) × (5 s block + 3.5 s typical settle), rounded up. */
const TIME_AB_PER_PAGE_S = 26;
/** What the FX × render scale matrix adds to a page, as planned: every FX tier at each scale, two blocks a cell (forward then back), 5 s block + 3.5 s typical settle each. */
const matrixPerPageS = (ultra: boolean): number => (ultra && ULTRA_AVAILABLE ? 4 : 3) * MATRIX_SCALES.length * 2 * 8.5;
const MAPS = DEFAULT_MAPS.length;
/** The bound for a cycle of `pages` pages: the measured eight-page cycle's share per page, the quality A/Bs, and the time-of-day A/B and the matrix on each page. */
const extendedBoundS = (pages: number, ultra: boolean): number => ((EXTENDED_BEFORE_S + QUALITY_ABS_S) * pages) / MEASURED_PAGES + pages * (TIME_AB_PER_PAGE_S + matrixPerPageS(ultra));

describe("given the planned lengths of the benches the start screen shows", () => {
  it("when the quick bench is planned, with or without Ultra, then it is under the 4 minute bound and longer than its measuring windows", () => {
    for (const ultra of [false, true]) {
      const planned = quickPlanS(ultra);
      expect(planned, `${planned} s planned (ultra ${ultra})`).toBeLessThan(QUICK_BOUND_S);
      expect(planned, `${planned} s is more than its ${MAPS} windows`).toBeGreaterThan(MAPS * QUICK.windowS);
    }
  });

  it("when Ultra is on, then the quick bench's one sweep holds one more setting, and nothing else grows", () => {
    expect(quickPlanS(true) - quickPlanS(false)).toBe(ULTRA_AVAILABLE ? QUICK.sweepStopS : 0);
  });

  it("when the quick bench has its pauses between pages, then they are the loop's own: one fewer than its pages", () => {
    const pages = MAPS * (QUICK.loadS + QUICK.countdownS + QUICK.windowS);
    expect(quickPlanS(false) - pages - 5 * QUICK.sweepStopS).toBe((MAPS - 1) * BETWEEN_STEPS_S);
  });

  it("when the extended bench is planned, a page a map under the epicenter or two with Whole too, then a cycle is no longer than the measured one it replaces, per page, plus its quality, time-of-day and FX × scale A/Bs, and much longer than the quick bench", () => {
    for (const ultra of [false, true]) {
      for (const whole of [false, true]) {
        const pages = (whole ? 2 : 1) * MAPS;
        const planned = extendedPlanS(ultra, MAPS, whole);
        expect(planned, `${planned} s planned against ${extendedBoundS(pages, ultra)} s (${EXTENDED_BEFORE_S} s measured per ${MEASURED_PAGES} pages plus the A/Bs, ultra ${ultra}, whole ${whole})`).toBeLessThan(extendedBoundS(pages, ultra));
        expect(planned, "the extended bench is the long one").toBeGreaterThan(5 * quickPlanS(ultra));
      }
      expect(extendedPlanS(ultra, MAPS, true), "Whole too runs each map twice").toBeGreaterThan(1.8 * extendedPlanS(ultra, MAPS, false));
    }
  });

  it("when a length is written for the start screen, then it is whole minutes with at least one", () => {
    expect(planText(150)).toBe("about 3 min");
    expect(planText(10)).toBe("about 1 min");
  });
});

describe("given the extended page's FX × render scale matrix", () => {
  it("when its blocks are laid out for four tiers, then every tier runs at 0.5, 1 and 2 (never Auto), each cell twice, in an order that reads the same backwards, so each cell's blocks sit at the same mean point of the run", () => {
    const cells = matrixCells(["off", "low", "high", "ultra"] as const).map((c) => `${c.tier}@${c.scale}`);
    expect(MATRIX_SCALES.join(", "), "the scales").toBe("0.5, 1, 2");
    const at = new Map<string, number[]>();
    for (const [i, key] of cells.entries()) at.set(key, [...(at.get(key) ?? []), i]);
    expect(at.size, "every tier at every scale").toBe(12);
    for (const [key, blocks] of at) expect(blocks.length, `${key}'s blocks`).toBe(2);
    expect(cells.join(" "), "the order backwards").toBe(cells.slice().reverse().join(" "));
    const means = [...at.values()].map((b) => (b[0]! + b[1]!) / 2);
    expect(new Set(means).size, `each cell's mean block index: ${means.join(", ")}`).toBe(1);
  });
});
