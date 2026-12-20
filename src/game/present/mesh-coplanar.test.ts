import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { soupOf } from "./mesh-census.test-util.ts";
import { coplanarOverlaps } from "./mesh-coplanar.test-util.ts";

const overlapsOf = (...geometries: THREE.BufferGeometry[]) => coplanarOverlaps(soupOf(geometries));
const area = (overlaps: readonly { areaM2: number }[]): number => overlaps.reduce((sum, o) => sum + o.areaM2, 0);

/** A unit square in the plane y = 0 facing up, its corner at (x, z). */
const floorAt = (x: number, z: number): THREE.BufferGeometry => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(x + 0.5, 0, z + 0.5);

describe("given the coplanar overlaps of a triangle soup", () => {
  it("when two squares face the same way on one plane and overlap by half, then their overlap is half a square and they fight", () => {
    const found = overlapsOf(floorAt(0, 0), floorAt(0.5, 0));
    expect(found.every((o) => o.same), "all same-facing").toBe(true);
    expect(area(found)).toBeCloseTo(0.5, 6);
  });

  it("when a square lies back to back with another on one plane, then they overlap but do not fight", () => {
    const found = overlapsOf(floorAt(0, 0), new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).translate(0.5, 0, 0.5));
    expect(found.length).toBeGreaterThan(0);
    expect(found.some((o) => o.same)).toBe(false);
  });

  it("when two squares share only an edge, or one stands a centimetre over the other, then there is no overlap", () => {
    expect(overlapsOf(floorAt(0, 0), floorAt(1, 0)), "edge to edge").toHaveLength(0);
    expect(overlapsOf(floorAt(0, 0), floorAt(0, 0).translate(0, 0.01, 0)), "a centimetre over").toHaveLength(0);
  });

  it("when two squares overlap, then the overlap's corners lie in the plane and inside both", () => {
    const found = overlapsOf(floorAt(0, 0), floorAt(0.5, 0.5));
    expect(found.length).toBeGreaterThan(0);
    for (const o of found) for (const corner of o.corners) {
      expect(corner[1], "in the plane").toBeCloseTo(0, 6);
      expect(corner[0] >= 0.5 - 1e-6 && corner[0] <= 1 + 1e-6 && corner[2] >= 0.5 - 1e-6 && corner[2] <= 1 + 1e-6, `corner ${corner.join(",")} in the shared quarter`).toBe(true);
    }
  });
});
