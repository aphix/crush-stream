import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CONTACT_REACH, LONE_MARGIN } from "../../src/game/engine/world-step.ts";
import { EPICENTER, EPICENTER_KNOBS, epicenterValues, loadEpicenter } from "../../src/game/deform/epicenter.ts";
import { WORK } from "../../src/game/engine/sim-phases.ts";
import { armSequence, DEFAULT_ARMS, divergence, main, parseArm, summarize, table } from "./bench.mjs";
import { SCENARIO_INFO } from "./scenario-info.ts";
import { SCENARIOS } from "./scenarios.ts";
import { traceRow } from "./sim.ts";
import { compareSlices } from "./slice-log.ts";
import { firstMismatch } from "../../src/game/kernel/compare-arrays.test-util.ts";

const run = (arm: string, n: number, ms: number, digest: string, extra: Record<string, number> = {}) => ({
  arm,
  n,
  scenario: "x",
  label: "8 wrecks",
  cars: 8,
  knobs: {},
  wallMsPerS: ms,
  msPerS: { drive: 1, plan: 1, integrate: 10, wreck: ms - 20, pairs: 4, structure: 4, course: 0, bake: 0, rules: 0, settle: 0 },
  workPerS: { slices: 240, liveCarSlices: 0, wreckCarSlices: 1000, asleepCarSlices: 0, pairTests: 0, pairContacts: 0, partContacts: 0, nodesLoose: 0, nodesLocked: 0, frozenCarSlices: 0, freezes: 0, thaws: 0, ...extra },
  digest,
  poses: [1, 2, 3],
  frozenBreaches: 0,
  thawSites: {},
  loadStart: 0.5,
  loadEnd: 0.9,
});

describe("given the scenario bench's arms", () => {
  it("when arms are written name:knob=v,knob=v, then they parse to a name and numeric knobs, and a malformed one is refused", () => {
    const cut = parseArm("cut:epi.on=1,epi.nearPrune=1");
    expect(cut.name, "cut name").toBe("cut");
    expect(Object.keys(cut.knobs).length, "cut knob count").toBe(2);
    expect(cut.knobs["epi.on"], "epi.on").toBe(1);
    expect(cut.knobs["epi.nearPrune"], "epi.nearPrune").toBe(1);
    const base = parseArm("base:");
    expect(base.name, "base name").toBe("base");
    expect(Object.keys(base.knobs), "base knobs").toHaveLength(0);
    expect(() => parseArm(":epi.on=1")).toThrow(/no name/);
    expect(() => parseArm("a:epi.on")).toThrow(/knob=number/);
    expect(() => parseArm("a:epi.on=x")).toThrow(/knob=number/);
  });

  it("when the default arms are listed, then they are off and on (epi.on) and every knob a user may name is one the epicenter group has", () => {
    expect(firstMismatch(DEFAULT_ARMS.map((a: { name: string }) => a.name), ["off", "on"])).toBeUndefined();
    const ids = new Set(EPICENTER_KNOBS.map((k) => k.id));
    for (const arm of DEFAULT_ARMS) for (const id of Object.keys(arm.knobs)) expect(ids.has(id as never), id).toBeTruthy();
  });

  it("when two arms are ordered, then ABBA runs there and back, BAAB back and there, both one after the other; three arms run A B C C B A", () => {
    const names = (order: string, arms = DEFAULT_ARMS) => armSequence(arms, order).map((a: { name: string }) => a.name).join("");
    expect(names("abba")).toBe("offononoff");
    expect(names("baab")).toBe("onoffoffon");
    expect(names("both")).toBe("offononoffonoffoffon");
    const three = [{ name: "a", knobs: {} }, { name: "b", knobs: {} }, { name: "c", knobs: {} }];
    expect(names("abba", three)).toBe("abccba");
    expect(() => armSequence(DEFAULT_ARMS, "sideways")).toThrow(/abba, baab or both/);
  });
});

describe("given the runs of one scenario", () => {
  const runs = [run("off", 1, 100, "aa"), run("on", 2, 80, "bb", { frozenCarSlices: 1000 }), run("on", 3, 84, "bb", { frozenCarSlices: 1000 }), run("off", 4, 104, "aa")];
  it("when they are summarised, then each arm's mean, per-unit cost and frozen share are those of its runs", () => {
    const [off, on] = summarize(runs);
    expect(off.name).toBe("off");
    expect(off.runs).toBe(2);
    expect(Math.round(off.perUnitTotal * 100) / 100).toBe(102);
    expect(on.work.frozenCarSlices).toBe(1000);
    expect(on.digestsEqual).toBe(true);
    const text = table("x", { about: "about", sizes: "sizes", lone: true, label: "8 wrecks", windowS: 12, warmS: 2 }, [off, on]);
    expect(text).toMatch(/frozen \/ \(wreck\+asleep\) slices\s+0\.00\s+1\.00/);
    expect(text).toMatch(/lone-car cut ON/);
    expect(text).toMatch(/digest same in every run\s+yes\s+yes/);
    expect(text).toMatch(/max \|pose or velocity difference\|, off vs on/);
  });

  it("when one run of an arm gives another digest, then the table says so", () => {
    const text = table("x", { about: "a", sizes: "s", lone: false, label: "l", windowS: 1, warmS: 1 }, summarize([run("off", 1, 100, "aa"), run("off", 2, 100, "zz"), run("on", 3, 100, "aa")]));
    expect(text).toMatch(/digest same in every run\s+NO\s+yes/);
    expect(text).toMatch(/lone-car cut off/);
  });
});

/** Seconds the pushed pile is run, and the sim seconds between two rows of its trace. */
const PILE_SECONDS = 1.75;
const PILE_TRACE_S = 1 / 24;

/** The pushed pile staged with epicenter off, then run with it at `on`, every mass of car 2 first moved `nudge` m: its trace, the thaws it made and the farthest (m) a wreck was pushed. */
async function pushedPile(on: number, nudge: number) {
  EPICENTER.on = 0;
  const sim = await SCENARIOS["wreck-pile-pushed"]!.build();
  EPICENTER.on = on;
  if (nudge !== 0) sim.cars[2]!.deform.translateMasses(nudge, 0, 0, 0);
  const from = sim.cars.map((car) => car.group.position.clone());
  const { work } = sim.world.phases;
  const thawed = work[WORK.thaws]!;
  const rows = [traceRow(sim)];
  for (let k = 0; k < Math.round(PILE_SECONDS / PILE_TRACE_S); k++) {
    sim.run(PILE_TRACE_S);
    rows.push(traceRow(sim));
  }
  return {
    trace: { cars: sim.cars.length, masses: sim.cars.map((car) => car.deform.masses.length), rows },
    thaws: work[WORK.thaws]! - thawed,
    pushed: Math.max(...sim.cars.map((car, i) => car.group.position.distanceTo(from[i]!))),
  };
}

describe("given the scenarios", () => {
  it("when the info and the builders are listed, then every scenario has both, and the convoy rows sit inside the lone reach", () => {
    const names = "city city-race dam-spine dam-spine-race derby-8-s3 derby-8-s8 figure-8-race fleet-ramps havana-race intact-alone intact-alone-race intact-convoy intact-convoy-mixed intact-convoy-race mall national-mall-race present-asleep present-stopped sideswipe-15-race sideswipe-30-race strip strip-crash wreck-dead-apart wreck-dead-piled wreck-driving-apart wreck-driving-apart-race wreck-pile-pushed wreck-stopped-apart";
    expect(Object.keys(SCENARIO_INFO).sort().join(" ")).toBe(names);
    expect(Object.keys(SCENARIOS).sort().join(" ")).toBe(names);
    expect(CONTACT_REACH + LONE_MARGIN, "the reach the convoy rows' text names").toBe(6.3);
    expect(SCENARIO_INFO["intact-convoy"]!.about).toMatch(/5 m nose to tail and 3\.5 m across/);
    expect(Math.hypot(5, 3.5), "the diagonal neighbour is inside the reach").toBeLessThan(CONTACT_REACH + LONE_MARGIN);
  });

  it("when the batch starts above the load limit and is not forced, then it stops before running anything", async () => {
    const lines: string[] = [];
    const code = await main(["run", "intact-alone", "--max-load", "0", "--out", mkdtempSync(path.join(tmpdir(), "bench-"))], (l: string) => lines.push(l));
    expect(code).toBe(2);
    expect(lines.join("\n")).toMatch(/is above 0: not timing/);
  });

  it("when the intact control runs off and on, then the two arms are bit-identical (epicenter changes nothing without a wreck) and a wreck row freezes its wrecks under on", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "bench-"));
    const lines: string[] = [];
    const code = await main(["run", "intact-alone", "wreck-stopped-apart", "--warm", "2", "--window", "1", "--order", "abba", "--max-load", "1000", "--out", out], (l: string) => lines.push(l));
    expect(code).toBe(0);
    const text = lines.join("\n");
    const [control, wreck] = text.split("== wreck-stopped-apart");
    expect(control!).toMatch(/digests equal: bit-identical arms/);
    expect(wreck!).toMatch(/frozen \/ \(wreck\+asleep\) slices\s+0\.00\s+1\.00/);
    expect(wreck!).toMatch(/frozen-state breaches\s+0\s+0/);
  });

  it("when 8 wrecks have stood still for 3 s with the brake held, then every one sleeps from the first slice of the window, epicenter off or on", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "bench-"));
    const lines: string[] = [];
    const code = await main(["run", "wreck-stopped-apart", "--arm", "off:epi.on=0", "--arm", "on:epi.on=1", "--warm", "3", "--window", "1", "--order", "abba", "--max-load", "1000", "--out", out], (l: string) => lines.push(l));
    expect(code).toBe(0);
    const text = lines.join("\n");
    expect(text, "asleep in both arms").toMatch(/asleepCarSlices\/s\s+\d{3}\s+\d{3}/);
    expect(text, "awake in neither: the table leaves out a counter that is 0 in both arms").not.toMatch(/wreckCarSlices\/s/);
  });

  it("when a pile of wrecks is pushed in every slice, then epicenter on and off drift apart no further than 2.5 times what the sim does to a 1 micrometre nudge with epicenter off, bodies and masses", async () => {
    const atLoad = epicenterValues();
    try {
      const off = await pushedPile(0, 0);
      const on = await pushedPile(1, 0);
      const nudged = await pushedPile(0, 1e-6);
      expect(off.pushed, "control: metres the pile pushed a wreck").toBeGreaterThan(1);
      expect(on.thaws, "control: thaws with epicenter on").toBeGreaterThan(0);
      for (const what of ["body", "hull"] as const) {
        const worst = (arm: typeof off): number => Math.max(...divergence(off, arm).map((row) => row[what]));
        expect(worst(nudged), `control: ${what}, metres the nudge moved it`).toBeGreaterThan(0);
        expect(worst(on), `${what}: metres epicenter on is off whole; the nudge moved it ${worst(nudged)}`).toBeLessThanOrEqual(2.5 * worst(nudged));
      }
    } finally {
      loadEpicenter(atLoad);
    }
  });
});

describe("given two logs of the rigid steps of a run (`--slices`)", () => {
  it("when they differ in a pose, then the first differing record and field are named, and a differing hardTouch alone is only counted", () => {
    const rec = (slot: number, hard: number, px: number): number[] => [slot, 2, hard, 0, 1, 2, 3, 0, 0, 0, px, 0, 0, 0, 0, 0, 1];
    const a = new Float64Array([...rec(0, 0, 1), ...rec(1, 0, 2), ...rec(0, 0, 3)]);
    const hardOnly = new Float64Array([...rec(0, 1, 1), ...rec(1, 0, 2), ...rec(0, 0, 3)]);
    const hard = compareSlices(a, hardOnly);
    expect(firstMismatch(hard.records, [3, 3]), "hardOnly records").toBeUndefined();
    expect(hard.first, "hardOnly first").toBe(-1);
    expect(hard.fields, "hardOnly fields").toHaveLength(0);
    expect(hard.hardOnly, "hardOnly count").toBe(1);
    const moved = new Float64Array([...rec(0, 1, 1), ...rec(1, 0, 2), ...rec(0, 0, 3.0000001)]);
    const diff = compareSlices(a, moved);
    expect(firstMismatch(diff.records, [3, 3]), "moved records").toBeUndefined();
    expect(diff.first, "moved first").toBe(2);
    expect(diff.fields.length, "moved fields").toBe(1);
    expect(diff.fields[0], "moved field").toBe("px");
    expect(diff.hardOnly, "moved hardOnly count").toBe(1);
  });

  it("when a derby heat is run with `epi.wreckTops` off and on, then every car's every rigid step is the same to the bit, points were skipped, and the old path would have made no contact row for them", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "bench-"));
    const lines: string[] = [];
    const code = await main(["run", "derby-8-s3", "--arm", "off:epi.wreckTops=0", "--arm", "wt:epi.wreckTops=1", "--warm", "5", "--window", "6", "--order", "abba", "--max-load", "1000", "--slices", "--verify", "--out", out], (l) => lines.push(l));
    expect(code).toBe(0);
    const text = lines.join("\n");
    expect(text, "the two arms ran the same physics").toMatch(/IDENTICAL in every physical field/);
    const skipped = [...text.matchAll(/wreckTops check, wt \(summed over runs\): points skipped (\d+); of those the old path would have made a contact row (\d+)/g)];
    expect(skipped.length).toBe(1);
    expect(Number(skipped[0]![1]), "the knob skipped no point: the comparison proves nothing").toBeGreaterThan(0);
    expect(Number(skipped[0]![2]), `the old path would have made a contact row for a skipped point: ${skipped[0]![0]}`).toBe(0);
  });
});
