import { detCos, detSin } from "../kernel/physics-core.js";
import * as THREE from "three";
import { once } from "../kernel/scalar.ts";
import { mulberry32 } from "../world/placements.ts";

type SpraySpecies = "plane" | "linden" | "young" | "cherry";
export type LeafSpecies = SpraySpecies | "needle" | "palm";
const SPRAYS: readonly SpraySpecies[] = ["plane", "linden", "young", "cherry"];
/** Column by column: the broadleaves' sprays, a spruce's hanging boughs (two that tile sideways), a date palm's feather frond and a fan palm's leaf. */
const SPECIES: readonly LeafSpecies[] = [...SPRAYS, "needle", "palm"];
const CELL = 256;
const ROWS = 2;
const GUTTER = 6;
const WIDTH = CELL * SPECIES.length;
const HEIGHT = CELL * ROWS;
/** Leaves in a cell, a leaf's width as a share of the cell, and its outline: 5 a lobed leaf, 1 an oval, 0 a round petal. */
const SHAPE: Record<SpraySpecies, { count: number; size: number; lobes: number }> = {
  plane: { count: 34, size: 0.16, lobes: 5 },
  linden: { count: 46, size: 0.13, lobes: 1 },
  young: { count: 60, size: 0.11, lobes: 1 },
  cherry: { count: 96, size: 0.05, lobes: 0 },
};
/** A cherry's spray has this many green leaves under its petals, each this wide a share of the cell. */
const CHERRY_LEAVES = 6;
const CHERRY_LEAF_SIZE = 0.11;
/** An oval leaf's half-width as a share of its length. */
const OVAL_WIDTH = 0.4;

/** Each species' two atlas cells as uv rects `[u0, v0, du, dv]` (v up), the clear gutter left out. */
export const LEAF_CELLS: Record<LeafSpecies, readonly (readonly [number, number, number, number])[]> = Object.fromEntries(
  SPECIES.map((species, column) => [
    species,
    [0, 1].map((row) => [(column * CELL + GUTTER) / WIDTH, 1 - ((row + 1) * CELL - GUTTER) / HEIGHT, (CELL - 2 * GUTTER) / WIDTH, (CELL - 2 * GUTTER) / HEIGHT] as const),
  ] as const),
) as Record<LeafSpecies, (readonly [number, number, number, number])[]>;

function leafPath(ctx: CanvasRenderingContext2D, width: number, lobes: number): void {
  ctx.beginPath();
  if (lobes === 0) ctx.arc(0, 0, width / 2, 0, Math.PI * 2);
  else if (lobes === 1) ctx.ellipse(0, 0, width * OVAL_WIDTH, width / 2, 0, 0, Math.PI * 2);
  else
    for (let point = 0; point < lobes * 2; point++) {
      const radius = point % 2 === 0 ? width / 2 : width * 0.28;
      const angle = (point * Math.PI) / lobes;
      if (point === 0) ctx.moveTo(detSin(angle) * radius, -detCos(angle) * radius);
      else ctx.lineTo(detSin(angle) * radius, -detCos(angle) * radius);
    }
  ctx.closePath();
}

/** One spray in the cell whose corner is (x0, y0): twigs from the middle, then leaves scattered through a disc, so the cell's edge is ragged and clear. */
function drawSpray(ctx: CanvasRenderingContext2D, x0: number, y0: number, species: SpraySpecies, seed: number): void {
  const random = mulberry32(seed);
  const reach = CELL / 2 - GUTTER;
  const { count, size, lobes } = SHAPE[species];
  const under = species === "cherry" ? CHERRY_LEAVES : 0;
  ctx.save();
  ctx.translate(x0 + CELL / 2, y0 + CELL / 2);
  ctx.strokeStyle = "rgb(70,70,70)";
  ctx.lineWidth = 3;
  for (let twig = 0; twig < 5; twig++) {
    const angle = random() * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(detCos(angle) * reach * 0.8, detSin(angle) * reach * 0.8);
    ctx.stroke();
  }
  for (let leaf = 0; leaf < under + count; leaf++) {
    const green = leaf < under;
    const width = (green ? CHERRY_LEAF_SIZE : size) * CELL;
    const shape = green ? 1 : lobes;
    const angle = random() * Math.PI * 2;
    const out = Math.sqrt(random()) * (reach - width / 2);
    const grey = 150 + Math.floor(random() * 105);
    ctx.save();
    ctx.translate(detCos(angle) * out, detSin(angle) * out);
    ctx.rotate(random() * Math.PI * 2);
    ctx.fillStyle = `rgb(${grey},${grey},${grey})`;
    leafPath(ctx, width, shape);
    ctx.fill();
    if (shape !== 0) {
      ctx.strokeStyle = `rgb(${grey - 50},${grey - 50},${grey - 50})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -width / 2);
      ctx.lineTo(0, width / 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

const greyOf = (level: number): string => `rgb(${Math.round(level)},${Math.round(level)},${Math.round(level)})`;

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, width: number, level: number): void {
  ctx.strokeStyle = greyOf(level);
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

/** Boughs a needle cell holds, a bough's length and the length of its needles (texels), and how far a bough hangs off plumb (rad). */
const BOUGHS = { count: 64, length: 74, needle: 17, spread: 0.5 } as const;
/** A bough's stem against its needles' brightness, and how much shorter and brighter its needles are at the tip than at the root. */
const STEM_SHADE = 0.6;
const NEEDLE_TAPER = 0.65;
const TIP_LIGHT = 0.4;

/** One bough hanging from (x, y): needles down both sides, shorter and paler toward the tip. */
function drawBough(ctx: CanvasRenderingContext2D, x: number, y: number, lean: number, level: number): void {
  const [dx, dy] = [detSin(lean), detCos(lean)];
  line(ctx, x, y, x + dx * BOUGHS.length, y + dy * BOUGHS.length, 4, level * STEM_SHADE);
  for (let along = 0; along < BOUGHS.length; along += 5) {
    const share = along / BOUGHS.length;
    const reach = BOUGHS.needle * (1 - NEEDLE_TAPER * share);
    for (const side of [-0.7, 0.7]) line(ctx, x + dx * along, y + dy * along, x + dx * along + detSin(lean + side) * reach, y + dy * along + detCos(lean + side) * reach, 3.4, level * (0.72 + TIP_LIGHT * share));
  }
}

/** A side of a spruce's tier: boughs in rows from the closed top down to a ragged foot, the upper rows over the lower, repeating sideways at the cell's inner width. */
function drawNeedles(ctx: CanvasRenderingContext2D, x0: number, y0: number, seed: number): void {
  const random = mulberry32(seed);
  const period = CELL - 2 * GUTTER;
  const deepest = CELL - GUTTER - BOUGHS.length - BOUGHS.needle;
  ctx.fillStyle = greyOf(72);
  ctx.fillRect(x0 - GUTTER, y0 + GUTTER, CELL + 2 * GUTTER, deepest * 0.8);
  for (let bough = 0; bough < BOUGHS.count; bough++) {
    const rise = 1 - bough / BOUGHS.count;
    const x = random() * period;
    const y = GUTTER + deepest * Math.min(1, rise + 0.12 * random());
    const lean = (random() * 2 - 1) * BOUGHS.spread;
    const level = 120 + 90 * random();
    for (const wrap of [-period, 0, period]) if (x + wrap > -2 * BOUGHS.needle && x + wrap < CELL + 2 * BOUGHS.needle) drawBough(ctx, x0 + GUTTER + x + wrap, y0 + y, lean, level);
  }
}

/** A feather frond from its root at the cell's foot to its tip: leaflets off both sides of the rib, longest a third of the way up. */
function drawFeather(ctx: CanvasRenderingContext2D, x0: number, y0: number, seed: number): void {
  const random = mulberry32(seed);
  const [middle, foot, length] = [x0 + CELL / 2, y0 + CELL - GUTTER, CELL - 2 * GUTTER];
  for (let share = 0.1; share < 0.985; share += 0.026) {
    const reach = (CELL / 2 - GUTTER) * Math.min(1, share * 3.2) * Math.sqrt(1 - share * 0.86);
    for (const side of [-1, 1]) {
      const [x1, y1] = [middle + side * reach * 0.95, foot - length * share - reach * 0.5 * (1 - share)];
      line(ctx, middle, foot - length * share, x1, Math.max(y0 + GUTTER, y1), 5, 150 + 90 * random());
    }
  }
  line(ctx, middle, foot, middle, y0 + GUTTER + 4, 5, 235);
}

/** A fan palm's leaf on its stem from the cell's foot: stiff fingers round a hub, each split from its neighbours toward the tip. */
function drawFan(ctx: CanvasRenderingContext2D, x0: number, y0: number, seed: number): void {
  const random = mulberry32(seed);
  const [x, y] = [x0 + CELL / 2, y0 + CELL * 0.55];
  line(ctx, x, y0 + CELL - GUTTER, x, y, 7, 190);
  const fingers = 23;
  for (let finger = 0; finger < fingers; finger++) {
    const angle = ((finger / (fingers - 1)) * 2 - 1) * 2.35;
    const length = (CELL * 0.45 - GUTTER) * (0.86 + 0.14 * random());
    const level = 140 + 100 * random();
    const at = (out: number, turn: number): [number, number] => [x + detSin(angle + turn) * out, y - detCos(angle + turn) * out];
    ctx.fillStyle = greyOf(level);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(...at(length * 0.62, -0.115));
    ctx.lineTo(...at(length, 0));
    ctx.lineTo(...at(length * 0.62, 0.115));
    ctx.closePath();
    ctx.fill();
  }
}

/** The trees' leaves: one canvas, a column a species, two variants each, brightness only (the vertex colour tints it), alpha 0 or 1. Made once, in a page. */
export const leafAtlas = once((): THREE.CanvasTexture => {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  const [needle, palm] = [SPECIES.indexOf("needle") * CELL, SPECIES.indexOf("palm") * CELL];
  for (let row = 0; row < ROWS; row++) drawNeedles(ctx, needle, row * CELL, needle + row);
  // The boughs run over their cells' sides so that they tile: what lies past them goes.
  ctx.clearRect(0, 0, needle, HEIGHT);
  ctx.clearRect(palm, 0, WIDTH - palm, HEIGHT);
  for (const [column, species] of SPRAYS.entries()) for (let row = 0; row < ROWS; row++) drawSpray(ctx, column * CELL, row * CELL, species, column * ROWS + row + 1);
  drawFeather(ctx, palm, 0, 1);
  drawFan(ctx, palm, CELL, 1);
  const image = ctx.getImageData(0, 0, WIDTH, HEIGHT);
  for (let at = 3; at < image.data.length; at += 4) image.data[at] = image.data[at]! < 128 ? 0 : 255;
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
});
