import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { COP_MODE } from "./foot-cops.ts";
import { FACE_GAP, FOOT_COP_COUNT, FOOT_HOLD_REACH } from "./crime-constants.ts";
import { harness, runFor, STEP_SECONDS, type Harness } from "./crime-fixture.test-util.ts";
import type { FootDoes } from "./offence-source.ts";
import { SUBJECT_MODE } from "./case-table.ts";
import { WILL } from "./suspect-will.ts";

const SEEDS = [1, 2, 3, 4, 5, 6];
const PLAYER_AT = 65;
/** Less than arm's length by what one grid step of somebody who turns on his heel brings him nearer. */
const TURNED = 0.2;
/** The hold is over before the first cop has him: rows about where cops stand look at the seconds before that. */
const BEFORE_CUFFS_SECONDS = 9;
/** With a gun in his hand nobody lays hands on him. */
const armed = { lies: false, strains: false, leaps: false, armed: true };

/** The player on foot in the middle of the street with two cops who come for him, from one side both. */
function comeFor(seed: number, does?: FootDoes): Harness {
  const run = harness([50, 45, 0], { seed });
  run.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0, 0, 0, does);
  runFor(run, STEP_SECONDS);
  run.scene.playerFought(run.now);
  return run;
}

/** The nearest any cop who is after him is to (x, z). */
function nearestCop(run: Harness, x: number, z: number): number {
  const { cops, table } = run.scene.foot;
  cops.nearestOfCase(table, 0, x, z);
  return cops.nearestGap;
}

describe("given two cops who come for a player on foot from the same side", () => {
  // mutation: sed -i 's/^const SIDE_FREE_COS = -0.17;/const SIDE_FREE_COS = 1;/' src/game/ai/openworld-crime/cop-spacing.ts
  it("when he stands still with a gun in his hand, then each stops short of it on a side of his own, a hundred degrees and more apart", () => {
    for (const seed of SEEDS) {
      const run = comeFor(seed, armed);
      runFor(run, BEFORE_CUFFS_SECONDS);
      const { cops, walkers, table } = run.scene.foot;
      const bearings = [0, 1].map((index) => {
        const cop = table.copAt(0, index);
        expect(cops.gapTo(cop, PLAYER_AT, 0), `seed ${seed}: cop ${index} is in reach`).toBeLessThan(FOOT_HOLD_REACH);
        return { x: walkers.x[cop]! - PLAYER_AT, z: walkers.z[cop]! };
      });
      const [first, second] = bearings as [{ x: number; z: number }, { x: number; z: number }];
      const cos = (first.x * second.x + first.z * second.z) / (hypot2(first.x, first.z) * hypot2(second.x, second.z));
      expect(cos, `seed ${seed}: the cosine between their sides`).toBeLessThan(-0.1);
    }
  });

  // mutation: sed -i 's/^    this.spacing.keepApart();/    void this.spacing;/' src/game/ai/openworld-crime/foot-law.ts
  it("when he walks and runs up and down among them, then none is ever nearer to his middle than arm's length", () => {
    for (const seed of SEEDS) {
      const run = comeFor(seed);
      let x = PLAYER_AT;
      let least = Infinity;
      let beside = 0;
      for (let step = 0; step < 300; step++) {
        const way = Math.floor(step / 25) % 2 === 0 ? 1 : -1;
        const speed = step % 50 < 20 ? 1.5 : 3.4;
        x += way * speed * STEP_SECONDS;
        // In the air as he goes, nobody's dive brings him down.
        run.scene.setFoot(true, x, 0, way, 0, speed, 0, 0, { ...armed, armed: false, leaps: true });
        runFor(run, STEP_SECONDS);
        if (run.scene.foot.cops.mode.includes(COP_MODE.tackle)) continue;
        const gap = nearestCop(run, x, 0);
        least = Math.min(least, gap);
        if (gap < 2) beside++;
      }
      expect(least, `seed ${seed}: the nearest a cop came`).toBeGreaterThan(FACE_GAP - TURNED);
      expect(beside, `seed ${seed}: control: steps one was beside him`).toBeGreaterThan(50);
    }
  });
});

describe("given two residents in a fight, one of whom gives up and one who fights the cop", () => {
  // mutation: sed -i 's/^      const leads = cops.mode\[cop\] === COP_MODE.escort;/      const leads = false;/' src/game/ai/openworld-crime/cop-spacing.ts
  it("when the first is led off past the other, then no cop walks through anybody who is not in his own hands", () => {
    const FIRST = 1;
    const SECOND = 2;
    let led = 0;
    for (const seed of SEEDS) {
      const run = harness([20 + seed, 80, 0], { seed });
      run.offences.x[FIRST] = 50;
      run.offences.x[SECOND] = 51;
      run.offences.wills[FIRST] = WILL.givesUp;
      run.offences.wills[SECOND] = WILL.fights;
      run.offences.startFight(FIRST, SECOND);
      const { cops, table, walkers } = run.scene.foot;
      let least = Infinity;
      for (let step = 0; step < 400; step++) {
        runFor(run, STEP_SECONDS);
        for (let slot = 0; slot < table.mode.length; slot++) {
          if (table.mode[slot] === SUBJECT_MODE.escorted) led++;
          if (table.mode[slot] !== SUBJECT_MODE.fighting) continue;
          const walker = run.scene.foot.walkerOf(slot);
          for (let cop = 0; cop < FOOT_COP_COUNT; cop++) if (cops.onStreet(cop)) least = Math.min(least, cops.gapTo(cop, walkers.x[walker]!, walkers.z[walker]!));
        }
      }
      expect(least, `seed ${seed}: the nearest a cop came to the one who fights`).toBeGreaterThan(FACE_GAP - TURNED);
    }
    expect(led, "control: steps somebody was led off").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/leads ? cops.mode\[other\] !== COP_MODE.grip : /leads || /' src/game/ai/openworld-crime/cop-spacing.ts
  it("when the first gives up and is led off past the other, who fought, in her cop's grip, then the one cop does not walk through the other", () => {
    let passed = 0;
    for (const seed of SEEDS) {
      const run = harness([20 + seed, 80, 100 - seed], { seed });
      run.offences.x[1] = 50 + seed;
      run.offences.x[2] = 53 + seed;
      run.offences.wills[1] = WILL.givesUp;
      run.offences.wills[2] = WILL.fights;
      run.offences.startFight(1, 2);
      const { cops, walkers } = run.scene.foot;
      for (let step = 0; step < 600; step++) {
        runFor(run, STEP_SECONDS);
        const leader = cops.mode.indexOf(COP_MODE.escort);
        const grips = cops.mode.indexOf(COP_MODE.grip);
        if (leader < 0 || grips < 0) continue;
        const gap = cops.gapTo(leader, walkers.x[grips]!, walkers.z[grips]!);
        if (gap < 2) passed++;
        expect(gap, `seed ${seed}, step ${step}: between the two cops (m)`).toBeGreaterThan(0.6);
      }
    }
    expect(passed, "control: steps the two were near each other").toBeGreaterThan(5);
  });
});
