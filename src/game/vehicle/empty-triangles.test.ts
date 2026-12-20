import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { makeWheelGeometry, WHEEL_DESIGNS } from "./car-materials.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "./car-variants.ts";
import { drawnLamp } from "./part-variants.ts";

/** A geometry's triangles, and how many of them have no area at all (two corners on one point, or all three on one line). */
function emptyTriangles(geometry: THREE.BufferGeometry): { triangles: number; empty: number } {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  const corners = index ? index.count : position.count;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let empty = 0;
  for (let t = 0; t + 2 < corners; t += 3) {
    a.fromBufferAttribute(position, index ? index.getX(t) : t);
    b.fromBufferAttribute(position, index ? index.getX(t + 1) : t + 1);
    c.fromBufferAttribute(position, index ? index.getX(t + 2) : t + 2);
    if (b.sub(a).cross(c.sub(a)).lengthSq() === 0) empty++;
  }
  return { triangles: corners / 3, empty };
}

describe("given each rim design's wheel as the wheel batch draws it", () => {
  for (const design of WHEEL_DESIGNS) {
    it(`when the ${design} wheel is built, then every triangle it draws has an area: a cap lathed to a point on the axle adds none of no area`, () => {
      const { triangles, empty } = emptyTriangles(makeWheelGeometry(design));
      expect(triangles, "triangles drawn").toBeGreaterThan(100);
      expect(empty, "triangles of no area").toBe(0);
    });
  }
});

describe("given each body style's own lamps as the lamp batch draws them", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s head and tail lamps and their lid shares are built, then every triangle they draw has an area: a bezel row folded back onto the row before adds none of no area`, () => {
      let triangles = 0;
      let empty = 0;
      for (const slot of ["head", "tail", "hood", "boot"] as const) {
        for (const side of [1, -1]) {
          const built = emptyTriangles(drawnLamp(CAR_STYLES[id], slot, side).geometry);
          triangles += built.triangles;
          empty += built.empty;
        }
      }
      expect(triangles, "triangles drawn").toBeGreaterThan(40);
      expect(empty, "triangles of no area").toBe(0);
    });
  }
});
