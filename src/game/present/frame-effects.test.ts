import { describe, expect, it } from "vitest";
import { effectsAsked } from "./frame-effects.ts";

describe("given a page's address", () => {
  const testCases = [
    { it: "names no effect, then none is drawn", search: "?gpu=webgpu&fx=ultra", blur: false, shafts: false },
    { it: "asks for the motion blur, then it alone is drawn", search: "?gpu=webgpu&blur=1", blur: true, shafts: false },
    { it: "asks for the sun's shafts, then they alone are drawn", search: "?gpu=webgpu&shafts=1", blur: false, shafts: true },
    { it: "turns both off by name, then neither is drawn", search: "?gpu=webgpu&blur=0&shafts=0", blur: false, shafts: false },
  ] as const;
  for (const testCase of testCases) {
    it(`when it ${testCase.it}`, () => {
      const asked = effectsAsked(testCase.search);
      expect(asked.blur, "motion blur").toBe(testCase.blur);
      expect(asked.shafts, "sun shafts").toBe(testCase.shafts);
    });
  }
});
