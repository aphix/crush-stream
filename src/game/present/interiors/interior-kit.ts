import { FURNISHING, ROOM_LOOK, type Furnishing, type FurnishingKind } from "../../world/openworld/interior-kinds.ts";
import { CELL_ROW } from "../../world/openworld/openworld-cells.ts";
import { LADDER } from "../../world/openworld/openworld-roofs.ts";
import type { InteriorKind } from "../../world/openworld/walk-graph.ts";
import { copyOf, templateOf, BLACK, GLASS, INSET, part, post, PROUD, STEEL, TRIM, WHITE, type Look, type Maker, type Parts } from "./kit-parts.ts";
import * as THREE from "three";
import { once } from "../../kernel/scalar.ts";
import { detCos, detSin } from "../../kernel/physics-core.js";
import { CHURCH_MAKERS } from "./church-kit.ts";
import { NIGHT_MAKERS } from "./night-kit.ts";
import { picture } from "./room-screens.ts";
import { PARLOR_MAKERS } from "./parlor-kit.ts";
import { SHOP_MAKERS } from "./shop-kit.ts";
import { STUDIO_MAKERS } from "./studio-kit.ts";

const FOLIAGE = 0x2f6b3a;
const SLATE = 0x24382f;
const SCREEN_LIGHT = 0x9fd0ff;
const LAMP_LIGHT = 0xffe0a3;
/** A TV's black edge round its picture (m). */
const BEZEL = 0.03;
/** The depth of a pool table's apron and how far a leg stands below it, a gondola upright's share of its depth, and a panel's setback from a cabinet's top (m). */
const APRON = 0.3;
const UPRIGHT_SHARE = 0.4;
const PANEL_SETBACK = 0.2;
/** Product bands on gondolas and bottle shelves. */
const PRODUCTS = [0x2f6b3a, 0xc0392b, 0xe0c040, 0x2b5ea8, 0xd98a2b] as const;
/** A gondola's product bands stop this far (m) short of both ends of their upright: end faces flush with it fight for the depth buffer. */
const BAND_END_CLEAR = 0.005;

const counter: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height - TRIM, piece.width, 0, 0, 0), look.wood], [part(piece.depth + TRIM, 0.05, piece.width + TRIM, 0.03, piece.height - TRIM, 0), look.accent]);
  if (piece.serves) out.solid.push([part(0.35, 0.25, 0.4, -0.05, piece.height, piece.width / 4), BLACK]);
};

const backShelf: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.wood]);
  for (let row = 0; row < 3; row++) out.solid.push([part(0.08, 0.28, piece.width - INSET, piece.depth / 2 + 0.03, 0.5 + row * 0.6, 0), PRODUCTS[row % PRODUCTS.length]!]);
};

const gondola: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, 0.2, piece.width, 0, 0, 0), BLACK], [part(piece.depth * UPRIGHT_SHARE, piece.height, piece.width - TRIM, 0, 0.2, 0), look.trim]);
  for (let shelf = 0; shelf < 4; shelf++) out.solid.push([part(piece.depth, 0.22, piece.width - TRIM - 2 * BAND_END_CLEAR, 0, 0.35 + shelf * 0.38, 0), PRODUCTS[shelf % PRODUCTS.length]!]);
};

const fridge: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), WHITE], [part(0.03, piece.height - PANEL_SETBACK, piece.width - INSET, piece.depth / 2, 0.1, 0), GLASS]);
};

const cabinet: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height - 0.04, piece.width, 0, 0, 0), look.wood], [part(piece.depth + TRIM, 0.04, piece.width, 0, piece.height - 0.04, 0), look.trim]);
};

const stove: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), STEEL], [part(piece.depth - TRIM, 0.02, piece.width - TRIM, 0, piece.height, 0), BLACK]);
};

const sink: Maker = (piece, look, kind, out) => {
  cabinet(piece, look, kind, out);
  out.solid.push([part(piece.depth - 0.2, 0.02, piece.width - 0.3, 0, piece.height, 0), STEEL], [part(0.05, 0.25, 0.05, -piece.depth / 2 + 0.1, piece.height, 0), STEEL]);
};

const table: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, 0.05, piece.width, 0, piece.height - TRIM, 0), look.wood]);
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) out.solid.push([part(0.05, piece.height - TRIM, 0.05, end * (piece.depth / 2 - 0.06), 0, side * (piece.width / 2 - 0.06)), look.wood]);
  }
};

const desk: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, 0.04, piece.width, 0, piece.height - 0.04, 0), look.wood], [part(0.03, piece.height - PANEL_SETBACK, piece.width - INSET, -piece.depth / 2 + 0.05, 0.1, 0), look.trim]);
  for (const side of [-1, 1]) out.solid.push([part(piece.depth - TRIM, piece.height - 0.04, 0.04, 0, 0, side * (piece.width / 2 - 0.03)), look.trim]);
  out.solid.push([part(0.04, 0.32, 0.55, -0.12, piece.height + INSET, 0), BLACK], [part(0.15, 0.1, 0.2, -0.12, piece.height, 0), BLACK]);
  out.glow.push([part(0.01, 0.28, 0.5, -0.095, piece.height + INSET, 0), SCREEN_LIGHT]);
};

const bed: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, 0.3, piece.width, 0, 0, 0), look.wood], [part(piece.depth - INSET, 0.22, piece.width - INSET, 0, 0.3, 0), look.fabric], [part(0.06, 0.9, piece.width, -piece.depth / 2, 0, 0), look.wood]);
  for (const side of piece.kind === "singleBed" ? [0] : [-1, 1]) out.solid.push([part(0.4, 0.1, 0.55, -piece.depth / 2 + 0.35, 0.52, side * piece.width * 0.22), WHITE]);
};

const blackboard: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(0.03, piece.height, piece.width, 0, 0, 0), look.wood], [part(0.02, piece.height - 0.13, piece.width - 0.13, 0.02, 0.065, 0), SLATE], [part(0.08, 0.03, piece.width - 0.41, 0.05, -0.02, 0), look.wood]);
  const chalkLines = [[1.5, 0.86, 0.6], [1.1, 0.62, 0.8], [0.6, 0.4, -0.9]] as const;
  for (const [width, up, across] of chalkLines) out.solid.push([part(0.005, 0.03, width, 0.034, up, across), WHITE]);
};

const dresser: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.wood]);
  for (let drawer = 0; drawer < 3; drawer++) out.solid.push([part(0.02, 0.2, piece.width - INSET, piece.depth / 2, 0.15 + drawer * 0.25, 0), look.trim]);
};

const bathtub: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height - TRIM, piece.width, 0, 0, 0), WHITE], [part(piece.depth - INSET, 0.02, piece.width - INSET, 0, piece.height - TRIM, 0), GLASS]);
  for (const side of [-1, 1]) {
    out.solid.push([part(piece.depth, 0.05, 0.06, 0, piece.height - TRIM, side * (piece.width / 2 - 0.03)), WHITE], [part(0.06, 0.05, piece.width - INSET, side * (piece.depth / 2 - 0.03), piece.height - TRIM, 0), WHITE]);
  }
};

const toilet: Maker = (_piece, look, _kind, out) => {
  out.solid.push([part(0.45, 0.4, 0.36, 0.1, 0, 0), WHITE], [part(0.45, 0.03, 0.36, 0.1, 0.4, 0), look.trim], [part(0.2, 0.3, 0.38, -0.25, 0.4, 0), WHITE]);
};

const basin: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(0.15, 0.7, 0.15, 0, 0, 0), WHITE], [part(piece.depth, 0.15, piece.width, 0, 0.7, 0), WHITE], [part(0.04, 0.12, 0.04, -piece.depth / 2 + 0.06, 0.85, 0), STEEL]);
};

/** The TV's cabinet: open to the front, its boards this thick (m), a shelf in one half with the cable box on it, a game console in the other. */
const BOARD = 0.03;
const PLINTH = 0.05;
function tvUnitOf({ depth, width, height }: Furnishing): { wood: THREE.BufferGeometry; black: THREE.BufferGeometry; white: THREE.BufferGeometry } {
  const inside = height - PLINTH - 2 * BOARD;
  const floor = PLINTH + BOARD;
  const half = width / 4;
  const wood = [
    part(depth, BOARD, width, 0, PLINTH, 0),
    part(depth + 0.02, BOARD, width + BOARD, 0, height - BOARD, 0),
    // Thicker than a skirting is proud of its wall: their faces would fight for one plane.
    part(BOARD, inside, width - 2 * BOARD, BOARD / 2 - depth / 2, floor, 0),
    ...[BOARD / 2 - width / 2, 0, width / 2 - BOARD / 2].map((z) => part(depth - 0.02, inside, BOARD, 0.01, floor, z)),
    part(depth - PLINTH, 0.02, 2 * half - 2 * BOARD, 0.01, floor + 0.18, -half),
  ];
  return {
    wood: templateOf(wood),
    black: templateOf([part(depth - INSET, PLINTH, width - INSET, 0, 0, 0), part(0.2, 0.05, 0.34, 0.06, floor + 0.2, -half)]),
    white: templateOf([part(0.24, 0.07, 0.3, 0.04, floor, half)]),
  };
}
const tvUnits = new Map<number, ReturnType<typeof tvUnitOf>>();
const tvUnit: Maker = (piece, look, _kind, out) => {
  // Every home's is one size; the width tells one size from another.
  let made = tvUnits.get(piece.width);
  if (made === undefined) tvUnits.set(piece.width, (made = tvUnitOf(piece)));
  out.solid.push([copyOf(made.wood), look.wood], [copyOf(made.black), BLACK], [copyOf(made.white), WHITE]);
};

const screen: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), BLACK]);
  out.glow.push([picture(piece.width - 2 * BEZEL, piece.height - 2 * BEZEL, piece.depth / 2 + PROUD, piece.height / 2), 0xffffff]);
};

/** The computer of a reception desk: at work whenever its lamps are lit, unlike a home's TV. */
const monitor: Maker = (piece, _look, _kind, out) => {
  out.glow.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), SCREEN_LIGHT]);
};

const poolTable: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth - TRIM, 0.2, piece.width - TRIM, 0, piece.height - APRON, 0), look.wood], [part(piece.depth - 0.15, 0.04, piece.width - 0.15, 0, piece.height - TRIM, 0), FOLIAGE]);
  for (const side of [-1, 1]) {
    out.solid.push([part(piece.depth, 0.1, 0.1, 0, piece.height - INSET, side * (piece.width / 2 - 0.05)), look.wood], [part(0.1, 0.1, piece.width, side * (piece.depth / 2 - 0.05), piece.height - INSET, 0), look.wood]);
    for (const end of [-1, 1]) out.solid.push([part(0.12, piece.height - APRON, 0.12, end * (piece.depth / 2 - 0.1), 0, side * (piece.width / 2 - 0.1)), look.wood]);
  }
};

const ladder: Maker = (piece, _look, _kind, out) => {
  const rail = 0.05;
  for (const side of [-1, 1]) out.solid.push([part(rail, piece.height, rail, 0, 0, side * (piece.width - rail) / 2), STEEL]);
  for (let up = LADDER.rung; up < piece.height; up += LADDER.rung) out.solid.push([part(0.035, 0.035, piece.width - rail, 0, up - 0.0175, 0), STEEL]);
};

const hatchway: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.trim], [part(piece.depth - 2 * TRIM, 0.01, piece.width - 2 * TRIM, 0, -0.01, 0), BLACK]);
};

/** Bars this thick stand this far apart (m) between rails, one of them at a door's head. */
const BAR = 0.03;
const BAR_GAP = 0.12;
const BAR_RAIL = 0.06;

const bars: Maker = (piece, _look, _kind, out) => {
  const gaps = Math.round(piece.width / BAR_GAP);
  for (let bar = 0; bar <= gaps; bar++) out.solid.push([part(BAR, piece.height, BAR, 0, 0, (bar / gaps - 0.5) * (piece.width - BAR)), STEEL]);
  const rails = piece.lift > 0 ? [0, piece.height - BAR_RAIL] : [0, CELL_ROW.doorTop, piece.height - BAR_RAIL];
  for (const up of rails) out.solid.push([part(BAR_RAIL, BAR_RAIL, piece.width, 0, up, 0), STEEL]);
};

/** An iron frame on four legs, a thin mattress and a folded blanket. */
const cot: Maker = (piece, look, _kind, out) => {
  const mattress = 0.1;
  const frame = piece.height - mattress;
  for (const end of [-1, 1]) for (const side of [-1, 1]) out.solid.push([part(BAR, frame, BAR, side * (piece.depth / 2 - BAR), 0, end * (piece.width / 2 - BAR)), STEEL]);
  out.solid.push([part(piece.depth, TRIM, piece.width, 0, frame - TRIM, 0), STEEL], [part(piece.depth - TRIM, mattress, piece.width - TRIM, 0, frame, 0), WHITE], [part(piece.depth - INSET, 0.02, piece.width / 3, 0, piece.height, 0), look.fabric]);
};

const jukebox: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.accent]);
  out.glow.push([part(0.02, 0.9, piece.width - 0.15, piece.depth / 2, 0.3, 0), 0xffb347]);
};

const rail: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.trim]);
};

/** Soft seats are this deep (m) before their back cushion, which takes up the rest: whoever sits at the front edge has it at his back. */
const SOFT_SEAT_DEEP = 0.48;

/** Seat furniture: a base, cushions along its width, a back on its far side and arms. */
function upholstered(piece: Furnishing, look: Look, out: Parts, baseHeight: number, withArms: boolean): void {
  const seats = FURNISHING[piece.kind].seats;
  const cushionHeight = FURNISHING[piece.kind].seatHeight - baseHeight;
  out.solid.push([part(piece.depth, baseHeight, piece.width, 0, 0, 0), look.wood]);
  for (let seat = 0; seat < seats; seat++) out.solid.push([part(piece.depth - 0.25, cushionHeight, piece.width / seats - 0.05, 0.12, baseHeight, (seat - (seats - 1) / 2) * (piece.width / seats)), look.fabric]);
  const back = piece.depth - SOFT_SEAT_DEEP;
  out.solid.push([part(back, piece.height - baseHeight, piece.width, (back - piece.depth) / 2, baseHeight, 0), look.fabric]);
  if (withArms) for (const side of [-1, 1]) out.solid.push([part(piece.depth, 0.3, 0.15, 0, baseHeight, side * (piece.width / 2 - 0.075)), look.fabric]);
}

const sofa: Maker = (piece, look, _kind, out) => upholstered(piece, look, out, 0.25, true);
const armchair: Maker = (piece, look, _kind, out) => upholstered(piece, look, out, 0.25, true);

const bench: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, 0.3, piece.width, 0, 0, 0), look.wood], [part(piece.depth - TRIM, 0.16, piece.width - TRIM, 0.02, 0.3, 0), look.fabric], [part(0.1, piece.height - 0.46, piece.width, -piece.depth / 2 + 0.05, 0.46, 0), look.wood]);
};

const stool: Maker = (piece, look, _kind, out) => {
  out.solid.push([post(0.2, 0.2, piece.height - TRIM, piece.height), look.fabric], [post(0.025, 0.025, 0.05, piece.height - TRIM), STEEL], [post(0.17, 0.2, 0, 0.05), STEEL]);
};

const chair: Maker = (_piece, look, _kind, out) => {
  out.solid.push([part(0.45, 0.05, 0.45, 0, 0.41, 0), look.wood], [part(0.04, 0.4, 0.42, -0.205, 0.46, 0), look.wood]);
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) out.solid.push([part(0.04, 0.41, 0.04, end * 0.19, 0, side * 0.19), look.wood]);
  }
};

const deskChair: Maker = (_piece, look, _kind, out) => {
  out.solid.push([part(0.5, 0.08, 0.5, 0, 0.42, 0), look.fabric], [part(0.06, 0.45, 0.46, -0.23, 0.5, 0), look.fabric], [post(0.03, 0.03, 0.08, 0.42), STEEL], [part(0.55, 0.04, 0.06, 0, 0.04, 0), STEEL], [part(0.06, 0.04, 0.55, 0, 0.04, 0), STEEL]);
};

/** A house plant's leaves: how many of each green, the turn from one to the next (rad), and a leaf's half width as a share of its length. */
const LEAVES = 9;
const LEAF_TURN = 2.4;
const LEAF_WIDE = 0.17;
const YOUNG_LEAF = 0x4c9a4a;

/** `LEAVES` leaves round a stem, from `from` (m) up it: each rises out of it, bends over at the middle, where it is widest, and hangs to a point. */
function leaves(from: number, turned: number): THREE.BufferGeometry {
  const corners: number[] = [];
  for (let leaf = 0; leaf < LEAVES; leaf++) {
    const [sin, cos] = [detSin(leaf * LEAF_TURN + turned), detCos(leaf * LEAF_TURN + turned)];
    const root = from + 0.05 * leaf;
    const long = 0.36 - 0.016 * leaf;
    const at = (out: number, up: number, side: number): [number, number, number] => [cos * out * long - sin * side * long, root + up * long, sin * out * long + cos * side * long];
    const [stem, left, right, tip] = [at(0.03, 0, 0), at(0.5, 0.5, LEAF_WIDE), at(0.5, 0.5, -LEAF_WIDE), at(0.95, 0.28, 0)];
    corners.push(...stem, ...left, ...right, ...left, ...tip, ...right);
  }
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(corners, 3));
  geometry.computeVertexNormals();
  return geometry;
}

const plantParts = once(() => ({ pot: templateOf([post(0.17, 0.12, 0, 0.3)]), old: templateOf([post(0.012, 0.018, 0.3, 0.95), leaves(0.34, 0)]), young: leaves(0.4, LEAF_TURN / 2) }));
const plant: Maker = (_piece, _look, _kind, out) => {
  const { pot, old, young } = plantParts();
  out.solid.push([copyOf(pot), 0x8a4b32], [copyOf(old), FOLIAGE], [copyOf(young), YOUNG_LEAF]);
};

const lamp: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(0.02, 0.05, 0.02, 0, piece.height, 0), BLACK]);
  out.glow.push([part(0.4, 0.16, 0.4, 0, 0.12, 0), LAMP_LIGHT]);
};

const MAKERS: Record<FurnishingKind, Maker> = {
  ladder,
  hatchway,
  counter,
  backShelf,
  gondola,
  fridge,
  cabinet,
  stove,
  sink,
  table,
  desk,
  bed,
  singleBed: bed,
  dresser,
  bathtub,
  toilet,
  cot,
  bars,
  basin,
  tvUnit,
  poolTable,
  jukebox,
  rail,
  sofa,
  armchair,
  bench,
  stool,
  chair,
  deskChair,
  plant,
  lamp,
  screen,
  monitor,
  blackboard,
  ...SHOP_MAKERS,
  ...NIGHT_MAKERS,
  ...PARLOR_MAKERS,
  ...STUDIO_MAKERS,
  ...CHURCH_MAKERS,
};

/** One furnishing's pieces in its own frame. */
export function furnishingParts(piece: Furnishing, kind: InteriorKind): Parts {
  const out: Parts = { solid: [], glow: [] };
  MAKERS[piece.kind](piece, ROOM_LOOK[kind], kind, out);
  return out;
}
