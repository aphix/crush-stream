import { describe, expect, it } from "vitest";
import { FIGHT_PLAYER } from "../civilians/civilian-constants.ts";
import { blowOf, HELD } from "../../world/openworld/held-items.ts";
import { RUNG, WHY } from "./chase-ladder.ts";
import { FOOT_HOLD_SPEED } from "./crime-constants.ts";
import { harness, playerShoves, runFor, type HarnessOptions } from "./crime-fixture.test-util.ts";

const PLAYER_X = 65;
/** The player's chase of the engine's seconds (Survival's hold for a human), the harness's `playerBustSeconds`. */
const BUST_SECONDS = 12;
const BUILDING = { minX: 45, maxX: 55 };
/** One grid step: the scene learns on its first step whether it is the host's. */
const LAW_SETTLES_SECONDS = 0.1;
const RESIDENT = 1;

/** The player, facing east, has just shoved somebody where a cop at x = 40 sees him, standing still unless `speed` says. */
function hasShoved(options: HarnessOptions & { speed?: number } = {}) {
  const run = harness([40, 0, 0], options);
  run.scene.setFoot(true, PLAYER_X, 0, 1, 0, options.speed ?? 0);
  playerShoves(run);
  return run;
}

const strip = (): { cops: number; hold: number; left: number; why?: number } => ({ cops: 0, hold: 0, left: 0 });

describe("the player on foot is a subject of the law", () => {
  // Mike, 2026-12-30: cops ran at him for it, where a resident only gets a word.
  it("when he walks across a street against the signal before a cop's eyes, then no cop comes for him", () => {
    const run = harness([40, 0, 0]);
    run.signals.against = true;
    for (let x = 58; x < 72; x += 1) {
      run.scene.setFoot(true, x, 0, 1, 0, 2);
      runFor(run, 0.5);
      expect(run.scene.footChaseOf(strip()), `a chase as he is at ${x}`).toBe(false);
    }
  });

  it("shoving somebody where a cop sees him, a chase of him opens and the cops run at him", () => {
    const run = hasShoved();
    runFor(run, 1);
    const out = strip();
    expect(run.scene.footChaseOf(out), "a chase is open").toBe(true);
    expect(out.cops, "a cop after him").toBeGreaterThanOrEqual(1);
    const before = Math.abs(run.scene.foot.walkers.x[0]! - PLAYER_X);
    runFor(run, 2);
    expect(before - Math.abs(run.scene.foot.walkers.x[0]! - PLAYER_X), "metres the cop closed on him in two seconds").toBeGreaterThan(5);
  });

  it("one cop goes after him alone, and the nearest free one joins when he has run for a quarter of a minute", () => {
    const run = hasShoved({ speed: 3 });
    runFor(run, 2);
    const out = strip();
    expect(run.scene.footChaseOf(out), "a chase is open").toBe(true);
    expect(out.cops, "cops after him at first").toBe(1);
    runFor(run, 15);
    expect(run.scene.footChaseOf(out), "it is open still").toBe(true);
    expect(out.cops, "cops after him now").toBe(2);
  });

  it("is left alone when a building hides him from the cop, and when he is not on foot", () => {
    const hidden = hasShoved({ wall: BUILDING });
    runFor(hidden, 3);
    expect(hidden.scene.footChaseOf(strip()), "no cop sees him").toBe(false);
    const driving = hasShoved();
    driving.scene.setFoot(false, PLAYER_X, 0, 1, 0, 0);
    runFor(driving, 3);
    expect(driving.scene.footChaseOf(strip()), "he is in a car").toBe(false);
  });

  it("a client judges nobody's walker: only the host and the solo player do", () => {
    const run = hasShoved({ authority: false });
    runFor(run, 3);
    expect(run.scene.footChaseOf(strip()), "no chase on a client").toBe(false);
  });

  it("a cop beside him while he stands fills the bust hold as a car's, and it empties once he has torn himself loose", () => {
    const run = hasShoved();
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
      const run = hasShoved({ seed });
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
    const run = hasShoved();
    runFor(run, 30);
    expect(run.footBusts, "the arrest of the walker").toHaveLength(1);
    expect(run.footBusts[0]!, "after the cops came and held him").toBeGreaterThan(BUST_SECONDS);
    expect(run.scene.footChaseOf(strip()), "the chase is over").toBe(false);
  });

  // mutation: sed -i 's/^      this.add(rung, dt);/      void dt;/' src/game/ai/openworld-crime/chase-ladder.ts
  it("keeps moving in the cops' sight, he is never held, and the chase of him grows to the whole force instead of running out", () => {
    const run = hasShoved({ speed: 3 });
    runFor(run, 90);
    expect(run.footBusts, "never busted").toHaveLength(0);
    expect(run.scene.footChaseOf(strip()), "they are after him still").toBe(true);
    expect(run.chaseSteps.map(({ step }) => step).join(","), "the host's word of every step").toBe("1,2,3,4");
  });

  it("getting into a car ends the chase of him on foot", () => {
    const run = hasShoved();
    runFor(run, 2);
    expect(run.scene.footChaseOf(strip())).toBe(true);
    run.scene.setFoot(false, PLAYER_X, 0, 1, 0, 0);
    runFor(run, 0.5);
    expect(run.scene.footChaseOf(strip())).toBe(false);
  });

  it("when he lies on the ground or is thrown and touches somebody, then a cop who sees it leaves him alone; on his feet the same touch brings the cop", () => {
    const run = harness([40, 0, 0]);
    const touches = (lies: boolean): boolean => {
      run.scene.setFoot(true, 50, 0, 1, 0, 2, 0, 0, { lies, strains: false, leaps: false, armed: false });
      runFor(run, LAW_SETTLES_SECONDS);
      run.scene.playerShoved(run.now);
      return run.scene.footChaseOf(strip());
    };
    expect(touches(true), "lying").toBe(false);
    expect(touches(false), "on his feet").toBe(true);
  });

  it("when the cops come for him, then the strip and the host's word say what for, the gravest thing he did, and it is known still once he is arrested", () => {
    const run = hasShoved();
    const why = (): number | undefined => {
      const out = strip();
      run.scene.footChaseOf(out);
      return out.why;
    };
    expect(why(), "he shoved somebody").toBe(WHY.shoved);
    run.scene.playerFought(run.now, 0, WHY.fired);
    expect(why(), "then he fired a gun").toBe(WHY.fired);
    run.scene.playerFought(run.now, 0, WHY.downed);
    expect(why(), "then he knocked somebody down: the shot is the graver").toBe(WHY.fired);
    runFor(run, 30);
    expect(run.footBusts, "control: arrested").toHaveLength(1);
    expect(run.scene.foot.ladder.why[RUNG.player], "arrested for").toBe(WHY.fired);
    expect(run.chaseSteps.at(-2)?.why, "the host's last word while they were after him").toBe(WHY.fired);
  });

  it("when a cop who comes for him for a shove sees him hit somebody, or he takes a car, then he is wanted for that; once he is arrested nothing is added", () => {
    const why = (run: ReturnType<typeof hasShoved>): number => run.scene.foot.ladder.why[RUNG.player]!;
    const hits = hasShoved();
    expect(why(hits), "control: for the shove").toBe(WHY.shoved);
    hits.scene.playerStruck(hits.now);
    expect(why(hits), "he hit somebody").toBe(WHY.struck);
    const steals = hasShoved();
    steals.scene.carTaken(0, steals.now, 0);
    expect(why(steals), "he took a car").toBe(WHY.stole);
    const held = hasShoved();
    for (let waited = 0; waited < 30 && held.footBusts.length === 0; waited += 0.5) runFor(held, 0.5);
    expect(held.scene.foot.players[0]!.isArrested, "control: arrested").toBe(true);
    held.scene.playerStruck(held.now);
    expect(why(held), "arrested for the shove").toBe(WHY.shoved);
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

  /** Somebody who turned on player `actor` (1: a guest of the room), `struckAgo` s after he last struck her (Infinity: he only walked into her), and the police told of it: whether they come for her, and for him. */
  function turnedOnHim(struckAgo: number, actor: number): { her: boolean; him: boolean } {
    const run = harness([0, 0, 0]);
    run.offences.x[RESIDENT] = 60;
    run.scene.setFoot(true, 58, 0, 1, 0, 0, actor);
    if (struckAgo < Infinity) {
      run.scene.playerStruck(run.now, actor);
      runFor(run, struckAgo);
    }
    expect(run.scene.footChaseOf(strip(), actor), "control: no cop saw a blow").toBe(false);
    run.offences.startFight(RESIDENT, FIGHT_PLAYER);
    runFor(run, 1);
    return { her: run.scene.stats.cases >= 1, him: run.scene.footChaseOf(strip(), actor) };
  }

  it("when somebody he struck half a minute ago turns on him and the police are told, then they come for him as for her", () => {
    for (const actor of [0, 1]) expect(turnedOnHim(30, actor), `player ${actor}`).toEqual({ her: true, him: true });
  });

  it("when somebody he only walked into turns on him, or one he struck over a minute ago, then the police come for her alone", () => {
    for (const actor of [0, 1]) {
      expect(turnedOnHim(Infinity, actor), `player ${actor}, a bump`).toEqual({ her: true, him: false });
      expect(turnedOnHim(65, actor), `player ${actor}, a blow long past`).toEqual({ her: true, him: false });
    }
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

  /** A cop runs at two residents who fight at x = 0, another is on his beat beside the player at x = 100: the case the first is on. */
  function onAFight() {
    const run = harness([50, 96, 200]);
    run.offences.x[1] = run.offences.x[2] = 0;
    run.scene.setFoot(true, 100, 0, -1, 0, 0);
    run.offences.startFight(1, 2);
    runFor(run, 2);
    const { cops } = run.scene.foot;
    const theirs = cops.caseOf[0]!;
    expect(theirs, "control: a case").toBeGreaterThanOrEqual(0);
    return { run, cops, theirs };
  }

  // Mike, 2026-12-31: the cop he had hooked strained at the rope toward somebody else.
  it("when he hooks or hits a cop who runs after somebody else, then that cop comes for him, and the case he left has another", () => {
    const attacks: Record<string, (run: ReturnType<typeof harness>, cop: number) => boolean> = {
      hook: (run, cop) => run.scene.hookCop(cop, run.now),
      blow: (run, cop) => run.scene.punchCop(run.scene.copPoses.x[cop]! - 1, 0, run.scene.copPoses.z[cop]!, 1, 0, run.now),
    };
    for (const [name, attack] of Object.entries(attacks)) {
      const { run, cops, theirs } = onAFight();
      const cop = cops.caseOf.indexOf(theirs);
      const x = run.scene.copPoses.x[cop]!;
      expect(attack(run, cop), `${name}: it lands`).toBe(true);
      const his = run.scene.foot.players[0]!.openCase;
      expect(his, `${name}: they are after him`).toBeGreaterThanOrEqual(0);
      expect(cops.caseOf[cop], `${name}: the cop is on his case`).toBe(his);
      runFor(run, 1);
      const left = [...cops.caseOf].flatMap((of, other) => (of === theirs ? [other] : []));
      expect(left.length, `${name}: cops still on the fight`).toBeGreaterThan(0);
      expect(left, `${name}: without the one he attacked`).not.toContain(cop);
      expect(cops.aimX[cop], `${name}: he runs at the player, at 100, from ${x.toFixed(0)}`).toBeGreaterThan(90);
    }
  });

  it("when he hooks a third cop with two after him already, then the third comes too and the farthest of the two is on his beat again", () => {
    const run = harness([30, 60, 100, 48]);
    run.scene.setFoot(true, 50, 0, 1, 0, 0);
    runFor(run, LAW_SETTLES_SECONDS);
    const { cops } = run.scene.foot;
    for (const cop of [2, 0]) expect(run.scene.hookCop(cop, run.now), `cop ${cop}`).toBe(true);
    const his = run.scene.foot.players[0]!.openCase;
    expect([0, 1, 2].map((cop) => cops.caseOf[cop] === his), "after the first two").toEqual([true, false, true]);
    run.scene.hookCop(1, run.now);
    expect([0, 1, 2].map((cop) => cops.caseOf[cop] === his), "after the third").toEqual([true, true, false]);
    expect(cops.isFree(2), "the farthest one is free").toBe(true);
  });
});
