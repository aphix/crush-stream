import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { TetherArt } from "./tether-art.ts";

describe("given the hook's aim rings, which both renderers draw", () => {
  it("when they are built, then each is a plain line whose last point lies on its first: WebGPU draws no LineLoop", () => {
    const rings = new TetherArt().group.children.filter((child): child is THREE.Line => child instanceof THREE.Line && !child.frustumCulled && child.renderOrder > 0 && child.geometry.getAttribute("position").count > 2);
    expect(rings.length, "the aim's ring, its marker and the held end's").toBe(3);
    for (const ring of rings) {
      expect(ring.type, "what three is asked to draw").toBe("Line");
      const at = ring.geometry.getAttribute("position");
      const last = at.count - 1;
      expect(Math.hypot(at.getX(last) - at.getX(0), at.getY(last) - at.getY(0)), "the gap left in the ring").toBeLessThan(1e-6);
    }
  });
});
