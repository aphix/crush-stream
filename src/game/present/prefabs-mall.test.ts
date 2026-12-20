import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { triangles } from "../world/collider-drawn.test-util.ts";
import { BASIN, FOUNTAIN, LINCOLN, POOL, WHITE_HOUSE, type PrefabId } from "../world/catalog.ts";
import { CAPITOL, CAPITOL_POOL, capitolPool } from "../world/landmarks.ts";
import { soupOf } from "./mesh-census.test-util.ts";
import { type CoplanarOverlap, coplanarOverlaps } from "./mesh-coplanar.test-util.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import type { Piece } from "./prefab-pieces.ts";
import { capitol, lincoln, whiteHouse } from "./prefabs-mall.ts";
import { prefabParts } from "./prefabs.ts";

/**
 * The least (m) a surface may lie under the water's top inside its footprint, seen from above. The highest overhead flight (the reel's
 * 80 m plus up to 60 m of climb) sees the Mall's water from about 200 m: one step of a 24-bit depth buffer with the game camera's near plane
 * of 0.1 m is 200² / (0.1 · 2²⁴) = 2.4 cm there, so 5 cm is two steps. Nearer than that, stone and water flicker (the radial streaks over
 * the Mall's basin were a face 1 cm under the water, seen at about 100 m).
 */
const OVERHEAD_DEPTH_GAP = 0.05;
/** Rounding noise (m) between two faces drawn at one height (the geometry holds float32). */
const SAME_HEIGHT = 1e-5;
/** Barycentric samples along a triangle's edge when asking which part of it lies in the water's footprint. */
const SAMPLES = 6;

type Pond = { id: PrefabId; waterTop: number } & (
  | { shape: "rectangle"; halfX: number; halfZ: number }
  | { shape: "circle"; radius: number }
  | { shape: "polygon"; polygon: readonly (readonly [number, number])[] }
);

/** Whether (x, z) is inside a polygon (even-odd). */
function inPolygon(polygon: readonly (readonly [number, number])[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, az] = polygon[i]!;
    const [bx, bz] = polygon[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

const PONDS: Pond[] = [
  { id: "reflecting-pool", waterTop: POOL.y1 + POOL.brim, shape: "rectangle", halfX: POOL.half[0] - POOL.rim, halfZ: POOL.half[1] - POOL.rim },
  { id: "basin", waterTop: BASIN.y1 + POOL.brim, shape: "circle", radius: BASIN.r - BASIN.rim },
  { id: "fountain", waterTop: FOUNTAIN.basin.y1 + POOL.brim, shape: "circle", radius: FOUNTAIN.water.r },
  { id: "capitol-pool", waterTop: CAPITOL_POOL.y1 + CAPITOL_POOL.brim, shape: "polygon", polygon: capitolPool().water },
];

/** Whether (x, z) is inside the pond's water footprint. */
function inFootprint(pond: Pond, x: number, z: number): boolean {
  if (pond.shape === "rectangle") return Math.abs(x) < pond.halfX && Math.abs(z) < pond.halfZ;
  if (pond.shape === "circle") return Math.hypot(x, z) < pond.radius;
  return inPolygon(pond.polygon, x, z);
}

/** The heights (m) of every upward-facing horizontal triangle of a pond's prefab with a point inside the footprint: the faces an overhead camera sees. */
function horizontalFacesInside(pond: Pond): number[] {
  const plain = new THREE.MeshBasicMaterial();
  const mats = plainMaterials(plain);
  const heights: number[] = [];
  for (const part of prefabParts(pond.id, mats)) {
    const t = triangles(part.geometry);
    for (let i = 0; i < t.length; i += 9) {
      const y = t[i + 1]!;
      if (Math.abs(t[i + 4]! - y) > SAME_HEIGHT || Math.abs(t[i + 7]! - y) > SAME_HEIGHT) continue;
      const facingUp = (t[i + 5]! - t[i + 2]!) * (t[i + 6]! - t[i]!) - (t[i + 3]! - t[i]!) * (t[i + 8]! - t[i + 2]!) > 0;
      if (!facingUp) continue;
      const sampled = [];
      for (let a = 1; a < SAMPLES; a++) for (let b = 1; a + b < SAMPLES; b++) sampled.push([a / SAMPLES, b / SAMPLES, (SAMPLES - a - b) / SAMPLES] as const);
      const touchesFootprint = sampled.some(([u, v, w]) => inFootprint(pond, t[i]! * u + t[i + 3]! * v + t[i + 6]! * w, t[i + 2]! * u + t[i + 5]! * v + t[i + 8]! * w));
      if (touchesFootprint) heights.push(y);
    }
  }
  return heights;
}

describe("given the Mall's four ponds (reflecting pool, round basin, lawn fountain, Capitol Reflecting Pool) drawn at scale 1", () => {
  for (const pond of PONDS) {
    it(`when the ${pond.id}'s upward faces over its water are listed, then its water's top is among them and no other face lies within ${OVERHEAD_DEPTH_GAP} m under it`, () => {
      const heights = horizontalFacesInside(pond);
      expect(heights.some((y) => Math.abs(y - pond.waterTop) < SAME_HEIGHT), `the ${pond.id} draws no water top at ${pond.waterTop} m`).toBeTruthy();
      const flickering = heights.filter((y) => y < pond.waterTop - SAME_HEIGHT && y > pond.waterTop - OVERHEAD_DEPTH_GAP);
      expect(flickering, `${flickering.length} faces of the ${pond.id} lie under its water top (${pond.waterTop} m) at ${[...new Set(flickering)].join(", ")} m`).toHaveLength(0);
    });
  }
});

/** Pairs of triangles of `pieces` on one plane, facing the same way and overlapping, whose pieces are painted differently: where they overlap the depth buffer cannot tell which is nearer, and the paint flickers. */
function fights(pieces: readonly Piece[]): CoplanarOverlap[] {
  const owner: number[] = [];
  for (const [at, [geometry]] of pieces.entries()) {
    const count = (geometry.index?.count ?? geometry.getAttribute("position").count) / 3;
    for (let tri = 0; tri < count; tri++) owner.push(at);
  }
  return coplanarOverlaps(soupOf(pieces.map(([geometry]) => geometry))).filter((o) => o.same && (pieces[owner[o.a]!]![1] !== pieces[owner[o.b]!]![1] || pieces[owner[o.a]!]![2] !== pieces[owner[o.b]!]![2]));
}

/** An overlap lies at height `y` (m), within a millimetre. */
const atHeight = (o: CoplanarOverlap, y: number): boolean => Math.abs(o.at[1] - y) < 1e-3;

describe("given the Lincoln Memorial drawn at scale 1", () => {
  it("when its great steps' tops and the second tier's front are read, then the flight's treads and risers share no plane with them in another paint", () => {
    const tops = LINCOLN.crepidoma.map((tier) => tier.y1);
    const front = LINCOLN.crepidoma[1]!.hz;
    const flush = fights(lincoln()).filter((o) => tops.some((y) => atHeight(o, y)) || Math.abs(o.at[2] - front) < 1e-3);
    expect(flush.length, `flush pairs at ${flush.map((o) => o.at.map((v) => v.toFixed(2)).join(",")).join(" | ")}`).toBe(0);
  });
});

describe("given the Capitol drawn at scale 1", () => {
  it("when the drum's top height is read, then the entablature's top is the one flat face there: the drum is not capped under it", () => {
    const flush = fights(capitol()).filter((o) => atHeight(o, CAPITOL.drum.y1));
    expect(flush.length, `flush pairs at the drum's top: ${flush.length}`).toBe(0);
  });
});

describe("given the White House drawn at scale 1", () => {
  it("when the North Portico's door and the panes over it are read, then no pane shares a plane with the door's inside its width", () => {
    const door = { across: 1.2, sill: WHITE_HOUSE.northFloor.y1, head: 5.4 };
    const flush = fights(whiteHouse()).filter((o) => Math.abs(o.at[0]) < door.across && o.at[1] > door.sill && o.at[1] < door.head && o.at[2] < 0);
    expect(flush.length, "panes on the door's plane over its width and height").toBe(0);
  });
});
