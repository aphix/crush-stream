import { describe, expect, it } from "vitest";
import { CHASE_STEP, ChaseLadder, DEED } from "./chase-ladder.ts";

const HIM = 3;
const OTHER = 4;
const DT = 0.1;

/** Runs his chase for `seconds`, in sight or not; the seconds after which each step was left for another. */
function run(ladder: ChaseLadder, seconds: number, seen: boolean): { step: number; at: number }[] {
  const changes: { step: number; at: number }[] = [];
  for (let k = 1; k <= Math.round(seconds / DT); k++) {
    const before = ladder.step[HIM]!;
    ladder.tick(HIM, seen, DT);
    if (ladder.step[HIM] !== before) changes.push({ step: ladder.step[HIM]!, at: k * DT });
  }
  return changes;
}

describe("given somebody the police have just begun to chase", () => {
  it("when he stays in sight, then backup comes after 15 s, two cars as a pack after 40, and the whole force after 75", () => {
    const ladder = new ChaseLadder();
    ladder.open(HIM, CHASE_STEP.alone);
    const changes = run(ladder, 90, true);
    expect(changes.map(({ step, at }) => `${step} after ${Math.round(at)} s`).join(", ")).toBe("2 after 15 s, 3 after 40 s, 4 after 75 s");
    expect(ladder.step[OTHER], "nobody else is chased").toBe(CHASE_STEP.none);
  });

  it("when he runs 30 s in sight, then he has as many seconds of chase behind him, and none that count before it and once they have lost him", () => {
    const ladder = new ChaseLadder();
    expect(ladder.secondsOf(HIM), "before").toBe(-1);
    ladder.open(HIM, CHASE_STEP.alone);
    expect(ladder.secondsOf(HIM), "as it begins").toBe(0);
    run(ladder, 30, true);
    expect(ladder.secondsOf(HIM), "after 30 s").toBeCloseTo(30, 5);
    run(ladder, 60, false);
    expect(ladder.secondsOf(HIM), "lost").toBe(-1);
  });

  // mutation: sed -i 's/^    this.heat\[rung\]! += seconds;/    this.heat[rung]! += 0.1;/' src/game/ai/openworld-crime/chase-ladder.ts
  it("when he puts two cops down on the way, then the pack is after him at once", () => {
    const ladder = new ChaseLadder();
    ladder.open(HIM, CHASE_STEP.alone);
    ladder.add(HIM, DEED.copDown);
    ladder.add(HIM, DEED.copDown);
    expect(ladder.step[HIM]).toBe(CHASE_STEP.pack);
  });

  it("when he hurts somebody with nobody after him, then no chase begins of it by itself", () => {
    const ladder = new ChaseLadder();
    ladder.add(HIM, DEED.copDown);
    expect(ladder.step[HIM]).toBe(CHASE_STEP.none);
  });
});

describe("given somebody the whole force hunts", () => {
  function hunted(): ChaseLadder {
    const ladder = new ChaseLadder();
    ladder.open(HIM, CHASE_STEP.hunt);
    return ladder;
  }

  // mutation: sed -i 's/^    this.step\[rung\] = step - 1;/    this.step[rung] = 0;/' src/game/ai/openworld-crime/chase-ladder.ts
  it("when nobody sees him, then the chase comes down a step every eight seconds, and is over ten seconds after the last", () => {
    const ladder = hunted();
    const changes = run(ladder, 60, false);
    expect(changes.map(({ step, at }) => `${step} after ${Math.round(at)} s`).join(", ")).toBe("3 after 8 s, 2 after 16 s, 1 after 24 s, 0 after 34 s");
    expect(ladder.tick(HIM, true, DT), "seen again once it is over: nobody looks for him").toBe(false);
  });

  // mutation: sed -i 's/^      this.unseen\[rung\] = 0;/      this.unseen[rung]! += 0;/' src/game/ai/openworld-crime/chase-ladder.ts
  it("when somebody sees him for a moment, then the seconds out of sight begin again", () => {
    const ladder = hunted();
    run(ladder, 7, false);
    expect(ladder.hideLeft(HIM), "seconds left to hide").toBeCloseTo(1, 5);
    run(ladder, DT, true);
    expect(ladder.hideLeft(HIM), "in sight").toBe(0);
    run(ladder, 7, false);
    expect(ladder.step[HIM]).toBe(CHASE_STEP.hunt);
  });
});

describe("given a call about somebody no cop has seen yet", () => {
  it("when nobody finds him, then the police look the ten seconds they were given longer before they give up", () => {
    const ladder = new ChaseLadder();
    ladder.open(HIM, CHASE_STEP.alone, 10);
    expect(run(ladder, 40, false).map(({ at }) => Math.round(at)).join(",")).toBe("20");
  });
});

describe("given a driver who gets out and runs", () => {
  it("when his chase goes on on foot, then it is on the step it was on, and the car's is over", () => {
    const ladder = new ChaseLadder();
    ladder.open(HIM, CHASE_STEP.pack);
    ladder.move(HIM, OTHER);
    expect(ladder.step[HIM], "the car's").toBe(CHASE_STEP.none);
    expect(ladder.step[OTHER], "his on foot").toBe(CHASE_STEP.pack);
  });
});
