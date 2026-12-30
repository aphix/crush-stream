import { describe, expect, it } from "vitest";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { CrowdBetween } from "./crowd-between.ts";

type Row = { x: number; z: number; yaw: number; stride: number; feetY: number; shown: number };
const START: Row = { x: 10, z: 20, yaw: 1, stride: 5, feetY: 0.1, shown: 1 };

/** One person as she is drawn a quarter of the way through a step from `was` to `now`, and as she is given back. */
function quarter(was: Partial<Row>, now: Partial<Row>): { drawn: Row; given: Row } {
  const poses = createCrowdPoses(1);
  const write = (row: Row): void => {
    for (const key of ["x", "z", "yaw", "stride", "feetY", "shown"] as const) poses[key][0] = row[key];
  };
  const read = (): Row => ({ x: poses.x[0]!, z: poses.z[0]!, yaw: poses.yaw[0]!, stride: poses.stride[0]!, feetY: poses.feetY[0]!, shown: poses.shown[0]! });
  write({ ...START, ...was });
  const between = new CrowdBetween(poses);
  between.keep(poses);
  write({ ...START, ...now });
  between.show(poses, 0.25);
  const drawn = read();
  between.giveBack(poses);
  return { drawn, given: read() };
}

describe("given somebody drawn a quarter of the way through a step", () => {
  // mutation: sed -i 's/    const left = 1 - share;/    const left = share;/' src/game/present/crowd-between.ts
  it("when the step moved her, then she is drawn a quarter of the way in place, height, turn and stride, and given back as the step left her", () => {
    const { drawn, given } = quarter({}, { x: 10.04, z: 20.08, yaw: 1.4, stride: 5.2, feetY: 0.3 });
    expect(drawn.x).toBeCloseTo(10.01, 5);
    expect(drawn.z).toBeCloseTo(20.02, 5);
    expect(drawn.yaw).toBeCloseTo(1.1, 5);
    expect(drawn.stride).toBeCloseTo(5.05, 5);
    expect(drawn.feetY).toBeCloseTo(0.15, 5);
    for (const [key, left] of [["x", 10.04], ["z", 20.08], ["yaw", 1.4], ["stride", 5.2], ["feetY", 0.3]] as const) expect(given[key], key).toBe(Math.fround(left));
  });

  // mutation: sed -i 's/ - wrapPi(now.yaw\[row\]! - was.yaw\[row\]!) \* left;/ - (now.yaw[row]! - was.yaw[row]!) * left;/' src/game/present/crowd-between.ts
  it("when she turns from 3.1 rad over the back to -3.1, then she is drawn on the short way round, not facing front", () => {
    expect(Math.cos(quarter({ yaw: 3.1 }, { yaw: -3.1 }).drawn.yaw)).toBeLessThan(-0.99);
  });

  const stays = [
    // mutation: sed -i '/ > PUT_M \* PUT_M) continue;/d' src/game/present/crowd-between.ts
    { it: "when the step put her 1.5 m off, then she is drawn there, not on the way", was: {}, now: { x: 11.5 }, key: "x" },
    // mutation: sed -i 's/      if (wasShown\[row\] === 0 || poses.shown\[row\] === 0) continue;/      if (poses.shown[row] === 0) continue;/' src/game/present/crowd-between.ts
    { it: "when she was hidden before it, then she is drawn where she comes out", was: { shown: 0 }, now: { x: 10.5 }, key: "x" },
    // mutation: sed -i 's/      if (stride > 0 \&\& stride < STRIDE_STEP) /      if (stride < STRIDE_STEP) /' src/game/present/crowd-between.ts
    { it: "when her stride was begun anew, then it is drawn anew", was: { stride: 40 }, now: { stride: 0.5 }, key: "stride" },
  ] as const;
  for (const row of stays) {
    it(row.it, () => {
      const { drawn, given } = quarter(row.was, row.now);
      expect(drawn[row.key]).toBe(given[row.key]);
    });
  }
});
