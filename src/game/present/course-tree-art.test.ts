import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { MAT } from "../kernel/material-ids.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB, TREE_LOOKS, type TreeLook } from "../world/constants.ts";
import type { CourseTreeSkin } from "../world/course-trees.ts";
import { CLUSTER_LOOK } from "../world/scenery-biome.ts";
import { courseTreePieces } from "./course-tree-art.ts";
import type { Piece } from "./prefab-pieces.ts";

/** Over the collider's trunk step (m): from here up a car meets the crown's circle, so there are leaves to meet. */
const CROWN_FROM = 1.4;
/** The heights (m) a car's roof and bonnet meet that crown at. */
const CAR_BAND = [1.5, 2.6] as const;
/** The least a crown reaches out (m) at that height, against the collider's 1.13 to 1.38. */
const CROWN_REACH = 0.9;
/** How much taller than the tree prop's box a look may stand, times. */
const TALLEST = 1.7;
/** The most triangles a tree near the road takes: the most a street tree takes is 450. */
const NEAR_TRIANGLES = 200;

const skinOf = (look: TreeLook, far = false): CourseTreeSkin => (far ? `course-tree:${look}:far` : `course-tree:${look}`);
const trianglesOf = (pieces: readonly Piece[]): number => pieces.reduce((sum, [geometry]) => sum + (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3, 0);

/** The heights and reaches of points over every leaf triangle of `pieces`: each edge in eight. */
function leafPoints(pieces: readonly Piece[]): { y: number; out: number }[] {
  const points: { y: number; out: number }[] = [];
  const [a, b, at] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const [geometry, , material] of pieces) {
    if (material !== MAT.CONIFER_FOLIAGE) continue;
    const position = geometry.getAttribute("position");
    const index = geometry.index!;
    for (let corner = 0; corner < index.count; corner++) {
      a.fromBufferAttribute(position, index.getX(corner));
      b.fromBufferAttribute(position, index.getX(corner % 3 === 2 ? corner - 2 : corner + 1));
      for (let step = 0; step < 8; step++) {
        at.lerpVectors(a, b, step / 8);
        points.push({ y: at.y, out: hypot2(at.x, at.z) });
      }
    }
  }
  return points;
}

describe("given the trees a race course draws, whose colliders are the tree prop's whatever they look like", () => {
  // mutation: sed -i 's/\[0, 3.1, 0, 1.75, 1.6, 1.75, LINDEN_LEAVES\[4\]\]/[0, 6.1, 0, 1.75, 1.6, 1.75, LINDEN_LEAVES[4]]/' src/game/present/course-tree-art.ts
  for (const look of TREE_LOOKS) {
    it(`when a ${look} is read at the height a car meets its crown, then its leaves reach there, and it stands no taller than its box by more than ${TALLEST} times`, () => {
      const points = leafPoints(courseTreePieces(skinOf(look)));
      expect(points.length, "leaf points").toBeGreaterThan(100);
      const met = points.filter(({ y }) => y >= CAR_BAND[0] && y <= CAR_BAND[1]);
      expect(Math.max(...met.map(({ out }) => out)), "how far out its leaves reach there (m)").toBeGreaterThan(CROWN_REACH);
      expect(Math.min(...points.map(({ y }) => y)), "its lowest leaf (m): none hangs where a car passes under the crown's circle").toBeGreaterThan(CROWN_FROM - 0.75);
      expect(Math.max(...points.map(({ y }) => y)), "its top (m)").toBeLessThan(PREFABS[PREFAB.tree].size[1] * TALLEST);
    });
  }

  it("when each look's triangles are counted, then a near tree takes 200 at most and a far one no more than the clump budget spends on a tree", () => {
    for (const look of TREE_LOOKS) {
      expect(trianglesOf(courseTreePieces(skinOf(look))), `${look}, near`).toBeLessThanOrEqual(NEAR_TRIANGLES);
      expect(trianglesOf(courseTreePieces(skinOf(look, true))), `${look}, far`).toBeLessThanOrEqual(CLUSTER_LOOK[PREFAB.tree]!.triangles);
    }
  });
});
