import * as THREE from "three";
import type { FurnishingKind } from "../../world/openworld/interior-kinds.ts";
import { BLACK, GOLD, INSET, part, post, PROUD, TRIM, WHITE, type Maker } from "./kit-parts.ts";
import { strokeText } from "./stroke-text.ts";

const CANDLE = 0xffd79a;
const SHADE = 0xe08a4a;
const FRINGE = 0xf0c46a;
/** A drape's folds, lit and in shadow. */
const FOLDS = [0x8e1a2c, 0x6b1222] as const;
const CARPET = 0x7a1626;
const FOLD = 0.16;

/** A desk with a panelled gold front, a bell, a book and a small lamp on it; whoever receives stands at its back. */
const reception: Maker = (piece, look, _kind, out) => {
  const front = piece.depth / 2;
  const top = piece.height;
  out.solid.push([part(piece.depth, top - TRIM, piece.width, 0, 0, 0), look.wood], [part(piece.depth + INSET, TRIM, piece.width + INSET, 0, top - TRIM, 0), GOLD]);
  for (let panel = 0; panel < 3; panel++) out.solid.push([part(PROUD, top - 0.35, piece.width / 3 - INSET, front + PROUD / 2, 0.15, (panel - 1) * (piece.width / 3)), CARPET]);
  out.solid.push([part(0.26, 0.03, 0.36, -0.06, top, 0.1), WHITE], [post(0.02, 0.05, top, top + 0.06, 0.12, -0.3), GOLD], [post(0.02, 0.06, top, top + 0.24, 0, -0.62), GOLD]);
  out.glow.push([post(0.06, 0.13, top + 0.24, top + 4 * INSET, 0, -0.62), SHADE]);
};

/** An upright piano, its lid up, two candles on it. */
const piano: Maker = (piece, look, _kind, out) => {
  const front = piece.depth / 2;
  const stick = piece.height + TRIM + INSET;
  out.solid.push([part(0.34, piece.height, piece.width, -front + 0.17, 0, 0), BLACK], [part(piece.depth, 0.1, piece.width, 0, 0.62, 0), BLACK], [part(0.36, TRIM, piece.width + TRIM, -front + 0.17, piece.height, 0), look.wood]);
  for (const side of [-1, 1]) {
    out.solid.push([part(0.08, 0.62, 0.08, front - 0.06, 0, side * (piece.width / 2 - 0.06)), BLACK], [part(0.24, 0.1, 0.05, front - 0.14, 0.72, side * (piece.width / 2 - 0.03)), BLACK], [post(0.03, 0.04, piece.height + TRIM, stick, -front + 0.17, side * 0.5), GOLD]);
    out.glow.push([post(0.012, 0.016, stick, stick + INSET, -front + 0.17, side * 0.5), CANDLE]);
  }
  out.solid.push([part(0.16, 0.02, piece.width - 3 * TRIM, front - INSET, 0.72, 0), WHITE]);
  for (let key = 0; key < 18; key++) if (key % 7 !== 2 && key % 7 !== 6) out.solid.push([part(0.09, 0.015, 0.03, front - 0.155, 0.74, (key - 8.5) * 0.072), BLACK]);
  out.solid.push([part(0.02, 0.22, 0.4, -front + 0.36, 0.82, 0), WHITE]);
};

/** Two rings of candles on a gold stem, hung from the ceiling. */
const chandelier: Maker = (piece, _look, _kind, out) => {
  out.solid.push([post(0.015, 0.015, 0.2, piece.height), GOLD], [post(0.03, 0.09, 0.08, 0.22), GOLD]);
  for (const [radius, y, candles] of [[piece.width / 2 - 0.06, 0.16, 8], [piece.width / 4, 0.4, 5]] as const) {
    out.solid.push([new THREE.TorusGeometry(radius, 0.018, 5, 20).rotateX(Math.PI / 2).translate(0, y, 0), GOLD]);
    for (let candle = 0; candle < candles; candle++) {
      const turn = (candle / candles) * Math.PI * 2;
      const [x, z] = [Math.cos(turn) * radius, Math.sin(turn) * radius];
      out.solid.push([post(0.03, 0.015, y, y + 0.03, x, z), GOLD]);
      out.glow.push([post(0.012, 0.02, y + 0.03, y + 0.13, x, z), CANDLE]);
    }
    out.solid.push([part(radius * 2, 0.015, 0.02, 0, y, 0), GOLD], [part(0.02, 0.015, radius * 2, 0, y, 0), GOLD]);
  }
};

/** A standing lamp under a wide shade with a fringe. */
const fringeLamp: Maker = (piece, _look, _kind, out) => {
  const top = piece.height;
  out.solid.push([post(0.13, 0.16, 0, 0.04), GOLD], [post(0.015, 0.02, 0.04, top - 0.3), GOLD]);
  out.glow.push([new THREE.CylinderGeometry(0.1, 0.23, 0.26, 12, 1, true).translate(0, top - 0.13, 0), SHADE], [new THREE.CylinderGeometry(0.23, 0.235, 0.07, 12, 1, true).translate(0, top - 0.295, 0), FRINGE]);
};

const sconce: Maker = (piece, _look, _kind, out) => {
  const back = -piece.depth / 2;
  out.solid.push([part(0.02, 0.22, 0.09, back + 0.01, 0, 0), GOLD], [part(0.09, 0.02, 0.02, back + 0.06, 0.08, 0), GOLD]);
  out.glow.push([post(0.04, 0.07, 0.1, 0.24, back + 0.1, 0), SHADE]);
};

/** Heavy cloth in folds under a gold pelmet. */
const drape: Maker = (piece, _look, _kind, out) => {
  const folds = Math.max(2, Math.round(piece.width / FOLD));
  const wide = piece.width / folds;
  for (let fold = 0; fold < folds; fold++) out.solid.push([part(piece.depth * (fold % 2 === 0 ? 0.9 : 0.55), piece.height - INSET, wide, 0, 0, (fold + 0.5) * wide - piece.width / 2), FOLDS[fold % 2]!]);
  out.solid.push([part(piece.depth, 3 * TRIM, piece.width + TRIM, 0, piece.height - 3 * TRIM, 0), GOLD]);
};

/** A carpet with a gold border. */
const rug: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), GOLD], [part(piece.depth - 2 * INSET, PROUD, piece.width - 2 * INSET, 0, piece.height, 0), CARPET]);
};

/** A framed landscape: sky, hills and a lake. */
const picture: Maker = (piece, _look, _kind, out) => {
  const [wide, high] = [piece.width - 2 * TRIM, piece.height - 2 * TRIM];
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), GOLD]);
  for (const [y, share, colour] of [[0, 0.25, 0x2f4a3a], [0.25, 0.2, 0x5f8296], [0.45, 0.18, 0x54694a], [0.63, 0.37, 0xd9b98a]] as const) out.solid.push([part(PROUD, share * high, wide, piece.depth / 2 + PROUD / 2, TRIM + y * high, 0), colour]);
};

/** A shut panelled door with its number in brass (`Furnishing.label`). */
const roomDoor: Maker = (piece, look, _kind, out) => {
  const front = piece.depth / 2;
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), GOLD], [part(PROUD, piece.height - INSET, piece.width - 3 * TRIM, front + PROUD / 2, 0.02, 0), look.wood]);
  for (const [y, high] of [[0.18, 0.72], [1.02, 0.42]] as const) out.solid.push([part(PROUD, high, piece.width - 4 * INSET, front + PROUD, y, 0), look.trim]);
  out.solid.push([part(0.05, 0.03, 0.12, front + TRIM, 0.95, piece.width / 2 - 0.18), GOLD], ...strokeText(piece.label ?? "", 0.12, 0.16, 0.022, front + 2 * PROUD).map((stroke): [THREE.BufferGeometry, number] => [stroke.translate(0, 1.6, 0), GOLD]));
};

/** Six brass letter boxes on a board, a name card on each. */
const mailBoxes: Maker = (piece, look, _kind, out) => {
  const front = piece.depth / 2;
  const [wide, high] = [piece.width / 3, piece.height / 2];
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), look.wood]);
  for (let box = 0; box < 6; box++) {
    const [y, z] = [Math.floor(box / 3) * high, ((box % 3) - 1) * wide];
    out.solid.push([part(PROUD, high - 0.04, wide - 0.03, front + PROUD / 2, y + 0.02, z), GOLD], [part(PROUD, 0.012, wide - 0.08, front + PROUD, y + high - 0.07, z), BLACK], [part(PROUD, 0.03, 0.09, front + PROUD, y + 0.06, z), WHITE]);
  }
};

export const PARLOR_MAKERS = { reception, piano, chandelier, fringeLamp, sconce, drape, rug, picture, roomDoor, mailBoxes } as const satisfies Partial<Record<FurnishingKind, Maker>>;
