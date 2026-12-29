import { describe, expect, it } from "vitest";
import { must } from "../../kernel/must.test-util.ts";
import { PREFAB } from "../../world/constants.ts";
import type { PropCollider } from "../../world/placements.ts";
import { SUBJECT_MODE } from "./case-table.ts";
import { BUST_REACH } from "./crime-constants.ts";
import { harness, runFor, STEP_SECONDS, type Harness } from "./crime-fixture.test-util.ts";
import { COP_MODE } from "./foot-cops.ts";
import { Hurdles } from "./hurdles.ts";
import { WILL } from "./suspect-will.ts";

const COP = 0;
const SUSPECT = 1;
const PLAYER_AT = 65;
/** A cop's running step (m). */
const STRIDE = 0.48;

/** Something low across the street from x = `from` to `to`. */
const across = (from: number, to: number, top = 0.45): PropCollider => ({ index: 0, prefab: PREFAB.hoopFence, body: "knock", x: (from + to) / 2, z: 0, yaw: 0, kind: "box", r: 0, hx: (to - from) / 2, hz: 3, mass: 8, base: 0, top, ends: 3 });
const hurdlesOf = (things: readonly PropCollider[]): Hurdles => new Hurdles(things, [{}]);

/** A runner from x = 0 to `aim`: the places (x) she had her feet on the ground at, the hops she took, and her seconds (Infinity: never there). A post at x = `post` bars the way from before it to beyond. */
function runTo(aim: number, things: readonly PropCollider[], post = Infinity): { onFeet: number[]; hops: number; seconds: number } {
  const { walkers } = harness([0], { hurdles: hurdlesOf(things), sight: (ax, _az, bx) => ax > post || bx < post }).scene.foot;
  const onFeet: number[] = [];
  let hops = 0;
  for (let step = 1; step <= 200; step++) {
    walkers.snapshot();
    walkers.flyOn(STEP_SECONDS);
    if (walkers.isOver(COP)) continue;
    onFeet.push(walkers.x[COP]!);
    walkers.moveToward(COP, aim, 0, STRIDE, STEP_SECONDS);
    if (walkers.isOver(COP)) hops++;
    if (Math.abs(walkers.x[COP]! - aim) < 1e-6) return { onFeet, hops, seconds: step * STEP_SECONDS };
  }
  return { onFeet, hops, seconds: Infinity };
}

describe("given somebody who runs at things that stand close together", () => {
  // mutation: sed -i 's/ \&\& hurdles.find(x - wayX \* room, z - wayZ \* room, wayX, wayZ, LOOK, true) \&\& hurdles.near > ROOM_TO_RISE) {/) {/' src/game/ai/openworld-crime/foot-walkers.ts
  it("when she is beside a bin with a bench close behind it, the two too deep to go over in one, then she does not run up and step back for good", () => {
    const { seconds } = runTo(16, [across(10, 10.5, 0.9), across(11, 12.6)]);
    expect(seconds, "seconds for 16 m").toBeLessThan(5);
  });

  // mutation: sed -i 's/ \&\& this.straightClear(x - wayX \* back, z - wayZ \* back, x + wayX \* (far + LANDS_LEAST), z + wayZ \* (far + LANDS_LEAST));/;/' src/game/ai/openworld-crime/foot-walkers.ts
  it("when she has just run past a post and a bollard is right before her, then she goes over it from there and does not step back behind the post for good", () => {
    const { hops, seconds } = runTo(16, [across(10, 10.3, 0.9)], 9.4);
    expect(seconds, "seconds for 16 m").toBeLessThan(5);
    expect(hops).toBe(1);
  });

  // mutation: sed -i 's/^    if (gap < hurdles.far) return gap;$//' src/game/ai/openworld-crime/foot-walkers.ts
  it("when the place she makes for is on a bench, then she gets there and does not hop over it to and fro", () => {
    const { hops, seconds } = runTo(10.3, [across(10, 10.5)]);
    expect(seconds, "seconds for 10 m").toBeLessThan(4);
    expect(hops).toBe(0);
  });

  // mutation: sed -i '/^    if (hurdles.find(x + wayX \* far, /d' src/game/ai/openworld-crime/foot-walkers.ts
  it("when a bench stands a metre behind a fence, then she comes down between them and goes over the bench too", () => {
    const things = [across(10, 10.06), across(11, 11.5)];
    const { onFeet, hops, seconds } = runTo(16, things);
    expect(seconds, "seconds for 16 m").toBeLessThan(6);
    expect(hops, "hops").toBe(2);
    for (const x of onFeet) for (const { x: middle, hx } of things) expect(Math.abs(x - middle), `on her feet at x ${x.toFixed(2)}: metres from the middle of what stands at ${middle}`).toBeGreaterThan(hx);
    expect(onFeet.filter((x) => x > 10.06 && x < 11).length, "steps between the two").toBeGreaterThan(0);
  });
});

describe("given a player who stands with a gun in his hand, a bench where a cop stops before it", () => {
  // mutation: sed -i 's/^    if (gap < hurdles.far) return gap;$//' src/game/ai/openworld-crime/foot-walkers.ts
  it("when a cop comes for him, then he is arrested as soon as with no bench", () => {
    const seconds = (things: readonly PropCollider[]): number => {
      const run = harness([50, 0, 0], { hurdles: hurdlesOf(things) });
      run.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0, 0, 0, { lies: false, strains: false, leaps: false, armed: true });
      runFor(run, STEP_SECONDS);
      run.scene.playerFought(run.now);
      while (run.arrested.length === 0 && run.now < 60) runFor(run, STEP_SECONDS);
      return run.now;
    };
    const free = seconds([]);
    expect(free, "control: he is arrested").toBeLessThan(30);
    expect(Math.abs(seconds([across(PLAYER_AT - 2.95, PLAYER_AT - 2.45)]) - free), "seconds apart").toBeLessThan(1);
  });
});

/** Steps `run` till the cop is down from his hop: the steps at which he was in the air within reach of whoever is at x = `at`. */
function inReachInTheAir(run: Harness, at: number, each: () => void): number {
  const { walkers } = run.scene.foot;
  let steps = 0;
  let hopped = false;
  while (run.now < 20 && !(hopped && !walkers.isOver(COP))) {
    runFor(run, STEP_SECONDS);
    if (!walkers.isOver(COP)) continue;
    hopped = true;
    if (Math.abs(walkers.x[COP]! - at) > BUST_REACH) continue;
    steps++;
    each();
  }
  return steps;
}

describe("given an officer in mid-hop", () => {
  // mutation: sed -i 's/ \&\& !this.walkers.isOver(cop);/;/' src/game/ai/openworld-crime/foot-cops.ts
  it("when he comes within reach of a player who stands, then he has no hold of him till he is down", () => {
    const run = harness([50, 0, 0], { hurdles: hurdlesOf([across(PLAYER_AT - 2.1, PLAYER_AT - 2)]) });
    run.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0);
    runFor(run, STEP_SECONDS);
    run.scene.playerFought(run.now);
    const steps = inReachInTheAir(run, PLAYER_AT, () => expect(run.grips, "grips told").toHaveLength(0));
    expect(steps, "control: steps in the air within reach").toBeGreaterThan(0);
    runFor(run, 1);
    expect(run.grips, "grips told once he is down").toHaveLength(1);
  });

  // mutation: sed -i 's/ || !this.onStreet(cop) || this.walkers.isOver(cop)) continue;/ || !this.onStreet(cop)) continue;/' src/game/ai/openworld-crime/foot-cops.ts
  it("when he comes within reach of a suspect who gives up, then he lays no hands on her till he is down", () => {
    const run = harness([50, 0, 0], { hurdles: hurdlesOf([across(PLAYER_AT - 2.1, PLAYER_AT - 2)]) });
    run.offences.x[SUSPECT] = PLAYER_AT;
    run.offences.wills[SUSPECT] = WILL.givesUp;
    run.offences.commitCrime(SUSPECT);
    const { table, cops } = run.scene.foot;
    const steps = inReachInTheAir(run, PLAYER_AT, () => {
      expect(cops.mode[COP], "the officer").toBe(COP_MODE.respond);
      expect(table.mode[0], "the suspect").not.toBe(SUBJECT_MODE.gripped);
    });
    expect(steps, "steps in the air within reach (hands on her end his hop)").toBeGreaterThan(0);
  });

  // mutation: sed -i '/^    if (this.isOver(walker)) return false;$/d' src/game/ai/openworld-crime/foot-walkers.ts
  it("when he would give way to somebody, then he cannot till he is down", () => {
    const { walkers } = harness([0], { hurdles: hurdlesOf([across(3, 3.1)]) }).scene.foot;
    const free: boolean[] = [];
    let downAgain = false;
    for (let step = 0; step < 30 && !downAgain; step++) {
      walkers.snapshot();
      walkers.flyOn(STEP_SECONDS);
      if (!walkers.isOver(COP)) walkers.moveToward(COP, 10, 0, STRIDE, STEP_SECONDS);
      const isOver = walkers.isOver(COP);
      expect(walkers.canStep(COP, walkers.x[COP]!, 0.5), `step ${step}`).toBe(!isOver);
      downAgain = !isOver && free.includes(false);
      free.push(!isOver);
    }
    expect(downAgain, "control: he hopped and came down").toBe(true);
  });
});

describe("given a player who runs with an officer close behind him", () => {
  const PACE = 4.4;

  /** The player runs east from x = 20; where he and the officer are as the officer dives. */
  function diveOver(things: readonly PropCollider[]): { player: number; officer: number } | null {
    const run = harness([17, 0, 0], { hurdles: hurdlesOf(things) });
    let x = 20;
    run.scene.setFoot(true, x, 0, 1, 0, PACE);
    runFor(run, STEP_SECONDS);
    run.scene.playerFought(run.now);
    for (let step = 0; step < 80; step++) {
      x += PACE * STEP_SECONDS;
      run.scene.setFoot(true, x, 0, 1, 0, PACE);
      const officer = run.scene.foot.walkers.x[COP]!;
      runFor(run, STEP_SECONDS);
      if (run.scene.foot.cops.mode[COP] === COP_MODE.tackle) return { player: x, officer };
    }
    return null;
  }

  // mutation: sed -i 's/ \&\& !walkers.hasHurdleTo(cop, body.x, body.z);/;/' src/game/ai/openworld-crime/cop-tackle.ts
  it("when a rail comes between them as he would dive, then he does not dive into it", () => {
    const free = diveOver([]);
    must(free, "a dive with nothing between them");
    const rail = across(free.player - 0.3, free.player - 0.2);
    const dive = diveOver([rail]);
    expect(dive !== null && dive.officer < rail.x && dive.player > rail.x, `dives from ${dive?.officer} at ${dive?.player}, the rail at ${rail.x}`).toBe(false);
  });
});
