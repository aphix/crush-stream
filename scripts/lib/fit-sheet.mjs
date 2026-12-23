/** The worst places of a `fit.mjs` run drawn through Sculta on one sheet: what the part sits on grey, the part blue, both red within `NEAR` of the place. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const TILE = { width: 640, height: 480, text: 44 };
const COLUMNS = 3;
/** Everything within this far (m) of the worst point is its area; the eye stands `OFF` from it, `ASIDE` round and up from square on, and never quite over it. */
const NEAR = 0.04;
const OFF = 0.9;
const ASIDE = 0.35;
const LEVEL = 0.15;

const zUp = ([x, y, z]) => [x, -z, y];

function objOf(triangles) {
  const lines = [];
  for (let at = 0; at < triangles.length; at += 3) lines.push(`v ${zUp(triangles.slice(at, at + 3)).map((n) => n.toFixed(6)).join(" ")}`);
  for (let corner = 1; corner <= triangles.length / 3; corner += 3) lines.push(`f ${corner} ${corner + 1} ${corner + 2}`);
  return `${lines.join("\n")}\n`;
}

/** `triangles` split into those near `spot` and the rest. */
function splitAt(triangles, spot) {
  const [near, rest] = [[], []];
  for (let at = 0; at < triangles.length; at += 9) {
    const tri = triangles.slice(at, at + 9);
    const middle = [0, 1, 2].map((axis) => (tri[axis] + tri[3 + axis] + tri[6 + axis]) / 3);
    const corners = [middle, tri.slice(0, 3), tri.slice(3, 6), tri.slice(6, 9)];
    (corners.some((p) => Math.hypot(p[0] - spot[0], p[1] - spot[1], p[2] - spot[2]) < NEAR) ? near : rest).push(...tri);
  }
  return { near, rest };
}

function render(sculta, dir, name, { shapes, spot, toEye }) {
  const [part, on] = [splitAt(shapes.part, spot), splitAt(shapes.on, spot)];
  const layers = [["on", on.rest, "0.62,0.62,0.60"], ["part", part.rest, "0.15,0.40,0.92"], ["near", [...on.near, ...part.near], "0.92,0.10,0.08"]].filter(([, triangles]) => triangles.length > 0);
  for (const [layer, triangles] of layers) writeFileSync(join(dir, `${name}-${layer}.z.obj`), objOf(triangles));
  writeFileSync(join(dir, `${name}.sculta`), layers.map(([layer, , colour], i) => `p${i} = load("${name}-${layer}.z.obj") | mat("m${i}", color=(${colour}), roughness=0.9)\n`).join(""));
  const round = [toEye[0] + ASIDE * toEye[2] + LEVEL, toEye[1] + ASIDE, toEye[2] - ASIDE * toEye[0] + LEVEL];
  const eye = spot.map((v, k) => v + (OFF * round[k]) / Math.hypot(...round));
  writeFileSync(join(dir, `${name}.cam.json`), JSON.stringify({ eye: zUp(eye), target: zUp(spot), up: [0, 0, 1], width: TILE.width, height: TILE.height, fov_y_degrees: 40 }));
  const png = join(dir, `${name}.png`);
  execFileSync(sculta, ["render", "--no-strict", "--allow-import-dir", dir, "--scene", "--camera", join(dir, `${name}.cam.json`), "-o", png, join(dir, `${name}.sculta`)], { cwd: dir, stdio: "pipe" });
  return png;
}

/** Draws `places` ({ title, shapes: { part, on }, spot, toEye }) to `file`; the OBJs and single pictures stay in a folder beside it. */
export async function drawSheet(sculta, file, places) {
  const dir = resolve(`${file.replace(/\.png$/, "")}-parts`);
  mkdirSync(dir, { recursive: true });
  mkdirSync(dirname(resolve(file)), { recursive: true });
  const rows = Math.ceil(places.length / COLUMNS);
  const canvas = createCanvas(TILE.width * Math.min(COLUMNS, places.length), (TILE.height + TILE.text) * rows);
  const context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "black";
  context.font = "16px sans-serif";
  for (const [k, place] of places.entries()) {
    const [x, y] = [(k % COLUMNS) * TILE.width, Math.floor(k / COLUMNS) * (TILE.height + TILE.text)];
    const image = await loadImage(render(sculta, dir, `place-${k + 1}`, place));
    context.drawImage(image, x, y + TILE.text, TILE.width, TILE.height);
    for (const [line, text] of place.title.entries()) context.fillText(text, x + 8, y + 18 + line * 19);
  }
  writeFileSync(file, canvas.toBuffer("image/png"));
}
