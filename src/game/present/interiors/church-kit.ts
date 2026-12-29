import * as THREE from "three";
import type { FurnishingKind } from "../../world/openworld/interior-kinds.ts";
import { GOLD, INSET, part, post, PROUD, STEEL, TRIM, WHITE, type Maker } from "./kit-parts.ts";

const WAX = 0xf3ead2;
const FLAME = 0xffc86a;
const LINEN = 0xf0ece0;
const LEAD = 0x23262c;
const SOUP = 0xb5652b;
/** The panes of a stained window, bottom to top and in turn. */
const PANES = [0x2d56c4, 0xb42a3a, 0xd89a2e, 0x2f8a5a, 0x6a3aa8] as const;

/** How far the altar's cloth hangs over its front, and the cross worked on it: its foot over the cloth's hem and where its arm crosses (m). */
const CLOTH_DROP = 0.4;
const CLOTH_CROSS = 0.34;
const CLOTH_ARM = 0.2;
/** An iron rod's thickness, the pulpit's foot, and the thickness of the book rest and the book on it (m). */
const ROD = 0.03;
const PULPIT_FOOT = 0.3;
const BOOK_REST = 0.06;
/** The round light over a stained window's two lancets takes this much of its height; the lead between the panes is this wide (m). */
const ROUND_LIGHT = 1.3;
const LEADING = 0.05;
/** A column's shaft as a share of its base's radius. */
const SHAFT = 0.72;
/** The organ's case is this deep from the wall (m). */
const ORGAN_CASE = 0.72;
/** The font's rim round its water (m). */
const FONT_RIM = 0.08;
/** The cross's arms are at this share of its height. */
const CROSS_ARMS = 0.66;
/** A roof beam's depth, and a brace's length down the wall and out along the beam (m). */
const BEAM = 0.3;
const BRACE_DOWN = 0.95;
const BRACE_OUT = 0.8;
/** The soup pot's height (m). */
const POT = 0.3;

/** A long oak bench with a panelled back, a shelf for the hymn books behind it. */
const pew: Maker = (piece, look, _kind, out) => {
  const back = -piece.depth / 2;
  out.solid.push([part(piece.depth - INSET, 0.05, piece.width, 0.02, 0.41, 0), look.wood], [part(TRIM, piece.height - 0.12, piece.width, back + TRIM / 2, 0.12, 0), look.wood], [part(0.09, TRIM, piece.width, back + 0.03, piece.height - TRIM, 0), look.wood], [part(0.12, 0.03, piece.width - INSET, back - 0.03, 0.62, 0), look.wood]);
  for (const side of [-1, 1]) out.solid.push([part(piece.depth, 0.72, TRIM, 0, 0, side * (piece.width / 2 - TRIM / 2)), look.wood]);
};

/** A stone table under a white cloth, two candles and a book on it. */
const altar: Maker = (piece, look, _kind, out) => {
  const top = piece.height;
  const front = piece.depth / 2;
  out.solid.push([part(piece.depth - INSET, top - TRIM, piece.width - INSET, 0, 0, 0), look.trim], [part(piece.depth, TRIM, piece.width, 0, top - TRIM, 0), LINEN], [part(PROUD, CLOTH_DROP, 0.9, front, top - CLOTH_DROP, 0), LINEN], [part(PROUD, 0.26, 0.05, front + PROUD, top - CLOTH_CROSS, 0), GOLD], [part(PROUD, 0.05, 0.18, front + PROUD, top - CLOTH_ARM, 0), GOLD], [part(0.3, 0.05, 0.42, 0, top, 0), look.fabric]);
  for (const side of [-1, 1]) {
    out.solid.push([post(0.025, 0.07, top, top + 0.22, 0, side * 1.05), GOLD], [post(0.022, 0.022, top + 0.22, top + 0.5, 0, side * 1.05), WAX]);
    out.glow.push([post(0.004, 0.016, top + 0.5, top + 0.57, 0, side * 1.05), FLAME]);
  }
};

/** A panelled box to speak from, its book rest toward the pews. */
const pulpit: Maker = (piece, look, _kind, out) => {
  const [radius, top] = [piece.width / 2, piece.height];
  out.solid.push([new THREE.CylinderGeometry(radius, radius * 0.8, top - PULPIT_FOOT, 8).translate(0, (top + PULPIT_FOOT) / 2, 0), look.wood], [new THREE.CylinderGeometry(0.16, 0.26, PULPIT_FOOT, 8).translate(0, PULPIT_FOOT / 2, 0), look.trim], [new THREE.CylinderGeometry(radius + ROD, radius + ROD, TRIM, 8).translate(0, top - TRIM / 2, 0), look.wood], [part(0.3, ROD, 0.42, radius - INSET, top + ROD, 0), look.accent], [part(0.24, 0.02, 0.34, radius - INSET, top + BOOK_REST, 0), WHITE]);
};

/** Three rising rows of votive candles in an iron stand. */
const candleRack: Maker = (piece, _look, _kind, out) => {
  for (const side of [-1, 1]) out.solid.push([part(0.03, 0.75, 0.03, 0, 0, side * (piece.width / 2 - TRIM)), LEAD]);
  for (let row = 0; row < 3; row++) {
    const [x, y] = [0.13 - row * 0.13, 0.7 + row * 0.13];
    out.solid.push([part(0.11, 0.02, piece.width, x, y, 0), LEAD]);
    for (let candle = 0; candle < 7; candle++) {
      const z = (candle - 3) * (piece.width / 7.4);
      out.solid.push([part(0.045, 0.07, 0.045, x, y + 0.02, z), WAX]);
      if ((candle * 3 + row * 5) % 4 !== 0) out.glow.push([part(0.018, 0.04, 0.018, x, y + 0.09, z), FLAME]);
    }
  }
};

/** Two lancets of colored panes in lead under a round light, on the inner side of the wall. */
const stainedGlass: Maker = (piece, _look, _kind, out) => {
  const half = piece.width / 4;
  const straight = piece.height - ROUND_LIGHT;
  out.solid.push([part(0.02, straight + 0.12, piece.width + 0.1, -0.02, -0.06, 0), LEAD]);
  const rows = 7;
  for (const side of [-1, 1]) {
    for (let row = 0; row < rows; row++) {
      for (const half2 of [-1, 1]) out.glow.push([part(0.02, straight / rows - 0.05, half - 0.1, 0.01, (row * straight) / rows + 0.02, side * half + (half2 * (half - 0.04)) / 2), PANES[(row * 2 + (side + half2 + 2)) % PANES.length]!]);
    }
    const point = new THREE.CircleGeometry(half - LEADING, 3, Math.PI / 2);
    out.glow.push([point.rotateY(Math.PI / 2).translate(0.02, straight + 0.2, side * half), PANES[(side + 3) % PANES.length]!]);
  }
  out.solid.push([new THREE.TorusGeometry(0.4, 0.035, 5, 14).rotateY(Math.PI / 2).translate(0, piece.height - 0.48, 0), LEAD]);
  for (let petal = 0; petal < 6; petal++) out.glow.push([new THREE.CircleGeometry(0.13, 6).rotateY(Math.PI / 2).translate(0.02, piece.height - 0.48 + Math.sin((petal * Math.PI) / 3) * 0.23, Math.cos((petal * Math.PI) / 3) * 0.23), PANES[petal % PANES.length]!]);
};

/** An iron lantern on a rod from the roof. */
const lantern: Maker = (piece, _look, _kind, out) => {
  const [wide, body] = [piece.width, 0.55];
  out.solid.push([part(0.03, piece.height - body, 0.03, 0, body, 0), LEAD], [part(wide, TRIM, wide, 0, body - TRIM, 0), LEAD], [part(wide, TRIM, wide, 0, 0, 0), LEAD]);
  for (const x of [-1, 1]) for (const z of [-1, 1]) out.solid.push([part(0.03, body, 0.03, x * (wide / 2 - 0.03), 0, z * (wide / 2 - 0.03)), LEAD]);
  out.glow.push([part(wide - 0.12, body - 3 * TRIM, wide - 0.12, 0, 1.5 * TRIM, 0), FLAME]);
};

/** A square-based stone column up to the roof. */
const pillar: Maker = (piece, look, _kind, out) => {
  const radius = piece.width / 2;
  out.solid.push([part(piece.depth, 0.5, piece.width, 0, 0, 0), look.trim], [post(radius * SHAFT, radius * SHAFT, 0.5, piece.height - 0.5), look.wall], [part(piece.depth, 0.5, piece.width, 0, piece.height - 0.5, 0), look.trim]);
};

/** The console with its keys, and the pipes over it, tallest at the sides. */
const organ: Maker = (piece, look, _kind, out) => {
  const back = -piece.depth / 2;
  out.solid.push([part(0.7, 2, piece.width, back + 0.35, 0, 0), look.wood], [part(0.35, 0.8, 1.5, 0.3, 0, 0), look.wood], [part(0.3, 0.03, 1.3, 0.3, 0.8, 0), WHITE], [part(ORGAN_CASE, INSET, piece.width + TRIM, back + ORGAN_CASE / 2, 2, 0), look.accent]);
  const pipes = 15;
  for (let pipe = 0; pipe < pipes; pipe++) {
    const off = Math.abs(pipe - (pipes - 1) / 2) / ((pipes - 1) / 2);
    out.solid.push([new THREE.CylinderGeometry(0.075, 0.075, 1.7 + 1.7 * off, 7, 1).translate(back + 0.4, 2.1 + (1.7 + 1.7 * off) / 2, (pipe - (pipes - 1) / 2) * 0.19), pipe % 2 === 0 ? GOLD : STEEL]);
  }
};

/** A stone basin on a foot. */
const font: Maker = (piece, look, _kind, out) => {
  const radius = piece.width / 2;
  out.solid.push([new THREE.CylinderGeometry(radius, radius * 0.6, 0.35, 8).translate(0, piece.height - 0.175, 0), look.trim], [new THREE.CylinderGeometry(0.15, 0.3, piece.height - 0.35, 8).translate(0, (piece.height - 0.35) / 2, 0), look.trim], [new THREE.CylinderGeometry(radius - FONT_RIM, radius - FONT_RIM, 0.01, 8).translate(0, piece.height + 0.006, 0), 0x6f9fb4]);
};

const cross: Maker = (piece, look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, 0.16, 0, 0, 0), look.wood], [part(piece.depth, 0.16, piece.width, 0, piece.height * CROSS_ARMS, 0), look.wood]);
};

/** A beam across the nave under the roof, two braces from the walls. */
const roofTruss: Maker = (piece, look, _kind, out) => {
  const [half, top] = [piece.width / 2, piece.height];
  out.solid.push([part(piece.depth, BEAM, piece.width, 0, top - BEAM, 0), look.wood]);
  for (const side of [-1, 1]) {
    out.solid.push([part(piece.depth, top - BEAM, 0.2, 0, 0, side * (half - INSET)), look.wood], [new THREE.BoxGeometry(piece.depth - INSET, 0.2, 1.9).rotateX(side * (Math.PI / 4)).translate(0, top - BRACE_DOWN, side * (half - BRACE_OUT)), look.wood]);
  }
};

/** A folding table with the soup pot, bowls and bread. */
const soupTable: Maker = (piece, look, _kind, out) => {
  const top = piece.height;
  out.solid.push([part(piece.depth, TRIM, piece.width, 0, top - TRIM, 0), look.wood], [post(0.19, 0.17, top, top + POT, 0, -0.3), STEEL], [post(0.17, 0.17, top + POT, top + POT + 0.01, 0, -0.3), SOUP], [part(0.16, 0.1, 0.32, -0.12, top, 0.42), look.wood]);
  for (const side of [-1, 1]) out.solid.push([part(piece.depth - INSET, top - TRIM, 0.04, 0, 0, side * (piece.width / 2 - INSET)), STEEL]);
  for (let bowl = 0; bowl < 3; bowl++) out.solid.push([post(0.08, 0.05, top + bowl * 0.045, top + bowl * 0.045 + 0.06, 0.12, 0.1), WHITE]);
};

export const CHURCH_MAKERS = { pew, altar, pulpit, candleRack, stainedGlass, lantern, pillar, organ, font, cross, roofTruss, soupTable } as const satisfies Partial<Record<FurnishingKind, Maker>>;
