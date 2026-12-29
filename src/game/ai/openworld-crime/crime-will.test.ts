import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { CASE_PHASE, SUBJECT_MODE } from "./case-table.ts";
import { CHASE_STEP, RUNG } from "./chase-ladder.ts";
import { BUST_REACH, CRIME_STREAM, FLEE_GIVE_UP_SECONDS, FOOT_COP_COUNT, SEARCH_SECONDS } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";
import { bustedResidents, FAR_TICK, footX, type Harness, harness, type HarnessOptions, NODE_SPACING, runFor, runUntil, seedWhere } from "./crime-fixture.test-util.ts";
import type { Nerve } from "./offence-source.ts";
import { WILL } from "./suspect-will.ts";

const SUSPECT = 1;
const SUSPECT_WALKER = FOOT_COP_COUNT;
const SLOT = 0;
/** Farther (m) from the nearest corner than a cop leaves his path for. */
const OFF_CORNER = 9;
/** So many seconds of chase bring a second cop. */
const BACKUP_AFTER = 15;

/** A suspect wanted for a crime at x = `at` who does `will`, the nearest cop at x = `cop` and the others at the west end. */
function wanted(will: number, at: number, cop: number, nerve: Partial<Nerve> = {}, options: HarnessOptions = {}): Harness {
  const run = harness([cop, 0, 0], options);
  run.offences.x[SUSPECT] = at;
  run.offences.wills[SUSPECT] = will;
  Object.assign(run.offences.nerves[SUSPECT]!, nerve);
  run.offences.commitCrime(SUSPECT);
  return run;
}

const modeOf = (run: Harness): number => run.scene.foot.table.mode[SLOT]!;

describe("given a suspect who gives up", () => {
  // mutation: sed -i 's/ will === WILL.talksBack ? SUBJECT_MODE.arguing : SUBJECT_MODE.surrendered/ SUBJECT_MODE.fleeing/' src/game/ai/openworld-crime/suspects.ts
  it("when the cop comes up to her, then she stands with her hands up, facing him, and is cuffed where she stood: nobody ran", () => {
    const run = wanted(WILL.givesUp, 60, 40);
    runUntil(run, 10, () => modeOf(run) === SUBJECT_MODE.surrendered);
    runFor(run, 0.2);
    expect(run.poses.activity[SUSPECT], "what she is drawn doing").toBe(ACTIVITY.handsUp);
    expect(Math.sin(run.poses.yaw[SUSPECT]!), "she faces west, where he comes from").toBeLessThan(-0.9);
    runUntil(run, 20, () => modeOf(run) === SUBJECT_MODE.gripped);
    expect(footX(run, SUSPECT_WALKER), "where she was cuffed").toBeCloseTo(60, 1);
    runUntil(run, 20, () => run.busts.length > 0);
    expect(bustedResidents(run)).toBe(String(SUSPECT));
    expect(run.rans, "the host's word that somebody ran").toHaveLength(0);
  });

  // mutation: sed -i 's/      if (seconds - table.seenAt\[slot\]! > LONE_SECONDS) this.startFlee(caseIndex, slot);/      void seconds;/' src/game/ai/openworld-crime/suspects.ts
  it("when the cop she gave up to is run down before he has her, then she does not stand there for good: she runs", () => {
    const run = wanted(WILL.givesUp, 60, 45);
    runUntil(run, 10, () => modeOf(run) === SUBJECT_MODE.surrendered);
    run.scene.foot.knockCop(0, run.now);
    runUntil(run, 8, () => modeOf(run) === SUBJECT_MODE.fleeing);
    expect(modeOf(run)).toBe(SUBJECT_MODE.fleeing);
  });
});

describe("given a suspect who talks back", () => {
  // mutation: sed -i 's/^export const TALK_SECONDS = 6;/export const TALK_SECONDS = 0;/' src/game/ai/openworld-crime/crime-constants.ts
  it("when the cop stands before her, then the two talk, he a step off, for six seconds before she gives up and is cuffed", () => {
    const run = wanted(WILL.talksBack, 60, 50);
    runUntil(run, 10, () => modeOf(run) === SUBJECT_MODE.arguing && Math.abs(footX(run, 0) - 60) <= BUST_REACH);
    runFor(run, 1);
    expect(run.poses.activity[SUSPECT], "she talks").toBe(ACTIVITY.talk);
    expect(run.scene.copPoses.activity[0], "he talks").toBe(ACTIVITY.talk);
    expect(60 - footX(run, 0), "metres he stands off her").toBeGreaterThan(0.9);
    const began = run.scene.foot.table.since[SLOT]!;
    runUntil(run, 10, () => modeOf(run) === SUBJECT_MODE.gripped);
    expect(run.now - began, "seconds of talk").toBeGreaterThanOrEqual(6);
  });
});

describe("given a suspect who fights the cop", () => {
  // mutation: sed -i 's/    if (this.hooks.seconds() - table.since\[slot\]! < STRUGGLE_SECONDS) return;/    if (true) return;/' src/game/ai/openworld-crime/suspects.ts
  it("when she is weak, then the two trade blows, she is thrown to the ground and arrested, and the host tells that she fought", () => {
    const run = wanted(WILL.fights, 60, 58, { strength: 0 });
    runUntil(run, 5, () => modeOf(run) === SUBJECT_MODE.fighting);
    runFor(run, 0.2);
    expect(run.poses.activity[SUSPECT], "she swings").toBe(ACTIVITY.swing);
    expect(run.scene.copPoses.activity[0], "he blocks").toBe(ACTIVITY.block);
    runUntil(run, 15, () => run.busts.length > 0);
    expect(run.scene.takeStrikes().map((strike) => strike.guard).join(","), "thrown down").toBe(String(SUSPECT));
    expect(bustedResidents(run)).toBe(String(SUSPECT));
    expect(run.resisteds.map((word) => word.resident).join(",")).toBe(String(SUSPECT));
  });

  // mutation: sed -i 's/^      this.hooks.copBeaten(cop, gap/      if (gap < 0) this.hooks.copBeaten(cop, gap/' src/game/ai/openworld-crime/suspects.ts
  it("when she is strong and the draw is hers, then the cop goes down, the host tells so, and she runs", () => {
    const seed = seedWhere((at) => crimeDraw(at, CRIME_STREAM.beatsCop, SUSPECT, FAR_TICK), 0.4, true);
    const run = wanted(WILL.fights, 60, 58, { strength: 1 }, { seed });
    runUntil(run, 10, () => run.copDowns.length > 0);
    expect(run.copDowns.map((word) => word.resident).join(","), "the cop put down").toBe("0");
    expect(modeOf(run)).toBe(SUBJECT_MODE.fleeing);
    expect(run.scene.takeCopStrikes(), "his throw").toHaveLength(1);
  });
});

describe("given a suspect who runs", () => {
  /** She sets off from x = 60 with the cop 25 m west of her: how many of twelve seeds' runners of drunkenness `drunk` fall in the first fifteen seconds. */
  function falls(drunk: number): number {
    let fallen = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const run = wanted(WILL.runs, 60, 35, { drunk, fitness: 1 }, { seed });
      runUntil(run, 15, () => modeOf(run) === SUBJECT_MODE.fallen);
      if (modeOf(run) === SUBJECT_MODE.fallen) fallen++;
    }
    return fallen;
  }

  // mutation: sed -i 's/    if (step % CRIME_HZ === 0 \&\& fallsOver/    if (step % CRIME_HZ === 99 \&\& fallsOver/' src/game/ai/openworld-crime/suspects.ts
  it("when she is blind drunk, then at least a third fall over on the way; sober, none does", () => {
    expect(falls(1)).toBeGreaterThanOrEqual(4);
    expect(falls(0)).toBe(0);
  });

  it("when she falls with the cop behind her, then she lies there, not drawn on her feet, till he has her", () => {
    const run = wanted(WILL.runs, 60, 45, { drunk: 1, fitness: 1 }, { seed: seedWhere((seed) => Math.min(...[10, 20, 30].map((step) => crimeDraw(seed, CRIME_STREAM.fall, SUSPECT, step))), 0.09, true) });
    runUntil(run, 6, () => modeOf(run) === SUBJECT_MODE.fallen);
    expect(run.poses.shown[SUSPECT], "her standing figure").toBe(0);
    runUntil(run, 30, () => run.busts.length > 0);
    expect(bustedResidents(run)).toBe(String(SUSPECT));
  });
});

describe("given a runner whose own door is thirty metres on", () => {
  const HOME = 9;
  const HOME_X = HOME * NODE_SPACING;

  function homeward(options: HarnessOptions): Harness {
    const run = wanted(WILL.runs, 60, 35, {}, options);
    run.offences.homes[SUSPECT] = HOME;
    return run;
  }

  // mutation: sed -i 's/      if (!indoors || seconds - table.seenAt\[slot\]! > UNSEEN_SECONDS) {/      if (!indoors) {/' src/game/ai/openworld-crime/suspects.ts
  it("when a building hides her from the cop on the way, then she slips in at it and gets away: the host tells so", () => {
    const run = homeward({ wall: { minX: 65, maxX: 70 } });
    runUntil(run, 20, () => modeOf(run) === SUBJECT_MODE.hidden);
    expect(footX(run, SUSPECT_WALKER), "at her door").toBeCloseTo(HOME_X, 1);
    runFor(run, SEARCH_SECONDS + 1);
    expect(run.gotAways.map((word) => word.resident).join(",")).toBe(String(SUSPECT));
    expect(run.busts).toHaveLength(0);
    expect(run.scene.foot.table.phase[0], "the case").toBe(CASE_PHASE.free);
  });

  // mutation: sed -i 's/ || node === this.table.spoiltNode\[slot\]) continue;/) continue;/' src/game/ai/openworld-crime/flight.ts
  it("when the cop sees her at the door, then it is no use to her and she runs on past it", () => {
    const run = homeward({});
    runUntil(run, 20, () => footX(run, SUSPECT_WALKER) > HOME_X + 15);
    expect(footX(run, SUSPECT_WALKER), "past her own door").toBeGreaterThan(HOME_X + 15);
  });
});

describe("given somebody who gives up where no corner is near, in the middle of a wide crossing", () => {
  // mutation: sed -i 's/ || this.noCornerNearer(cop, aimX, aimZ, gap))/)/' src/game/ai/openworld-crime/foot-cops.ts
  it("when the cop has come to the kerb, then he walks straight up to her and takes her: he stood there for days, hands up before him, and the city ran out of police", () => {
    const run = wanted(WILL.givesUp, 60, 45);
    runUntil(run, 10, () => modeOf(run) === SUBJECT_MODE.surrendered);
    run.scene.foot.walkers.place(SUSPECT_WALKER, 60, OFF_CORNER);
    runUntil(run, 20, () => run.busts.length > 0);
    expect(bustedResidents(run)).toBe(String(SUSPECT));
  });
});

describe("given cops who have lost sight of a runner behind a building", () => {
  // mutation: sed -i 's/ else if ((!this.hooks.chased(caseIndex, table.seenAt\[slot\] === seconds) \&\& !runsOn) || seconds/ else if (seconds/' src/game/ai/openworld-crime/suspects.ts
  it("when nobody sees her on the chase's last step, then she is lost to them ten seconds later, long before a run is given up", () => {
    // The wall ends where she runs from corner to corner; the cops, knocked down, never come round it, and she is lost before she has reached the alley at the street's end to hide in.
    const run = wanted(WILL.runs, 70, 55, { fitness: 0 }, { wall: { minX: 72, maxX: 74 } });
    runUntil(run, 5, () => modeOf(run) === SUBJECT_MODE.fleeing);
    for (let cop = 0; cop < 3; cop++) run.scene.foot.knockCop(cop, run.now);
    run.scene.foot.table.spoiltNode[SLOT] = 14;
    run.scene.foot.ladder.close(RUNG.foot);
    run.scene.foot.ladder.open(RUNG.foot, CHASE_STEP.alone);
    const ran = run.now;
    runUntil(run, FLEE_GIVE_UP_SECONDS + 5, () => run.gotAways.length > 0);
    expect(run.now - ran, "seconds till they gave her up").toBeLessThan(12);
    expect(run.now - ran, "not at once").toBeGreaterThan(9);
  });
});

describe("given somebody stopped for crossing against the signal who runs", () => {
  // mutation: sed -i 's/^    if (this.table.kind\[caseIndex\] === CASE_KIND.jaywalk) this.table.kind\[caseIndex\] = CASE_KIND.crime;//' src/game/ai/openworld-crime/suspects.ts
  it("when she takes to her heels, then the one cop runs after her, a second is called when that takes long, and, caught, she is arrested for that and not for the crossing", () => {
    const run = harness([55, 50, 0], { station: true });
    run.signals.against = true;
    run.offences.x[SUSPECT] = 65;
    run.offences.wills[SUSPECT] = WILL.runs;
    run.offences.nerves[SUSPECT]!.fitness = 0;
    runUntil(run, 10, () => run.rans.length > 0);
    runFor(run, 1);
    expect(run.scene.foot.table.copAt(0, 1), "one cop alone at first").toBe(-1);
    run.scene.foot.ladder.add(RUNG.foot, BACKUP_AFTER);
    runFor(run, 1);
    expect(run.scene.foot.table.copAt(0, 1), "a second cop on the case").toBeGreaterThanOrEqual(0);
    runUntil(run, 200, () => run.busts.length > 0 || run.gotAways.length > 0);
    expect(run.jaywalks, "arrests for crossing").toHaveLength(0);
    expect(run.busts.length + run.gotAways.length, "caught for running, or away").toBe(1);
  });
});
