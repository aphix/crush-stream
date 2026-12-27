import { describe, expect, it } from "vitest";
import { effectsAsked } from "./frame-effects.ts";

describe("given a page's address", () => {
  const testCases = [
    { it: "names no effect, then none is drawn", search: "?gpu=webgpu&fx=ultra", blur: false },
    { it: "asks for the motion blur, then it is drawn", search: "?gpu=webgpu&blur=1", blur: true },
    { it: "turns the motion blur off by name, then it is not drawn", search: "?gpu=webgpu&blur=0", blur: false },
  ] as const;
  for (const testCase of testCases) {
    it(`when it ${testCase.it}`, () => {
      expect(effectsAsked(testCase.search).blur, "motion blur").toBe(testCase.blur);
    });
  }
});
