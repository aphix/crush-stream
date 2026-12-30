import { describe, expect, it } from "vitest";
import { Misses } from "../kernel/misses.test-util.ts";
import { BODY_VERTICES, bodyIndex, bodyPositions, bodyShare } from "./dummy-bodies.ts";
import { BUST, restFits } from "./dummy-fit.ts";
import { surfaceZ } from "./dummy-loft.ts";

const fits = restFits();
/** The man's and the woman's bodies share one topology, so a vertex's share of the arm is the man's on both. */
const armShare = fits.man.shoulderWeight;

/** The |x| (m) of `rest`'s vertices within 12 mm of height `y`, on one side, whose share of the arm `takes`. */
function acrossAt(rest: Float32Array, y: number, takes: (share: number) => boolean): number[] {
  const out: number[] = [];
  for (const [v, share] of armShare.entries()) if (rest[v * 3]! > 0 && Math.abs(rest[v * 3 + 1]! - y) < 0.012 && takes(share)) out.push(rest[v * 3]!);
  return out;
}

/** The highest point (m) of the shoulder line `x` m out from the middle. */
function lineAt(rest: Float32Array, x: number): number {
  let top = -Infinity;
  for (let v = 0; v < armShare.length; v++) if (Math.abs(rest[v * 3]! - x) < 0.012) top = Math.max(top, rest[v * 3 + 1]!);
  return top;
}

/** The drawn body may be a tenth dearer than the 8,040 triangles people's bodies had first. */
const MOST_TRIANGLES = 8844;
/** The bake keeps a tenth of a millimetre. */
const QUANTUM = 1e-4;

describe("given the baked bodies", () => {
  // mutation: sed -i 's/^const HALF_VERTICES = .1772, 398.;/const HALF_VERTICES = [2000, 398];/' scripts/bake-dummy-bodies.mjs && node scripts/bake-dummy-bodies.mjs
  it("when the shared skin's triangles are counted, then a person costs no more than a tenth over what one did", () => {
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

  // mutation: sed -i 's/shoulder: vec(0.216, 1.319, -0.008), elbow: vec(0.23,/shoulder: vec(0.25, 1.319, -0.008), elbow: vec(0.264,/' scripts/lib/human-shapes.mjs && node scripts/bake-dummy-bodies.mjs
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
