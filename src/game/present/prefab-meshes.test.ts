import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { triangles } from "../world/collider-drawn.test-util.ts";
import { PARKED_PREFABS, PREFAB_IDS, type PrefabId } from "../world/catalog.ts";
import { edgeCensus } from "./mesh-census.test-util.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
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
