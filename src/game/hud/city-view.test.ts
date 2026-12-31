import { describe, expect, it } from "vitest";
import { bearingOf, COMPASS_SPAN, compassPoint, compassShare, distanceText, isCompassShown, isMinimapShown, minimapSpot, offAhead } from "./city-view.ts";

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

describe("given the way a player faces on the map's legend", () => {
  const testCases = [
    { it: "when he faces north, then it reads N", dx: 0, dz: -1, expected: "N" },
    { it: "when he faces a little west of north, then it still reads N", dx: -0.2, dz: -1, expected: "N" },
    { it: "when he faces south-east, then it reads SE", dx: 1, dz: 1, expected: "SE" },
    { it: "when he faces west, then it reads W", dx: -1, dz: 0, expected: "W" },
  ];
  for (const testCase of testCases) it(testCase.it, () => expect(compassPoint(bearingOf(testCase.dx, testCase.dz))).toBe(testCase.expected));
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

describe("given the minimap round a player", () => {
  const spotOf = (dx: number, dz: number) => {
    const spot = { left: NaN, top: NaN, beyond: false };
    minimapSpot(dx, dz, spot);
    return spot;
  };

  it("when a friend is a street away, then he is on it at his own place: north of the player is up, east is right", () => {
    expect(spotOf(0, 0).left, "the player: across").toBe(0.5);
    expect(spotOf(0, 0).top, "the player: down").toBe(0.5);
    const friend = spotOf(30, -30);
    expect(friend.beyond, "not on the edge").toBe(false);
    expect(friend.left, "right of him").toBeGreaterThan(0.5);
    expect(friend.top, "above him").toBeLessThan(0.5);
  });

  const testCases = [
    { it: "when a friend is three blocks east, then his arrow is on the right edge", dx: 400, dz: 0 },
    { it: "when a friend is far to the north, then his arrow is on the top edge", dx: 0, dz: -300 },
    { it: "when a friend is far to the south-west, then his arrow is on the edge on the way to him", dx: -300, dz: 200 },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const { left, top, beyond } = spotOf(testCase.dx, testCase.dz);
      expect(beyond, "on the edge").toBe(true);
      const toEdge = Math.min(left, 1 - left, top, 1 - top);
      expect(toEdge, "all of it is inside").toBeGreaterThan(0.03);
      expect(toEdge, "at the edge").toBeLessThan(0.1);
      // A step across is as long on the screen as one down: the map is 4 wide to 3 high.
      expect(Math.atan2(left - 0.5, -(top - 0.5) * 0.75), "the way to him").toBeCloseTo(bearingOf(testCase.dx, testCase.dz), 6);
    });
  }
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

describe("given the minimap setting", () => {
  const testCases = [
    { it: "when it is on Auto on a computer, then the minimap is up", setting: null, phone: false, shown: true },
    { it: "when it is on Auto on a phone, then it is away", setting: null, phone: true, shown: false },
    { it: "when it is on, then a phone has it too", setting: true, phone: true, shown: true },
    { it: "when it is off, then it is away on a computer", setting: false, phone: false, shown: false },
  ];
  for (const testCase of testCases) it(testCase.it, () => expect(isMinimapShown(testCase.setting, testCase.phone)).toBe(testCase.shown));
});
