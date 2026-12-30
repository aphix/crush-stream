import { describe, expect, it } from "vitest";
import { Misses } from "../kernel/misses.test-util.ts";
import { BODY_VERTICES, bodyIndex, bodyPositions, bodyShare } from "./dummy-bodies.ts";
import { BUST, restFits } from "./dummy-fit.ts";
import { surfaceZ } from "./dummy-loft.ts";

const fits = restFits();
const INDEX = bodyIndex();
/** The man's and the woman's bodies share one topology, so a vertex's share of the arm is the man's on both. */
const armShare = fits.man.shoulderWeight;

/** The |x| (m) at which the surface of `rest` is cut at height `y`, on one side, where the arm's share of it `takes`. */
function acrossAt(rest: Float32Array, y: number, takes: (share: number) => boolean): number[] {
  const out: number[] = [];
  for (let t = 0; t < INDEX.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [INDEX[t + k]!, INDEX[t + ((k + 1) % 3)]!];
      const [ya, yb] = [rest[a * 3 + 1]!, rest[b * 3 + 1]!];
      if (ya < y === yb < y) continue;
      const along = (y - ya) / (yb - ya);
      const x = rest[a * 3]! + along * (rest[b * 3]! - rest[a * 3]!);
      if (x > 0 && takes(armShare[a]! + along * (armShare[b]! - armShare[a]!))) out.push(x);
    }
  }
  return out;
}

/** The highest point (m) of the shoulder line `x` m out from the middle. */
function lineAt(rest: Float32Array, x: number): number {
  let top = -Infinity;
  for (let v = 0; v < armShare.length; v++) if (Math.abs(rest[v * 3]! - x) < 0.012) top = Math.max(top, rest[v * 3 + 1]!);
  return top;
}

/** What a body cost before MakeHuman's. */
const MOST_TRIANGLES = 8478;
/** The bake keeps a tenth of a millimetre. */
const QUANTUM = 1e-4;

describe("given the baked bodies", () => {
  // mutation: sed -i 's/^const HALF_VERTICES = .1772, 398.;/const HALF_VERTICES = [2000, 398];/' scripts/bake-dummy-bodies.mjs && node scripts/bake-dummy-bodies.mjs
  it("when the shared skin's triangles are counted, then a person costs no more than one did", () => {
    expect(bodyIndex().length / 3, "triangles").toBeGreaterThan(8000);
    expect(bodyIndex().length / 3, "triangles").toBeLessThanOrEqual(MOST_TRIANGLES);
  });

  // mutation: sed -i 's/(axis === 0 \&\& i >= kept.length \* 3 ? -1 : 1)/(axis === 0 \&\& i >= kept.length * 3 ? -1.01 : 1)/' scripts/bake-dummy-bodies.mjs && node scripts/bake-dummy-bodies.mjs
  it("when each is held to a mirror, then every vertex has one across the middle at the same height and depth that goes with the same bones as far", () => {
    const shares = (["arm", "elbow", "knee"] as const).map((joint) => bodyShare(joint));
    const misses = new Misses();
    for (const shape of ["slenderMan", "slenderWoman", "obeseMan"] as const) {
      const p = bodyPositions(shape);
      const placeOf = (v: number, side: number): string => [side * p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!].map((n) => Math.round(n / QUANTUM) + 0).concat(shares.map((share) => share[v]!)).join(",");
      const places = new Set(Array.from({ length: BODY_VERTICES }, (_, v) => placeOf(v, 1)));
      for (let v = 0; v < BODY_VERTICES; v++) if (!places.has(placeOf(v, -1))) misses.note(`the ${shape}'s vertex ${v} at ${placeOf(v, 1)}`);
    }
    expect(misses.count, misses.report("vertices with a mirror image")).toBe(0);
  });
});

describe("given a man at rest", () => {
  const { rest } = fits.man;

  // mutation: sed -i 's/shoulder: vec(0.216, 1.319, -0.008), elbow: vec(0.226,/shoulder: vec(0.25, 1.319, -0.008), elbow: vec(0.264,/' scripts/lib/human-shapes.mjs && node scripts/bake-dummy-bodies.mjs
  it("when he is measured across the shoulders, then he is at most 55 cm wide and his upper arm hangs within 2 cm of his chest: he was 59 wide, with daylight under the arm", () => {
    const widest = 2 * Math.max(...[1.24, 1.28, 1.32, 1.36].flatMap((y) => acrossAt(rest, y, () => true)));
    expect(widest, "across both arms (m)").toBeLessThan(0.55);
    for (const y of [1.25, 1.2, 1.15]) {
      const gap = Math.min(...acrossAt(rest, y, (share) => share >= 0.6)) - Math.max(...acrossAt(rest, y, (share) => share < 0.3));
      expect(gap, `between his chest and his arm at ${y} m (m)`).toBeLessThan(0.02);
    }
  });

  // mutation: sed -i 's/shoulder: vec(0.216, 1.319,/shoulder: vec(0.216, 1.39,/' scripts/lib/human-shapes.mjs && node scripts/bake-dummy-bodies.mjs
  it("when his shoulder line is followed from the neck to the arm, then it falls: 24 cm out it is at least 8 cm under where it leaves the neck", () => {
    expect(lineAt(rest, 0.12) - lineAt(rest, 0.24), "how far the line falls (m)").toBeGreaterThan(0.08);
  });
});

describe("given a woman at rest", () => {
  // mutation: sed -i 's/down: 0.7, fades: 0.6 }/down: 1.3, fades: 0.4 }/' scripts/lib/fitted-top.mjs && node scripts/bake-dummy-bodies.mjs
  it("when her bust is read down its middle line, then it is round underneath: 4 cm below its centre it still stands out over two thirds of its height, where a cone would have fallen away", () => {
    const out = (down: number): number => surfaceZ(fits.woman, BUST.x, BUST.y - down) - BUST.wall;
    expect(out(0.04) / out(0), "its height 4 cm under its centre, as a share of its own").toBeGreaterThan(0.68);
  });
});

describe("given a woman and a man at rest", () => {
  /** She is at most this share of his width across the shoulders. */
  const HER_SHARE = 0.97;

  // mutation: sed -i 's/shoulder: vec(0.216, 1.342, -0.002)/shoulder: vec(0.223, 1.342, -0.002)/; s/^      ...both("armslegs\/\*-upperarm-shoulder-muscle-decr", 1),//' scripts/lib/human-shapes.mjs && node scripts/bake-dummy-bodies.mjs
  it("when both are measured across the shoulders, then hers are the narrower: they were 13 mm wider than his", () => {
    const widthOf = (rest: Float32Array): number => 2 * Math.max(...[1.19, 1.22, 1.25, 1.28, 1.31, 1.34, 1.37, 1.4].flatMap((y) => acrossAt(rest, y, () => true)));
    expect(widthOf(fits.woman.rest) / widthOf(fits.man.rest), "her width over his").toBeLessThan(HER_SHARE);
  });
});
