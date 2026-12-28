/**
 * Draws the pictures of the shop fronts no photograph gives with a doorway where the room behind it has one: `storefront.png` (a timber shopfront under the `shops` style's stucco storeys) and `garage.png` (a glazed
 * sectional door under the `warehouse` style's brick). `pack-facades.mjs <folder>` then packs them as it packs any other.
 *
 *   node scripts/draw-shopfronts.mjs <folder>
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { mulberry32 } from "../src/game/world/placements.ts";
import { SHOPFRONT } from "../src/game/world/openworld/interior-kinds.ts";
import { DOOR_PANELS, GARAGE_GLASS, GLASS, GROUND_TOP, groundRect, HEIGHT, MARGIN, PIER_FROM, SCALE, STOREFRONT_GLASS, WIDTH } from "./draw-shopfronts-lib.mjs";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const [folder] = process.argv.slice(2);
if (folder === undefined) throw new Error("usage: draw-shopfronts.mjs <folder>");
mkdirSync(resolve(folder), { recursive: true });

/** A shipped strip's layer edge (px). */
const LAYER = 256;
const HALF = WIDTH / 2;
const DOOR = SHOPFRONT.laundry[0];
/** The fascia the shop's sign hangs on runs from here to the band's top (m). */
const FASCIA_FROM = 2.85;

/** The canvas of a front whose cornice (the strip's rows `corniceRows` of its cornice layer) and storey are the shipped `style`'s, two of its bays to the lot. */
async function upperStoreys(style, corniceRows) {
  const strip = await loadImage(join(root, `public/facades/${style}-albedo.webp`));
  const canvas = createCanvas(WIDTH + 2 * MARGIN, HEIGHT);
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  for (let bay = -1; bay < 3; bay++) {
    const x = MARGIN + bay * HALF;
    g.drawImage(strip, 0, 0, LAYER, corniceRows, x, 0, HALF, HALF);
    g.drawImage(strip, 0, LAYER, LAYER, LAYER, x, HALF, HALF, HALF);
  }
  return { canvas, g, strip };
}

/** The ground band's wall: the storey's own surface between its windows (its layer's columns up to `columns`), laid across the band and mirrored so no edge shows. */
function wallBand({ g, strip }, columns, rows) {
  const width = columns * 2;
  const height = (rows[1] - rows[0]) * 2;
  for (let y = GROUND_TOP, down = 0; y < HEIGHT; y += height, down++) {
    for (let x = 0, along = 0; x < WIDTH + 2 * MARGIN; x += width, along++) {
      g.save();
      g.beginPath();
      g.rect(x, y, width, HEIGHT - y);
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
function weather(g, seed) {
  const foot = g.createLinearGradient(0, HEIGHT - 0.7 * SCALE, 0, HEIGHT);
  foot.addColorStop(0, "rgba(40,34,28,0)");
  foot.addColorStop(1, "rgba(40,34,28,0.35)");
  g.fillStyle = foot;
  g.fillRect(0, HEIGHT - 0.7 * SCALE, WIDTH + 2 * MARGIN, 0.7 * SCALE);
  const random = mulberry32(seed);
  for (let speck = 0; speck < 900; speck++) {
    g.fillStyle = random() < 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.07)";
    g.fillRect(random() * (WIDTH + 2 * MARGIN), GROUND_TOP + random() * (HEIGHT - GROUND_TOP), 2 + random() * 5, 2 + random() * 4);
  }
}

/** What both fronts have: the doorway's frame and transom, the stone at the wall's foot and the pier's own shadow line. */
function doorAndPier(g, frame) {
  const jamb = 0.09;
  const [from, to] = [DOOR.centre - DOOR.width / 2, DOOR.centre + DOOR.width / 2];
  board(g, groundRect(from - jamb, to + jamb, 0, GLASS.head + 0.08), frame);
  glass(g, [groundRect(from + 0.03, to - 0.03, DOOR.top + 0.16, GLASS.head)]);
  fill(g, groundRect(from, to, 0.05, 0.05 + DOOR.top), "#2b3338");
  board(g, groundRect(PIER_FROM, 3, 0, 0.32), "#a49c8e");
}

async function drawStorefront() {
  const front = await upperStoreys("shops", 80);
  const { g } = front;
  wallBand(front, 46, [20, 236]);
  const frame = "#24302f";
  const inner = "#2f3e3c";
  board(g, groundRect(-3, PIER_FROM, 0, FASCIA_FROM + 0.05), frame, 6);
  board(g, groundRect(GLASS.from - 0.06, GLASS.to + 0.06, 0.12, GLASS.sill - 0.06), inner);
  for (let panel = 0; panel < 3; panel++) {
    const width = (GLASS.to - GLASS.from) / 3;
    board(g, groundRect(GLASS.from + panel * width + 0.08, GLASS.from + (panel + 1) * width - 0.08, 0.2, GLASS.sill - 0.14), frame, 4);
  }
  board(g, groundRect(GLASS.from - 0.08, GLASS.to + 0.08, GLASS.sill - 0.06, GLASS.sill), "#51625f", 3);
  glass(g, STOREFRONT_GLASS);
  doorAndPier(g, inner);
  board(g, groundRect(-3, 3, FASCIA_FROM, 3.95), "#1f2a29", 6);
  board(g, groundRect(-3, 3, 3.84, 4), "#6f6a5e", 6);
  weather(g, 11);
  return front.canvas;
}

async function drawGarage() {
  const front = await upperStoreys("warehouse", 44);
  const { g } = front;
  wallBand(front, 60, [100, 250]);
  const steel = "#7d8589";
  board(g, groundRect(GLASS.from - 0.12, GLASS.to + 0.12, 0, GLASS.head + 0.16), "#4b4f51", 7);
  board(g, groundRect(GLASS.from, GLASS.to, 0.02, GLASS.head), steel);
  const height = (GLASS.head - GLASS.sill) / DOOR_PANELS.rows;
  for (let seam = 0; seam <= DOOR_PANELS.rows; seam++) fill(g, groundRect(GLASS.from, GLASS.to, GLASS.sill + seam * height - 0.012, GLASS.sill + seam * height + 0.012), "#3b4144");
  for (const up of [0.2, 0.36]) fill(g, groundRect(GLASS.from + 0.06, GLASS.to - 0.06, up, up + 0.02), "rgba(0,0,0,0.3)");
  glass(g, GARAGE_GLASS);
  doorAndPier(g, "#1f4f8f");
  board(g, groundRect(-3, 3, FASCIA_FROM + 0.02, FASCIA_FROM + 0.2), "#5c6064", 6);
  weather(g, 23);
  return front.canvas;
}

for (const [name, draw] of Object.entries({ storefront: drawStorefront, garage: drawGarage })) {
  writeFileSync(join(resolve(folder), `${name}.png`), (await draw()).toBuffer("image/png"));
  console.log(`${name}.png`);
}
