/**
 * The showcase's drawn shapes as files, with no GL: the set is built in node as the page builds it (`ShowcaseArt`, the far block's rooms streamed in), every mesh is baked to world space
 * (instances and all) and written as one `.obj` per kind, with a `manifest.json` (kind, triangles, bounds). With `--sculta <binary>` each kind is then inspected (`<kind>.inspect.json`)
 * and rendered (`<kind>.quad.png`, `.iso.png`, and 8 azimuths at 2 elevations through `--camera`; the subject is the kind's first instance, `<kind>.one.obj`, z-up), and `index.md` lists them.
 *
 *   node --disable-warning=ExperimentalWarning --import ./scripts/test-setup.mjs scripts/showcase-export.mjs [--out .bench/showcase-export] [--only tree,bay] [--root <checkout>] [--sculta <binary>] [--size 384]
 *
 * Not exported: the people and the crowd's bodies (posed in their vertex shader), the cars (the engine's, not the set's), sprites and lines.
 */
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

const run = promisify(execFile);
const { values } = parseArgs({ options: { out: { type: "string", default: ".bench/showcase-export" }, only: { type: "string" }, root: { type: "string", default: "." }, sculta: { type: "string" }, size: { type: "string", default: "384" } } });
const root = resolve(values.root);
const out = resolve(values.out);
const only = values.only?.split(",") ?? null;
const from = (path) => import(pathToFileURL(join(root, path)).href);
const began = performance.now();

const THREE = await import("three");
const { stubBrowser } = await from("src/game/engine/engine-headless.test-util.ts");
stubBrowser();
const { ShowcaseArt } = await from("src/game/present/showcase-art.ts");
const { showcaseFar } = await from("src/game/present/showcase-far.ts");
const { DummyMesh } = await from("src/game/present/ragdoll-mesh.ts");

/** Frames the eye stands at each enterable building's door, so its rooms are built. */
const ROOM_FRAMES = 150;
/** An instance this far under the floor (m) is a thrown prop put away, not part of the set. */
const PUT_AWAY_Y = -10;
const AZIMUTHS = 8;
const ELEVATIONS = [0.25, 0.9];

const art = new ShowcaseArt();
// The rooms stream by the eye: each building is visited in turn and what it built is baked before the next visit lets it go.
const kinds = new Map();
const slug = (name) => name.replace(/^prop:/, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
const kindOf = (mesh) => {
  for (let o = mesh; o; o = o.parent) if (o.name) return slug(o.name);
  return "unnamed";
};
const wanted = (kind) => only === null || only.some((name) => kind.includes(name));
const v = new THREE.Vector3();
const m = new THREE.Matrix4();

/** `mesh`'s triangles in world space onto its kind's list, every instance of it. */
function bake(mesh, kind) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position");
  if (position === undefined) return;
  const index = geometry.index;
  const total = index ? index.count : position.count;
  const start = geometry.drawRange.start;
  const count = Math.min(geometry.drawRange.count, total - start);
  if (count < 3) return;
  const entry = kinds.get(kind) ?? { positions: [], triangles: 0 };
  kinds.set(kind, entry);
  const instances = mesh.isInstancedMesh ? mesh.count : 1;
  for (let instance = 0; instance < instances; instance++) {
    m.copy(mesh.matrixWorld);
    if (mesh.isInstancedMesh) {
      mesh.getMatrixAt(instance, m);
      m.premultiply(mesh.matrixWorld);
      if (m.elements[13] < PUT_AWAY_Y) continue;
    }
    for (let at = start; at < start + count; at++) {
      v.fromBufferAttribute(position, index ? index.getX(at) : at).applyMatrix4(m);
      entry.positions.push(v.x, v.y, v.z);
    }
    entry.triangles += count / 3;
    entry.first ??= entry.positions.length;
  }
}

function bakeUnder(object, seen) {
  object.updateMatrixWorld(true);
  object.traverse((o) => {
    if (!o.isMesh || o instanceof DummyMesh || o === art.floor || seen.has(o)) return;
    const kind = kindOf(o);
    if (!wanted(kind)) return;
    seen.add(o);
    bake(o, kind);
  });
}

const seen = new Set();
bakeUnder(art.group, seen);
const rooms = art.far["interiors"].group;
for (const place of showcaseFar().places) {
  for (let frame = 0; frame < ROOM_FRAMES; frame++) art.far.frame(place.doorX, place.doorZ - 1, 1 / 60);
  // The rooms' packed meshes are reused from building to building: each visit's are filed under the building's own kind.
  rooms.updateMatrixWorld(true);
  rooms.traverse((o) => {
    const kind = `interior-${place.interior}-${place.storeys}-${slug(o.name || "room")}`;
    if (o.isMesh && wanted(kind) && !kinds.has(kind)) bake(o, kind);
  });
}
const built = performance.now();

mkdirSync(out, { recursive: true });
const manifest = [];
for (const [kind, { positions, triangles, first }] of [...kinds].sort(([a], [b]) => a.localeCompare(b))) {
  if (triangles === 0) continue;
  const lines = [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < positions.length; at += 3) {
    lines.push(`v ${positions[at].toFixed(4)} ${positions[at + 1].toFixed(4)} ${positions[at + 2].toFixed(4)}`);
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], positions[at + axis]);
      max[axis] = Math.max(max[axis], positions[at + axis]);
    }
  }
  for (let corner = 1; corner <= positions.length / 3; corner += 3) lines.push(`f ${corner} ${corner + 1} ${corner + 2}`);
  writeFileSync(join(out, `${kind}.obj`), `${lines.join("\n")}\n`);
  // The renders' subject: the kind's first instance alone (a row of them in one frame is dots), turned to Sculta's z-up (x, -z, y).
  const one = [];
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < first; at += 3) {
    const turned = [positions[at], -positions[at + 2], positions[at + 1]];
    one.push(`v ${turned.map((n) => n.toFixed(4)).join(" ")}`);
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(low[axis], turned[axis]);
      high[axis] = Math.max(high[axis], turned[axis]);
    }
  }
  for (let corner = 1; corner <= first / 3; corner += 3) one.push(`f ${corner} ${corner + 1} ${corner + 2}`);
  writeFileSync(join(out, `${kind}.one.obj`), `${one.join("\n")}\n`);
  manifest.push({ kind, file: `${kind}.obj`, triangles, min: min.map((n) => +n.toFixed(3)), max: max.map((n) => +n.toFixed(3)), one: { file: `${kind}.one.obj`, min: low, max: high } });
}
writeFileSync(join(out, "manifest.json"), `${JSON.stringify({ kinds: manifest }, null, 1)}\n`);
const written = performance.now();

/** `kind` inspected and rendered by Sculta: the quad and iso views, then a ring of cameras about its bounds. */
async function capture({ kind, one: { min, max } }) {
  const options = { cwd: out, maxBuffer: 1 << 28 };
  const inspected = await run(values.sculta, ["inspect", "--json", `${kind}.obj`], options);
  writeFileSync(join(out, `${kind}.inspect.json`), inspected.stdout);
  const script = join(out, `${kind}.sculta`);
  writeFileSync(script, `load("${kind}.one.obj")\n`);
  const render = (args, png) => run(values.sculta, ["render", "--no-strict", "--allow-import-dir", ".", ...args, "-o", png, script], options);
  for (const view of ["quad", "iso"]) await render(["--view", view, "--size", values.size], `${kind}.${view}.png`);
  const target = min.map((low, axis) => (low + max[axis]) / 2);
  const radius = Math.max(0.5, Math.hypot(...max.map((high, axis) => high - min[axis])) / 2);
  for (const [row, elevation] of ELEVATIONS.entries()) {
    for (let turn = 0; turn < AZIMUTHS; turn++) {
      const azimuth = (turn * 2 * Math.PI) / AZIMUTHS;
      const reach = radius * 2.6;
      const eye = [target[0] + Math.sin(azimuth) * Math.cos(elevation) * reach, target[1] - Math.cos(azimuth) * Math.cos(elevation) * reach, target[2] + Math.sin(elevation) * reach];
      const camera = join(out, `${kind}.cam.json`);
      writeFileSync(camera, JSON.stringify({ eye, target, up: [0, 0, 1], width: Number(values.size), height: Number(values.size), fov_y_degrees: 45 }));
      await render(["--camera", camera], `${kind}.e${row}a${turn}.png`);
    }
  }
}

if (values.sculta !== undefined) {
  const queue = [...manifest];
  const worker = async () => {
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      try {
        await capture(next);
      } catch (error) {
        // A kind Sculta refuses (a mesh of zero-area faces) is kept in the manifest with why, and the rest go on.
        next.error = String(error.stdout || error.message).trim().slice(0, 200);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, cpus().length - 2) }, worker));
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify({ kinds: manifest }, null, 1)}\n`);
  const rows = manifest.map(({ kind, triangles, error }) => error !== undefined ? `| ${kind} | ${triangles} | [obj](${kind}.obj) | not captured: ${error.replaceAll("|", "/")} | | |` : `| ${kind} | ${triangles} | [obj](${kind}.obj) · [inspect](${kind}.inspect.json) | ![](${kind}.quad.png) | ![](${kind}.iso.png) | ${ELEVATIONS.map((_, row) => Array.from({ length: AZIMUTHS }, (__, turn) => `[${row}.${turn}](${kind}.e${row}a${turn}.png)`).join(" ")).join(" · ")} |`);
  writeFileSync(join(out, "index.md"), `# Showcase export\n\n| Kind | Triangles | Files | Quad | Iso | Ring (elevation.azimuth) |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n`);
}
const ms = (a, b) => Math.round(b - a);
console.log(JSON.stringify({ out, kinds: manifest.length, refused: manifest.filter((entry) => entry.error !== undefined).map((entry) => entry.kind), triangles: manifest.reduce((sum, entry) => sum + entry.triangles, 0), buildMs: ms(began, built), writeMs: ms(built, written), captureMs: ms(written, performance.now()), peakRssMb: Math.round(process.resourceUsage().maxRSS / 1024) }));
process.exit(0);
