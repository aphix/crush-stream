import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { triangles } from "../world/collider-drawn.test-util.ts";
import { PARKED_PREFABS, PREFAB_IDS, SMOKESTACK, type PrefabId } from "../world/catalog.ts";
import { edgeCensus } from "./mesh-census.test-util.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { coveredFaces, type Extent, withoutFaces } from "./prefab-pieces.ts";
import { prefabParts } from "./prefabs.ts";

const mats = plainMaterials(new THREE.MeshBasicMaterial());

/** The edge census of every part of prefab `id` drawn as one soup. */
function censusOf(id: PrefabId) {
  const parts = prefabParts(id, mats);
  const soup = new Float32Array(parts.reduce((sum, part) => sum + triangles(part.geometry).length, 0));
  let at = 0;
  for (const part of parts) {
    const tris = triangles(part.geometry);
    soup.set(tris, at);
    at += tris.length;
  }
  return edgeCensus(soup);
}

/** The ground (m): a rim at it is a shell standing on the terrain, not a hole. */
const GROUND_SLACK = 0.02;

describe("given every prefab drawn at scale 1", () => {
  it("when its parts are read as one soup, then no triangle has no area and no edge is walked the same way by two triangles (a parked car's body, drawn in the cars' own builder, is left out)", () => {
    const bad: string[] = [];
    for (const id of PREFAB_IDS) {
      if (PARKED_PREFABS.has(id)) continue;
      const census = censusOf(id);
      if (census.degenerate > 0 || census.flipped > 0) bad.push(`${id}: ${census.degenerate} degenerate, ${census.flipped} flipped edges`);
    }
    expect(bad).toEqual([]);
  });
});

describe("given the smokestack", () => {
  it("when its top is read, then no boundary of its shell stands above the ground: the lip and the flue meet along the whole crown", () => {
    const { free } = censusOf("smokestack");
    const aloft = free.filter((gap) => gap.from[1] > GROUND_SLACK || gap.to[1] > GROUND_SLACK);
    expect(aloft.length, `free edges above the ground, at y ${aloft.map((gap) => gap.from[1].toFixed(2)).join(", ")} (of ${SMOKESTACK.height} m)`).toBe(0);
  });
});

const BIG: Extent = [-2, 2, 0, 2, -2, 2];

describe("given boxes drawn together", () => {
  it("when a box lies wholly inside another, then all six of its faces are covered", () => {
    expect(coveredFaces([-1, 1, 0.5, 1.5, -1, 1], [BIG], [])).toBe(0b111111);
  });

  it("when a box stands on another and shares its top height, then the later one's top is covered by the earlier's flush face and the earlier's is not", () => {
    const earlier: Extent = [-2, 2, 0, 1, -2, 2];
    const later: Extent = [-1, 1, 0.5, 1, -1, 1];
    const top = 1 << 2;
    expect(coveredFaces(later, [], [earlier]) & top, "later").toBe(top);
    expect(coveredFaces(earlier, [], []) & top, "earlier, with nothing before it").toBe(0);
  });

  it("when another box covers only part of a face, then that face is kept", () => {
    const half: Extent = [0, 2, 0, 2, -2, 2];
    const wide: Extent = [-2, 2, 0, 1, -1, 1];
    expect(coveredFaces(wide, [half], []) & (1 << 4), "its +z face, half under another box").toBe(0);
  });

  it("when faces are dropped from a box's geometry, then exactly the triangles of those faces go", () => {
    const dropped = withoutFaces(new THREE.BoxGeometry(1, 1, 1), (1 << 2) | (1 << 3));
    expect(dropped.index!.count / 3, "triangles left").toBe(8);
    const normal = dropped.getAttribute("normal");
    const ups = Array.from(dropped.index!.array).filter((vertex) => Math.abs(normal.getY(vertex)) > 0.5);
    expect(ups.length, "corners that face up or down").toBe(0);
  });
});
