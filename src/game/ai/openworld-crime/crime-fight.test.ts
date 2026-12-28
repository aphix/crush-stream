import { describe, expect, it } from "vitest";
import { CASE_KIND, CASE_PHASE, SUBJECT_MODE } from "./case-table.ts";
import { bustedResidents, harness, runFor, runUntil, type Harness } from "./crime-fixture.test-util.ts";
import { WILL } from "./suspect-will.ts";

const FIRST_FIGHTER = 0;
const SECOND_FIGHTER = 1;

/** Two residents brawling at x = 60 with a cop ten metres west of them; warned, they do as `first` and `second` say. */
function fightRun(first: number, second: number): Harness {
  const run = harness([50, 0, 0]);
  run.offences.wills[FIRST_FIGHTER] = first;
  run.offences.wills[SECOND_FIGHTER] = second;
  // Too weak to put a cop down.
  run.offences.nerves[SECOND_FIGHTER]!.strength = 0;
  run.offences.x[FIRST_FIGHTER] = 60;
  run.offences.x[SECOND_FIGHTER] = 60;
  run.offences.startFight(FIRST_FIGHTER, SECOND_FIGHTER);
  return run;
}

describe("a fight brings a cop who ends it", () => {
  it("warns the fighters and arrests only the one who began it when neither keeps attacking", () => {
    const run = fightRun(WILL.givesUp, WILL.givesUp);
    runFor(run, 12);
    expect(bustedResidents(run), "the instigator, the lower resident of a tie").toBe(String(FIRST_FIGHTER));
    expect(run.busts[0]!.seconds, "after the warning and the cuffs").toBeGreaterThan(4);
    expect(run.busts[0]!.seconds).toBeLessThan(6.5);
    expect(run.scene.takeStrikes(), "nobody thrown down").toHaveLength(0);
    expect(run.offences.fightAt[SECOND_FIGHTER], "the fight is over for the other fighter too").not.toBe(0);
    expect(run.scene.foot.table.phase[0]).toBe(CASE_PHASE.free);
  });

  it("takes down the fighter who fights on, after a struggle with the cop, and arrests both", () => {
    const run = fightRun(WILL.givesUp, WILL.fights);
    runFor(run, 25);
    expect(bustedResidents(run)).toBe(`${FIRST_FIGHTER},${SECOND_FIGHTER}`);
    const strikes = run.scene.takeStrikes();
    expect(strikes, "one takedown").toHaveLength(1);
    expect(strikes[0]!.guard, "of the one who fought on").toBe(SECOND_FIGHTER);
    expect(strikes[0]!.car, "by a cop, not a car").toBe(-1);
    expect(run.scene.stats.takedowns).toBe(1);
    expect(run.resisteds.map((word) => word.resident).join(), "the host's word that he fought the cop").toBe(String(SECOND_FIGHTER));
  });

  // mutation: sed -i 's/ || table.isHeld(resident) || / || /' src/game/ai/openworld-crime/foot-law.ts
  it("opens no second case on the arrested one when word of his fight with the cop makes him wanted for longer, before word of the arrest is through", () => {
    const run = fightRun(WILL.givesUp, WILL.fights);
    runUntil(run, 25, () => run.busts.some((bust) => bust.resident === SECOND_FIGHTER));
    const { cases } = run.scene.stats;
    // Wanted till another tick than for the fight they have dealt with.
    run.offences.commitCrime(SECOND_FIGHTER);
    runFor(run, 5);
    expect(run.scene.stats.cases - cases, "cases since").toBe(0);
    expect(run.scene.foot.table.subjectOf[SECOND_FIGHTER], "his place in a case").toBe(-1);
  });

  // mutation: sed -i 's/if (will === WILL.runs \&\& slot === instigator)/if (will === WILL.runs)/' src/game/ai/openworld-crime/fight-rules.ts
  it("goes after the one who began it when he runs, and lets the other go though he would have run too", () => {
    const run = fightRun(WILL.runs, WILL.runs);
    runFor(run, 5);
    const { table } = run.scene.foot;
    expect(table.mode[0], "the one who began it").toBe(SUBJECT_MODE.fleeing);
    expect(run.rans.map((word) => word.resident).join(), "the host's word of who ran").toBe(String(FIRST_FIGHTER));
  });

  it("does not move on a fight until a cop is near, and lets it run to the warning", () => {
    const run = harness([0, 0, 0]);
    run.offences.x[FIRST_FIGHTER] = 60;
    run.offences.x[SECOND_FIGHTER] = 60;
    run.offences.startFight(FIRST_FIGHTER, SECOND_FIGHTER);
    runFor(run, 2);
    expect(run.scene.foot.table.kind[0]).toBe(CASE_KIND.fight);
    expect(run.scene.foot.table.phase[0], "no cop within the warning reach yet").toBe(CASE_PHASE.open);
    expect(run.busts).toHaveLength(0);
  });

  it("goes on after the fighters as suspects when the fight ends before the cops come", () => {
    const run = harness([0, 0, 0]);
    run.offences.x[FIRST_FIGHTER] = 60;
    run.offences.x[SECOND_FIGHTER] = 60;
    run.offences.startFight(FIRST_FIGHTER, SECOND_FIGHTER);
    runFor(run, 1);
    run.offences.endFight(FIRST_FIGHTER, SECOND_FIGHTER);
    runFor(run, 1);
    const { table } = run.scene.foot;
    expect(table.kind[0], "no fight, but they are still wanted").toBe(CASE_KIND.crime);
    expect(table.mode[0]).toBe(SUBJECT_MODE.atLarge);
    expect(table.mode[1]).toBe(SUBJECT_MODE.atLarge);
  });
});
