import { describe, expect, it } from "vitest";
import { effectsAsked } from "./frame-effects.ts";

describe("given a page's address", () => {
  const testCases = [
    { it: "names no effect, then none is drawn", search: "?gpu=webgpu&fx=ultra", blur: false, flare: false },
    { it: "asks for the motion blur, then it alone is drawn", search: "?gpu=webgpu&blur=1", blur: true, flare: false },
    { it: "asks for the sun's flare, then it alone is drawn", search: "?gpu=webgpu&flare=1", blur: false, flare: true },
    { it: "turns both off by name, then neither is drawn", search: "?gpu=webgpu&blur=0&flare=0", blur: false, flare: false },
  ] as const;
  for (const testCase of testCases) {
    it(`when it ${testCase.it}`, () => {
      const asked = effectsAsked(testCase.search);
      expect(asked.blur, "motion blur").toBe(testCase.blur);
      expect(asked.flare, "sun flare").toBe(testCase.flare);
    });
  }
});
