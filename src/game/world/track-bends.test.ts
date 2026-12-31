import { describe, expect, it } from "vitest";
import { Misses } from "../kernel/misses.test-util.ts";
import { metresTo, nextBend } from "./track-bends.ts";
import { Track } from "./track.ts";
import { OFF_MENU, TRACKS } from "./tracks/index.ts";

const courses = new Map([...TRACKS, ...OFF_MENU].map((json) => new Track(json)).map((track) => [track.id, track]));
const course = (id: string): Track => courses.get(id)!;
/** The course's calls in driving order, as a co-driver reads them: L or R, the number, h for a hairpin. */
const notes = (id: string): string => course(id).bends.map((bend) => `${bend.isLeft ? "L" : "R"}${bend.grade}${bend.isHairpin ? "h" : ""}`).join(" ");
const around = (length: number, metres: number): number => ((metres % length) + length) % length;

describe("given every course's turns as they are called", () => {
  const testCases = [
    { it: "when the oval is read, then it is its two long lefts and nothing on the straights", id: "oval", expected: "L4 L4" },
    { it: "when the rally is read, then its two switchbacks are hairpins, and the long left before the first is a call of its own", id: "rally", expected: "L4 L2h R3 R5 L2h" },
    { it: "when the figure eight is read, then it is one loop each way", id: "figure-8", expected: "L3 R3" },
    { it: "when the dam's wide sweeps are read, then each is nearly flat out", id: "dam-spine", expected: "L6 L6 L6 R6 R6 R6" },
    { it: "when the harbour streets are read, then every street corner is a 3 or a 4", id: "city", expected: "L3 L4 L3 R3 L3 L3" },
  ] as const;
  for (const testCase of testCases) it(testCase.it, () => expect(notes(testCase.id)).toBe(testCase.expected));

  it("when each course's calls are laid on its road, then a hairpin is a 1 or a 2, no two calls lie over each other, and each is tightest inside itself", () => {
    const misses = new Misses();
    for (const { id, bends, length } of courses.values()) {
      expect(bends.length, `${id} has turns`).toBeGreaterThan(0);
      for (const [i, bend] of bends.entries()) {
        const long = around(length, bend.to - bend.from);
        if (bend.isHairpin && bend.grade > 2) misses.note(`${id} ${i}: hairpin ${bend.grade}`);
        if (around(length, bend.tightest - bend.from) >= long) misses.note(`${id} ${i}: tightest outside it`);
        const next = bends[(i + 1) % bends.length]!;
        if (next !== bend && around(length, next.from - bend.from) < long - 1e-6) misses.note(`${id} ${i}: runs into the next`);
      }
    }
    expect(misses.count, misses.report("calls out of place")).toBe(0);
  });
});

describe("given a driver who looks down the road where a turn begins", () => {
  it("when the turn is called left, then ten meters on from its tightest place the road has swung to his left, on every course", () => {
    const misses = new Misses();
    for (const { id, bends, length, path } of courses.values()) {
      const at = (metres: number): number => Math.floor((around(length, metres) / length) * path.count);
      for (const { isLeft, tightest } of bends) {
        const before = at(tightest - 10);
        const after = at(tightest + 10);
        // His left is (tz, -tx).
        const toLeft = path.tx[after]! * path.tz[before]! - path.tz[after]! * path.tx[before]!;
        if (toLeft > 0 !== isLeft) misses.note(`${id} at ${tightest.toFixed(0)}`);
      }
    }
    expect(misses.count, misses.report("turns called to the wrong side")).toBe(0);
  });
});

describe("given a car anywhere on any course", () => {
  for (const isBack of [false, true]) {
    it(`when it drives ${isBack ? "against" : "with"} the course's way, then the turn called is the first one ahead, never one whose tightest place it has passed`, () => {
      const misses = new Misses();
      for (const { id, bends, length } of courses.values()) {
        for (let along = 0; along < length; along += 5) {
          const ahead = (to: number): number => around(length, isBack ? along - to : to - along);
          const next = bends[nextBend(bends, length, along, isBack)]!;
          if (bends.some((bend) => ahead(bend.tightest) < ahead(next.tightest))) misses.note(`${id} at ${along}: a nearer one is left out`);
          const metres = metresTo(next, length, along, isBack);
          if (metres > ahead(next.tightest)) misses.note(`${id} at ${along}: it begins ${metres} m on, past its tightest place`);
        }
      }
      expect(misses.count, misses.report("places with the wrong turn called")).toBe(0);
    });
  }

  it("when it nears a turn, is in it and is past its tightest place, then the metres run down to nothing and the next turn is called", () => {
    const { bends, length } = course("oval");
    const [first, second] = bends;
    expect(nextBend(bends, length, first!.from - 30, false)).toBe(0);
    expect(metresTo(first!, length, first!.from - 30, false)).toBeCloseTo(30, 6);
    expect(metresTo(first!, length, first!.from + 5, false)).toBe(0);
    expect(nextBend(bends, length, first!.tightest + 1, false)).toBe(1);
    expect(nextBend(bends, length, second!.tightest + 1, false), "round the start line").toBe(0);
  });
});
