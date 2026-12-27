import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { PARK, PARK_BLOCK } from "../world/openworld/openworld-constants.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { BAY, drawnHalf } from "../world/openworld/openworld-facade-solids.ts";
import { distanceToPath, faceAt, inClearPath, outOf } from "../world/openworld/openworld-greenery.test-util.ts";
import type { StreetTreeSkin } from "../world/openworld/openworld-tree-style.ts";
import { fallFrom, FREE_FALL_SLACK } from "../contact/tree-canopy.test-util.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { parkProps } from "../world/openworld/openworld-park.ts";
import { PLAZA_RADIUS } from "../world/openworld/openworld-plaza.ts";
import { PREFAB } from "../world/constants.ts";
import { propColliders, type Placed } from "../world/placements.ts";
import { TREE_SCALE } from "../world/scenery.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { cyl, painted, type Piece } from "./prefab-pieces.ts";
import { LEAF_CELLS } from "./leaf-atlas.ts";
import { prefabParts } from "./prefabs.ts";
import { PropTumble } from "./prop-tumble.ts";
import { cardPieces, streetTreePieces, treeOf } from "./street-trees.ts";

/** The most a pit may stand proud of the paving (m), and the most of the ivy's height. */
const PIT_TOP_MAX = 0.1;
const IVY_TOP_MAX = 0.4;
/** Ivy lumps a tree pit has at least, and how far from the trunk the ivy may lie (m). */
const IVY_LUMPS = 3;
const IVY_REACH = 0.8;
/** A canopy lump's lowest point is over a head (m). */
const CANOPY_FROM = 1;
/** A tree's highest wood stands at least this far (m) above the middle of its lowest leaves. */
const IN_THE_LEAVES = 0.2;
/** The height a walker's head needs over the clear path (m): 1.8 m and a margin. */
const HEADROOM = 2.2;
/** A canopy keeps this far (m) from a bay's front. */
const BAY_CLEARANCE = 0.3;
/** Float noise on a point's coordinates (m). */
const EPSILON = 1e-6;
/** One variation of each of the four drawn sizes (a variation is its size times four, plus its turn). */
const SIZE_VARIATIONS = [0, 4, 8, 12] as const;
const TRUNK_FACE_REACH = 4;
const ROTATION_DIGITS = 5;
/** What a park tree's low parts (under head height) keep clear of (m): a path's half width and a walker's shoulder, a bench's or lamp's reach, the pavilion's. */
const PATH_CLEAR = PARK.pathWidth / 2 + 0.3;
const PROP_CLEAR = 0.8;
const PAVILION_CLEAR = 2.7;
/** A park tree's round bed reaches at least this far (m) across. */
const BED_MIN_HALF = 1.4;

const lots = layOutLots();
const allPlaced: Placed[] = (openWorldCourse(lots).props ?? [])
  .filter((prop) => prop.prefab === PREFAB.tree)
  .map((prop) => ({ prefab: PREFAB.tree, x: prop.x, y: 0, z: prop.z, yaw: prop.yaw ?? 0, sx: prop.scale ?? 1, sy: prop.scale ?? 1, sz: prop.scale ?? 1, style: prop.style }));
const placed = allPlaced.filter((tree) => !treeOf(tree)!.kind.startsWith("park"));
const parkPlaced = allPlaced.filter((tree) => treeOf(tree)!.kind.startsWith("park"));
const skins = [...new Set(allPlaced.map((tree) => treeOf(tree)!.skin))];

/** What the street trees were before kinds: a trunk and two cones of conifer leaves. */
function conifer(): Float32Array {
  const pieces: Piece[] = [
    [cyl(0.15, 0.24, -0.2, 2.0, 5, true), 0, MAT.TREE_BARK],
    [new THREE.ConeGeometry(1.6, 3.8, 6).translate(0, 3.3, 0), 0, MAT.CONIFER_FOLIAGE],
    [new THREE.ConeGeometry(1.05, 3.0, 6).translate(0, 5.5, 0), 0, MAT.CONIFER_FOLIAGE],
  ];
  return painted(pieces).getAttribute("position").array as Float32Array;
}

describe("given a tree with no street style", () => {
  it("when it is drawn, then its parts are the trunk and two cones it always had, whatever skin or none asks, and no placement of another course names a street tree", () => {
    const today = conifer();
    const material = new THREE.MeshBasicMaterial();
    for (const parts of [prefabParts(PREFAB.tree, plainMaterials(material)), prefabParts(PREFAB.tree, plainMaterials(material), null)]) {
      expect(parts.length).toBe(1);
      expect(firstMismatch(parts[0]!.geometry.getAttribute("position").array, today)).toBeUndefined();
    }
    for (const style of [undefined, "rowbrick", "street-tree"]) expect(treeOf({ prefab: PREFAB.tree, style })).toBeNull();
    expect(treeOf({ prefab: PREFAB.building, style: placed[0]!.style })).toBeNull();
  });
});

function boundsOf(piece: Piece): THREE.Box3 {
  piece[0].computeBoundingBox();
  return piece[0].boundingBox!;
}

const vertexCache = new Map<string, Float32Array>();

/** Every vertex of skin `skin`'s pieces, flat, in the tree's frame at the prop's scale. */
function verticesOf(skin: StreetTreeSkin): Float32Array {
  let flat = vertexCache.get(skin);
  if (flat === undefined) {
    flat = Float32Array.from(streetTreePieces(skin).flatMap((piece) => [...piece[0].getAttribute("position").array]));
    vertexCache.set(skin, flat);
  }
  return flat;
}

/** Calls `visit` with every vertex of `tree`'s drawing in the world (x, height above its foot, z): its pose's turn and size, the prop's scale. */
function eachVertex(tree: Placed, visit: (x: number, height: number, z: number) => void): void {
  const pose = treeOf(tree)!;
  const flat = verticesOf(pose.skin);
  const cos = detCos(pose.yaw);
  const sin = detSin(pose.yaw);
  const size = TREE_SCALE * pose.scale;
  for (let at = 0; at < flat.length; at += 3) {
    const x = flat[at]! * size;
    const z = flat[at + 2]! * size;
    visit(tree.x + x * cos + z * sin, flat[at + 1]! * size, tree.z - x * sin + z * cos);
  }
}

describe("given the street trees' drawings", () => {
  it("when each kind's pieces are read, then it stands in a pit of soil no higher than the paving's edge, a street tree with ivy lumps at its foot and a park tree in a round bed, under a canopy over a head's height", () => {
    expect(skins.length).toBeGreaterThanOrEqual(3);
    for (const skin of skins) {
      const pieces = streetTreePieces(skin);
      const park = skin.includes("park");
      expect(pieces[0]![2], `${skin} first piece`).toBe(MAT.HAY);
      expect(boundsOf(pieces[0]!).max.y * TREE_SCALE, `${skin} pit`).toBeLessThanOrEqual(PIT_TOP_MAX);
      expect(boundsOf(pieces[0]!).max.x * TREE_SCALE >= BED_MIN_HALF, `${skin} round bed`).toBe(park);
      const leaves = pieces.filter((piece) => piece[2] === MAT.CONIFER_FOLIAGE);
      const ivy = leaves.filter((piece) => boundsOf(piece).max.y * TREE_SCALE <= IVY_TOP_MAX);
      if (park) expect(ivy.length, `${skin} ivy`).toBe(0);
      else expect(ivy.length, `${skin} ivy`).toBeGreaterThanOrEqual(IVY_LUMPS);
      for (const lump of ivy) {
        const middle = boundsOf(lump).getCenter(new THREE.Vector3());
        expect(hypot2(middle.x, middle.z) * TREE_SCALE, `${skin} ivy reach`).toBeLessThanOrEqual(IVY_REACH);
      }
      for (const lump of leaves.filter((piece) => !ivy.includes(piece))) expect(boundsOf(lump).min.y * TREE_SCALE, `${skin} canopy`).toBeGreaterThan(CANOPY_FROM);
    }
  });

  it("when each kind's wood is read, then it reaches up into the canopy (a young tree's bare trunk ended 0.6 m under its lowest leaves: they hung in the air)", () => {
    for (const skin of skins) {
      const pieces = streetTreePieces(skin);
      const woodTop = Math.max(...pieces.filter((piece) => piece[2] === MAT.TREE_BARK).map((piece) => boundsOf(piece).max.y * TREE_SCALE));
      const middles = pieces.filter((piece) => piece[2] === MAT.CONIFER_FOLIAGE).map((piece) => boundsOf(piece).getCenter(new THREE.Vector3()).y * TREE_SCALE);
      const lowestLeaf = Math.min(...middles.filter((height) => height > IVY_TOP_MAX));
      expect(woodTop - lowestLeaf, `${skin}: how far (m) its wood reaches past the middle of its lowest leaves`).toBeGreaterThan(IN_THE_LEAVES);
    }
  });

  it("when each kind's collider is read at each drawn size, then it is a post no wider than the drawn trunk's root and no lower than the highest drawn leaf", () => {
    for (const skin of skins) {
      const pieces = streetTreePieces(skin);
      const lowestBark = pieces.find((piece) => piece[2] === MAT.TREE_BARK)!;
      const highestLeaf = Math.max(...pieces.filter((piece) => piece[2] === MAT.CONIFER_FOLIAGE).map((piece) => boundsOf(piece).max.y * TREE_SCALE));
      for (const variation of SIZE_VARIATIONS) {
        const style = `${skin}:north:${variation}`;
        const size = treeOf({ prefab: PREFAB.tree, style })!.scale;
        const trunk = propColliders([{ prefab: PREFAB.tree, x: 0, y: 0, z: 0, yaw: 0, sx: TREE_SCALE, sy: TREE_SCALE, sz: TREE_SCALE, style }]);
        expect(trunk.length, `${style} colliders`).toBe(1);
        expect(trunk[0]!.r, `${style} post radius (m)`).toBeLessThanOrEqual(boundsOf(lowestBark).max.z * TREE_SCALE * size + EPSILON);
        expect(trunk[0]!.top, `${style} post top (m)`).toBeGreaterThanOrEqual(highestLeaf * size - EPSILON);
      }
    }
  });

  it("when a car falls from the highest leaf of the largest plane, then it falls as it does with no tree", () => {
    const style = "street-tree:plane:north:15";
    const pieces = streetTreePieces("street-tree:plane");
    const crown = Math.max(...pieces.filter((piece) => piece[2] === MAT.CONIFER_FOLIAGE).map((piece) => boundsOf(piece).max.y * TREE_SCALE)) * treeOf({ prefab: PREFAB.tree, style })!.scale;
    const bare = fallFrom(crown, undefined, false);
    const withTree = fallFrom(crown, style);
    expect(Math.max(...withTree.map((y, at) => Math.abs(y - bare[at]!))), "the most the fall differs from free fall (m)").toBeLessThan(FREE_FALL_SLACK);
  });

  it("when every street tree of the course is placed, then no part of it a walker can meet lies in the sidewalk's clear path and no part nears a bay's front", () => {
    const bayFront = -(lots.geometry.setback + lots.geometry.houseDepth / 2 - drawnHalf(lots.geometry.houseDepth)) + BAY.out;
    for (const tree of placed) {
      const face = faceAt(lots, tree.x, tree.z, TRUNK_FACE_REACH)!;
      const where = `${treeOf(tree)!.skin} at ${tree.x.toFixed(1)},${tree.z.toFixed(1)}`;
      eachVertex(tree, (x, height, z) => {
        if (inClearPath(lots, x, z, EPSILON)) expect(height, `${where} over the clear path`).toBeGreaterThanOrEqual(HEADROOM);
        expect(outOf(face, x, z), `${where} against the house`).toBeGreaterThanOrEqual(bayFront + BAY_CLEARANCE);
      });
    }
  });

  it("when every park tree is placed, then no part of it under head height lies on a path, in the plaza, on the court or over a bench, lamp, bin or the pavilion", () => {
    const index = lots.blocks.findIndex((block) => block.column === PARK_BLOCK.column && block.row === PARK_BLOCK.row);
    const block = lots.blocks[index]!;
    const paths = lots.paths.filter((path) => path.block === index);
    const dressing = parkProps(lots).filter((prop) => prop.prefab !== PREFAB.hoopFence && prop.prefab !== PREFAB.plaza);
    expect(parkPlaced.length).toBeGreaterThan(0);
    for (const tree of parkPlaced) {
      const where = `${treeOf(tree)!.skin} at ${tree.x.toFixed(1)},${tree.z.toFixed(1)}`;
      eachVertex(tree, (x, height, z) => {
        if (height >= HEADROOM) return;
        for (const path of paths) expect(distanceToPath(path, x, z), `${where} on a path`).toBeGreaterThanOrEqual(PATH_CLEAR);
        expect(hypot2(x - block.centreX, z - block.centreZ), `${where} in the plaza`).toBeGreaterThanOrEqual(PLAZA_RADIUS);
        const onCourt = Math.abs(x - (block.centreX + PARK.courtOffsetX)) < PARK.courtLength / 2 && Math.abs(z - (block.centreZ + PARK.courtOffsetZ)) < PARK.courtWidth / 2;
        expect(onCourt, `${where} on the court`).toBe(false);
        for (const prop of dressing) expect(hypot2(x - prop.x, z - prop.z), `${where} over ${prop.prefab}`).toBeGreaterThanOrEqual(prop.prefab === PREFAB.pavilion ? PAVILION_CLEAR : PROP_CLEAR);
      });
    }
  });
});

describe("given a street tree's crown", () => {
  it("when it is built, then it is drawn on the leaf material, and a lump made into leaf cards is two triangles a card, each reading one atlas cell of its species, every corner's normal pointing out from the lump's middle", () => {
    const leaves = new THREE.MeshBasicMaterial();
    const mats = { ...plainMaterials(new THREE.MeshBasicMaterial()), leaves };
    for (const skin of skins) expect(prefabParts(PREFAB.tree, mats, skin)[0]!.material, skin).toBe(leaves);
    const pieces = cardPieces([0, 5, 0, 2, 1.5, 2, 0x336633], 7, 30, 1.2, "linden");
    expect(pieces.length, "cards").toBe(30);
    for (const [geometry] of pieces) {
      expect(geometry.index!.count / 3, "triangles a card").toBe(2);
      const position = geometry.getAttribute("position");
      const normal = geometry.getAttribute("normal");
      const uv = geometry.getAttribute("uv");
      for (let at = 0; at < position.count; at++) {
        const [x, y, z] = [position.getX(at), position.getY(at) - 5, position.getZ(at)];
        const cell = LEAF_CELLS.linden.some(([u0, v0, du, dv]) => uv.getX(at) >= u0 - EPSILON && uv.getX(at) <= u0 + du + EPSILON && uv.getY(at) >= v0 - EPSILON && uv.getY(at) <= v0 + dv + EPSILON);
        expect(cell, "uv inside one atlas cell of the linden").toBe(true);
        expect(normal.getX(at) * x + normal.getY(at) * y + normal.getZ(at) * z, "normal points out from the lump's middle").toBeGreaterThan(0);
        expect((x / 2) ** 2 + (y / 1.5) ** 2 + (z / 2) ** 2, "corner inside the lump").toBeLessThanOrEqual(1.001);
      }
    }
  });

  it("when each kind's tree is built, then it is at most 450 triangles and at least 20 of its pieces are leaf cards", () => {
    const triangles = (pieces: Piece[]): number => pieces.reduce((n, [g]) => n + (g.index ? g.index.count : g.getAttribute("position").count) / 3, 0);
    for (const skin of skins) {
      const pieces = streetTreePieces(skin);
      expect(triangles(pieces), `${skin} triangles`).toBeLessThanOrEqual(450);
      expect(pieces.filter((piece) => piece[2] === MAT.CONIFER_FOLIAGE).length, `${skin} leaf cards`).toBeGreaterThanOrEqual(20);
    }
  });
});

describe("given the street trees drawn as instances", () => {
  it("when the course's trees are made into meshes, then each kind is one draw group whatever its facing, and each instance carries its own facing and size", () => {
    const meshes: THREE.InstancedMesh[] = [];
    const material = new THREE.MeshBasicMaterial();
    const tumble = new PropTumble(
      allPlaced,
      plainMaterials(material),
      (mesh) => void meshes.push(mesh),
      () => false,
      (tree) => treeOf(tree)?.skin ?? null,
      treeOf,
    );
    expect(meshes.length).toBe(skins.length);
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    for (const [index, tree] of allPlaced.entries()) {
      const pose = treeOf(tree)!;
      const mesh = tumble["meshes"][tumble["cell"][index]!]![0]!;
      mesh.getMatrixAt(tumble["slot"][index]!, matrix);
      matrix.decompose(new THREE.Vector3(), turn, scale);
      const yaw = 2 * detAtan2(turn.y, turn.w);
      expect(detCos(yaw), `facing ${index}`).toBeCloseTo(detCos(tree.yaw + pose.yaw), ROTATION_DIGITS);
      expect(detSin(yaw), `facing ${index}`).toBeCloseTo(detSin(tree.yaw + pose.yaw), ROTATION_DIGITS);
      expect(scale.x, `size ${index}`).toBeCloseTo(tree.sx * pose.scale, ROTATION_DIGITS);
    }
    expect(new Set(allPlaced.map((tree) => treeOf(tree)!.yaw.toFixed(3))).size).toBeGreaterThan(skins.length);
  });
});
