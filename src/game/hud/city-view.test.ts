import { describe, expect, it } from "vitest";
import { bearingOf, COMPASS_SPAN, compassShare, distanceText, isCompassShown, offAhead } from "./city-view.ts";

const QUARTER = Math.PI / 2;

describe("given the compass over a player who looks north", () => {
  const testCases = [
    { it: "when a place is due north, then it is in the middle", dx: 0, dz: -100, ahead: 0, share: 0.5 },
    { it: "when a place is north-east, then it is right of the middle", dx: 100, dz: -100, ahead: 0, share: 0.5 + 45 / COMPASS_SPAN },
    { it: "when he turns east, then the place in the north-east is as far left", dx: 100, dz: -100, ahead: QUARTER, share: 0.5 - 45 / COMPASS_SPAN },
    { it: "when he looks just west of north, then a place just east of it is a little right, not a whole turn left", dx: 10, dz: -100, ahead: 2 * Math.PI - 0.1, share: 0.5 + ((Math.atan2(10, 100) + 0.1) * 180) / Math.PI / COMPASS_SPAN },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      expect(compassShare(offAhead(bearingOf(testCase.dx, testCase.dz), testCase.ahead)), "share of its width").toBeCloseTo(testCase.share, 6);
    });
  }

  it("when the picked place lies behind him, then its icon stays inside the end it is nearer to; what is not picked runs off", () => {
    const behind = offAhead(bearingOf(20, 100), 0);
    expect(compassShare(behind, true), "picked: near the right end").toBeGreaterThan(0.85);
    expect(compassShare(behind, true), "picked: on it").toBeLessThan(1);
    expect(compassShare(behind), "not picked").toBeGreaterThan(1);
    expect(compassShare(offAhead(bearingOf(-20, 100), 0), true), "picked, to the left: near the left end").toBeLessThan(0.15);
  });
});

describe("given a distance on the compass", () => {
  const testCases = [
    { it: "when a US player is 125 m off, then it reads feet in tens", metres: 125, unit: "mph", expected: "410 ft" },
    { it: "when a US player is 304 m off, then it still reads feet", metres: 304, unit: "mph", expected: "1000 ft" },
    { it: "when a US player is past a thousand feet, then it reads miles with one decimal", metres: 483, unit: "mph", expected: "0.3 mi" },
    { it: "when any other player is 125 m off, then it reads meters in tens", metres: 125, unit: "km/h", expected: "130 m" },
    { it: "when any other player is past a thousand meters, then it reads kilometers", metres: 1240, unit: "km/h", expected: "1.2 km" },
  ] as const;
  for (const testCase of testCases) it(testCase.it, () => expect(distanceText(testCase.metres, testCase.unit)).toBe(testCase.expected));
});

describe("given the compass setting", () => {
  const testCases = [
    { it: "when it is on Auto on a computer, then the compass is up", setting: null, phone: false, picked: false, shown: true },
    { it: "when it is on Auto on a phone, then the compass is away", setting: null, phone: true, picked: false, shown: false },
    { it: "when it is on Auto on a phone that is led somewhere, then the compass is up", setting: null, phone: true, picked: true, shown: true },
    { it: "when it is off, then a picked place does not bring it back", setting: false, phone: false, picked: true, shown: false },
    { it: "when it is on, then a phone has it too", setting: true, phone: true, picked: false, shown: true },
  ];
  for (const testCase of testCases) it(testCase.it, () => expect(isCompassShown(testCase.setting, testCase.phone, testCase.picked)).toBe(testCase.shown));
});
