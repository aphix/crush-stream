/**
 * The showcase's drawn shapes as files, with no GL. Every distinct kind is built by the game's own builders in node and written as `<kind>.obj` in world space (y up), with a
 * `manifest.json` (kind, group, triangles, bounds):
 *   - every placed prefab once per look (a tree per species, a building per facade style), from the gallery's and the far block's placements;
 *   - every car style as built, opened and stripped, whole, and as built per part (body, hood, trunk, doors, bumpers, glass, trim parts), with each lamp unit and wheel design; in each pose also
 *     the lamps in place by end and layer (`car-<style>-<pose>-lamps-<front|rear>-<lens|cell|inlay|bezel|foot>`) and the panels they lie on (`car-<style>-<pose>-skin-<panel>`);
 *   - every look a person wears, hung on the CPU as the vertex shader hangs it, standing; each look also posed as the game draws it (`POSED`: both stride extremes of a run, sat, kneeling,
 *     aiming, and as a seated driver), its hung rest point skinned through the part poses; the seated and street bodies and the far figure;
 *   - the rest of the set as `ShowcaseArt` builds it (facade kit, shop signs, traffic lights, guns, each enterable building's rooms streamed in), one instance a kind.
 * With `--sculta <binary>` each kind is inspected (`<kind>.inspect.json`) and rendered from `<kind>.z.obj` (the same shape, z up): `<kind>.quad.png`, `.iso.png` and 8 azimuths at
 * 2 elevations (a posed person: 4 azimuths at 1) through `--camera`; `index.md` lists them.
 *
 *   node --disable-warning=ExperimentalWarning --import ./scripts/test-setup.mjs scripts/showcase-export.mjs [--out .bench/showcase-export] [--only tree,car-sedan] [--poses run-a,sit] [--root <checkout>] [--sculta <binary>] [--size 384]
 *
 * Before it writes a posed person it proves the pose path against the hung export: every look posed at rest must equal the hung positions vertex for vertex (`restProofMm`), else it throws.
 * Not exported: sprites and lines.
 */
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { LAMP_LAYERS, LAMP_SKINS, lampTriangles, panelTriangles } from "../src/game/vehicle/lamp-cover.test-util.ts";

const run = promisify(execFile);
const { values } = parseArgs({ options: { out: { type: "string", default: ".bench/showcase-export" }, only: { type: "string" }, poses: { type: "string" }, root: { type: "string", default: "." }, sculta: { type: "string" }, size: { type: "string", default: "384" } } });
const root = resolve(values.root);
const out = resolve(values.out);
const only = values.only?.split(",") ?? null;
const from = (path) => import(pathToFileURL(join(root, path)).href);
const began = performance.now();
/** Decimals of a metre in the .obj: a micrometre, so a lamp's sub-millimetre triangles are not welded to nothing and counted degenerate by the inspector (at 4 decimals, 0.1 mm, they were). */
const OBJ_DECIMALS = 6;

const THREE = await import("three");
const { stubBrowser } = await from("src/game/engine/engine-headless.test-util.ts");
stubBrowser();
const { carPieces, drawnPositions, drawnTriangles, LOOKS, rowOf, trianglesOf } = await from("scripts/lib/drawn-shapes.mjs");
const { ShowcaseArt, SHOWCASE_GALLERY } = await from("src/game/present/showcase-art.ts");
const { showcaseFar } = await from("src/game/present/showcase-far.ts");
const { galleryStyleOf } = await from("src/game/present/showcase-gallery-rows.ts");
const { makePrefabMaterials, prefabParts, raceTextures } = await from("src/game/present/prefabs.ts");
const { DummyMesh } = await from("src/game/present/ragdoll-mesh.ts");
const { dummyGeometry, seatedGeometry, streetGeometry } = await from("src/game/present/dummy-skin.ts");
const { civilianFigureGeometry } = await from("src/game/present/civilian-figure.ts");
const { FLAGS_AT } = await from("src/game/present/dummy-rig.ts");
const { figureIn, posedOf } = await from("src/game/present/dummy-posed.test-util.ts");
const { CAR_STYLE_IDS, CAR_STYLES } = await from("src/game/vehicle/car-variants.ts");
const { makeWheelGeometry, WHEEL_DESIGNS } = await from("src/game/vehicle/car-materials.ts");
const { drawnLamp } = await from("src/game/vehicle/part-variants.ts");

/** Frames the eye stands at each enterable building's door, so its rooms are built. */
const ROOM_FRAMES = 150;
const AZIMUTHS = 8;
const ELEVATIONS = [0.25, 0.9];
const LAMP_SLOTS = ["head", "tail", "hood", "boot"];
/** The poses each look is exported in (`dummy-posed.test-util.ts`, `--poses a,b` for others): the run's two stride extremes (the widest the legs go; the census also reads the walk's), sat, kneeling (the deepest squat the game draws), aiming, and seated at the wheel. */
const POSED = values.poses?.split(",") ?? ["run-a", "run-b", "sit", "kneel", "aim", "driver"];
/** A posed look is rendered from one ring of cameras, this many round at this elevation (rad): the bends show from the side. */
const POSED_AZIMUTHS = 4;
const POSED_ELEVATIONS = [0.45];
/** A pose at rest must land on the hung export within this (m): a micrometre, float32's own rounding. */
const REST_PROOF_M = 1e-6;
const elevationsOf = (group) => (group === "person-posed" ? POSED_ELEVATIONS : ELEVATIONS);
const azimuthsOf = (group) => (group === "person-posed" ? POSED_AZIMUTHS : AZIMUTHS);
const CAR_POSES = [
  ["built", null],
  ["open", "open"],
  ["stripped", "stripped"],
];
const SAME = new THREE.Matrix4();

/** Each kind's triangles (9 numbers each, world space, y up) under its file name. */
const kinds = new Map();
const slug = (name) => name.replace(/^prop:/, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
const wanted = (kind) => only === null || only.some((name) => kind.includes(name));
function file(group, name, triangles) {
  const kind = slug(name);
  if (!wanted(kind) || triangles.length === 0) return;
  const entry = kinds.get(kind) ?? { group, parts: [] };
  kinds.set(kind, entry);
  entry.parts.push(triangles);
}

// Prefabs: one of each (prefab, look) the set places, at its first placement.
const mats = makePrefabMaterials(raceTextures(), true);
const up = new THREE.Vector3(0, 1, 0);
for (const p of [...SHOWCASE_GALLERY, ...showcaseFar().placed]) {
  const skin = galleryStyleOf(p);
  const name = `${p.prefab}${skin ? `-${skin}` : ""}`;
  if (kinds.has(slug(name))) continue;
  const matrix = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromAxisAngle(up, p.yaw), new THREE.Vector3(p.sx, p.sy, p.sz));
  for (const part of prefabParts(p.prefab, mats, skin)) file("prefab", name, trianglesOf(part.geometry, matrix));
}

// Cars: each style whole in its three poses, and as built per part; the lamp units and wheel designs the batches draw.
for (const id of CAR_STYLE_IDS) {
  for (const [poseName, pose] of CAR_POSES) {
    const pieces = carPieces(id, pose, true);
    // Each lamp where it sits, by layer, and the panels it lies on: what shows through a lens is one of these.
    for (const { end, layer, triangles } of lampTriangles(pieces)) file("car-part", `car-${id}-${poseName}-lamps-${end}-${LAMP_LAYERS[layer]}`, triangles);
    for (const { piece, geometry, matrix, seated } of pieces) {
      const triangles = trianglesOf(geometry, matrix);
      if (LAMP_SKINS.has(piece)) file("car-part", `car-${id}-${poseName}-skin-${piece}`, panelTriangles({ geometry, matrix }));
      file("car", `car-${id}-${poseName}`, triangles);
      // The wheels and lamp units are kinds of their own below: seated here only so the whole car is the one a player sees.
      if (pose === null && seated !== true) file("car-part", `car-${id}-part-${piece}`, triangles);
    }
  }
  for (const slot of LAMP_SLOTS) for (const side of [1, -1]) file("car-part", `car-${id}-lamp-${slot}-${side > 0 ? "r" : "l"}`, trianglesOf(drawnLamp(CAR_STYLES[id], slot, side).geometry, SAME));
}
for (const design of WHEEL_DESIGNS) file("car-part", `wheel-${design}`, trianglesOf(makeWheelGeometry(design), SAME));

// People: each look's drawn triangles at the positions the shader hangs them, standing; the seated and street bodies and the far figure whole.
const indexed = (position, index) => {
  const triangles = new Float64Array(index.length * 3);
  for (let corner = 0; corner < index.length; corner++) for (let axis = 0; axis < 3; axis++) triangles[corner * 3 + axis] = position[index[corner] * 3 + axis];
  return triangles;
};
const near = dummyGeometry();
for (const look of LOOKS) {
  const row = rowOf(look);
  file("person", `person-${look.name}`, indexed(drawnPositions(near, row), drawnTriangles(near, row[FLAGS_AT * 4])));
}
for (const [name, geometry] of [["person-seated-all-looks", seatedGeometry()], ["person-street-all-looks", streetGeometry()], ["person-far-figure", civilianFigureGeometry()]]) file("person", name, trianglesOf(geometry, SAME));
const poseBegan = performance.now();
let restProofM = 0;
for (const look of LOOKS) {
  const row = rowOf(look);
  const hung = drawnPositions(near, row);
  const hungIndex = drawnTriangles(near, row[FLAGS_AT * 4]);
  const rest = posedOf(figureIn("rest", look.cop, look.look));
  if (rest.index.length !== hungIndex.length || rest.index.some((corner, at) => corner !== hungIndex[at])) throw new Error(`${look.name}: posed at rest draws other triangles than the hung export`);
  for (let v = 0; v < rest.drawn.length; v++) {
    if (rest.drawn[v] === 1) for (let axis = 0; axis < 3; axis++) restProofM = Math.max(restProofM, Math.abs(rest.position[v * 3 + axis] - hung[v * 3 + axis]));
  }
  if (restProofM > REST_PROOF_M) throw new Error(`${look.name}: posed at rest is ${restProofM} m from the hung export`);
  for (const pose of POSED) {
    const posed = posedOf(figureIn(pose, look.cop, look.look));
    file("person-posed", `person-${look.name}-${pose}`, indexed(posed.position, posed.index));
  }
}
const posedMs = performance.now() - poseBegan;

// The rest of the set as it is built: one instance of each named mesh that is not a prefab's or a shader-posed body.
const art = new ShowcaseArt();
const m = new THREE.Matrix4();
function bakeOne(mesh, group, name) {
  if (kinds.has(slug(name)) || mesh.geometry.getAttribute("position") === undefined) return;
  const { start, count } = mesh.geometry.drawRange;
  const geometry = Number.isFinite(count) || start > 0 ? mesh.geometry.clone() : mesh.geometry;
  if (geometry !== mesh.geometry && geometry.index) geometry.setIndex(Array.from(geometry.index.array.slice(start, start + count)));
  else if (geometry !== mesh.geometry) geometry.setAttribute("position", new THREE.BufferAttribute(geometry.getAttribute("position").array.slice(start * 3, (start + count) * 3), 3));
  m.copy(mesh.matrixWorld);
  if (mesh.isInstancedMesh) {
    // An instance put away is scaled to nothing: the first with a volume is the kind's.
    let instance = 0;
    for (; instance < mesh.count; instance++) {
      mesh.getMatrixAt(instance, m);
      if (Math.abs(m.determinant()) > 1e-12) break;
    }
    if (instance === mesh.count) return;
    m.premultiply(mesh.matrixWorld);
  }
  file(group, name, trianglesOf(geometry, m));
}
/** `mesh`'s own name, else its nearest named ancestor's (or `fallback`, where `stop` is reached first) with the index at each unnamed step up, so two unnamed meshes never share a file. */
const nameOf = (mesh, stop = null, fallback = "unnamed") => {
  const trail = [];
  let o = mesh;
  for (; o && !o.name && o !== stop; o = o.parent) trail.unshift(o.parent ? o.parent.children.indexOf(o) : 0);
  return [o?.name ? o.name : fallback, ...trail].join("-");
};
art.group.updateMatrixWorld(true);
art.group.traverse((o) => {
  if (!o.isMesh || o instanceof DummyMesh || o === art.floor || o.name.startsWith("prop:")) return;
  bakeOne(o, "set", nameOf(o));
});
const rooms = art.far["interiors"].group;
for (const place of showcaseFar().places) {
  for (let frame = 0; frame < ROOM_FRAMES; frame++) art.far.frame(place.doorX, place.doorZ - 1, 1 / 60);
  rooms.updateMatrixWorld(true);
  rooms.traverse((o) => {
    if (o.isMesh) bakeOne(o, "interior", `interior-${place.interior}-${place.storeys}-${nameOf(o, rooms, "room")}`);
  });
}
const built = performance.now();

mkdirSync(out, { recursive: true });
const manifest = [];
for (const [kind, { group, parts }] of [...kinds].sort(([a], [b]) => a.localeCompare(b))) {
  const yUp = [];
  const zUp = [];
  const faces = [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let corners = 0;
  for (const triangles of parts) {
    for (let at = 0; at < triangles.length; at += 3) {
      const [x, y, z] = [triangles[at], triangles[at + 1], triangles[at + 2]];
      yUp.push(`v ${x.toFixed(OBJ_DECIMALS)} ${y.toFixed(OBJ_DECIMALS)} ${z.toFixed(OBJ_DECIMALS)}`);
      // Sculta is z up: (x, y, z) goes to (x, -z, y), a turn, so winding holds.
      zUp.push(`v ${x.toFixed(OBJ_DECIMALS)} ${(-z).toFixed(OBJ_DECIMALS)} ${y.toFixed(OBJ_DECIMALS)}`);
      min[0] = Math.min(min[0], x);
      min[1] = Math.min(min[1], y);
      min[2] = Math.min(min[2], z);
      max[0] = Math.max(max[0], x);
      max[1] = Math.max(max[1], y);
      max[2] = Math.max(max[2], z);
    }
    corners += triangles.length / 3;
  }
  for (let corner = 1; corner <= corners; corner += 3) faces.push(`f ${corner} ${corner + 1} ${corner + 2}`);
  writeFileSync(join(out, `${kind}.obj`), `${yUp.join("\n")}\n${faces.join("\n")}\n`);
  writeFileSync(join(out, `${kind}.z.obj`), `${zUp.join("\n")}\n${faces.join("\n")}\n`);
  manifest.push({ kind, group, file: `${kind}.obj`, triangles: corners / 3, min: min.map((n) => +n.toFixed(3)), max: max.map((n) => +n.toFixed(3)) });
}
const writeManifest = () => writeFileSync(join(out, "manifest.json"), `${JSON.stringify({ kinds: manifest }, null, 1)}\n`);
writeManifest();
const written = performance.now();

/** `kind` inspected and rendered by Sculta: the quad and iso views, then a ring of cameras about its bounds (in Sculta's z-up frame). */
async function capture({ kind, group, min, max }) {
  const options = { cwd: out, maxBuffer: 1 << 28 };
  const inspected = await run(values.sculta, ["inspect", "--json", `${kind}.z.obj`], options);
  writeFileSync(join(out, `${kind}.inspect.json`), inspected.stdout);
  const script = join(out, `${kind}.sculta`);
  writeFileSync(script, `load("${kind}.z.obj")\n`);
  const render = (args, png) => run(values.sculta, ["render", "--no-strict", "--allow-import-dir", ".", ...args, "-o", png, script], options);
  for (const view of ["quad", "iso"]) await render(["--view", view, "--size", values.size], `${kind}.${view}.png`);
  const target = [(min[0] + max[0]) / 2, -(min[2] + max[2]) / 2, (min[1] + max[1]) / 2];
  const reach = Math.max(0.2, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2) * 2.6;
  for (const [row, elevation] of elevationsOf(group).entries()) {
    for (let turn = 0; turn < azimuthsOf(group); turn++) {
      const azimuth = (turn * 2 * Math.PI) / azimuthsOf(group);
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
        // A kind Sculta refuses is kept in the manifest with why, and the rest go on.
        next.error = String(error.stdout || error.message).trim().slice(0, 200);
      }
    }
  };
  await Promise.all(Array.from({ length: cpus().length }, worker));
  writeManifest();
  const ring = ({ kind, group }) => elevationsOf(group).map((_, row) => Array.from({ length: azimuthsOf(group) }, (__, turn) => `[${row}.${turn}](${kind}.e${row}a${turn}.png)`).join(" ")).join(" · ");
  const line = ({ kind, group, triangles, error }) => (error !== undefined ? `| ${kind} | ${group} | ${triangles} | [obj](${kind}.obj) | not captured: ${error.replaceAll("|", "/")} | | |` : `| ${kind} | ${group} | ${triangles} | [obj](${kind}.obj) · [inspect](${kind}.inspect.json) | ![](${kind}.quad.png) | ![](${kind}.iso.png) | ${ring({ kind, group })} |`);
  writeFileSync(join(out, "index.md"), `# Showcase export\n\n| Kind | Group | Triangles | Files | Quad | Iso | Ring (elevation.azimuth) |\n|---|---|---|---|---|---|---|\n${manifest.map(line).join("\n")}\n`);
}
const ms = (a, b) => Math.round(b - a);
/** This process's own peak resident set (MB): `VmHWM`, since `maxRSS` is inherited from whatever process spawned this one and can read several times too high. */
function peakRssMb() {
  const hwm = /VmHWM:\s+(\d+) kB/.exec(readFileSync("/proc/self/status", "utf8"));
  return Math.round((hwm === null ? process.resourceUsage().maxRSS : Number(hwm[1])) / 1024);
}
const groups = {};
for (const entry of manifest) groups[entry.group] = (groups[entry.group] ?? 0) + 1;
console.log(JSON.stringify({ out, kinds: manifest.length, groups, refused: manifest.filter((entry) => entry.error !== undefined).map((entry) => `${entry.kind}: ${entry.error}`), triangles: manifest.reduce((sum, entry) => sum + entry.triangles, 0), buildMs: ms(began, built), posedMs: Math.round(posedMs), restProofMm: +(restProofM * 1000).toFixed(6), writeMs: ms(built, written), captureMs: ms(written, performance.now()), peakRssMb: peakRssMb() }));
process.exit(0);
