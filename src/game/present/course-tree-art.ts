import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { FAN_PALM_LOOK } from "../world/constants.ts";
import type { CourseTreeSkin } from "../world/course-trees.ts";
import { LEAF_CELLS, type LeafSpecies } from "./leaf-atlas.ts";
import { cyl, type Piece } from "./prefab-pieces.ts";
import { BLOSSOMS, cardPieces, LINDEN_LEAVES, PLANE_LEAVES, rod, YOUNG_LEAVES, type Limb, type Lump } from "./street-trees.ts";

/**
 * The race courses' trees at prop scale 1, from the city's leaf cards: broadleaves whose crowns come down to car height (the `tree` prop's collider has its crown from 1.4 m up, so there are leaves where a car meets it),
 * a spruce of needle skirts and a fan palm in its skirt of dead fronds, and the date palm of the `palm` prop.
 */

/** A crown's leaf cards: how many, and a card's edge (m). */
type Cards = readonly [count: number, edge: number];
/** A broadleaf: a trunk of one bark that ends in the top lump, limbs, a canopy whose first lump hangs low round the trunk, and its leaf cards near and far. */
type Broadleaf = { trunk: readonly [height: number, root: number, tip: number]; bark: number; limbs: readonly Limb[]; canopy: readonly Lump[]; near: Cards; far: Cards; species: LeafSpecies };

const BROADLEAVES: Readonly<Record<"linden" | "plane" | "birch" | "cherry", Broadleaf>> = {
  linden: {
    trunk: [8, 0.24, 0.07], bark: 0x5a4c3e, species: "linden",
    limbs: [[1.5, 5.8, 0.6, 0.1, 0.05], [-1.4, 6.6, -0.7, 0.1, 0.05]],
    canopy: [
      [0, 3.2, 0, 1.9, 1.7, 1.9, LINDEN_LEAVES[4]],
      [0.5, 5.3, 0.3, 2.8, 2.2, 2.8, LINDEN_LEAVES[0]],
      [-0.5, 6.7, -0.4, 2.7, 2.1, 2.7, LINDEN_LEAVES[1]],
      [0.1, 8.5, 0, 2, 1.8, 2, LINDEN_LEAVES[3]],
    ],
    near: [72, 1.9], far: [18, 3.1],
  },
  plane: {
    trunk: [8.4, 0.27, 0.08], bark: 0xa39a7e, species: "plane",
    limbs: [[1.7, 6.2, 0.8, 0.12, 0.06], [-1.6, 6.8, -0.9, 0.12, 0.06]],
    canopy: [
      [0, 3.4, 0, 2, 1.8, 2, PLANE_LEAVES[3]],
      [1.2, 5.9, 0.6, 2.7, 2.2, 2.7, PLANE_LEAVES[0]],
      [-1.1, 6.6, -0.7, 2.7, 2.2, 2.7, PLANE_LEAVES[1]],
      [0.1, 8.9, 0.1, 2.5, 2, 2.5, PLANE_LEAVES[5]],
    ],
    near: [76, 2], far: [18, 3.3],
  },
  birch: {
    trunk: [8.4, 0.14, 0.04], bark: 0xd8d4c8, species: "young",
    limbs: [[0.7, 6.2, 0.4, 0.05, 0.02]],
    canopy: [
      [0, 3.3, 0, 1.5, 1.6, 1.5, YOUNG_LEAVES[2]],
      [0.2, 5.4, 0.1, 1.7, 1.8, 1.7, YOUNG_LEAVES[0]],
      [-0.1, 7.6, 0, 1.3, 1.7, 1.3, YOUNG_LEAVES[1]],
    ],
    near: [48, 1.5], far: [14, 2.4],
  },
  cherry: {
    trunk: [4.6, 0.18, 0.07], bark: 0x4d3832, species: "cherry",
    limbs: [[1, 4.4, 0.5, 0.09, 0.04], [-0.9, 4.6, -0.6, 0.09, 0.04]],
    canopy: [
      [0, 2.9, 0, 1.8, 1.3, 1.8, BLOSSOMS[3]],
      [0.9, 4.2, 0.4, 1.9, 1.3, 1.9, BLOSSOMS[0]],
      [-0.8, 4.4, -0.5, 1.9, 1.3, 1.9, BLOSSOMS[1]],
      [0, 5.6, 0, 1.6, 1.1, 1.6, BLOSSOMS[2]],
    ],
    near: [60, 1.5], far: [15, 2.4],
  },
};
const TRUNK_SIDES = { near: 6, far: 3 } as const;
const LIMB_SIDES = 4;
/** How far (m) a trunk goes on under its foot, so none hangs over a slope. */
const ROOTS = 0.2;

function broadleafPieces(look: keyof typeof BROADLEAVES, far: boolean): Piece[] {
  const tree = BROADLEAVES[look];
  const [height, root, tip] = tree.trunk;
  const [count, edge] = far ? tree.far : tree.near;
  const pieces: Piece[] = [[cyl(tip, root, -ROOTS, height, far ? TRUNK_SIDES.far : TRUNK_SIDES.near, true), tree.bark, MAT.TREE_BARK]];
  if (!far) {
    // A limb leaves the trunk two thirds of the way up to its tip.
    for (const [x, y, z, limbRoot, limbTip] of tree.limbs) pieces.push([rod(new THREE.Vector3(0, (y * 2) / 3, 0), new THREE.Vector3(x, y, z), limbRoot, limbTip, LIMB_SIDES), tree.bark, MAT.TREE_BARK]);
  }
  // Cards by what a lump shows of itself, not by what it holds: the small low one is as thick as the crown over it.
  const area = (lump: Lump): number => lump[3] * lump[4];
  const whole = tree.canopy.reduce((sum, lump) => sum + area(lump), 0);
  for (const [index, lump] of tree.canopy.entries()) pieces.push(...cardPieces(lump, index + 1, Math.max(2, Math.round((count * area(lump)) / whole)), edge, tree.species));
  return pieces;
}

/** A ring of hanging boughs or dead fronds: a cone's side from (`top` radius, `y1`) down to (`foot` radius, `y0`), one atlas cell a side. */
type Skirt = readonly [y0: number, y1: number, foot: number, top: number, colour: number];

function skirtPiece([y0, y1, foot, top, colour]: Skirt, sides: number, turn: number): Piece {
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let side = 0; side < sides; side++) {
    const [u0, v0, du, dv] = LEAF_CELLS.needle[side % 2]!;
    for (const end of [0, 1]) {
      const angle = turn + (2 * Math.PI * (side + end)) / sides;
      const [x, z] = [detSin(angle), detCos(angle)];
      position.push(x * foot, y0, z * foot, x * top, y1, z * top);
      // Lit as a round bough that faces the sky: outward and half up.
      for (let row = 0; row < 2; row++) normal.push(x * 0.89, 0.45, z * 0.89);
      uv.push(u0 + du * end, v0, u0 + du * end, v0 + dv);
    }
    const first = side * 4;
    index.push(first, first + 2, first + 1);
    if (top > 0) index.push(first + 1, first + 2, first + 3);
  }
  return leafPiece(position, normal, uv, index, colour);
}

function leafPiece(position: number[], normal: number[], uv: number[], index: number[], colour: number): Piece {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return [geometry, colour, MAT.CONIFER_FOLIAGE];
}

const NEEDLES = [0x35592f, 0x416a37, 0x4b763d] as const;
/** The spruce's tiers, foot to tip, inside the `tree` collider's steps to a hand's width. */
const SPRUCE: readonly Skirt[] = [
  [1.35, 3, 1.55, 0.9, NEEDLES[0]],
  [2.3, 3.95, 1.3, 0.72, NEEDLES[1]],
  [3.2, 4.8, 1.12, 0.56, NEEDLES[0]],
  [4.1, 5.6, 0.9, 0.4, NEEDLES[1]],
  [5, 6.4, 0.66, 0.22, NEEDLES[2]],
  [5.85, 7.15, 0.42, 0, NEEDLES[2]],
];
const SPRUCE_FAR: readonly Skirt[] = [
  [1.35, 4.2, 1.55, 0.7, NEEDLES[0]],
  [3.2, 5.8, 1.12, 0.36, NEEDLES[1]],
  [5, 7.15, 0.7, 0, NEEDLES[2]],
];
const SPRUCE_SIDES = { near: 8, far: 5 } as const;
/** Each tier is turned this much (rad) on from the one under it, so no two seams line up. */
const TIER_TURN = 0.55;

function sprucePieces(far: boolean): Piece[] {
  const [tiers, sides] = far ? [SPRUCE_FAR, SPRUCE_SIDES.far] : [SPRUCE, SPRUCE_SIDES.near];
  return [
    [cyl(0.1, 0.24, -ROOTS, 2.6, far ? TRUNK_SIDES.far : TRUNK_SIDES.near, true), 0x5a4030, MAT.TREE_BARK],
    ...tiers.map((tier, at) => skirtPiece(tier, sides, at * TIER_TURN)),
  ];
}

/** A point of a frond's spine: how far out (m) from the crown's middle and how high. */
type Spine = readonly (readonly [out: number, y: number])[];

/** A frond `wide` m across along `spine`, turned `angle` about the crown's axis at (`x`, 0), reading one palm cell root to tip. */
function frondPiece(spine: Spine, wide: number, angle: number, x: number, cell: 0 | 1, colour: number): Piece {
  const [u0, v0, du, dv] = LEAF_CELLS.palm[cell]!;
  const [sin, cos] = [detSin(angle), detCos(angle)];
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const [at, [out, y]] of spine.entries()) {
    for (const side of [-0.5, 0.5]) {
      position.push(x + sin * out + cos * side * wide, y, cos * out - sin * side * wide);
      normal.push(sin * 0.45, 0.89, cos * 0.45);
      uv.push(u0 + du * (side + 0.5), v0 + (dv * at) / (spine.length - 1));
    }
    if (at === 0) continue;
    const first = at * 2 - 2;
    index.push(first, first + 1, first + 2, first + 2, first + 1, first + 3);
  }
  return leafPiece(position, normal, uv, index, colour);
}

/** `count` fronds of one form round the crown, the first turned `from` (rad). */
type Whorl = { spine: Spine; count: number; from: number; wide: number; colour: number };
const whorlPieces = ({ spine, count, from, wide, colour }: Whorl, x: number, cell: 0 | 1): Piece[] => Array.from({ length: count }, (_, at) => frondPiece(spine, wide, from + (2 * Math.PI * at) / count, x, cell, colour));

const FAN_TRUNK = 0x9a8d78;
const DEAD_FRONDS = 0xa58a5c;
const FAN_SKIRTS: readonly Skirt[] = [
  [4.9, 6.2, 0.62, 0.5, DEAD_FRONDS],
  [5.7, 7, 0.78, 0.3, DEAD_FRONDS],
];
const FAN_WHORLS: readonly Whorl[] = [
  { spine: [[0.1, 7], [1, 9.2]], count: 5, from: 0, wide: 2.3, colour: 0x5f7f45 },
  { spine: [[0.1, 7], [2.1, 8.3]], count: 7, from: 0.3, wide: 2.3, colour: 0x547340 },
  { spine: [[0.1, 6.9], [2.2, 6.5]], count: 7, from: 0.75, wide: 2.1, colour: 0x4a673a },
];
/** The young palms at an old one's foot, as in an oasis: the leaves a car meets where the `tree` collider's crown stands. */
const FAN_OFFSHOOTS: readonly Whorl[] = [
  { spine: [[0.15, 0.8], [0.85, 2.7]], count: 5, from: 0.2, wide: 1.5, colour: 0x64854a },
  { spine: [[0.15, 0.8], [1.45, 2]], count: 6, from: 0.6, wide: 1.5, colour: 0x547340 },
];
const FAN_SIDES = { near: 7, far: 4 } as const;

function fanPalmPieces(far: boolean): Piece[] {
  return [
    [cyl(0.18, 0.27, -ROOTS, 7, far ? TRUNK_SIDES.far : TRUNK_SIDES.near, true), FAN_TRUNK, MAT.PALM_TRUNK],
    // Far off, one skirt and one whorl of each crown.
    ...FAN_SKIRTS.slice(far ? 1 : 0).map((skirt, at) => skirtPiece(skirt, far ? FAN_SIDES.far : FAN_SIDES.near, at * TIER_TURN)),
    ...[FAN_WHORLS, FAN_OFFSHOOTS].flatMap((whorls) => whorls.filter((_, at) => !far || at === 1)).flatMap((whorl) => whorlPieces(whorl, 0, 1)),
  ];
}

/** The trunk of the `palm` prop leans this far (rad) to local +x, as its collider's drums do. */
const DATE_LEAN = 0.08;
const DATE_HEIGHT = 8.2;
const DATE_WHORLS: readonly Whorl[] = [
  { spine: [[0, 8.1], [1.3, 8.45], [2.4, 7.95], [3.15, 6.75]], count: 9, from: 0, wide: 1.25, colour: 0x5c7a42 },
  { spine: [[0, 8.05], [1.1, 7.95], [2, 7.2], [2.5, 6.3]], count: 8, from: 0.35, wide: 1.2, colour: 0x4d6a38 },
  { spine: [[0, 7.9], [0.75, 7.3], [1.05, 6.3]], count: 5, from: 0.1, wide: 1, colour: 0x8f8050 },
];

/** The `palm` prop: a date palm, its leaning trunk inside its collider's drums and its arching fronds inside the crown's disc. */
export function datePalmPieces(): Piece[] {
  const top = DATE_HEIGHT * detSin(DATE_LEAN);
  return [
    [cyl(0.15, 0.27, 0, DATE_HEIGHT, TRUNK_SIDES.near, true).rotateZ(-DATE_LEAN), 0x6b5842, MAT.PALM_TRUNK],
    ...DATE_WHORLS.flatMap((whorl) => whorlPieces(whorl, top, 0)),
  ];
}

/** The pieces of the course tree `skin` names at prop scale 1; none: the spruce, the `tree` prop's own look. */
export function courseTreePieces(skin: CourseTreeSkin | null): Piece[] {
  const [, look, distance] = skin?.split(":") ?? [];
  const far = distance !== undefined;
  if (look === "linden" || look === "plane" || look === "birch" || look === "cherry") return broadleafPieces(look, far);
  return look === FAN_PALM_LOOK ? fanPalmPieces(far) : sprucePieces(far);
}
