import { describe, expect, it } from "vitest";
import { area, clipPoly } from "./contour-defects.mjs";

describe("given a triangle that shares an edge's line with the polygon clipping it", () => {
  const clip = [[0.39, 0.986], [0.042, 0.062], [1.14, 0.176]];
  const poly = [[0.32736, 0.81968], [0.05591999999999997, 0.09896000000000005], [0.42735999999999996, 0.9196799999999999]];

  it("when it is clipped, then the overlap is its whole area: an edge lying on the clip edge's line is no crossing", () => {
    const overlap = area(clipPoly(poly, clip));
    expect(Number.isFinite(overlap), `overlap ${overlap}`).toBe(true);
    expect(overlap, "overlap (m²)").toBeCloseTo(area(poly), 9);
    expect(area(poly), "the triangle's area (m²), so the overlap is not trivially zero").toBeGreaterThan(0.02);
  });
});
