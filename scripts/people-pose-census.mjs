import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { stubBrowser } from "../src/game/engine/engine-headless.test-util.ts";

// Usage: node --disable-warning=ExperimentalWarning --import ./scripts/test-setup.mjs scripts/people-pose-census.mjs [--looks "man tee,cop"] [--poses run-a,sit] [--json <file>] [--worst 6 --obj <dir> [--sculta <binary>]]
// The mesh census of every look the dummy wears in every pose the game draws it in (`dummy-posed.test-util.ts`), against the same look standing: cracks at the seams, folded, collapsed and
// crossing triangles at each joint, and how far each garment's open edge (its hem) moved off or into the skin. `--json` keeps the whole result to diff a fix against;
// `--obj` writes the worst findings' figures as .z.obj (Sculta's frame) with a camera on each, and `--sculta` renders them.

stubBrowser();
const { LOOKS } = await import("./lib/drawn-shapes.mjs");
const { figureIn, posedOf, POSE_NAMES } = await import("../src/game/present/dummy-posed.test-util.ts");
const { poseCensus, JOINT_NAMES, surfaceContact, stoopSurface } = await import("../src/game/present/dummy-posed-census.test-util.ts");
const { crossDepth, TriangleGrid } = await import("../src/game/present/dummy-posed-geometry.test-util.ts");

const { values } = parseArgs({ options: { looks: { type: "string" }, poses: { type: "string" }, json: { type: "string" }, worst: { type: "string", default: "0" }, obj: { type: "string" }, table: { type: "string" }, sculta: { type: "string" }, size: { type: "string", default: "512" } } });
const looks = values.looks === undefined ? LOOKS : LOOKS.filter((look) => values.looks.split(",").includes(look.name));
const poses = values.poses === undefined ? POSE_NAMES.filter((pose) => pose !== "rest") : values.poses.split(",");
const WORST = Number(values.worst);
/** A joint line is printed when anything changed there, or a triangle edge stretched past this. */
const STRETCH_PRINTED = 3;
/** The worst hem vertices are described when one moved this far (mm). */
const HEM_PRINTED_MM = 20;
/** A render's camera stands this far (m) from the finding and this far above it. */
const CAMERA_REACH_M = 0.8;
const CAMERA_RISE_M = 0.12;

/** Two triangles that cross by a known depth, a copy moved clear of it, and a point a known way off a face: the census must read them, or a zero means nothing. */
function controls() {
  const position = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0.2, 0.2, -0.3, 0.2, 0.2, 0.1, 0.8, 0.2, 0.1, 0.2, 0.2, 0.7, 0.2, 0.2, 1.1, 0.8, 0.2, 1.1]);
  const crossing = crossDepth(position, 0, 1, 2, 3, 4, 5);
  const clear = crossDepth(position, 0, 1, 2, 6, 7, 8);
  const face = new TriangleGrid(position, [0, 1, 2], 0.5);
  const [over, under] = [face.signedDistanceTo(0, 0.2, 0.2, 0.005), face.signedDistanceTo(0, 0.2, 0.2, -0.005)];
  const [found, lost] = [face.nearest(0.2, 0.2, 0.03, 0.04, () => true), face.nearest(0.2, 0.2, 0.5, 0.04, () => true)];
  if (Math.abs(crossing - 0.3) > 1e-6 || clear !== 0 || Math.abs(over - 0.005) > 1e-9 || Math.abs(under + 0.005) > 1e-9 || found !== 0 || lost !== -1) throw new Error(`pose census controls failed: crossing ${crossing}, clear ${clear}, distances ${over} ${under}, nearest ${found} ${lost}`);
  console.log("controls ok: crossing 300 mm, apart 0, a point 5 mm over a face +5 mm, under it -5 mm, out of reach none");
}

const sum = (census, field) => JOINT_NAMES.reduce((total, joint) => total + census.joints[joint][field], 0);
const most = (census, field) => Math.max(...JOINT_NAMES.map((joint) => census.joints[joint][field]));

function summaryLine(name, pose, census, restOpen) {
  const open = `${census.open}${census.open === restOpen ? "" : ` (${census.open > restOpen ? "+" : ""}${census.open - restOpen})`}`;
  return `${name.padEnd(18)} ${pose.padEnd(8)} tris ${String(census.triangles).padStart(6)}  open ${open.padStart(10)}  nonmanifold ${census.nonManifold}  flipped ${census.flipped}  degenerate ${census.degenerate}  cracks ${census.cracks} (${census.widestCrackMm.toFixed(2)} mm)  folded ${sum(census, "folded")}  collapsed ${sum(census, "collapsed")}  zero ${sum(census, "zeroArea")}  crossing ${sum(census, "crossings")} (${most(census, "deepestMm").toFixed(1)} mm)  sunk ${sum(census, "sunk")} (${most(census, "sunkMm").toFixed(1)} mm)  hem lift ${census.hems.liftMm.toFixed(1)} sink ${census.hems.sinkMm.toFixed(1)} mm over ${census.hems.over}/${census.hems.measured}`;
}

/** Vertex `v` of `geometry` as a line: where it stands at rest, which bones carry it and its colour role and kinds. */
function describeVertex(geometry, rest, v) {
  const bones = geometry.getAttribute("bones").array;
  const kinds = geometry.getAttribute("roleKind").array;
  return `vertex ${v} at (${[0, 1, 2].map((axis) => rest.hung[v * 3 + axis].toFixed(3)).join(", ")}) bones ${bones[v * 4]},${bones[v * 4 + 1]} w ${bones[v * 4 + 2].toFixed(2)} role ${kinds[v * 4]} kinds ${kinds[v * 4 + 1]}`;
}

/** The two vertices of the widest crack. */
function crackLine(geometry, [first, second], rest) {
  return `    crack: ${describeVertex(geometry, rest, first)}  <>  ${describeVertex(geometry, rest, second)}`;
}

/** The hem vertices that moved furthest off and into the skin, each with a corner of the skin triangle nearest it at rest, when one moved over `HEM_PRINTED_MM`. */
function hemLines(geometry, hems, rest) {
  const lines = [];
  if (hems.liftMm > HEM_PRINTED_MM) lines.push(`    hem lifted ${hems.liftMm.toFixed(0)} mm: ${describeVertex(geometry, rest, hems.liftAt)}  off skin  ${describeVertex(geometry, rest, hems.liftSkin)}`);
  if (hems.sinkMm > HEM_PRINTED_MM) lines.push(`    hem sunk ${hems.sinkMm.toFixed(0)} mm: ${describeVertex(geometry, rest, hems.sinkAt)}  into skin  ${describeVertex(geometry, rest, hems.sinkSkin)}`);
  return lines;
}

/** The garment vertex that sank furthest into the skin at each joint, when one sank over `HEM_PRINTED_MM`. */
function sunkLines(geometry, census, rest) {
  return JOINT_NAMES.filter((joint) => census.joints[joint].sunkMm > HEM_PRINTED_MM).map((joint) => `    sunk ${census.joints[joint].sunkMm.toFixed(0)} mm at the ${joint}: ${describeVertex(geometry, rest, census.joints[joint].sunkVertex)}`);
}

function jointLines(census) {
  const lines = [];
  for (const joint of JOINT_NAMES) {
    const reading = census.joints[joint];
    const changed = reading.folded + reading.collapsed + reading.zeroArea + reading.crossings + reading.sunk;
    if (changed === 0 && (joint === "elsewhere" || reading.stretch < STRETCH_PRINTED)) continue;
    lines.push(`    ${joint.padEnd(9)} tris ${String(reading.triangles).padStart(5)}  folded ${reading.folded}  collapsed ${reading.collapsed}  zero ${reading.zeroArea}  stretch ${reading.stretch.toFixed(2)}  squash ${reading.squash.toFixed(2)}  crossings ${reading.crossings} (${reading.deepestMm.toFixed(1)} mm)  sunk ${reading.sunk} (${reading.sunkMm.toFixed(1)} mm)`);
  }
  return lines;
}

/** Sculta is z up: (x, y, z) goes to (x, -z, y), a turn, so winding holds. */
function zUpObj(position, index) {
  const lines = [];
  for (let v = 0; v < position.length; v += 3) lines.push(`v ${position[v]} ${-position[v + 2]} ${position[v + 1]}`);
  for (let t = 0; t < index.length; t += 3) lines.push(`f ${index[t] + 1} ${index[t + 1] + 1} ${index[t + 2] + 1}`);
  return lines.join("\n");
}

/** The findings of one look in one pose that a render should show: where, how big, and what. */
function findingsOf(entry) {
  const found = [];
  for (const joint of JOINT_NAMES) {
    const reading = entry.census.joints[joint];
    if (reading.at === null) continue;
    if (reading.crossings > 0) found.push({ kind: `crossing at the ${joint}`, size: reading.deepestMm, at: reading.at });
    else found.push({ kind: `folded or flattened triangle at the ${joint}`, size: reading.folded + reading.zeroArea + reading.collapsed, at: reading.at });
  }
  for (const joint of JOINT_NAMES) {
    const reading = entry.census.joints[joint];
    if (reading.sunkAt !== null) found.push({ kind: `garment sunk into the skin at the ${joint}`, size: reading.sunkMm, at: reading.sunkAt });
  }
  const position = entry.posed.position;
  const at = (v) => [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]];
  if (entry.census.hems.sinkAt >= 0) found.push({ kind: "hem sunk into the skin", size: entry.census.hems.sinkMm, at: at(entry.census.hems.sinkAt) });
  if (entry.census.hems.liftAt >= 0) found.push({ kind: "hem lifted off the skin", size: entry.census.hems.liftMm, at: at(entry.census.hems.liftAt) });
  return found.map((finding) => ({ ...finding, look: entry.look, pose: entry.pose }));
}

/** The `WORST` biggest of each kind of finding over every look and pose, each written as its own .z.obj with a camera on it, and rendered when `--sculta` names a binary. */
function renderWorst(entries) {
  const out = resolve(values.obj);
  mkdirSync(out, { recursive: true });
  const kinds = new Map();
  for (const entry of entries) for (const finding of findingsOf(entry)) kinds.set(finding.kind.replace(/ at the .*/, ""), [...(kinds.get(finding.kind.replace(/ at the .*/, "")) ?? []), { ...finding, entry }]);
  const listing = [];
  for (const [kind, all] of kinds) {
    for (const [rank, finding] of all.sort((a, b) => b.size - a.size).slice(0, WORST).entries()) {
      const name = `${kind.replaceAll(" ", "-")}-${rank + 1}-${finding.look.replaceAll(/[ +]/g, "-")}-${finding.pose}`;
      writeFileSync(join(out, `${name}.z.obj`), zUpObj(finding.entry.posed.position, finding.entry.posed.index));
      writeFileSync(join(out, `${name}.sculta`), `load("${name}.z.obj")\n`);
      const target = [finding.at[0], -finding.at[2], finding.at[1]];
      for (const [view, eye] of [["front", [target[0], target[1] - CAMERA_REACH_M, target[2] + CAMERA_RISE_M]], ["side", [target[0] + CAMERA_REACH_M, target[1], target[2] + CAMERA_RISE_M]]]) {
        writeFileSync(join(out, `${name}.${view}.cam.json`), JSON.stringify({ eye, target, up: [0, 0, 1], width: Number(values.size), height: Number(values.size), fov_y_degrees: 45 }));
        if (values.sculta !== undefined) execFileSync(values.sculta, ["render", "--no-strict", "--allow-import-dir", ".", "--camera", `${name}.${view}.cam.json`, "-o", `${name}.${view}.png`, `${name}.sculta`], { cwd: out });
      }
      listing.push(`${kind}: ${finding.size.toFixed(1)} -> ${name}  (${finding.look}, ${finding.pose}, ${finding.kind})`);
    }
  }
  writeFileSync(join(out, "worst.txt"), `${listing.join("\n")}\n`);
  console.log(`worst findings written to ${out}\n${listing.join("\n")}`);
}

const STOOP_POSES = new Set(["stoop-lap", "stoop-lean"]);
/** A stride's swing foot is in the air on purpose: only the sunk readings of these poses count. */
const STRIDE_POSES = new Set(["walk-a", "walk-b", "run-a", "run-b", "run-pass"]);
const FLAT_POSES = new Set(["walk-a", "walk-b", "run-a", "run-b", "run-pass", "punch-guard", "punch-wind", "punch-reach", "block", "aim", "hit-head", "hit-arm", "recoil", "phone", "head-left", "head-right", "head-up", "head-down", "cuffed"]);

/** Every measure of every look and pose as rows: pose, look, measure, size (mm; the deepest of a pair is taken over what the same look's rest shows), where. */
function tableRows(entries) {
  const rest = new Map(entries.filter((e) => e.pose === "rest").map((e) => [e.look, e.census.pairs]));
  const rows = [];
  for (const e of entries) {
    if (e.pose === "rest") continue;
    for (const [pair, v] of Object.entries(e.census.pairs)) {
      const delta = v.deepestMm - (rest.get(e.look)[pair]?.deepestMm ?? 0);
      if (delta > 5) rows.push({ look: e.look, pose: e.pose, measure: `skin crossing ${pair}`, mm: delta, note: `${v.crossings} tris`, hidden: /thigh.*torso|thighL~thighR|shin.*thigh|forearm.*upperArm/.test(pair) });
    }
    for (const joint of JOINT_NAMES) {
      const j = e.census.joints[joint];
      if (j.sunkMm > 5) rows.push({ look: e.look, pose: e.pose, measure: `garment sunk in skin at ${joint}`, mm: j.sunkMm, note: `${j.sunk} verts`, hidden: false });
    }
    if (e.census.hems.liftMm > 5) rows.push({ look: e.look, pose: e.pose, measure: "hem lifted off skin", mm: e.census.hems.liftMm, note: "", hidden: false });
    if (e.census.hems.sinkMm > 5) rows.push({ look: e.look, pose: e.pose, measure: "hem sunk into skin", mm: e.census.hems.sinkMm, note: "", hidden: false });
    if (e.census.widestCrackMm > 2) rows.push({ look: e.look, pose: e.pose, measure: "crack at a joint", mm: e.census.widestCrackMm, note: `${e.census.cracks} cracks`, hidden: false });
    const surface = STOOP_POSES.has(e.pose) ? stoopSurface : FLAT_POSES.has(e.pose) || e.pose === "kneel" || e.pose === "sit" ? () => 0 : null;
    if (surface !== null && e.contact) {
      const c = e.contact;
      if (c.footGapHighMm > 5 && !STRIDE_POSES.has(e.pose)) rows.push({ look: e.look, pose: e.pose, measure: "foot floats over surface", mm: c.footGapHighMm, note: "", hidden: false });
      if (c.sunkMm > 5) rows.push({ look: e.look, pose: e.pose, measure: "body sunk into surface", mm: c.sunkMm, note: "", hidden: false });
      if (STOOP_POSES.has(e.pose)) rows.push({ look: e.look, pose: e.pose, measure: `seat bottom over the step (should be ~0)`, mm: Math.abs(c.seatGapMm - 0), note: `seat ${c.seatGapMm.toFixed(0)} mm`, hidden: false });
    }
  }
  return rows.sort((a, b) => b.mm - a.mm);
}

controls();
const began = performance.now();
const entries = [];
for (const look of looks) {
  const restFigure = figureIn("rest", look.cop, look.look);
  const rest = posedOf(restFigure);
  const restCensus = poseCensus(restFigure, rest, rest);
  console.log(summaryLine(look.name, "rest", restCensus, restCensus.open));
  entries.push({ look: look.name, pose: "rest", census: restCensus, posed: rest });
  for (const pose of poses) {
    const figure = figureIn(pose, look.cop, look.look);
    const posed = posedOf(figure);
    const reference = { ...rest, index: posed.index };
    const census = poseCensus(figure, reference, posed);
    // The seated driver's body is another set of triangles (no legs, a decimated body): its rest census is its own.
    const restOpen = pose === "driver" ? poseCensus(figure, reference, reference).open : restCensus.open;
    console.log(summaryLine(look.name, pose, census, restOpen));
    if (census.cracks > 0) console.log(crackLine(figure.mesh.geometry, census.widestCrack, rest));
    for (const line of hemLines(figure.mesh.geometry, census.hems, rest)) console.log(line);
    for (const line of sunkLines(figure.mesh.geometry, census, rest)) console.log(line);
    for (const line of jointLines(census)) console.log(line);
    const surface = STOOP_POSES.has(pose) ? stoopSurface : FLAT_POSES.has(pose) || pose === "kneel" || pose === "sit" ? () => 0 : null;
    const contact = surface === null ? null : surfaceContact(figure, posed, surface);
    entries.push({ look: look.name, pose, census, posed, contact });
  }
}
console.log(`census ${Math.round(performance.now() - began)} ms over ${entries.length} figures, peak RSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MB`);
if (values.json !== undefined) writeFileSync(values.json, `${JSON.stringify(entries.map(({ look, pose, census, contact }) => ({ look, pose, census, contact })), null, 1)}\n`);
if (values.table !== undefined) {
  const rows = tableRows(entries);
  writeFileSync(values.table, rows.map((r) => [r.mm.toFixed(1), r.hidden ? "inner" : "VISIBLE?", r.look, r.pose, r.measure, r.note].join("\t")).join("\n") + "\n");
}
if (WORST > 0 && values.obj !== undefined) renderWorst(entries);
process.exit(0);
