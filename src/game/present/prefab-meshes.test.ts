import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { must } from "../kernel/must.test-util.ts";
import { triangles } from "../world/collider-drawn.test-util.ts";
import { PARKED_PREFABS, PREFAB_IDS, SMOKESTACK, type PrefabId } from "../world/catalog.ts";
import { edgeCensus } from "./mesh-census.test-util.ts";
import { coplanarOverlaps } from "./mesh-coplanar.test-util.ts";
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

/** The first part of prefab `id` alone: its body or frame, not a sprite part drawn beside it. */
function firstPartOf(id: PrefabId): THREE.BufferGeometry {
  const part = prefabParts(id, mats)[0];
  must(part, `${id} has a part`);
  return part.geometry;
}

/** The edge census of `firstPartOf(id)`. */
function censusOfFirstPart(id: PrefabId) {
  return edgeCensus(triangles(firstPartOf(id)));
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

describe("given the smokestack", () => {
  it("when its top is read, then no boundary of its shell stands above the ground: the lip and the flue meet along the whole crown", () => {
    const { free } = censusOf("smokestack");
    const aloft = free.filter((gap) => gap.from[1] > GROUND_SLACK || gap.to[1] > GROUND_SLACK);
    expect(aloft.length, `free edges above the ground, at y ${aloft.map((gap) => gap.from[1].toFixed(2)).join(", ")} (of ${SMOKESTACK.height} m)`).toBe(0);
  });
});

/** The cone's tip is at this height (m); nothing of its body is open above its reflective band, which ends at 0.44. */
const CONE_TIP_FROM = 0.69;
/** What the cone's body and base took with an open ring at its tip (triangles), and the bicycle's frame, tyres and fittings (the sprite part apart) with open tubes. */
const CONE_TRIANGLES_WITH_OPEN_RING = 44;
const BICYCLE_TRIANGLES_WITH_OPEN_TUBES = 506;
/** Two paints on one flat roof of the junkyard heap overlap by at least this much (m²) to fight. */
const ROOF_FIGHT_M2 = 0.05;

describe("given the traffic cone", () => {
  it("when its tip is read, then no boundary of its body stands there and the cone takes no more triangles than it did with a hole at the tip", () => {
    const census = censusOfFirstPart("cone");
    const open = census.free.filter((gap) => gap.from[1] > CONE_TIP_FROM || gap.to[1] > CONE_TIP_FROM);
    expect(census.tris, "triangles drawn").toBeGreaterThan(30);
    expect(open.length, "free edges at the tip").toBe(0);
    expect(census.tris, "triangles").toBeLessThanOrEqual(CONE_TRIANGLES_WITH_OPEN_RING);
    expect(census.volume, "a closed shell of positive volume").toBeGreaterThan(0);
  });
});

describe("given the bicycle locked to the street's bike rack", () => {
  it("when its frame's tubes are read, then every end is shut: no boundary stands above the ground, and the frame takes no more triangles than it did with open tubes", () => {
    const census = censusOfFirstPart("bike-rack");
    const aloft = census.free.filter((gap) => gap.from[1] > GROUND_SLACK || gap.to[1] > GROUND_SLACK);
    expect(census.tris, "triangles drawn").toBeGreaterThan(400);
    expect(aloft.length, "free edges above the ground").toBe(0);
    expect(census.tris, "triangles").toBeLessThanOrEqual(BICYCLE_TRIANGLES_WITH_OPEN_TUBES);
  });
});

describe("given the junkyard crane's heap of wrecked shells", () => {
  it("when its flat roofs are read, then no two paints cover one stretch of roof above the ground, where the faces would fight for the depth buffer", () => {
    const geometry = firstPartOf("junk-crane");
    const colour = geometry.getAttribute("color");
    const paintOf = (triangle: number): string => [colour.getX(triangle * 3), colour.getY(triangle * 3), colour.getZ(triangle * 3)].join(",");
    const soup = triangles(geometry);
    const fighting = coplanarOverlaps(soup).filter((overlap) => overlap.same && overlap.areaM2 > ROOF_FIGHT_M2 && overlap.at[1] > GROUND_SLACK && paintOf(overlap.a) !== paintOf(overlap.b));
    expect(soup.length / 9, "triangles read").toBeGreaterThan(700);
    expect(fighting.length, "overlaps of two paints above the ground").toBe(0);
  });
});

/** The overlaps (area m², height m) in prefab `id`'s first part of triangles on one plane facing one way in different colours, above the ground: two surfaces fighting for the depth buffer. */
function colourFights(id: PrefabId): { areaM2: number; y: number }[] {
  const geometry = firstPartOf(id);
  const colour = geometry.getAttribute("color");
  const differ = (a: number, b: number): boolean => Math.abs(colour.getX(a * 3) - colour.getX(b * 3)) + Math.abs(colour.getY(a * 3) - colour.getY(b * 3)) + Math.abs(colour.getZ(a * 3) - colour.getZ(b * 3)) > 1e-4;
  return coplanarOverlaps(triangles(geometry)).filter((o) => o.same && o.at[1] > GROUND_SLACK && o.areaM2 > 0.01 && differ(o.a, o.b)).map((o) => ({ areaM2: o.areaM2, y: o.at[1] }));
}

describe("given the flags of the White House and of a flagpole", () => {
  it("when the White House's flag is read, then its canton's faces are on no plane of the stripes: no colours fight at the top of the flag", () => {
    const fights = colourFights("white-house").filter((fight) => fight.y > 30);
    expect(fights.map((fight) => fight.areaM2.toFixed(3)), "fighting overlaps at the flag (m²)").toEqual([]);
  });

  it("when a flagpole is read, then its canton and its stripes share no plane", () => {
    expect(colourFights("flagpole").map((fight) => fight.areaM2.toFixed(3)), "fighting overlaps (m²)").toEqual([]);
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
