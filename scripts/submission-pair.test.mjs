import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { wireCard } from "../src/game/engine/bench-card.ts";
import { FRAME_DT_CAP_S } from "../src/game/engine/bench-frame.ts";
import { PAGE_PHASES } from "../src/game/engine/engine-bench-report.ts";
import { firstMismatch } from "../src/game/kernel/compare-arrays.test-util.ts";
import { pairTables } from "./submission-pair.mjs";

const execFileAsync = promisify(execFile);
const SCRIPT = fileURLToPath(new URL("fetch-submissions.mjs", import.meta.url));

/** What the bench calls each A/B in the card's `switches`. */
const TITLES = { abPace: "pacer", abFx: "fx", abSky: "sky", abDraw: "draw", abFxScale: "fx × scale", abShadow: "shadow" };
/** The cells every card here has. Its base cell is read three times: `abFx minimal`, `abDraw auto`, `abShadow auto`. */
const CELLS = ["abPace fine", "abPace coarse", "abFx minimal", "abFx low", "abDraw auto", "abDraw max", "abShadow auto", "abShadow max"];
const BLOCK = { frames: 500, fps: 100, wallS: 5, simSpreadPct: 5, cpuMs: 8, drawMs: 2, gpuMs: 3 };
/** Each switch settles for a second: an A/B's first cell is scored from 1 to 6 s into its stretch, its second from 7 to 12. */
const SETTLE_S = 1;
const PAGE = { visible: true, focused: true, fullscreen: true };
const stat = (mean) => ({ mean, p50: mean, p95: 2 * mean });
let receipts = 1000;

/** The settings of a run held at `scale` on a 2560x1600 page: WebGL shrinks its canvas to the scale, WebGPU keeps it and upscales. */
const heldAt = (renderer, scale) => ({ sceneScale: scale, ...(renderer === "webgl" ? { pixelRatio: scale, canvas: `${Math.floor(2560 * scale)}x${Math.floor(1600 * scale)}` } : {}) });

/** A card as the loop posts it, on the wire: `cells` change or add blocks by name, each A/B runs its arms `rounds` times over, `hitches` name their stretch, `hitchCount` is the log's whole count. */
function card(session, { step = "city", loop = 1, renderer = "webgl", settings = {}, cells = {}, rounds = 1, hitches = [], hitchCount = hitches.length, sweep = [], events = [], ownFrame = true, ...rest } = {}) {
  const groups = {};
  const switches = [];
  for (let round = 1; round <= rounds; round++) {
    for (const name of new Set([...CELLS, ...Object.keys(cells)])) {
      const [field, arm] = name.split(" ");
      (groups[field] ??= {})[arm] = { ...BLOCK, ...cells[name] };
      switches.push({ stretch: TITLES[field], arm, round, settleS: SETTLE_S });
    }
  }
  const rows = (list) => list.map(({ stretch, ms, atS = 0, cpuMs = 0, drawMs = 0, causes = [] }) => ({ atS, phase: PAGE_PHASES.indexOf(stretch), ms, cpuMs, drawMs, causes }));
  const result = {
    renderer, build: "3e214dff", frames: 3000, fps: 100, fpsLow1: 60, wallS: 30, simSpreadPct: 5, frameMs: stat(10), cpuMs: stat(8), renderMs: stat(2), gpuMs: stat(3), detailPct: { "75 m": 100 },
    settings: { fxTier: "minimal", sceneScale: 1, pixelRatio: 1, canvas: "2560x1600", antialias: true, quality: { draw: "auto", scale: "auto", shadow: "auto" }, skyPin: "procedural", night: false, epicenter: true, ...settings },
    ...groups,
    switches,
    pageEvents: events.map((e) => ({ ...PAGE, ...e })),
    hitches: { count: hitchCount, ...(ownFrame ? { ownFrame } : {}), rows: rows(hitches) },
    sweepHitches: { count: sweep.length, rows: rows(sweep) },
    ...rest,
  };
  receipts++;
  return { id: `AAAA-${receipts}`, kind: "bench", receivedAt: `2026-12-23T10:00:00.${receipts}Z`, submission: { kind: "bench", settings: { session, loop, step, seed: receipts }, payload: { result: wireCard(result) } } };
}

/** The columns of `cell`'s row: its name, fps, CPU, draw, GPU, what is called of B against A, the flags. */
const rowOf = (lines, cell) => lines.find((line) => line.startsWith(`| ${cell} |`))?.split("|").slice(1, -1).map((column) => column.trim());
const CALLED = 5;
const FLAGS = 6;

describe("given two runs whose cards are equal but for the run's own seed", () => {
  it("when they are paired, then every cell reads the same on both sides, no difference is called, nothing is flagged and no setting differs", () => {
    const lines = pairTables([card("one"), card("two")], ["one", "two"]);
    for (const cell of CELLS) expect(firstMismatch(rowOf(lines, cell), [cell, "100 / 100", "8.0 / 8.0", "2.00 / 2.00", "3.00 / 3.00", "within spread", ""]), cell).toBeUndefined();
    expect(firstMismatch(rowOf(lines, "window"), ["window", "100 / 100", "8.0 / 8.0", "2.00 / 2.00", "3.00 / 3.00", "within spread", ""]), "the window").toBeUndefined();
    expect(rowOf(lines, "window 1 % low")[1], "the window's 1 % low").toBe("60 / 60");
    expect(lines.includes("Settings that differ: none"), "no setting differs").toBe(true);
  });
});

describe("given a cell and a map that only one of the two runs has", () => {
  it("when they are paired, then both are named apart and neither has a row", () => {
    const lines = pairTables([card("one"), card("one", { step: "oval" }), card("two", { cells: { "abFx ultra": {} } })], ["one", "two"]);
    expect(lines.includes("Only B has: abFx ultra"), "the cell").toBe(true);
    expect(lines.includes("Only A ran: oval"), "the map").toBe(true);
    expect(rowOf(lines, "abFx ultra"), "a row for the cell").toBeUndefined();
    expect(lines.filter((line) => line.startsWith("### ")), "maps compared").toHaveLength(1);
  });
});

describe("given two runs of one map that held different settings", () => {
  const cells = { "abFxScale low@1": {} };
  const EVERY = "window, window median, window 1 % low, abPace fine, abPace coarse, abFx minimal, abFx low, abDraw auto, abDraw max, abFxScale low@1, abShadow auto, abShadow max, base cell";
  const strip = { spec: { length: 6000, props: [], traffic: null }, body: "sedan", racers: 16, leaderEndM: 3800 };
  const short = { ...strip, spec: { ...strip.spec, length: 3000 } };
  const testCases = [
    { it: "when A's page was half as wide and as high, then no cell is compared, not even one that names its scale", a: { settings: { canvas: "1280x800" } }, compared: [], apart: `Not compared, page 1280x800 / 2560x1600: ${EVERY}` },
    { it: "when A's page was half the size and B's canvas shrunk to the same pixels by half scale, then the page still tells them apart", a: { settings: { canvas: "1280x800" } }, b: { settings: { ...heldAt("webgl", 0.5), sceneScale: 1 } }, compared: [], apart: `Not compared, page 1280x800 / 2560x1600: ${EVERY}` },
    { it: "when A's strip was twice as long, then no cell is compared", a: { strip }, b: { strip: short }, compared: [], apart: `Not compared, strip {"spec":{"length":6000,"props":[],"traffic":null},"body":"sedan","racers":16} / {"spec":{"length":3000,"props":[],"traffic":null},"body":"sedan","racers":16}: ${EVERY}` },
    { it: "when A ran without the scenery and B from before there was a choice, then no cell is compared", a: { settings: { scenery: "off" } }, compared: [], apart: `Not compared, scenery off / on: ${EVERY}` },
    { it: "when A held the high tier and B the minimal one, then only the cells that name a tier are compared", a: { settings: { fxTier: "high" } }, compared: ["abFx low", "abFxScale low@1"], apart: "Not compared, tier high / minimal: window, window median, window 1 % low, abPace fine, abPace coarse, abDraw auto, abDraw max, abShadow auto, abShadow max, base cell" },
    { it: "when A held half scale and B full scale, then only the cells that name a scale are compared", a: { settings: heldAt("webgl", 0.5) }, compared: ["abFxScale low@1"], apart: "Not compared, scale 0.5 / 1: window, window median, window 1 % low, abPace fine, abPace coarse, abFx minimal, abFx low, abDraw auto, abDraw max, abShadow auto, abShadow max, base cell" },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const lines = pairTables([card("one", { cells, ...testCase.a }), card("two", { cells, ...testCase.b })], ["one", "two"]);
      expect(lines.filter((line) => line.startsWith("Not compared")).join("\n"), "the cells listed apart, with the setting that differs").toBe(testCase.apart);
      for (const name of testCase.compared) expect(rowOf(lines, name)[CALLED], `${name}: compared, and with no base cell in common no difference can be called`).toBe("no base cell to judge by");
      for (const name of ["window", "abDraw max"]) expect(rowOf(lines, name), `a row for ${name}`).toBeUndefined();
      expect(rowOf(lines, "B against A, medians")[2], "the base cells against each other").toBe("n/a");
    });
  }

  it("when A's strip was twice as long, then the length is named among the settings that differ", () => {
    const lines = pairTables([card("one", { strip }), card("two", { strip: short })], ["one", "two"]);
    expect(lines.find((line) => line.startsWith("Settings that differ"))).toBe("Settings that differ: strip.spec.length 6000 / 3000");
  });

  for (const scale of [0.5, 0.33, 0.25]) {
    it(`when WebGPU and WebGL both held scale ${scale} on one page, then every cell is compared, though only WebGL shrank its canvas`, () => {
      const [a, b] = [["one", "webgpu"], ["two", "webgl"]].map(([session, renderer]) => card(session, { renderer, cells, settings: heldAt(renderer, scale) }));
      const lines = pairTables([a, b], ["one", "two"]);
      expect(lines.filter((line) => line.startsWith("Not compared")), "cells listed apart").toHaveLength(0);
      for (const name of ["window", "abDraw max", "abFxScale low@1"]) expect(rowOf(lines, name)?.[1], `${name}'s fps`).toBe("100 / 100");
    });
  }

  it("when both ran in a browser zoomed out to about 90 %, then every cell is compared, though WebGL holds the page's raw ratio as its scale and WebGPU a rounded one", () => {
    const zoomed = { pixelRatio: 0.8955223880597015, canvas: "2292x1432" };
    const lines = pairTables([card("one", { renderer: "webgpu", settings: { ...zoomed, sceneScale: 0.9 } }), card("two", { settings: { ...zoomed, sceneScale: zoomed.pixelRatio } })], ["one", "two"]);
    expect(lines.filter((line) => line.startsWith("Not compared")), "cells listed apart").toHaveLength(0);
    expect(rowOf(lines, "window")?.[1], "the window's fps").toBe("100 / 100");
  });
});

describe("given a loop that ran two cycles", () => {
  const ones = [card("one"), card("two"), card("one", { loop: 2, cells: { "abFx low": { fps: 50 } } }), card("two", { loop: 2 })];

  it("when no cycle is asked for, then only the first cycle's cards are compared; asked for the second, only the second's", () => {
    expect(rowOf(pairTables(ones, ["one", "two"]), "abFx low")[1], "the first cycle").toBe("100 / 100");
    expect(rowOf(pairTables(ones, ["one", "two"], 2), "abFx low")[1], "the second cycle").toBe("50 / 100");
  });

  it("when a cycle or a session has no card, then it says which", () => {
    expect(() => pairTables(ones, ["one", "two"], 3)).toThrow("no bench card of loop session one, cycle 3");
    expect(() => pairTables(ones, ["one", "three"])).toThrow("no bench card of loop session three, cycle 1");
  });
});

describe("given run B with one thing to say of its low-tier cell, scored from 7 to 12 s into its A/B", () => {
  const steadyWindow = { fps: 240, frameMs: { mean: 4.2, p50: 4.2, p95: 4.3 } };
  const testCases = [
    { it: "when it drew 239 fps on a display its window held at 240, then it is at the refresh limit", cell: { fps: 239 }, card: steadyWindow, expected: "refresh B" },
    { it: "when it drew 239 fps and no window ever held a rate, then no refresh limit is known", cell: { fps: 239 }, card: {}, expected: "" },
    { it: "when the page lost focus while it was scored, then it says so", cell: {}, card: { events: [{ phase: "ab-fx", atS: 0 }, { phase: "ab-fx", atS: 8, focused: false }] }, expected: "focus B" },
    { it: "when the page left full screen while it was scored, then it says so", cell: {}, card: { events: [{ phase: "ab-fx", atS: 0 }, { phase: "ab-fx", atS: 8, fullscreen: false }] }, expected: "focus B" },
    { it: "when the focus was back before it was scored, then nothing is said", cell: {}, card: { events: [{ phase: "ab-fx", atS: 6.2, focused: false }, { phase: "ab-fx", atS: 6.8 }] }, expected: "" },
    { it: "when its sim cost swung 20 % second to second, then it says so", cell: { simSpreadPct: 20 }, card: {}, expected: "unsteady B" },
    { it: "when its sim cost swung 19.9 %, then nothing is said", cell: { simSpreadPct: 19.9 }, card: {}, expected: "" },
    { it: "when an older card's 50 ms hitch in it moved its mean by 0.8 %, then only its being out of the fps is said", cell: {}, card: { ownFrame: false, hitches: [{ stretch: "ab-fx", atS: 8, ms: 50 }] }, expected: "1 hitch out of B's fps (50 ms)" },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const lines = pairTables([card("one"), card("two", { ...testCase.card, cells: { "abFx low": testCase.cell } })], ["one", "two"]);
      expect(rowOf(lines, "abFx low")[FLAGS]).toBe(testCase.expected);
    });
  }
});

/** `cell` as the bench sums it with one frame more: one that took `cpuMs`, of which `drawMs`, and made a gap of `ms`. */
function hitched(cell, { ms, cpuMs, drawMs }) {
  const frames = cell.frames + 1;
  const wallS = cell.wallS + Math.min(ms / 1000, FRAME_DT_CAP_S);
  const mean = (field, own) => (cell[field] * cell.frames + own) / frames;
  return { ...cell, frames, wallS, fps: frames / wallS, cpuMs: mean("cpuMs", cpuMs), drawMs: mean("drawMs", drawMs) };
}
/** A base cell that moved by 1 % between two of its readings, as in a real run: the card's rounding is less than that. */
const MOVED = { "abDraw auto": { fps: 101, cpuMs: 8.08, drawMs: 2.02 } };
const STRAY = { stretch: "ab-fx", atS: 8, ms: 90, cpuMs: 80, drawMs: 70 };
const HANG = { stretch: "ab-fx", atS: 9, ms: 1276, cpuMs: 80, drawMs: 70 };

describe("given run B with a hitch in its log and a low-tier cell scored from 7 to 12 s into its A/B, 500 frames in 5 s but for that hitch", () => {
  const clean = { fps: "100 / 100", cpu: "8.0 / 8.0", draw: "2.00 / 2.00", called: "within spread" };
  const testCases = [
    { it: "when a 90 ms hitch fell in it, then its fps, CPU and draw ms read as they do without that frame, and the row says one is out", cell: hitched(BLOCK, STRAY), hitches: [STRAY], expected: { ...clean, flags: "1 hitch out of B (90 ms)" } },
    { it: "when the hitch is an older card's, then its fps alone reads as without it, and the CPU and draw ms keep it and its flag", cell: hitched(BLOCK, STRAY), hitches: [STRAY], ownFrame: false, expected: { fps: "100 / 100", cpu: "8.0 / 8.1", draw: "2.00 / 2.14", called: "**CPU ms +0.1 (+2 %), draw ms +0.14 (+7 %)**", flags: "1 hitch out of B's fps (90 ms), hitch B (1x, max 90 ms, 1.6 %)" } },
    { it: "when a gap of 1276 ms fell in it, then no more of it is taken out than the bench counted", cell: hitched(BLOCK, HANG), hitches: [HANG], expected: { ...clean, flags: "1 hitch out of B (1276 ms)" } },
    { it: "when a setting switch hitched at its edge, then nothing is taken out", cell: BLOCK, hitches: [{ ...STRAY, atS: 7.09, causes: ["setting-switch"] }], expected: { ...clean, flags: "" } },
    { it: "when the warm-up and the sweep before it hitched, then nothing is taken out", cell: BLOCK, hitches: [{ ...STRAY, stretch: "warm" }], sweep: [{ ...STRAY, stretch: "sweep" }], expected: { ...clean, flags: "" } },
  ];
  for (const { it: title, cell, expected, ...rest } of testCases) {
    it(title, () => {
      const lines = pairTables([card("one", { cells: MOVED }), card("two", { ...rest, cells: { "abFx low": cell } })], ["one", "two"]);
      const [, fps, cpu, draw, , called, flags] = rowOf(lines, "abFx low");
      expect(fps, "fps").toBe(expected.fps);
      expect(cpu, "CPU ms").toBe(expected.cpu);
      expect(draw, "draw ms").toBe(expected.draw);
      expect(called, "B against A").toBe(expected.called);
      expect(flags, "flags").toBe(expected.flags);
    });
  }

  it("when the A/B runs its two arms twice over, 2.5 s each time, and the hitch falls in the first arm's second round, then it is out of that arm alone", () => {
    const stray = { ...STRAY, atS: 9 };
    const lines = pairTables([card("one", { cells: MOVED }), card("two", { rounds: 2, cells: { "abFx minimal": hitched(BLOCK, stray) }, hitches: [stray] })], ["one", "two"]);
    expect(rowOf(lines, "abFx minimal")[1], "the first arm's fps").toBe("100 / 100");
    expect(rowOf(lines, "abFx minimal")[FLAGS], "the first arm").toBe("1 hitch out of B (90 ms)");
    expect(rowOf(lines, "abFx low")[1], "the second arm's fps").toBe("100 / 100");
    expect(rowOf(lines, "abFx low")[FLAGS], "the second arm").toBe("");
  });

  it("when a 2 s hang in the cell before it put it back, then a hitch 7.5 s in is still the cell before's", () => {
    const hitches = [{ stretch: "ab-fx", atS: 3, ms: 2000 }, { stretch: "ab-fx", atS: 7.5, ms: 90 }];
    const lines = pairTables([card("one"), card("two", { hitches })], ["one", "two"]);
    expect(rowOf(lines, "abFx minimal")[FLAGS], "the cell before").toBe("2 hitches out of B (max 2000 ms)");
    expect(rowOf(lines, "abFx low")[FLAGS], "the low-tier cell").toBe("");
  });
});

describe("given run B with hitches in its window and its replay", () => {
  const inWindow = { stretch: "window", atS: 9, ms: 400, cpuMs: 380, drawMs: 370 };
  const inReplay = { stretch: "replay", atS: 9, ms: 317, cpuMs: 300, drawMs: 290 };
  const tier = { fps: 100, wallS: 12, cpuMs: stat(8), renderMs: stat(2), gpuMs: 3 };

  it("when five gaps of 400 ms fell in the window, then its means read as they do without them, and its 1 % low stays and is flagged", () => {
    const cell = [1, 2, 3, 4, 5].reduce((sum) => hitched(sum, inWindow), { ...BLOCK, frames: 3000, wallS: 30 });
    const b = card("two", { frames: cell.frames, fps: cell.fps, wallS: cell.wallS, cpuMs: stat(cell.cpuMs), renderMs: stat(cell.drawMs), hitches: Array(5).fill(inWindow) });
    const lines = pairTables([card("one", { cells: MOVED }), b], ["one", "two"]);
    expect(firstMismatch(rowOf(lines, "window"), ["window", "100 / 100", "8.0 / 8.0", "2.00 / 2.00", "3.00 / 3.00", "within spread", "5 hitches out of B (max 400 ms)"]), "the means").toBeUndefined();
    expect(rowOf(lines, "window 1 % low")[1], "the 1 % low").toBe("60 / 60");
    expect(rowOf(lines, "window 1 % low")[FLAGS], "the 1 % low's flag").toBe("hitch B (5x, max 400 ms, 6.4 %)");
  });

  it("when a hitch fell in the replay, then its tiers' numbers stay and each is flagged", () => {
    const replay = { tiers: { minimal: tier, low: tier } };
    const lines = pairTables([card("one", { replay }), card("two", { replay, hitches: [inReplay] })], ["one", "two"]);
    for (const name of ["replay minimal", "replay low"]) expect(firstMismatch(rowOf(lines, name), [name, "100 / 100", "8.0 / 8.0", "2.00 / 2.00", "3.00 / 3.00", "within spread", "hitch B (1x, max 317 ms, 2.6 %)"]), name).toBeUndefined();
  });
});

describe("given a cell drawn at half scale", () => {
  const testCases = [
    { it: "when only A drew with WebGPU, then A's upscaler is named, its GPU ms are without it, and their difference is not called, with why", a: "webgpu", b: "webgl", expected: "upscaled A, GPU A without the upscaler", called: "**CPU ms +2.0 (+25 %)**; GPU ms not called (A without the upscaler)" },
    { it: "when only B drew with WebGPU, then the same holds of B", a: "webgl", b: "webgpu", expected: "upscaled B, GPU B without the upscaler", called: "**CPU ms +2.0 (+25 %)**; GPU ms not called (B without the upscaler)" },
    { it: "when both drew with WebGPU, then the two are alike: both GPU ms are without the upscaler, and their difference is called", a: "webgpu", b: "webgpu", expected: "GPU A+B without the upscaler", called: "**CPU ms +2.0 (+25 %), GPU ms +3.00 (+100 %)**" },
    { it: "when both drew with WebGL, then no upscaler is named and the difference is called", a: "webgl", b: "webgl", expected: "", called: "**CPU ms +2.0 (+25 %), GPU ms +3.00 (+100 %)**" },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const dearer = { cpuMs: 10, gpuMs: 6 };
      const lines = pairTables([card("one", { renderer: testCase.a, cells: { "abFxScale low@0.5": {}, "abFxScale low@1": {} } }), card("two", { renderer: testCase.b, cells: { "abFxScale low@0.5": dearer, "abFxScale low@1": dearer } })], ["one", "two"]);
      expect(rowOf(lines, "abFxScale low@0.5")[FLAGS], "at half scale").toBe(testCase.expected);
      expect(rowOf(lines, "abFxScale low@0.5")[CALLED], "B against A at half scale").toBe(testCase.called);
      expect(rowOf(lines, "abFxScale low@1")[FLAGS], "at full scale").toBe("");
      expect(rowOf(lines, "abFxScale low@1")[CALLED], "B against A at full scale").toBe("**CPU ms +2.0 (+25 %), GPU ms +3.00 (+100 %)**");
    });
  }
});

describe("given a base cell whose three readings on A differ in CPU ms, and a low-tier cell that differs between A and B", () => {
  const testCases = [
    { it: "when the base read 8.0, 8.0 and 8.5 ms and B is 25 % dearer, then the difference is called, with its share of A's number", base: 8.5, a: 8, b: 10, expected: "**CPU ms +2.0 (+25 %)**" },
    { it: "when the base read 8.0, 8.0 and 11.0 ms and B is 25 % dearer, then the same difference is within the spread", base: 11, a: 8, b: 10, expected: "within spread" },
    { it: "when the cell costs five times the base and B is 2.5 % dearer, more ms than the base moved but a smaller share, then it is within the spread", base: 8.5, a: 40, b: 41, expected: "within spread" },
    { it: "when the cell costs a fifth of the base and B is 25 % dearer, fewer ms than the base moved but a larger share, then it is called", base: 8.5, a: 1.6, b: 2, expected: "**CPU ms +0.4 (+25 %)**" },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const lines = pairTables([card("one", { cells: { "abDraw auto": { cpuMs: testCase.base }, "abFx low": { cpuMs: testCase.a } } }), card("two", { cells: { "abFx low": { cpuMs: testCase.b } } })], ["one", "two"]);
      expect(rowOf(lines, "abFx low")[CALLED]).toBe(testCase.expected);
    });
  }

  it("when A's pinned coarse pacer read 11 ms, then it is no reading of the base cell, whose spread it leaves alone", () => {
    const lines = pairTables([card("one", { cells: { "abPace coarse": { cpuMs: 11 }, "abDraw auto": { cpuMs: 8.4 } } }), card("two")], ["one", "two"]);
    expect(rowOf(lines, "A, read 3 times")[2], "the base cell's lowest, median and highest").toBe("8.0, 8.0, 8.4");
    expect(rowOf(lines, "Spread, the wider side's")[2], "its spread, highest over lowest").toBe("1.05x");
  });

  it("when the base moved by half and one cell costs 1.67 times as much on one side, another 1.43 times, then the first alone is called, whichever run is named first", () => {
    const ones = [card("one", { cells: { "abDraw auto": { cpuMs: 12 } } }), card("two", { cells: { "abFx low": { cpuMs: 4.8 }, "abDraw max": { cpuMs: 5.6 } } })];
    const [forward, swapped] = [["one", "two"], ["two", "one"]].map((sessions) => pairTables(ones, sessions));
    expect(rowOf(forward, "abFx low")[CALLED], "the dearer run first").toBe("**CPU ms -3.2 (-40 %)**");
    expect(rowOf(swapped, "abFx low")[CALLED], "the cheaper run first").toBe("**CPU ms +3.2 (+67 %)**");
    for (const lines of [forward, swapped]) expect(rowOf(lines, "abDraw max")[CALLED], "the cell nearer than the base moved").toBe("within spread");
  });

  it("when every base reading of B is at its display's 240 Hz, then no fps is called, and the row says why, while its CPU ms are", () => {
    const atLimit = Object.fromEntries(CELLS.map((name) => [name, { fps: 240 }]));
    const b = card("two", { fps: 240, frameMs: { mean: 4.2, p50: 4.2, p95: 4.3 }, cells: { ...atLimit, "abFx low": { fps: 150, cpuMs: 10 } } });
    const lines = pairTables([card("one"), b], ["one", "two"]);
    expect(rowOf(lines, "abFx low")[CALLED]).toBe("**CPU ms +2.0 (+25 %)**; fps not called (base at refresh)");
    expect(rowOf(lines, "window 1 % low")[CALLED], "a row of fps alone").toBe("fps not called (base at refresh)");
    expect(rowOf(lines, "B against A, medians")[1], "fps in the base cell's own line").toBe("n/a (base at refresh)");
  });

  it("when A's GPU was timed in one base reading alone, then no GPU ms is called, and the row says why", () => {
    const untimed = { gpuMs: null };
    const lines = pairTables([card("one", { cells: { "abDraw auto": untimed, "abShadow auto": untimed, "abFx low": { gpuMs: 1 } } }), card("two", { cells: { "abFx low": { gpuMs: 5 } } })], ["one", "two"]);
    expect(rowOf(lines, "abFx low")[CALLED], "five times the GPU ms").toBe("within spread; GPU ms not called (base read once)");
    expect(rowOf(lines, "B against A, medians")[4], "GPU ms in the base cell's own line").toBe("n/a (base read once)");
  });

  it("when one of A's base readings held a hitch of 3000 ms of CPU, then the spread is without it, and the difference is called", () => {
    const stray = { stretch: "ab-draw", atS: 5, ms: 3000, cpuMs: 3000, drawMs: 0 };
    const lines = pairTables([card("one", { cells: { "abDraw auto": hitched(BLOCK, stray) }, hitches: [stray] }), card("two", { cells: { "abFx low": { cpuMs: 10 } } })], ["one", "two"]);
    expect(rowOf(lines, "A, read 3 times")[2], "the base cell's lowest, median and highest").toBe("8.0, 8.0, 8.0");
    expect(rowOf(lines, "abFx low")[CALLED]).toBe("**CPU ms +2.0 (+25 %)**");
  });

  it("when B's cell also held a hitch of 1000 ms of CPU, then the difference and its share are those without it", () => {
    const stray = { ...STRAY, ms: 1000, cpuMs: 1000, drawMs: 0 };
    const lines = pairTables([card("one", { cells: MOVED }), card("two", { cells: { "abFx low": hitched({ ...BLOCK, cpuMs: 10 }, stray) }, hitches: [stray] })], ["one", "two"]);
    expect(rowOf(lines, "abFx low")[CALLED]).toBe("**CPU ms +2.0 (+25 %)**");
  });

  it("when A's draw ms read 0, then the difference is called without a share", () => {
    const lines = pairTables([card("one", { cells: { "abFx low": { drawMs: 0 } } }), card("two")], ["one", "two"]);
    expect(rowOf(lines, "abFx low")[CALLED]).toBe("**draw ms +2.00**");
  });
});

describe("given two runs whose three readings of the base cell differ", () => {
  const readings = (field, values) => Object.fromEntries(["abFx minimal", "abDraw auto", "abShadow auto"].map((name, i) => [name, { [field]: values[i] }]));
  const testCases = [
    { it: "when every reading of B is under every one of A, then the two are apart, with the medians' difference", a: [3, 3.2, 3.5], b: [2.4, 2.9, 2.2], expected: "-25 %, apart" },
    { it: "when every reading of B is over every one of A, then they are apart too", a: [2.4, 2.9, 2.2], b: [3, 3.2, 3.5], expected: "+33 %, apart" },
    { it: "when B's highest reading is over A's lowest, then the two overlap", a: [3, 3.2, 3.5], b: [2.4, 3.1, 2.2], expected: "-25 %, overlap" },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const lines = pairTables([card("one", { cells: readings("drawMs", testCase.a) }), card("two", { cells: readings("drawMs", testCase.b) })], ["one", "two"]);
      expect(rowOf(lines, "B against A, medians")[3], "draw ms").toBe(testCase.expected);
    });
  }

  it("when only A's runs were drawn at half scale by WebGPU, then its GPU ms are not set against B's, with why, and its CPU ms are", () => {
    const lines = pairTables([card("one", { renderer: "webgpu", settings: heldAt("webgpu", 0.5) }), card("two", { settings: heldAt("webgl", 0.5) })], ["one", "two"]);
    expect(rowOf(lines, "B against A, medians")[4], "GPU ms").toBe("n/a (A without the upscaler)");
    expect(rowOf(lines, "B against A, medians")[2], "CPU ms").toBe("0 %, overlap");
  });
});

describe("given two runs of different renderers, one without antialias", () => {
  it("when they are paired, then the settings that differ are named, antialias first, without the run's own seed and session", () => {
    const lines = pairTables([card("one", { renderer: "webgpu", settings: { antialias: false, canvas: "1280x800" } }), card("two")], ["one", "two"]);
    expect(lines.find((line) => line.startsWith("Settings that differ"))).toBe('Settings that differ: antialias false / true; canvas "1280x800" / "2560x1600"');
    expect(lines.some((line) => line.includes("canvas 1280x800 / 2560x1600, detail 75 m")), "the settings every cell holds").toBe(true);
  });
});

describe("given a run that hitched in every part of it, more often than its table holds", () => {
  const hitches = [
    { stretch: "warm", ms: 320 },
    { stretch: "window", atS: 29, ms: 40, causes: ["crash", "ragdoll-post"] },
    { stretch: "ab-fx", atS: 5, ms: 30, causes: ["crash"] },
    { stretch: "ab-fx", atS: 6.5, ms: 190, causes: ["setting-switch", "shader"] },
    { stretch: "ab-sky", atS: 5, ms: 35 },
    { stretch: "ab-sky", atS: 6.5, ms: 110 },
    { stretch: "replay", atS: 9, ms: 60 },
  ];
  const run = { cells: { "abSky procedural": {} }, hitches, hitchCount: 91, sweep: [{ stretch: "sweep", ms: 250, causes: ["setting-switch"] }] };

  it("when it is paired, then its hitches are told by where they fell, each with its longest and its causes, the ones after the last sky block as unscored, and the ones its table left out are counted", () => {
    const lines = pairTables([card("one", run), card("two")], ["one", "two"]);
    const expected = [
      ["A in the window or a scored block", "3", "40", "crash 2, ragdoll-post 1, none seen 1"],
      ["A after a switch, unscored", "2", "190", "setting-switch 1, shader 1, none seen 1"],
      ["A warm-up", "1", "320", "none seen 1"],
      ["A replay", "1", "60", "none seen 1"],
      ["A sweep before the warm-up", "1", "250", "setting-switch 1"],
      ["B in the window or a scored block", "0", "", ""],
    ];
    for (const row of expected) expect(firstMismatch(rowOf(lines, row[0]), row), row[0]).toBeUndefined();
    expect(lines.some((line) => line.startsWith("A: 91 hitches, 84 not on the card; sweep 1, 0 not on the card")), "the ones left out").toBe(true);
  });

  it("when its card is from before a hitch named its own frame, then its causes are called unreliable, and the other card's are not", () => {
    const lines = pairTables([card("one", { ...run, ownFrame: false }), card("two")], ["one", "two"]);
    expect(lines.filter((line) => line.includes("unreliable")).map((line) => line.split(" ")[0]).join(), "the sides said to be older").toBe("A");
  });
});

describe("given two runs' cards already saved in a folder", () => {
  it("when the script is run with --pair and neither an app url nor a token, then it prints their comparison", async () => {
    const out = await mkdtemp(path.join(os.tmpdir(), "pair-"));
    for (const one of [card("one"), card("two")]) await writeFile(path.join(out, `${one.id}.json`), JSON.stringify(one));
    const { stdout } = await execFileAsync(process.execPath, [SCRIPT, "--pair", "one", "two", "--out", out], { env: { PATH: process.env.PATH } });
    expect(stdout.split("\n").filter((line) => line.startsWith("### city: A AAAA-")), "the map's heading").toHaveLength(1);
  });
});
