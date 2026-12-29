import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { harness, runFor, STEP_SECONDS, type Harness } from "./crime-fixture.test-util.ts";
import { COP_MODE } from "./foot-cops.ts";
import type { FootDoes } from "./offence-source.ts";
import { HOLD } from "./player-hold.ts";

const SEEDS = [1, 2, 3, 4, 5];
const START_X = 20;
const RUN = 3.5;
const SPRINT = 7;

const doing = (some: Partial<FootDoes> = {}): FootDoes => ({ lies: false, strains: false, leaps: false, armed: false, ...some });
const holdOf = (run: Harness) => run.scene.foot.players[0]!.hold;
const diving = (run: Harness): boolean => run.scene.foot.cops.mode.includes(COP_MODE.tackle);

/** The player runs east along the street, a cop close behind him, and turns, leaps or runs on as `how` says while somebody dives at him. */
class Runner {
  readonly run: Harness;
  x = START_X;
  z = 0;
  /** Seconds he has run, dives begun, and how long (s) before each the last one was. */
  ran = 0;
  dives = 0;
  readonly apart: number[] = [];
  private wasDiving = false;
  private lastDive = -Infinity;
  private readonly speed: number;
  private readonly how: "on" | "aside" | "leaps";

  constructor(seed: number, speed: number, how: "on" | "aside" | "leaps" = "on", copX: readonly number[] = [START_X - 3, 0, 0]) {
    this.run = harness(copX, { seed });
    this.speed = speed;
    this.how = how;
    this.run.scene.setFoot(true, this.x, 0, 1, 0, speed);
    runFor(this.run, STEP_SECONDS);
    this.run.scene.playerFought(this.run.now);
  }

  /** Runs on until he is held or `seconds` are over. */
  until(seconds: number): void {
    for (let left = seconds; left > 0 && holdOf(this.run).kind === HOLD.none; left -= STEP_SECONDS) this.step();
  }

  private step(): void {
    const isDived = diving(this.run);
    if (isDived && !this.wasDiving) {
      this.dives++;
      this.apart.push(this.ran - this.lastDive);
      this.lastDive = this.ran;
    }
    this.wasDiving = isDived;
    const turns = isDived && this.how === "aside";
    if (turns) this.z += this.speed * STEP_SECONDS;
    else this.x += this.speed * STEP_SECONDS;
    this.run.scene.setFoot(true, this.x, this.z, turns ? 0 : 1, turns ? 1 : 0, this.speed, 0, 0, doing({ leaps: isDived && this.how === "leaps" }));
    runFor(this.run, STEP_SECONDS);
    this.ran += STEP_SECONDS;
  }
}

describe("given a player on foot who runs with a cop close behind him", () => {
  // mutation: sed -i 's/^const DIVE_REACH = 0.8;/const DIVE_REACH = 0;/' src/game/ai/openworld-crime/cop-tackle.ts
  it("when he runs straight on, then the cop dives, brings him down the way he ran, kneels on him and has him in cuffs there, in half the time a man on his feet is held", () => {
    for (const seed of SEEDS) {
      const runner = new Runner(seed, RUN);
      const { run } = runner;
      runner.until(8);
      expect(run.felled, `seed ${seed}: brought down`).toHaveLength(1);
      expect(run.felled[0]!.vx, `seed ${seed}: the way he ran`).toBeGreaterThan(2);
      expect(holdOf(run).kind, `seed ${seed}: held on the ground`).toBe(HOLD.ground);
      const cop = holdOf(run).hands[0]!;
      expect(run.scene.copPoses.activity[cop], `seed ${seed}: drawn at the dive`).toBe(ACTIVITY.tackle);
      const down = run.now;
      run.scene.setFoot(true, runner.x + 1, runner.z, 1, 0, 0, 0, 0, doing({ lies: true }));
      runFor(run, 2);
      expect(run.scene.copPoses.activity[cop], `seed ${seed}: then on his knee over him`).toBe(ACTIVITY.kneel);
      while (run.footBusts.length === 0 && run.now < down + 20) runFor(run, STEP_SECONDS);
      expect(run.now - down, `seed ${seed}: seconds on the ground to the cuffs`).toBeCloseTo(6, 0);
    }
  });

  // mutation: sed -i 's/^    return !body.leaps \&\& /    return /' src/game/ai/openworld-crime/cop-tackle.ts
  it("when he leaps as the cop dives, then the cop goes under him and he runs on, the cop on the street behind him", () => {
    for (const seed of SEEDS) {
      const runner = new Runner(seed, RUN, "leaps");
      runner.until(8);
      expect(runner.dives, `seed ${seed}: control: one dived`).toBeGreaterThan(0);
      expect(runner.run.felled, `seed ${seed}: brought down`).toHaveLength(0);
      expect(runner.run.grips, `seed ${seed}: held`).toHaveLength(0);
    }
  });

  // mutation: sed -i 's/^const DIVE_REACH = 0.8;/const DIVE_REACH = 2.5;/' src/game/ai/openworld-crime/cop-tackle.ts
  it("when he turns aside as the cop dives, then the cop misses and falls behind", () => {
    for (const seed of SEEDS) {
      const runner = new Runner(seed, RUN, "aside");
      runner.until(5);
      expect(runner.dives, `seed ${seed}: control: one dived`).toBeGreaterThan(0);
      expect(runner.run.felled, `seed ${seed}: brought down`).toHaveLength(0);
    }
  });

  // mutation: sed -i 's/^const AGAIN_SECONDS = 7;/const AGAIN_SECONDS = 0;/' src/game/ai/openworld-crime/cop-tackle.ts
  it("when he keeps getting out of it, then the same cop is seven seconds between two dives", () => {
    for (const seed of SEEDS) {
      const runner = new Runner(seed, RUN, "leaps");
      runner.until(12);
      expect(runner.dives, `seed ${seed}: control: he tries again`).toBeGreaterThan(1);
      expect(runner.apart[1], `seed ${seed}: seconds between the first two`).toBeGreaterThan(6.8);
    }
  });

  // mutation: sed -i 's/^const CLOSE_SECONDS = 0.6;/const CLOSE_SECONDS = 0;/; s/^const DIVE_SPEED = 7.5;/const DIVE_SPEED = 12;/' src/game/ai/openworld-crime/cop-tackle.ts
  it("when he sprints, then nobody gets him, not even one he runs past", () => {
    for (const seed of SEEDS) {
      const runner = new Runner(seed, SPRINT, "on", [START_X + 6, 0, 0]);
      runner.until(8);
      expect(runner.run.felled, `seed ${seed}: brought down`).toHaveLength(0);
    }
  });

  // mutation: sed -i 's/^const PINNED = 3;/const PINNED = 0.5;/' src/game/ai/openworld-crime/player-hold.ts
  it("when he struggles under the cop, then he is loose after two seconds and more, and has time to get to his feet before anybody has him again", () => {
    for (const seed of SEEDS) {
      const runner = new Runner(seed, RUN);
      const { run } = runner;
      runner.until(8);
      run.scene.setFoot(true, runner.x, runner.z, 1, 0, 0, 0, 0, doing({ lies: true, strains: true }));
      const down = run.now;
      while (holdOf(run).kind !== HOLD.none && run.now < down + 10) runFor(run, STEP_SECONDS);
      expect(run.now - down, `seed ${seed}: seconds of struggling`).toBeGreaterThan(2);
      expect(run.now - down, `seed ${seed}: before the cuffs`).toBeLessThan(6);
      runFor(run, 2);
      expect(holdOf(run).kind, `seed ${seed}: two seconds on`).toBe(HOLD.none);
    }
  });
});

describe("given a player a cop has cuffed on the ground", () => {
  // mutation: sed -i 's/ || (leads \&\& !body.lies) || / || leads || /' src/game/ai/openworld-crime/cop-spacing.ts
  it("when he lies across the cop's way as he is taken off, then the cop goes round his trunk, not through it", () => {
    let near = 0;
    for (const seed of SEEDS) {
      const runner = new Runner(seed, RUN);
      const { run } = runner;
      runner.until(8);
      const { cops } = run.scene.foot;
      const cop = holdOf(run).hands[0]!;
      const lies = (x: number, z: number): void => run.scene.setFoot(true, x, z, 0, 1, 0, 0, 0, doing({ lies: true }));
      lies(runner.x, runner.z);
      while (run.footBusts.length === 0) runFor(run, STEP_SECONDS);
      runFor(run, STEP_SECONDS);
      const [x, z] = [run.scene.copPoses.x[cop]!, run.scene.copPoses.z[cop]!];
      const { aimX, aimZ } = cops;
      const gap = cops.gapTo(cop, aimX[cop]!, aimZ[cop]!);
      lies(x + (aimX[cop]! - x) / gap, z + (aimZ[cop]! - z) / gap);
      for (let step = 0; step < 30; step++) {
        runFor(run, STEP_SECONDS);
        const from = cops.gapTo(cop, x + (aimX[cop]! - x) / gap, z + (aimZ[cop]! - z) / gap);
        if (from < 1) near++;
        expect(from, `seed ${seed}, step ${step}: from his middle (m)`).toBeGreaterThan(0.6);
      }
    }
    expect(near, "control: steps he was beside him").toBeGreaterThan(5);
  });

  // mutation: sed -i 's/^    if (!this.arrested || !this.body.lies/    if (this.arrested || !this.body.lies/' src/game/ai/openworld-crime/player-law.ts
  it("when he still lies as he is taken off, then the cop drags him; on his feet he is led by the arm", () => {
    const runner = new Runner(2, RUN);
    const { run } = runner;
    runner.until(8);
    const lie = (lies: boolean): void => run.scene.setFoot(true, runner.x, runner.z, 1, 0, 0, 0, 0, doing({ lies }));
    lie(true);
    while (run.footBusts.length === 0) runFor(run, STEP_SECONDS);
    runFor(run, 1);
    const cop = run.arrested[0]!.cop;
    expect(run.scene.copPoses.activity[cop], "he lies").toBe(ACTIVITY.drag);
    lie(false);
    runFor(run, 0.5);
    expect(run.scene.copPoses.activity[cop], "he walks").toBe(ACTIVITY.escorting);
  });
});
