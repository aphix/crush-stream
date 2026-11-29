import { describe, expect, it } from "vitest";
import { type EngineDamage, PART, partsOf } from "./motor-parts.ts";

/** A car whose engine is as healthy as `health`, its front crushed `front` and its rear `rear` (metres), its bonnet and trunk lid on or off. */
function car(health: number, front = 0, rear = 0, hoodOff = false, lidOff = false): EngineDamage {
  const crush = { bonnet: front, bumperFront: front, boot: rear, bumperRear: rear };
  return { deform: { drivetrainHealth: health, partCompression: (name) => crush[name] }, hoodOff: () => hoodOff, lidOff: () => lidOff };
}

function partsAt(cylinders: number, damage: EngineDamage): Float32Array {
  const out = new Float32Array(PART.length);
  partsOf(damage, cylinders, out);
  return out;
}

const strengths = (parts: Float32Array, cylinders: number): number[] => Array.from(parts.subarray(PART.cylinders, PART.cylinders + cylinders));
const dead = (parts: Float32Array, cylinders: number): number[] => strengths(parts, cylinders).flatMap((s, k) => (s === 0 ? [k] : []));

describe("given an engine whose drivetrain health falls from whole to nothing", () => {
  for (const cylinders of [4, 6, 8]) {
    it(`when its ${cylinders} cylinders are read at every tenth of health, then they only ever weaken, and a healthy engine has them all`, () => {
      expect(strengths(partsAt(cylinders, car(1)), cylinders).every((s) => s === 1), "whole").toBe(true);
      let before = strengths(partsAt(cylinders, car(1)), cylinders);
      for (let tenth = 9; tenth >= 0; tenth--) {
        const now = strengths(partsAt(cylinders, car(tenth / 10)), cylinders);
        for (const [k, s] of now.entries()) expect(s, `cylinder ${k} at health ${tenth / 10}`).toBeLessThanOrEqual(before[k]!);
        before = now;
      }
      expect(before.every((s) => s === 0), "none left at no health").toBe(true);
    });

    it(`when ${cylinders} cylinders lose their health, then the first two to die are not neighbours in the firing order, and the dead count grows by one at a time`, () => {
      const counts: number[] = [];
      let firstTwo: number[] = [];
      for (let step = 60; step >= 0; step--) {
        const gone = dead(partsAt(cylinders, car(step / 100)), cylinders);
        counts.push(gone.length);
        if (firstTwo.length === 0 && gone.length === 2) firstTwo = gone;
      }
      expect(Math.abs(firstTwo[1]! - firstTwo[0]!), "firing-order distance of the first two dead").toBeGreaterThan(1);
      for (let i = 1; i < counts.length; i++) expect(counts[i]! - counts[i - 1]!, `dead count step ${i}`).toBeLessThanOrEqual(1);
    });
  }

  it("when the health is above the dented line, then the engine does not misfire, and when it is low it misfires a good share of its firings", () => {
    expect(partsAt(8, car(0.8))[PART.misfire]).toBe(0);
    expect(partsAt(8, car(0.1))[PART.misfire]).toBeGreaterThan(0.2);
  });
});

describe("given a crash that crushes the front or the rear", () => {
  it("when the front is crushed flat, then the intake leaks and the block rattles, and the exhaust is untouched", () => {
    const parts = partsAt(8, car(1, 1));
    expect(parts[PART.intakeLeak], "intake leak").toBeGreaterThan(0.5);
    expect(parts[PART.blockRattle], "block rattle").toBeGreaterThan(0.5);
    expect(parts[PART.muffler], "muffler").toBe(1);
    expect(parts[PART.exhaustLeak], "exhaust leak").toBe(0);
  });

  it("when the rear is crushed flat, then the muffler's silencing falls and the exhaust leaks, and the intake is untouched", () => {
    const parts = partsAt(8, car(1, 0, 1));
    expect(parts[PART.muffler], "muffler").toBeLessThan(0.3);
    expect(parts[PART.exhaustLeak], "exhaust leak").toBeGreaterThan(0.5);
    expect(parts[PART.intakeLeak], "intake leak").toBe(0);
    expect(parts[PART.blockRattle], "block rattle").toBe(0);
  });

  it("when the front is only dented, then nothing leaks", () => {
    const parts = partsAt(8, car(1, 0.05, 0.05));
    expect(parts[PART.intakeLeak]).toBe(0);
    expect(parts[PART.exhaustLeak]).toBe(0);
    expect(parts[PART.muffler]).toBe(1);
  });

  it("when the bonnet is torn off an undamaged car, then the intake leaks and the block rattles in full", () => {
    const parts = partsAt(4, car(1, 0, 0, true));
    expect(parts[PART.intakeLeak]).toBeGreaterThan(0.5);
    expect(parts[PART.blockRattle]).toBe(1);
  });

  it("when the trunk lid is torn off an undamaged car, then the muffler is partly gone", () => {
    const parts = partsAt(4, car(1, 0, 0, false, true));
    expect(parts[PART.muffler]).toBeLessThan(1);
    expect(parts[PART.exhaustLeak]).toBeGreaterThan(0);
  });

  it("when the engine has fewer cylinders than the kernel's eight, then the unused slots are zero", () => {
    const parts = partsAt(4, car(1));
    expect(Array.from(parts.subarray(PART.cylinders + 4, PART.misfire))).toEqual([0, 0, 0, 0]);
  });
});
