import { mkdirSync, writeFileSync } from "node:fs";
import { meshCensus } from "../src/game/kernel/mesh-census.test-util.ts";
import { civilianFigureGeometry } from "../src/game/present/civilian-figure.ts";
import { dummyGeometry, seamTwins, seatedGeometry, streetGeometry } from "../src/game/present/dummy-skin.ts";
import { restFits } from "../src/game/present/dummy-fit.ts";
import { COP_LOOK, GUARD_LOOK, VIP_LOOK, dressRow } from "../src/game/present/dummy-dress.ts";
import { BODY_VERTICES } from "../src/game/present/dummy-bodies.ts";
import { BUILD, CUTS_AT, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROLE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "../src/game/present/dummy-rig.ts";
import { OUTFIT } from "../src/game/present/driver-look.ts";
import { gunModel } from "../src/game/present/weapon-models.ts";

// Usage: node --disable-warning=ExperimentalWarning scripts/people-mesh-census.mjs [--obj <dir>] [--pieces]
// One census row per look the dummy wears (its drawn triangles, hung as the shader hangs them) and per held gun; --obj writes each as an .obj, --pieces lists each piece that is open or inside out.

const TEE = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const LOOKS = [
  { name: "man tee", cop: false, look: TEE },
  { name: "man tee cap+tache", cop: false, look: { ...TEE, hat: 0x224488, mustache: true, shades: true } },
  { name: "man long sleeve", cop: false, look: { ...TEE, outfit: OUTFIT.LONG_SLEEVE } },
  { name: "woman top", cop: false, look: { ...TEE, woman: true } },
  { name: "woman top cap", cop: false, look: { ...TEE, woman: true, hat: 0x224488 } },
  { name: "man suit", cop: false, look: { ...TEE, outfit: OUTFIT.SUIT } },
  { name: "portly suit", cop: false, look: VIP_LOOK },
  { name: "cop", cop: true, look: COP_LOOK },
  { name: "guard", cop: false, look: GUARD_LOOK },
];

const WELD_M = 1e-5;

function rowOf({ cop, look }) {
  const row = new Float32Array(ROW_TEXELS * 4);
  dressRow(row, 0, cop, look);
  return row;
}

const HANG_ATTRIBUTES = { man: [SHAPE_WOMAN_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE], woman: [SHAPE_WOMAN_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE], portly: [SHAPE_PORTLY_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE] };

/** The rest positions the vertex shader draws a slot dressed by `row` at: its build's shape, the body hung out where its cuts put cloth. */
function drawnPositions(geometry, row) {
  const flags = row[FLAGS_AT * 4];
  const build = (flags & BUILD.WOMAN) !== 0 ? "woman" : (flags & BUILD.PORTLY) !== 0 ? "portly" : "man";
  const shape = geometry.getAttribute(build === "man" ? "position" : HANG_ATTRIBUTES[build][0]);
  const [hangShape, hangNormal] = HANG_ATTRIBUTES[build].map((name) => geometry.getAttribute(name));
  const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
  const [torsoHang, legHang] = [row[FLAGS_AT * 4 + 2], row[FLAGS_AT * 4 + 3]];
  const [sleeveCut, legCut] = [row[CUTS_AT * 4], row[CUTS_AT * 4 + 1]];
  const out = new Float32Array(shape.count * 3);
  for (let v = 0; v < shape.count; v++) {
    const y = geometry.getAttribute("position").getY(v);
    const role = kinds.array[v * 4];
    const hangs = v >= BODY_VERTICES ? 0 : role === ROLE.ARM ? torsoHang * (y >= sleeveCut ? 1 : 0) : role === ROLE.LEGS ? legHang * (y >= legCut ? 1 : 0) : torsoHang;
    out[v * 3] = shape.array[v * shape.itemSize] + hangs * hangShape.array[v * 4 + 3];
    out[v * 3 + 1] = shape.array[v * shape.itemSize + 1];
    out[v * 3 + 2] = shape.array[v * shape.itemSize + 2] + hangs * hangNormal.array[v * 4 + 3];
  }
  return out;
}

/** The triangles of `geometry` whose three corners are drawn on a slot with `flags`. */
function drawnTriangles(geometry, flags) {
  const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
  const index = geometry.index.array;
  const out = [];
  for (let t = 0; t < index.length; t += 3) {
    if (isDrawn(kinds.array[index[t] * 4 + 1], flags) && isDrawn(kinds.array[index[t + 1] * 4 + 1], flags) && isDrawn(kinds.array[index[t + 2] * 4 + 1], flags)) out.push(index[t], index[t + 1], index[t + 2]);
  }
  return out;
}

/** Sculta is Z up and looks at the front from -y: (x, y, z) goes to (x, -z, y), a turn, so winding holds. */
function objText(position, index) {
  const lines = [];
  for (let v = 0; v < position.length; v += 3) lines.push(`v ${position[v]} ${-position[v + 2]} ${position[v + 1]}`);
  for (let t = 0; t < index.length; t += 3) lines.push(`f ${index[t] + 1} ${index[t + 1] + 1} ${index[t + 2] + 1}`);
  return lines.join("\n");
}

function pieceLines(census) {
  for (const piece of census.pieces) {
    if (piece.open === 0 && piece.volume >= 0) continue;
    console.log(`    piece tris ${String(piece.triangles).padStart(5)} open ${String(piece.open).padStart(4)} volume ${piece.volume.toFixed(6).padStart(10)} box ${piece.box.map((n) => n.toFixed(3)).join(" ")}`);
  }
}

function reportRow(name, position, index) {
  const census = meshCensus(position, index, WELD_M);
  const insideOut = census.pieces.filter((piece) => piece.open === 0 && piece.volume < 0).length;
  const openPieces = census.pieces.filter((piece) => piece.open > 0).length;
  console.log(`${name.padEnd(28)} tris ${String(census.triangles).padStart(6)}  open ${String(census.open).padStart(5)}  nonmanifold ${String(census.nonManifold).padStart(4)}  flippedEdges ${String(census.flipped).padStart(4)}  degenerate ${String(census.degenerate).padStart(4)}  pieces ${String(census.pieces.length).padStart(4)}  openPieces ${String(openPieces).padStart(4)}  insideOut ${insideOut}`);
  if (process.argv.includes("--pieces")) pieceLines(census);
}

/** A box and a plane: the census must read 0 open on the one and 4 on the other, or a zero means nothing. */
function controlRows() {
  const box = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]);
  const boxIndex = [0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7];
  const control = meshCensus(box, boxIndex, WELD_M);
  const plane = meshCensus(box.subarray(0, 12), [0, 3, 2, 0, 2, 1], WELD_M);
  if (control.open !== 0 || control.pieces[0].volume <= 0 || plane.open !== 4) throw new Error(`census controls failed: box open ${control.open} volume ${control.pieces[0].volume}, plane open ${plane.open}`);
  console.log("controls ok: box open 0 volume +1, plane open 4");
}

function lookRows(geometry, objDir) {
  for (const entry of LOOKS) {
    const row = rowOf(entry);
    const index = drawnTriangles(geometry, row[FLAGS_AT * 4]);
    const position = drawnPositions(geometry, row);
    reportRow(entry.name, position, index);
    if (objDir !== null) writeFileSync(`${objDir}/${entry.name.replaceAll(" ", "-").replaceAll("+", "-")}.obj`, objText(position, index));
  }
}

function gunRows(objDir) {
  for (const id of ["pistol", "shotgun", "rifle", "hook"]) {
    const position = gunModel(id).geometry.getAttribute("position").array;
    const index = Array.from({ length: position.length / 3 }, (_, v) => v);
    reportRow(`gun ${id}`, position, index);
    if (objDir !== null) writeFileSync(`${objDir}/gun-${id}.obj`, objText(position, index));
  }
}

function subsetRows(geometry, name, objDir) {
  const index = geometry.index.array;
  const position = geometry.getAttribute("position").array;
  reportRow(name, position, index);
  if (objDir !== null) writeFileSync(`${objDir}/${name}.obj`, objText(position, index));
}

/** The far figure (one box a part) and the body's baked seams: how many split vertices there are and the widest turn (degrees) between a split vertex's normal and its twin's. */
function figureAndSeamRows(geometry, objDir) {
  const position = civilianFigureGeometry().getAttribute("position").array;
  const index = Array.from({ length: position.length / 3 }, (_, v) => v);
  reportRow("far figure", position, index);
  if (objDir !== null) writeFileSync(`${objDir}/far-figure.obj`, objText(position, index));
  const twin = seamTwins(restFits().man.rest);
  const normal = geometry.getAttribute("normal");
  let split = 0;
  let widest = 0;
  for (let v = 0; v < twin.length; v++) {
    if (twin[v] === v) continue;
    split++;
    const cosine = normal.getX(v) * normal.getX(twin[v]) + normal.getY(v) * normal.getY(twin[v]) + normal.getZ(v) * normal.getZ(twin[v]);
    widest = Math.max(widest, (Math.acos(Math.min(1, cosine)) * 180) / Math.PI);
  }
  console.log(`body seams: ${split} split vertices, widest normal turn across one ${widest.toFixed(1)} degrees`);
}

const objFlag = process.argv.indexOf("--obj");
const objDir = objFlag < 0 ? null : process.argv[objFlag + 1];
if (objDir !== null) mkdirSync(objDir, { recursive: true });
controlRows();
const geometry = dummyGeometry();
lookRows(geometry, objDir);
subsetRows(seatedGeometry(), "seated-all-looks", objDir);
subsetRows(streetGeometry(), "street-all-looks", objDir);
gunRows(objDir);
figureAndSeamRows(geometry, objDir);
