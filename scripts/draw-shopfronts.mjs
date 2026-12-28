/**
 * Draws the pictures of the shop fronts no photograph gives with a doorway where the room behind it has one: `storefront.png` (a timber shopfront under the `shops` style's stucco storeys), `garage.png` (a glazed
 * sectional door under the `warehouse` style's brick) and `supermarket.png` (a glass front with a sliding door under the supermarket's own storey). `pack-facades.mjs <folder>` then packs them as it packs any other.
 *
 *   node scripts/draw-shopfronts.mjs <folder>
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { mulberry32 } from "../src/game/world/placements.ts";
import { SHOPFRONT } from "../src/game/world/openworld/interior-kinds.ts";
import { DOOR_PANELS, GARAGE_GLASS, GLASS, GROUND_TOP, LOT_FRONT, MARGIN, MARKET_FRONT, MARKET_GLASS, MARKET_WINDOWS, PIER_FROM, STOREFRONT_GLASS, UPPER, WIDTH } from "./draw-shopfronts-lib.mjs";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const [folder] = process.argv.slice(2);
if (folder === undefined) throw new Error("usage: draw-shopfronts.mjs <folder>");
mkdirSync(resolve(folder), { recursive: true });

/** A shipped strip's layer edge (px), and the picture's whole width. */
const LAYER = 256;
const ACROSS = WIDTH + 2 * MARGIN;
const DOOR = SHOPFRONT.laundry[0];
const SLIDING_DOOR = SHOPFRONT.market[0];
/** The fascia the shop's sign hangs on runs from here to the band's top (m). */
const FASCIA_FROM = 2.85;

/** The canvas of a front whose cornice (the strip's rows `corniceRows` of its cornice layer) and storey are the shipped `style`'s, `bays` of its bays across. */
async function upperStoreys(front, style, bays, corniceRows) {
  const image = await loadImage(join(root, `public/facades/${style}-albedo.webp`));
  const strip = createCanvas(image.width, image.height);
  const pixels = strip.getContext("2d");
  pixels.drawImage(image, 0, 0);
  // An open style's windows are packed half clear (`FACADE_ALPHA`): drawn whole here, or packing this picture again would fade them.
  const whole = pixels.getImageData(0, 0, image.width, image.height);
  for (let alpha = 3; alpha < whole.data.length; alpha += 4) whole.data[alpha] = 255;
  pixels.putImageData(whole, 0, 0);
  const canvas = createCanvas(ACROSS, front.height);
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  const bay = WIDTH / bays;
  for (let at = -1; at <= bays; at++) {
    g.drawImage(strip, 0, 0, LAYER, corniceRows, MARGIN + at * bay, 0, bay, UPPER);
    g.drawImage(strip, 0, LAYER, LAYER, LAYER, MARGIN + at * bay, UPPER, bay, UPPER);
  }
  return { ...front, canvas, g, strip };
}

/** The ground band's wall: the storey's own surface between its windows (its layer's columns up to `columns`), laid across the band and mirrored so no edge shows. */
function wallBand({ g, strip, height: bottom }, columns, rows) {
  const width = columns * 2;
  const height = (rows[1] - rows[0]) * 2;
  for (let y = GROUND_TOP, down = 0; y < bottom; y += height, down++) {
    for (let x = 0, along = 0; x < ACROSS; x += width, along++) {
      g.save();
      g.beginPath();
      g.rect(x, y, width, bottom - y);
      g.clip();
      g.translate(along % 2 === 0 ? x : x + width, down % 2 === 0 ? y : y + height);
      g.scale(along % 2 === 0 ? 1 : -1, down % 2 === 0 ? 1 : -1);
      g.drawImage(strip, 0, LAYER + rows[0], columns, rows[1] - rows[0], 0, 0, width, height);
      g.restore();
    }
  }
}

const fill = (g, [x0, y0, x1, y1], colour) => {
  g.fillStyle = colour;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
};

/** A raised board: its face, a light top and left edge, a dark bottom and right one. */
function board(g, rect, colour, edge = 5) {
  const [x0, y0, x1, y1] = rect;
  fill(g, rect, colour);
  fill(g, [x0, y0, x1, y0 + edge], "rgba(255,255,255,0.22)");
  fill(g, [x0, y0, x0 + edge, y1], "rgba(255,255,255,0.12)");
  fill(g, [x0, y1 - edge, x1, y1], "rgba(0,0,0,0.4)");
  fill(g, [x1 - edge, y0, x1, y1], "rgba(0,0,0,0.25)");
}

/** Glass by day: the sky's grey-blue over a dim room, a slanting reflection across it. */
function glass(g, rects) {
  const [left, top] = [Math.min(...rects.map((rect) => rect[0])), Math.min(...rects.map((rect) => rect[1]))];
  const [right, bottom] = [Math.max(...rects.map((rect) => rect[2])), Math.max(...rects.map((rect) => rect[3]))];
  for (const [x0, y0, x1, y1] of rects) {
    g.save();
    g.beginPath();
    g.rect(x0, y0, x1 - x0, y1 - y0);
    g.clip();
    const sky = g.createLinearGradient(0, top, 0, bottom);
    sky.addColorStop(0, "#9fb6c0");
    sky.addColorStop(0.55, "#6f8791");
    sky.addColorStop(1, "#4d5f66");
    g.fillStyle = sky;
    g.fillRect(left, top, right - left, bottom - top);
    g.fillStyle = "rgba(235,244,247,0.22)";
    for (const [from, wide] of [[0.12, 0.13], [0.3, 0.05], [0.68, 0.1]]) {
      const x = left + from * (right - left);
      const w = wide * (right - left);
      const lean = (bottom - top) * 0.45;
      g.beginPath();
      g.moveTo(x + lean, top);
      g.lineTo(x + lean + w, top);
      g.lineTo(x + w, bottom);
      g.lineTo(x, bottom);
      g.fill();
    }
    g.restore();
  }
}

/** Street dirt: darker toward the pavement, specks all over. */
function weather({ g, scale, height }, seed) {
  const deep = 0.7 * scale;
  const foot = g.createLinearGradient(0, height - deep, 0, height);
  foot.addColorStop(0, "rgba(40,34,28,0)");
  foot.addColorStop(1, "rgba(40,34,28,0.35)");
  g.fillStyle = foot;
  g.fillRect(0, height - deep, ACROSS, deep);
  const random = mulberry32(seed);
  for (let speck = 0; speck < 900; speck++) {
    g.fillStyle = random() < 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.07)";
    g.fillRect(random() * ACROSS, GROUND_TOP + random() * (height - GROUND_TOP), 2 + random() * 5, 2 + random() * 4);
  }
}

/** What the lot-wide fronts have: the doorway's frame and transom, the stone at the wall's foot and the pier's own shadow line. */
function doorAndPier({ g, rect }, frame) {
  const jamb = 0.09;
  const [from, to] = [DOOR.centre - DOOR.width / 2, DOOR.centre + DOOR.width / 2];
  board(g, rect(from - jamb, to + jamb, 0, GLASS.head + 0.08), frame);
  glass(g, [rect(from + 0.03, to - 0.03, DOOR.top + 0.16, GLASS.head)]);
  fill(g, rect(from, to, 0.05, 0.05 + DOOR.top), "#2b3338");
  board(g, rect(PIER_FROM, 3, 0, 0.32), "#a49c8e");
}

async function drawStorefront() {
  const front = await upperStoreys(LOT_FRONT, "shops", 2, 80);
  const { g, rect } = front;
  wallBand(front, 46, [20, 236]);
  const frame = "#24302f";
  const inner = "#2f3e3c";
  board(g, rect(-3, PIER_FROM, 0, FASCIA_FROM + 0.05), frame, 6);
  board(g, rect(GLASS.from - 0.06, GLASS.to + 0.06, 0.12, GLASS.sill - 0.06), inner);
  for (let panel = 0; panel < 3; panel++) {
    const width = (GLASS.to - GLASS.from) / 3;
    board(g, rect(GLASS.from + panel * width + 0.08, GLASS.from + (panel + 1) * width - 0.08, 0.2, GLASS.sill - 0.14), frame, 4);
  }
  board(g, rect(GLASS.from - 0.08, GLASS.to + 0.08, GLASS.sill - 0.06, GLASS.sill), "#51625f", 3);
  glass(g, STOREFRONT_GLASS);
  doorAndPier(front, inner);
  board(g, rect(-3, 3, FASCIA_FROM, 3.95), "#1f2a29", 6);
  board(g, rect(-3, 3, 3.84, 4), "#6f6a5e", 6);
  weather(front, 11);
  return front.canvas;
}

async function drawGarage() {
  const front = await upperStoreys(LOT_FRONT, "warehouse", 2, 44);
  const { g, rect } = front;
  wallBand(front, 60, [100, 250]);
  const steel = "#7d8589";
  board(g, rect(GLASS.from - 0.12, GLASS.to + 0.12, 0, GLASS.head + 0.16), "#4b4f51", 7);
  board(g, rect(GLASS.from, GLASS.to, 0.02, GLASS.head), steel);
  const height = (GLASS.head - GLASS.sill) / DOOR_PANELS.rows;
  for (let seam = 0; seam <= DOOR_PANELS.rows; seam++) fill(g, rect(GLASS.from, GLASS.to, GLASS.sill + seam * height - 0.012, GLASS.sill + seam * height + 0.012), "#3b4144");
  for (const up of [0.2, 0.36]) fill(g, rect(GLASS.from + 0.06, GLASS.to - 0.06, up, up + 0.02), "rgba(0,0,0,0.3)");
  glass(g, GARAGE_GLASS);
  doorAndPier(front, "#1f4f8f");
  board(g, rect(-3, 3, FASCIA_FROM + 0.02, FASCIA_FROM + 0.2), "#5c6064", 6);
  weather(front, 23);
  return front.canvas;
}

async function drawMarket() {
  const front = await upperStoreys(MARKET_FRONT, "supermarket", 1, LAYER);
  const { g, rect } = front;
  const { from, to, head } = MARKET_GLASS;
  board(g, rect(-6, 6, 0, 4), "#e6dcc8", 3);
  for (const side of [-1, 1]) {
    board(g, rect(Math.min(side * from, side * to) - 0.08, Math.max(side * from, side * to) + 0.08, 0.3, head + 0.08), "#6d7579", 3);
    glass(g, MARKET_WINDOWS.slice(side === -1 ? 0 : 3, side === -1 ? 3 : 6));
    board(g, rect(side * 5.9 - 0.95, side * 5.9 + 0.95, 0, head + 0.1), "#cfc4ae", 3);
  }
  board(g, rect(-6, 6, 0, 0.3), "#8f8a80", 3);
  const half = SLIDING_DOOR.width / 2;
  board(g, rect(-half - 0.12, half + 0.12, 0, head + 0.08), "#4f575b", 3);
  glass(g, [rect(-half + 0.04, half - 0.04, SLIDING_DOOR.top + 0.12, head)]);
  fill(g, rect(-half, half, 0.05, 0.05 + SLIDING_DOOR.top), "#2b3338");
  board(g, rect(-6, 6, FASCIA_FROM, 3.92), "#2f9a45", 4);
  board(g, rect(-6, 6, FASCIA_FROM - 0.06, FASCIA_FROM + 0.06), "#f2f3ee", 3);
  board(g, rect(-6, 6, 3.86, 4), "#f2f3ee", 3);
  weather(front, 31);
  return front.canvas;
}

for (const [name, draw] of Object.entries({ storefront: drawStorefront, garage: drawGarage, supermarket: drawMarket })) {
  writeFileSync(join(resolve(folder), `${name}.png`), (await draw()).toBuffer("image/png"));
  console.log(`${name}.png`);
}
