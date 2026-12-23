import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { wireCard } from "../src/game/engine/bench-card.ts";
import { PAGE_PHASES } from "../src/game/engine/engine-bench-report.ts";
import { firstMismatch } from "../src/game/kernel/compare-arrays.test-util.ts";
import { pairTables } from "./submission-pair.mjs";

const execFileAsync = promisify(execFile);
const SCRIPT = fileURLToPath(new URL("fetch-submissions.mjs", import.meta.url));

/** What the bench calls each A/B in the card's `switches`. */
const TITLES = { abPace: "pacer", abFx: "fx", abSky: "sky", abDraw: "draw", abFxScale: "fx × scale" };
/** The cells every card here has. Its base cell is read three times: `abPace coarse`, `abFx minimal`, `abDraw auto`. */
const CELLS = ["abPace fine", "abPace coarse", "abFx minimal", "abFx low", "abDraw auto", "abDraw max"];
const BLOCK = { fps: 100, wallS: 5, simSpreadPct: 5, cpuMs: 8, drawMs: 2, gpuMs: 3 };
/** Each switch settles for a second: an A/B's first cell is scored from 1 to 6 s into its stretch, its second from 7 to 12. */
const SETTLE_S = 1;
const PAGE = { visible: true, focused: true, fullscreen: true };
const stat = (mean) => ({ mean, p50: mean, p95: 2 * mean });
let receipts = 1000;

/** A card as the loop posts it, on the wire: `cells` change or add blocks by name, `hitches` name their stretch, `hitchCount` is the log's whole count. */
function card(session, { step = "city", loop = 1, renderer = "webgl", settings = {}, cells = {}, hitches = [], hitchCount = hitches.length, sweep = [], events = [], ownFrame = true, ...rest } = {}) {
  const groups = {};
  const switches = [];
  for (const name of new Set([...CELLS, ...Object.keys(cells)])) {
    const [field, arm] = name.split(" ");
    (groups[field] ??= {})[arm] = { ...BLOCK, ...cells[name] };
    switches.push({ stretch: TITLES[field], arm, round: 1, settleS: SETTLE_S });
  }
  const rows = (list) => list.map(({ stretch, ms, atS = 0, causes = [] }) => ({ atS, phase: PAGE_PHASES.indexOf(stretch), ms, causes }));
  const result = {
    renderer, build: "3e214dff", fps: 100, fpsLow1: 60, wallS: 30, simSpreadPct: 5, frameMs: stat(10), cpuMs: stat(8), renderMs: stat(2), gpuMs: stat(3), detailPct: { "75 m": 100 },
    settings: { fxTier: "minimal", sceneScale: 1, canvas: "2560x1600", antialias: true, quality: { draw: "auto", scale: "auto", shadow: "auto" }, skyPin: "procedural", night: false, epicenter: true, ...settings },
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
    { it: "when a 90 ms hitch fell in it, then it is named with the 1.6 % it moved the mean", cell: {}, card: { hitches: [{ stretch: "ab-fx", atS: 8, ms: 90 }] }, expected: "hitch B (1x, max 90 ms, 1.6 %)" },
    { it: "when a 50 ms hitch moved its mean by 0.8 %, then nothing is said", cell: {}, card: { hitches: [{ stretch: "ab-fx", atS: 8, ms: 50 }] }, expected: "" },
    { it: "when the hitch was in the settle time after the switch, then it is not the cell's", cell: {}, card: { hitches: [{ stretch: "ab-fx", atS: 7.05, ms: 90, causes: ["setting-switch"] }] }, expected: "" },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const lines = pairTables([card("one"), card("two", { ...testCase.card, cells: { "abFx low": testCase.cell } })], ["one", "two"]);
      expect(rowOf(lines, "abFx low")[FLAGS]).toBe(testCase.expected);
    });
  }
});

describe("given a cell drawn at half scale", () => {
  const testCases = [
    { it: "when only A drew with WebGPU, then A's upscaler is named and its GPU ms are without it", a: "webgpu", b: "webgl", expected: "upscaled A, GPU A without the upscaler" },
    { it: "when both drew with WebGPU, then the two are alike, and both GPU ms are without the upscaler", a: "webgpu", b: "webgpu", expected: "GPU A+B without the upscaler" },
    { it: "when both drew with WebGL, then nothing is said", a: "webgl", b: "webgl", expected: "" },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const cells = { "abFxScale low@0.5": {}, "abFxScale low@1": {} };
      const lines = pairTables([card("one", { renderer: testCase.a, cells }), card("two", { renderer: testCase.b, cells })], ["one", "two"]);
      expect(rowOf(lines, "abFxScale low@0.5")[FLAGS], "at half scale").toBe(testCase.expected);
      expect(rowOf(lines, "abFxScale low@1")[FLAGS], "at full scale").toBe("");
    });
  }
});

describe("given a cell that costs B 2 ms of CPU more than A", () => {
  const paired = (coarseCpuMs) => pairTables([card("one", { cells: { "abPace coarse": { cpuMs: coarseCpuMs } } }), card("two", { cells: { "abFx low": { cpuMs: 10 } } })], ["one", "two"]);

  it("when A's base cell read 8.0, 8.0 and 8.5 ms, then the difference is called", () => {
    const lines = paired(8.5);
    expect(rowOf(lines, "abFx low")[CALLED]).toBe("**CPU ms +2.0**");
    expect(rowOf(lines, "A, read 3 times")[2], "the base cell's lowest, median and highest").toBe("8.0, 8.0, 8.5");
  });

  it("when A's base cell read 8.0, 8.0 and 11.0 ms, then the same difference is within its spread", () => {
    expect(rowOf(paired(11), "abFx low")[CALLED]).toBe("within spread");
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
