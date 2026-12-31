import { describe, expect, it } from "vitest";
import { Misses } from "../kernel/misses.test-util.ts";
import { metresTo, nextBend, type Bend } from "./track-bends.ts";
import { Track } from "./track.ts";
import { OFF_MENU, TRACKS } from "./tracks/index.ts";

const courses = new Map([...TRACKS, ...OFF_MENU].map((json) => new Track(json)).map((track) => [track.id, track]));
const course = (id: string): Track => courses.get(id)!;
/** The course's calls in driving order, as a co-driver reads them: L or R, the number, h for a hairpin. */
const notes = (id: string): string => course(id).bends.map((bend) => `${bend.isLeft ? "L" : "R"}${bend.grade}${bend.isHairpin ? "h" : ""}`).join(" ");
const around = (length: number, metres: number): number => ((metres % length) + length) % length;

describe("given every course's turns as they are called", () => {
  const testCases = [
    { it: "PLACEHOLDER", id: "oval", expected: "" },
  ] as const;
  for (const testCase of testCases) it(testCase.it, () => expect(notes(testCase.id)).toBe(testCase.expected));
});
