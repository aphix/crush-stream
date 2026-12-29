import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { harness, runFor, STEP_SECONDS, type Harness } from "./crime-fixture.test-util.ts";
import type { FootDoes } from "./offence-source.ts";
import { HOLD } from "./player-hold.ts";

const SEEDS = [1, 2, 3, 4, 5];
const PLAYER_AT = 65;
const BUST_SECONDS = 12;

const doing = (some: Partial<FootDoes> = {}): FootDoes => ({ lies: false, strains: false, leaps: false, armed: false, ...some });

/** The player stands on the line city's street with cops who come for him from `copX`. */
function comeFor(seed: number, copX: readonly number[] = [55, 0, 0], does = doing()): Harness {
  const run = harness(copX, { seed });
  run.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0, 0, 0, does);
  runFor(run, STEP_SECONDS);
  run.scene.playerFought(run.now);
  return run;
}

const holdOf = (run: Harness) => run.scene.foot.players[0]!.hold;

/** Steps until `ready` or `seconds` are over; the seconds it took. */
function until(run: Harness, seconds: number, ready: () => boolean): number {
  let took = 0;
  while (took < seconds && !ready()) {
    runFor(run, STEP_SECONDS);
    took += STEP_SECONDS;
  }
  return took;
}

/** He stands with a cop's hands on him. */
function gripped(seed: number, copX?: readonly number[]): Harness {
  const run = comeFor(seed, copX);
  until(run, 8, () => holdOf(run).hands[0]! >= 0 && holdOf(run).gripAt[0] !== Infinity);
  return run;
}

describe("given a player on foot whom a cop has come up to", () => {
  // mutation: sed -i 's/ \&\& slow \&\& !body.armed \&\& gap <= BUST_REACH/ \&\& slow \&\& !body.armed \&\& gap <= 0/' src/game/ai/openworld-crime/player-hold.ts
  it("when he stands still, then the cop has him from behind within a second of reaching him, and in cuffs when the bar is full, twelve seconds after it began", () => {
    for (const seed of SEEDS) {
      const run = comeFor(seed);
      const { cops, walkers } = run.scene.foot;
      until(run, 8, () => holdOf(run).heldFor > 0);
      const began = run.now;
      const step = until(run, 3, () => holdOf(run).hands[0]! >= 0 && holdOf(run).gripAt[0] !== Infinity);
      expect(step, `seed ${seed}: from his reach to the grip`).toBeLessThan(1);
      runFor(run, 1);
      const cop = holdOf(run).hands[0]!;
      expect(cops.gapTo(cop, PLAYER_AT, 0), `seed ${seed}: in the grip he is close`).toBeLessThan(0.6);
      expect(walkers.x[cop]!, `seed ${seed}: behind the player, who faces east`).toBeLessThan(PLAYER_AT - 0.4);
      expect(run.scene.copPoses.activity[cop], `seed ${seed}: the cop is drawn at it`).toBe(ACTIVITY.arresting);
      expect(run.footHeld.join(","), `seed ${seed}: the player's own machine is told`).toBe("true");
      until(run, 20, () => run.footBusts.length > 0);
      expect(run.now - began, `seed ${seed}: the whole hold`).toBeCloseTo(BUST_SECONDS, 0);
    }
  });

  // mutation: sed -i 's/^const GUN_OFF = 2.7;/const GUN_OFF = 1;/' src/game/ai/openworld-crime/player-law.ts
  it("when he has a gun in his hand, then no cop walks up to it to lay hands on him", () => {
    for (const seed of SEEDS) {
      const run = comeFor(seed, [55, 50, 0], doing({ armed: true }));
      let nearest = Infinity;
      for (let step = 0; step < 100; step++) {
        runFor(run, STEP_SECONDS);
        nearest = Math.min(nearest, run.scene.foot.cops.gapTo(0, PLAYER_AT, 0));
      }
      expect(run.grips, `seed ${seed}: grips told`).toHaveLength(0);
      expect(nearest, `seed ${seed}: the nearest he came`).toBeGreaterThan(2);
      expect(nearest, `seed ${seed}: control: he came`).toBeLessThan(3);
    }
  });
});

describe("given a player a cop has hold of", () => {
  // mutation: sed -i 's/^const TEAR_SECONDS = 0.8;/const TEAR_SECONDS = 99;/' src/game/ai/openworld-crime/player-hold.ts
  it("when he pulls, then he is loose after a second, the bar empty and the cop thrown back; the cop comes again", () => {
    for (const seed of SEEDS) {
      const run = gripped(seed);
      const cop = holdOf(run).hands[0]!;
      run.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0.5, 0, 0, doing({ strains: true }));
      const took = until(run, 5, () => holdOf(run).kind === HOLD.none);
      expect(took, `seed ${seed}: seconds of pulling`).toBeLessThan(1.1);
      expect(took, `seed ${seed}: more than a tug`).toBeGreaterThan(0.5);
      expect(holdOf(run).heldFor, `seed ${seed}: the bar`).toBe(0);
      expect(run.scene.foot.cops.gapTo(cop, PLAYER_AT, 0), `seed ${seed}: thrown back`).toBeGreaterThan(1.5);
      expect(run.footHeld.join(","), `seed ${seed}: his own machine hears it`).toBe("true,false");
      expect(run.scene.foot.players[0]!.openCase, `seed ${seed}: the chase goes on`).toBeGreaterThanOrEqual(0);
      run.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0);
      expect(until(run, 5, () => holdOf(run).kind !== HOLD.none), `seed ${seed}: he comes again`).toBeLessThan(4);
    }
  });

  // mutation: sed -i 's/^const TWO_HOLD = 2.2;/const TWO_HOLD = 1;/' src/game/ai/openworld-crime/player-hold.ts
  it("when a second cop has him by the arm, then it takes him twice as long and more, and the two stand on two sides", () => {
    for (const seed of SEEDS) {
      const run = comeFor(seed, [55, 50, 0]);
      until(run, 20, () => holdOf(run).gripAt[1] !== Infinity);
      runFor(run, 0.5);
      const [first, second] = holdOf(run).hands as unknown as [number, number];
      const { walkers } = run.scene.foot;
      expect(second, `seed ${seed}: a second cop has him`).toBeGreaterThanOrEqual(0);
      const cos = (walkers.x[first]! - PLAYER_AT) * (walkers.x[second]! - PLAYER_AT) + walkers.z[first]! * walkers.z[second]!;
      expect(cos, `seed ${seed}: a quarter turn apart`).toBeLessThan(0.1);
      run.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0.5, 0, 0, doing({ strains: true }));
      expect(until(run, 5, () => holdOf(run).kind === HOLD.none), `seed ${seed}: seconds of pulling`).toBeGreaterThan(1.5);
    }
  });

  // mutation: sed -i 's/^const LEAP_PULLS = 6;/const LEAP_PULLS = 1;/' src/game/ai/openworld-crime/player-hold.ts
  it("when he leaps, then he is loose within a quarter of a second", () => {
    for (const seed of SEEDS) {
      const run = gripped(seed);
      run.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0.5, 0, 0, doing({ leaps: true }));
      expect(until(run, 5, () => holdOf(run).kind === HOLD.none), `seed ${seed}`).toBeLessThan(0.25);
    }
  });

  // mutation: sed -i 's/^    if (cop >= 0) this.hold.breakLoose(seconds);/    void seconds;/' src/game/ai/openworld-crime/player-law.ts
  it("when he strikes out ahead of him, then the cop behind him takes the blow and has lost his grip", () => {
    for (const seed of SEEDS) {
      const run = gripped(seed);
      const cop = holdOf(run).hands[0]!;
      expect(run.scene.punchCop(PLAYER_AT, 0, 0, 1, 0, run.now), `seed ${seed}: it lands`).toBe(true);
      expect(holdOf(run).kind, `seed ${seed}: he is loose`).toBe(HOLD.none);
      runFor(run, STEP_SECONDS);
      expect(run.scene.copPoses.activity[cop], `seed ${seed}: the cop takes it`).toBe(ACTIVITY.hit);
    }
  });

  // mutation: sed -i 's/^    else if (this.enlist(cop)) this.hold.take(cop, seconds);/    else void seconds;/' src/game/ai/openworld-crime/player-law.ts
  it("when a guest's law hears the host's words, then the same cop has the same player there, and nobody once he is loose", () => {
    const run = gripped(3);
    const guest = harness([55, 0, 0], { seed: 3, authority: false });
    guest.scene.setFoot(true, PLAYER_AT, 0, 1, 0, 0);
    guest.now = run.now;
    for (const told of run.chased) guest.scene.hearFootChase(told.actor, told.cop, told.seconds);
    for (const told of run.grips) guest.scene.hearFootGrip(told.actor, told.cop, told.seconds);
    runFor(guest, 0.5);
    expect(holdOf(guest).hands[0], "who has him").toBe(holdOf(run).hands[0]);
    expect(guest.grips, "a guest tells nobody").toHaveLength(0);
    expect(guest.footHeld.join(","), "his own machine hears it").toBe("true");
    guest.scene.hearFootGrip(0, -1, guest.now);
    runFor(guest, STEP_SECONDS);
    expect(holdOf(guest).kind, "loose").toBe(HOLD.none);
    expect(guest.footHeld.join(","), "and hears that").toBe("true,false");
  });
});
