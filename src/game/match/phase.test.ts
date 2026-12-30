import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { beginImpact, easeTimeScale, holdForThrow, impactScale, pairEta, phaseClock, PILE_SLOMO, PileSlomo, PRE_IMPACT_LEAD, preImpact, SLOMO_HELD, stepPhase, THROW_ONSET, type PhaseClock } from "./phase.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { FRAME_HZ } from "../kernel/constants.ts";

/**
 * The automatic slow-mo before a predicted hit (`preImpact`), stepped frame by frame the way the engine does: the prediction
 * is the sim seconds to contact; the sim clock moves at the clock's time scale.
 */

const FRAME = 1 / FRAME_HZ;
const STEP = 1 / FRAME_HZ;
const LEAD = Math.max(PRE_IMPACT_LEAD, FRAME + STEP);
/** Canary: the time scale as the cars meet, in multiples of the slow-mo's scale (the ease is meant to have arrived: the exact rate lands within 1.2× at a whole lead; the first frame's share of it is lost to the frame). */
const REACHED_CANARY = 2.5;
/** Canary: wall seconds from the slow-mo's start to the hit (the lead at the slow scale alone would crawl for 6 s). */
const EASE_WALL_CANARY = 2;
/** Sim seconds (at most the wall's) a given-up slow-mo takes to climb back to exactly 1×: the scale starts to rise one step after the predicted hit (`RAMP_RATE`, settled within a thousandth by 0.45 s). */
const RAMP_BACK = 0.45;

/**
 * A pair predicted to meet at `meetS` (s of sim) until `clearsS`, closing again for a meeting at `againS` from `closesAgainS`
 * (never, by default). The hit lands at `meetS` when `hits`.
 */
type Approach = { meetS: number; clearsS: number; throwing: boolean; hits: boolean; closesAgainS?: number; againS?: number };

/** What `wallS` seconds of frames did: the sim second the slow-mo first came on, went off again, and came back on after that. */
type Seen = { clock: PhaseClock; slowedAt: number; slowedWall: number; freedAt: number; slowedAgainAt: number; scaleAtHit: number; hitWall: number };

function approach(a: Approach, wallS: number): Seen {
  const c = phaseClock();
  const seen: Seen = { clock: c, slowedAt: NaN, slowedWall: NaN, freedAt: NaN, slowedAgainAt: NaN, scaleAtHit: NaN, hitWall: NaN };
  let simT = 0;
  for (let f = 0; f < wallS / FRAME; f++) {
    const eta =
      simT < a.clearsS ? Math.max(0, a.meetS - simT) : a.closesAgainS !== undefined && simT >= a.closesAgainS ? Math.max(0, a.againS! - simT) : Infinity;
    preImpact(c, eta, simT, LEAD, STEP, () => a.throwing);
    if (a.hits && c.phase === "approach" && simT >= a.meetS) {
      seen.scaleAtHit = c.timeScale;
      seen.hitWall = f * FRAME;
      beginImpact(c, true);
    }
    const slowed = c.timeScale < 1 || c.slomoAt > 0;
    if (slowed && Number.isNaN(seen.slowedAt)) {
      seen.slowedAt = simT;
      seen.slowedWall = f * FRAME;
    }
    else if (!slowed && !Number.isNaN(seen.slowedAt) && Number.isNaN(seen.freedAt)) seen.freedAt = simT;
    else if (slowed && !Number.isNaN(seen.freedAt) && Number.isNaN(seen.slowedAgainAt)) seen.slowedAgainAt = simT;
    stepPhase(c, FRAME);
    easeTimeScale(c, FRAME);
    simT += FRAME * c.timeScale;
  }
  return seen;
}

describe("given a pair on course to meet 1 s of sim from now, with the automatic slow-mo on", () => {
  it("when they meet on time, then the slow-mo comes on just before the hit and is still on 3 s of wall later", () => {
    const seen = approach({ meetS: 1, clearsS: Infinity, throwing: false, hits: true }, 3);
    expect(seen.slowedAt >= 1 - LEAD - FRAME && seen.slowedAt < 1, `slow-mo came on at sim ${seen.slowedAt.toFixed(3)} s`).toBeTruthy();
    expect(Number.isNaN(seen.freedAt), `time went back to 1x at sim ${seen.freedAt.toFixed(3)} s`).toBeTruthy();
    expect(seen.clock.timeScale, `time scale ${seen.clock.timeScale}`).toBeLessThanOrEqual(impactScale(seen.clock) * 1.2);
  });

  it("when they meet on time, then the slow-mo starts a driver's reaction time of game time before the hit, has eased down to the slow scale as they meet, and does not crawl through the lead", () => {
    const seen = approach({ meetS: 1, clearsS: Infinity, throwing: false, hits: true }, 4);
    expect(1 - seen.slowedAt >= PRE_IMPACT_LEAD - 2 * FRAME && 1 - seen.slowedAt <= PRE_IMPACT_LEAD, `${(1 - seen.slowedAt).toFixed(3)} game s of slow-mo before the hit, not ${PRE_IMPACT_LEAD}`).toBeTruthy();
    expect(seen.scaleAtHit, `time scale ${seen.scaleAtHit.toFixed(4)} as the cars met, slow scale ${impactScale(seen.clock)}`).toBeLessThanOrEqual(impactScale(seen.clock) * REACHED_CANARY);
    expect(seen.hitWall - seen.slowedWall, `${(seen.hitWall - seen.slowedWall).toFixed(2)} wall s from the slow-mo's start to the hit`).toBeLessThan(EASE_WALL_CANARY);
  });

  const missCases = [
    { it: "when the thrown car passes over the other (their footprints overlap until 1.6 s) and never touches it, then time is back at 1x one step after the predicted hit and stays there", meetS: 1, clearsS: 1.6, throwing: false },
    { it: "when the pair turns apart at the predicted moment, then time is back at 1x one step after the predicted hit and stays there", meetS: 1, clearsS: 1, throwing: false },
    { it: "when the predicted hit would have thrown a driver out and never comes, then the held slow-mo is dropped one step after the predicted hit and stays off", meetS: 1, clearsS: 1.6, throwing: true },
  ] as const;
  for (const testCase of missCases) {
    it(testCase.it, () => {
      const seen = approach({ ...testCase, hits: false }, 15);
      expect(seen.slowedAt, `the slow-mo never came on (${seen.slowedAt})`).toBeLessThan(testCase.meetS);
      expect(seen.freedAt > testCase.meetS + STEP && seen.freedAt <= testCase.meetS + STEP + RAMP_BACK, `back to 1x at sim ${seen.freedAt.toFixed(4)} s`).toBeTruthy();
      expect(Number.isNaN(seen.slowedAgainAt), `the slow-mo came back on at sim ${seen.slowedAgainAt.toFixed(3)} s`).toBeTruthy();
      expect(seen.clock.timeScale).toBe(1);
      expect(seen.clock.slomoAt).toBe(0);
      expect(seen.clock.phase).toBe("approach");
    });
  }

  it("when they miss, part, and later close again for a meeting at 3 s, then the slow-mo comes on again just before that one", () => {
    const seen = approach({ meetS: 1, clearsS: 1.6, throwing: false, hits: false, closesAgainS: 2.5, againS: 3 }, 15);
    expect(seen.freedAt > 1 + STEP && seen.freedAt <= 1 + STEP + RAMP_BACK, `back to 1x at sim ${seen.freedAt.toFixed(4)} s`).toBeTruthy();
    expect(seen.slowedAgainAt >= 3 - LEAD - FRAME && seen.slowedAgainAt < 3, `the slow-mo came back on at sim ${seen.slowedAgainAt.toFixed(3)} s`).toBeTruthy();
  });
});

/** A car for `pairEta`: flat at (`x`, 0), heading along x at `vx` m/s (right is across, z). */
function carAt(x: number, vx: number): DeformableCar {
  const car = new DeformableCar({ body: 0x808080, accent: 0, name: "c" }, new THREE.Scene(), null);
  car.spawnFacing(x, 0, Math.PI / 2, vx);
  return car;
}

describe("given two cars on the same line closing on each other", () => {
  it("when one drives at a parked one, then the predicted hit lies on the parked car's near face, on the line between them", () => {
    const hit = { x: NaN, y: NaN, z: NaN, nx: NaN, nz: NaN, a: null, b: null };
    const parked = carAt(10, 0);
    const eta = pairEta([carAt(-10, 20), parked], hit);
    const near = 10 - parked.frame.half.z;
    expect(Math.abs(hit.x - near), `hit at x ${hit.x}, the parked car's near face is ${near}`).toBeLessThan(1e-9);
    expect(Math.abs(hit.z) < 1e-9 && hit.nx === 1 && hit.nz === 0, `hit at z ${hit.z}, line ${hit.nx},${hit.nz}`).toBeTruthy();
    expect(Math.abs(eta - (20 - 2 * parked.frame.half.z) / 20), `eta ${eta}`).toBeLessThan(1e-9);
  });

  it("when both drive at 10 m/s from either side of x = 0, then the predicted hit lies where they meet, x = 0", () => {
    const hit = { x: NaN, y: NaN, z: NaN, nx: NaN, nz: NaN, a: null, b: null };
    pairEta([carAt(-10, 10), carAt(10, -10)], hit);
    expect(Math.abs(hit.x), `hit at x ${hit.x}`).toBeLessThan(1e-9);
  });
});

/** The biggest one-frame move of the time scale (60 Hz) while `frames` of the clock run, `act` called on the first. */
function biggestStep(c: PhaseClock, frames: number, act: () => void): number {
  let big = 0;
  act();
  for (let f = 0; f < frames; f++) {
    const before = c.timeScale;
    easeTimeScale(c, FRAME);
    stepPhase(c, FRAME);
    big = Math.max(big, Math.abs(c.timeScale - before));
  }
  return big;
}

describe("given a game clock whose slow-mo must fade in and out, never switch (masterclass 23:34)", () => {
  /** One frame at 60 Hz may move the scale at most this far (a ramp of ≥ 0.19 s to 95 %: 23 % of a gap of at most 1). */
  const BOUND = 0.25;

  it("when a hit nobody saw coming starts the slow-mo from 1×, then no frame moves the scale more than the bound and it settles on the slow scale", () => {
    const c = phaseClock();
    expect(biggestStep(c, 60, () => beginImpact(c, true))).toBeLessThanOrEqual(BOUND);
    expect(c.timeScale).toBe(impactScale(c));
  });
  it("when a throw holds the slow-mo up to 1× and then drops it again, then no frame moves the scale more than the bound", () => {
    const c = phaseClock();
    c.hold = Infinity;
    beginImpact(c, true);
    for (let f = 0; f < 60; f++) {
      easeTimeScale(c, FRAME);
      stepPhase(c, FRAME);
    }
    expect(biggestStep(c, 60, () => holdForThrow(c))).toBeLessThanOrEqual(BOUND);
    expect(c.timeScale, "the slow-mo came back").toBe(impactScale(c));
  });
  it("when the hit goes by with no slow-mo after an ease had begun, then the scale climbs back to 1× in bounded steps", () => {
    const c = phaseClock();
    c.targetScale = impactScale(c);
    for (let f = 0; f < 6; f++) easeTimeScale(c, FRAME);
    expect(c.timeScale).toBeLessThan(1);
    expect(biggestStep(c, 60, () => beginImpact(c, false))).toBeLessThanOrEqual(BOUND);
    expect(c.timeScale).toBe(1);
  });
  it("when a missed hit's pre-impact slow-mo is given up, then the scale climbs back to 1× in bounded steps", () => {
    const c = phaseClock();
    preImpact(c, 0.1, 0, LEAD, STEP, () => false);
    for (let f = 0; f < 6; f++) easeTimeScale(c, FRAME);
    const slow = c.timeScale;
    expect(slow).toBeLessThan(1);
    expect(biggestStep(c, 60, () => preImpact(c, Infinity, 1, LEAD, STEP, () => false))).toBeLessThanOrEqual(BOUND);
    expect(c.timeScale).toBe(1);
  });
});

describe("given a slow-mo held back until the driver is thrown", () => {
  /** Wall seconds a held clock is stepped through its approach and the hit's aftermath, far longer than the slow-mo's own 6.5 s hold. */
  const HELD_WALL_S = 12;

  it("when a predicted hit that will not throw is closing, then the pre-impact ease never drops the scale", () => {
    const c = phaseClock();
    c.slomoAt = SLOMO_HELD;
    for (let f = 0; f < 120; f++) {
      preImpact(c, 0.1, f * STEP, LEAD, STEP, () => false);
      easeTimeScale(c, FRAME);
    }
    expect(c.timeScale, "the scale").toBe(1);
    expect(c.targetScale, "the target").toBe(1);
  });

  it(`when the hit lands and ${HELD_WALL_S} s pass with no throw, then the clock is still at 1× in the impact phase`, () => {
    const c = phaseClock();
    c.slomoAt = SLOMO_HELD;
    beginImpact(c, true);
    for (let f = 0; f < HELD_WALL_S / FRAME; f++) {
      easeTimeScale(c, FRAME);
      stepPhase(c, FRAME);
    }
    expect(c.timeScale, "the scale").toBe(1);
    expect(c.phase, "no slow-mo phase while held").toBe("impact");
  });

  it("when the driver is thrown, then the slow-mo is scheduled a short onset delay later, comes on after it, and holds the scale at 1× until then", () => {
    const c = phaseClock();
    c.slomoAt = SLOMO_HELD;
    beginImpact(c, true);
    for (let f = 0; f < 6; f++) stepPhase(c, FRAME);
    holdForThrow(c);
    expect(Math.abs(c.slomoAt - (c.wallSinceImpact + THROW_ONSET)), `slomoAt ${c.slomoAt}`).toBeLessThan(1e-9);
    let scaleAtOnsetHalf = NaN;
    for (let f = 0; f < 120; f++) {
      easeTimeScale(c, FRAME);
      stepPhase(c, FRAME);
      if (Number.isNaN(scaleAtOnsetHalf) && c.wallSinceImpact >= c.slomoAt - THROW_ONSET / 2) scaleAtOnsetHalf = c.timeScale;
    }
    expect(scaleAtOnsetHalf, "still 1× half the onset delay after the throw").toBe(1);
    expect(c.timeScale, "the slow-mo came on").toBe(impactScale(c));
  });

  it("when the user fixed the time scale, then the hit takes it and a throw schedules nothing", () => {
    const c = phaseClock();
    c.slomoAt = SLOMO_HELD;
    c.userTimeScale = 0.5;
    beginImpact(c, true);
    holdForThrow(c);
    expect(c.slomoAt, "nothing pending").toBe(0);
    expect(c.targetScale, "the user's scale").toBe(0.5);
  });
});

describe("given a race nobody drives, a pile coming on screen, going and coming again", () => {
  // mutation: sed -i 's/isPile \&\& isStruck \&\& /isPile \&\& /' src/game/match/phase.ts
  // mutation: sed -i 's/ \&\& !this.isSeen \&\& / \&\& /' src/game/match/phase.ts
  it("when a pile comes on screen long after its last blow, then time slows only at the next one, and at no later one", () => {
    const slomo = new PileSlomo();
    const slowIn = (isStruck: boolean, seconds: number): number => {
      let slow = 0;
      for (let f = 0; f < Math.round(seconds / FRAME); f++) if (slomo.step(true, isStruck, FRAME)) slow += FRAME;
      return slow;
    };
    expect(slowIn(false, 5), "an old pile").toBe(0);
    expect(slowIn(true, FRAME) + slowIn(false, 20), "struck").toBeCloseTo(PILE_SLOMO.hold, 1);
    expect(slowIn(true, 5), "struck again").toBe(0);
  });

  // mutation: sed -i 's/this.since >= PILE_SLOMO.hold + PILE_SLOMO.rest/true/' src/game/match/phase.ts
  it("when its first 3 s are up, then time runs on at its own pace, and only a pile that comes 10 s or more after that slows it again", () => {
    const slomo = new PileSlomo();
    const slowSeconds = (isPile: boolean, seconds: number): number => {
      let slow = 0;
      for (let f = 0; f < Math.round(seconds / FRAME); f++) if (slomo.step(isPile, isPile, FRAME)) slow += FRAME;
      return slow;
    };
    expect(slowSeconds(false, 5), "no pile yet").toBe(0);
    expect(slowSeconds(true, 8), "the first pile").toBeCloseTo(PILE_SLOMO.hold, 1);
    expect(slowSeconds(false, 1), "gone").toBe(0);
    expect(slowSeconds(true, 3), "a second one too soon").toBe(0);
    expect(slowSeconds(false, 2), "gone again").toBe(0);
    expect(slowSeconds(true, 5), "a third").toBeCloseTo(PILE_SLOMO.hold, 1);
  });
});
