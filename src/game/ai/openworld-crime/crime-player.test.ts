import { describe, expect, it } from "vitest";
import { FIGHT_PLAYER } from "../civilians/civilian-constants.ts";
import { blowOf, HELD } from "../../world/openworld/held-items.ts";
import { FOOT_HOLD_SPEED } from "./crime-constants.ts";
import { harness, runFor, type HarnessOptions } from "./crime-fixture.test-util.ts";

const PLAYER_X = 65;
/** The player's chase of the engine's seconds (Survival's hold for a human), the harness's `playerBustSeconds`. */
const BUST_SECONDS = 12;
const BUILDING = { minX: 45, maxX: 55 };
/** One grid step: the scene learns on its first step whether it is the host's. */
const LAW_SETTLES_SECONDS = 0.1;
const RESIDENT = 1;

/** The player on the middle of the crossing between x = 60 and x = 70, facing east, a cop at x = 40 who sees him; the signals against him unless said, standing still unless `speed` says. */
function onCrossing(options: HarnessOptions & { speed?: number; against?: boolean } = {}) {
  const run = harness([40, 0, 0], options);
  run.signals.against = options.against ?? true;
  run.scene.setFoot(true, PLAYER_X, 0, 1, 0, options.speed ?? 0);
  return run;
}

const strip = () => ({ cops: 0, hold: 0, left: 0 });

describe("the player on foot is a subject of the law", () => {
  it("crossing against the signal where a cop sees him, a chase of him opens and the cops run at him", () => {
    const run = onCrossing();
    runFor(run, 1);
    const out = strip();
    expect(run.scene.footChaseOf(out), "a chase is open").toBe(true);
    expect(out.cops, "a cop after him").toBeGreaterThanOrEqual(1);
    const before = Math.abs(run.scene.foot.walkers.x[0]! - PLAYER_X);
    runFor(run, 2);
    expect(before - Math.abs(run.scene.foot.walkers.x[0]! - PLAYER_X), "metres the cop closed on him in two seconds").toBeGreaterThan(5);
  });

  it("one cop goes after him alone, and the nearest free one joins when he has run for a quarter of a minute", () => {
    const run = onCrossing({ speed: 3 });
    runFor(run, 2);
    const out = strip();
    expect(run.scene.footChaseOf(out), "a chase is open").toBe(true);
    expect(out.cops, "cops after him at first").toBe(1);
    runFor(run, 15);
    expect(run.scene.footChaseOf(out), "it is open still").toBe(true);
    expect(out.cops, "cops after him now").toBe(2);
  });

  it("is left alone when the signal is for him, when a building hides him from the cop, and when he is not on foot", () => {
    const green = onCrossing({ against: false });
    runFor(green, 3);
    expect(green.scene.footChaseOf(strip()), "the light was his").toBe(false);
    const hidden = onCrossing({ wall: BUILDING });
    runFor(hidden, 3);
    expect(hidden.scene.footChaseOf(strip()), "no cop sees him").toBe(false);
    const driving = onCrossing();
    driving.scene.setFoot(false, PLAYER_X, 0, 1, 0, 0);
    runFor(driving, 3);
    expect(driving.scene.footChaseOf(strip()), "he is in a car").toBe(false);
  });

  // mutation: sed -i '/^    if (this.law.graced(this.actor)) this.stoppedWalk = this.walks;/d' src/game/ai/openworld-crime/player-law.ts
  it("is let across against the signal when he was set down just now, to the far kerb though his grace ends on the way; his next walk across counts", () => {
    const run = onCrossing();
    let graced = true;
    run.scene["ports"].graced = () => graced;
    runFor(run, 1);
    graced = false;
    runFor(run, 2);
    expect(run.scene.footChaseOf(strip()), "still on the walk he began").toBe(false);
    run.scene.setFoot(true, 20, 0, 1, 0, 0);
    runFor(run, 1);
    run.scene.setFoot(true, PLAYER_X, 0, 1, 0, 0);
    runFor(run, 1);
    expect(run.scene.footChaseOf(strip()), "the next walk").toBe(true);
  });

  it("a client judges nobody's walker: only the host and the solo player do", () => {
    const run = onCrossing({ authority: false });
    runFor(run, 3);
    expect(run.scene.footChaseOf(strip()), "no chase on a client").toBe(false);
  });

  it("a cop beside him while he stands fills the bust hold as a car's, and it empties once he has torn himself loose", () => {
    const run = onCrossing();
    runFor(run, 8);
    const out = strip();
    expect(run.scene.footChaseOf(out), "still chased").toBe(true);
    expect(out.hold, "a hold has run").toBeGreaterThan(0);
    expect(out.hold * BUST_SECONDS + out.left, "the meter and the countdown are one hold").toBeCloseTo(BUST_SECONDS, 6);
    run.scene.setFoot(true, PLAYER_X, 0, 1, 0, FOOT_HOLD_SPEED + 1);
    runFor(run, 1);
    expect(run.scene.footChaseOf(out), "chased still").toBe(true);
    expect(out.hold, "the hold is over with the grip").toBe(0);
    expect(out.left, "and starts again from all of it").toBe(BUST_SECONDS);
  });

  // mutation: sed -i 's/^export const HOLD_HEIGHT = 1.5;/export const HOLD_HEIGHT = 99;/' src/game/ai/openworld-crime/crime-constants.ts
  it("given he stands still higher than a cop reaches, when a cop stands right under him in the street for twenty seconds, then the hold never starts and he is not busted; a car's roof high it does", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const run = onCrossing({ seed });
      const out = strip();
      run.scene.setFoot(true, PLAYER_X, 0, 1, 0, 0, 0, 7);
      let nearest = Infinity;
      for (let second = 0; second < 20; second++) {
        runFor(run, 1);
        nearest = Math.min(nearest, Math.abs(run.scene.foot.walkers.x[0]! - PLAYER_X));
        expect(run.scene.footChaseOf(out), `seed ${seed}: they are after him still`).toBe(true);
        expect(out.hold, `seed ${seed}: the hold through the height`).toBe(0);
      }
      expect(nearest, `seed ${seed}: control: a cop came to stand under him`).toBeLessThan(3);
      run.scene.setFoot(true, PLAYER_X, 0, 1, 0, 0, 0, 1.4);
      runFor(run, 2);
      run.scene.footChaseOf(out);
      expect(out.hold, `seed ${seed}: down in reach the hold runs`).toBeGreaterThan(0);
    }
  });

  it("held the whole hold, he is busted once: the engine is told, and the chase is over", () => {
    const run = onCrossing();
    runFor(run, 30);
    expect(run.footBusts, "the arrest of the walker").toHaveLength(1);
    expect(run.footBusts[0]!, "after the cops came and held him").toBeGreaterThan(BUST_SECONDS);
    expect(run.scene.footChaseOf(strip()), "the chase is over").toBe(false);
  });

  // mutation: sed -i 's/^      this.add(rung, dt);/      void dt;/' src/game/ai/openworld-crime/chase-ladder.ts
  it("keeps moving in the cops' sight, he is never held, and the chase of him grows to the whole force instead of running out", () => {
    const run = onCrossing({ speed: 3 });
    runFor(run, 90);
    expect(run.footBusts, "never busted").toHaveLength(0);
    expect(run.scene.footChaseOf(strip()), "they are after him still").toBe(true);
    expect(run.chaseSteps.map(({ step }) => step).join(","), "the host's word of every step").toBe("1,2,3,4");
  });

  it("getting into a car ends the chase of him on foot", () => {
    const run = onCrossing();
    runFor(run, 2);
    expect(run.scene.footChaseOf(strip())).toBe(true);
    run.scene.setFoot(false, PLAYER_X, 0, 1, 0, 0);
    runFor(run, 0.5);
    expect(run.scene.footChaseOf(strip())).toBe(false);
  });

  it("shoving someone a cop sees brings the cops; a shove no cop sees brings none", () => {
    const seen = harness([40, 0, 0]);
    seen.scene.setFoot(true, 50, 0, 1, 0, 0);
    runFor(seen, LAW_SETTLES_SECONDS);
    seen.scene.playerShoved(0);
    expect(seen.scene.footChaseOf(strip()), "a cop saw the shove").toBe(true);
    const unseen = harness([0, 0, 0]);
    unseen.scene.setFoot(true, 100, 0, 1, 0, 0);
    runFor(unseen, LAW_SETTLES_SECONDS);
    unseen.scene.playerShoved(0);
    expect(unseen.scene.footChaseOf(strip()), "no cop was near").toBe(false);
  });

  it("a fight he started, once the police are told of it, is a chase of him as of the civilian who turned on him", () => {
    const run = harness([0, 0, 0]);
    run.offences.x[RESIDENT] = 60;
    run.offences.startFight(RESIDENT, FIGHT_PLAYER);
    run.scene.setFoot(true, 58, 0, 1, 0, 0);
    runFor(run, 1);
    expect(run.scene.stats.cases, "the police were told").toBeGreaterThanOrEqual(1);
    expect(run.scene.footChaseOf(strip()), "and come for the player too").toBe(true);
  });

  it("when the player hits a foot cop with a baseball bat from 1.8 m off, then the second blow puts him down", () => {
    const run = harness([59]);
    run.scene.setFoot(true, 58, 0, 1, 0, 0);
    runFor(run, 1);
    const swing = (): boolean => run.scene.punchCop(run.scene.copPoses.x[0]! - 1.8, 0, run.scene.copPoses.z[0]!, 1, 0, run.now, undefined, blowOf(HELD.bat));
    expect(swing(), "the first lands").toBe(true);
    expect(run.copDowns, "cops down after one").toHaveLength(0);
    runFor(run, 0.2);
    swing();
    expect(run.copDowns, "cops down after two").toHaveLength(1);
  });

  it("when the player punches a foot cop, then the chase opens at once, and the third punch puts the cop down", () => {
    const run = harness([59]);
    run.scene.setFoot(true, 58, 0, 1, 0, 0);
    runFor(run, 1);
    // The cop walks his beat: each punch is thrown from a metre short of where he is drawn, along +x at him.
    const punch = (): boolean => run.scene.punchCop(run.scene.copPoses.x[0]! - 1, 0, run.scene.copPoses.z[0]!, 1, 0, run.now);
    expect(punch(), "the first punch lands on the cop").toBe(true);
    expect(run.scene.footChaseOf(strip()), "the chase is open").toBe(true);
    for (let blow = 1; blow < 3; blow++) {
      runFor(run, 0.2);
      punch();
    }
    expect(run.copDowns, "cops down").toHaveLength(1);
    expect(run.scene.takeCopStrikes(), "his throw").toHaveLength(1);
  });
});
