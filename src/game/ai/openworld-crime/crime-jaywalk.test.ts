import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { CASE_KIND, CASE_PHASE, SUBJECT_MODE } from "./case-table.ts";
import { BUST_REACH, JAYWALK_STOP_SECONDS } from "./crime-constants.ts";
import { footX, harness, runFor, runUntil, type HarnessOptions } from "./crime-fixture.test-util.ts";
import { WILL } from "./suspect-will.ts";

const WALKER = 2;
const CRIMINAL = 1;
/** The middle of the crossing between x = 60 and x = 70, and a step off its west kerb. */
const ON_CROSSING_X = 65;
const AT_KERB_X = 60.5;

/** A walker at `x` heading east along the line city, a cop at x = 40, the signals against crossings or for them. */
function crossingRun(x: number, against: boolean, options: HarnessOptions = {}) {
  const run = harness([40, 0, 0], options);
  run.offences.x[WALKER] = x;
  run.signals.against = against;
  return run;
}

describe("a walker crossing against the signal", () => {
  it("is stopped by the cop who sees it for a word where she stands, face to face with him, never cuffed and never off the street, and not again for the same crossing", () => {
    const run = crossingRun(ON_CROSSING_X, true);
    const { table, cops } = run.scene.foot;
    runUntil(run, 15, () => run.jaywalks.length > 0);
    const { seconds } = run.jaywalks[0]!;
    runFor(run, 6);
    expect(table.mode[0], "she stands with him and talks").toBe(SUBJECT_MODE.arguing);
    expect(Math.abs(footX(run, table.copAt(0, 0)) - ON_CROSSING_X), "metres from her to the cop").toBeLessThan(BUST_REACH);
    expect(run.poses.shown[WALKER], "drawn there").toBe(1);
    expect(run.poses.activity[WALKER], "what she does").toBe(ACTIVITY.talk);
    expect(run.scene.foot.dealsWith(table.copAt(0, 0))?.subject, "whom his panel names").toBe(WALKER);
    runUntil(run, 15, () => table.phase[0] === CASE_PHASE.free);
    expect(run.now - seconds, "seconds it took").toBeCloseTo(JAYWALK_STOP_SECONDS, 0);
    expect(cops.caseOf[0], "he is back on his beat").toBe(-1);
    runFor(run, 20);
    expect(run.jaywalks.map((stop) => stop.resident).join(","), "who was stopped, once").toBe(String(WALKER));
    expect(run.scene.stats.jaywalkers).toBe(1);
    expect(run.busts, "arrests").toHaveLength(0);
  });

  // mutation: sed -i 's/    if (isWord(this.table.kind\[caseIndex\]!)) this.wantForMore(caseIndex);//' src/game/ai/openworld-crime/suspects.ts
  it("is arrested for it when she fights the cop, not told off", () => {
    const run = crossingRun(ON_CROSSING_X, true);
    run.offences.wills[WALKER] = WILL.fights;
    runUntil(run, 30, () => run.resisteds.length > 0);
    expect(run.scene.foot.table.kind[0], "what the police are after her for").toBe(CASE_KIND.crime);
    runUntil(run, 30, () => run.busts.length > 0 || run.rans.length > 0);
    expect(run.resisteds.map((fight) => fight.resident).join(), "who fought him").toBe(String(WALKER));
    expect(run.jaywalks, "words about the light").toHaveLength(0);
    expect(run.busts.length + run.rans.length, "arrested, or away after putting him down").toBe(1);
  });

  it("is left alone when it is a child, whoever takes it over", () => {
    const run = crossingRun(ON_CROSSING_X, true);
    run.offences.young[WALKER] = 1;
    runFor(run, 15);
    expect(run.scene.stats.cases, "no case").toBe(0);
    expect(run.jaywalks, "nobody taken off the street").toHaveLength(0);
  });

  it("is left alone when the signal is for them", () => {
    const run = crossingRun(ON_CROSSING_X, false);
    runFor(run, 10);
    expect(run.scene.stats.cases, "no case").toBe(0);
    expect(run.jaywalks).toHaveLength(0);
  });

  it("is left alone when the only cop near stands behind a building", () => {
    const run = crossingRun(ON_CROSSING_X, true, { wall: { minX: 45, maxX: 55 } });
    runFor(run, 10);
    expect(run.scene.stats.cases, "no case").toBe(0);
  });

  it("is not a jaywalker while still waiting at the kerb", () => {
    const run = crossingRun(AT_KERB_X, true);
    runFor(run, 10);
    expect(run.scene.stats.cases, "no case").toBe(0);
  });
});

describe("a walker a car runs down is not arrested for it", () => {
  it("lets a jaywalker go whom a car hits before the cop comes", () => {
    const run = crossingRun(ON_CROSSING_X, true);
    runFor(run, 2);
    expect(run.scene.stats.cases, "the cop saw them").toBe(1);
    run.offences.knockDown(WALKER);
    runFor(run, 10);
    expect(run.jaywalks, "no arrest").toHaveLength(0);
    expect(run.scene.foot.table.phase[0], "the case is closed").toBe(CASE_PHASE.free);
  });

  it("does not bust a criminal a car ran down while the cops were on their way", () => {
    const run = harness([0, 0, 0]);
    run.offences.x[CRIMINAL] = 60;
    run.offences.commitCrime(CRIMINAL);
    runFor(run, 1);
    run.offences.knockDown(CRIMINAL);
    runFor(run, 1);
    expect(run.scene.foot.table.subjectOf[CRIMINAL], "let go at once").toBe(-1);
    expect(run.scene.foot.table.phase[0], "the case is closed").toBe(CASE_PHASE.free);
    runFor(run, 30);
    expect(run.busts, "no bust of someone in hospital").toHaveLength(0);
  });
});

describe("a resident the police were told of over a rumor", () => {
  // mutation: sed -i '/^    this.watchTalkedOf();/d' src/game/ai/openworld-crime/foot-law.ts
  // mutation: sed -i 's/(isAsked ? this.ports.asked : this.ports.jaywalked)/this.ports.jaywalked/' src/game/ai/openworld-crime/foot-law.ts
  it("is stopped by a cop who sees her in the street and asked about it, once, and goes on, told off for nothing and arrested for nothing", () => {
    const run = crossingRun(AT_KERB_X - 5, false);
    const { table } = run.scene.foot;
    run.offences.talkedOf.push(WALKER);
    runUntil(run, 15, () => run.askeds.length > 0);
    runFor(run, 2);
    expect(run.scene.foot.dealsWith(table.copAt(0, 0))?.kind, "what his panel says it is about").toBe(CASE_KIND.asked);
    runUntil(run, 15, () => table.phase[0] === CASE_PHASE.free);
    runFor(run, 10);
    expect(run.askeds.map((stop) => stop.resident).join(","), "who was asked, once").toBe(String(WALKER));
    expect([run.jaywalks.length, run.scene.stats.jaywalkers, run.busts.length]).toEqual([0, 0, 0]);
  });
});
