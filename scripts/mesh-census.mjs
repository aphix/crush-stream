#!/usr/bin/env node
/**
 * Mesh census of the drawn cars, built by the game's own builders in node (no GL): per drawn piece of each body style, and per lamp
 * unit and wheel the batches draw, its triangles, open (boundary) edges, non-manifold edges, edges whose two faces wind against each
 * other, triangles of no area, and triangles whose winding opposes their stored normals. Edges are counted on positions welded to 0.1 mm.
 *
 *   node --disable-warning=ExperimentalWarning scripts/mesh-census.mjs [--style sedan] [--normals] [--obj <dir>]
 *
 * `--normals` lists each triangle whose winding opposes its normals (piece, cm², centre in the car frame, its primer class);
 * `--obj <dir>` writes each style as `<style>.obj` (z up, one group a piece) for a mesh viewer.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import * as THREE from "three";
import { makeWheelGeometry, makeWheelGeometryFar, WHEEL_DESIGNS } from "../src/game/vehicle/car-materials.ts";
import { DeformableCar } from "../src/game/vehicle/car.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "../src/game/vehicle/car-variants.ts";
import { PRIMER_ATTRIBUTE } from "../src/game/vehicle/constants.ts";
import { PART_KIND, PartSeat } from "../src/game/vehicle/part-geometry.ts";
import { drawnLamp } from "../src/game/vehicle/part-variants.ts";
import { assignClass, STYLE_CLASS } from "../src/game/vehicle/vehicle-classes.ts";

/** Positions nearer than this (m) are one vertex: a seam's two copies weld, a 1 mm shut line does not. */
const WELD_M = 1e-4;
/** A triangle opposes its normals when its winding normal leans this far against their mean (dot): past a hard crease's lean. */
const OPPOSED_DOT = -0.2;
const LAMP_SLOTS = ["head", "tail", "hood", "boot"];

const { values } = parseArgs({ options: { style: { type: "string" }, normals: { type: "boolean" }, obj: { type: "string" } } });

/** `geometry`'s triangles under `matrix` (9 numbers each), a mirrored matrix's winding turned back. */
function trianglesOf(geometry, matrix) {
  const position = geometry.getAttribute("position");
  const index = geometry.index;
  const corners = index ? index.count : position.count;
  const order = matrix.determinant() < 0 ? [0, 2, 1] : [0, 1, 2];
  const out = new Float64Array(corners * 3);
  const v = new THREE.Vector3();
  for (let t = 0; t + 2 < corners; t += 3) {
    for (let c = 0; c < 3; c++) {
      const at = t + order[c];
      v.fromBufferAttribute(position, index ? index.getX(at) : at).applyMatrix4(matrix).toArray(out, (t + c) * 3);
    }
  }
  return out;
}

function edgeCensus(tris) {
  const ids = new Map();
  const idOf = (at) => {
    const key = `${Math.round(tris[at] / WELD_M)},${Math.round(tris[at + 1] / WELD_M)},${Math.round(tris[at + 2] / WELD_M)}`;
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key);
  };
  const edges = new Map();
  let empty = 0;
  for (let t = 0; t + 8 < tris.length; t += 9) {
    const v = [idOf(t), idOf(t + 3), idOf(t + 6)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) {
      empty++;
      continue;
    }
    for (let e = 0; e < 3; e++) {
      const [a, b] = [v[e], v[(e + 1) % 3]];
      const key = `${Math.min(a, b)},${Math.max(a, b)}`;
      const edge = edges.get(key) ?? { forward: 0, backward: 0 };
      if (a < b) edge.forward++;
      else edge.backward++;
      edges.set(key, edge);
    }
  }
  let [open, nonManifold, flipped] = [0, 0, 0];
  for (const { forward, backward } of edges.values()) {
    if (forward + backward === 1) open++;
    else if (forward + backward > 2) nonManifold++;
    else if (forward !== 1) flipped++;
  }
  return { triangles: tris.length / 9, open, nonManifold, flipped, empty };
}

/** The triangles of `geometry` whose winding opposes the mean of their stored normals: { cm2, centre, primer }. */
function opposedNormals(geometry, matrix) {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  if (!normal) return [];
  const primer = geometry.getAttribute(PRIMER_ATTRIBUTE);
  const index = geometry.index;
  const corners = index ? index.count : position.count;
  const turn = new THREE.Matrix3().getNormalMatrix(matrix);
  const sign = matrix.determinant() < 0 ? -1 : 1;
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const [mean, n, face] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const found = [];
  for (let t = 0; t + 2 < corners; t += 3) {
    mean.set(0, 0, 0);
    let primed = 0;
    for (let c = 0; c < 3; c++) {
      const at = index ? index.getX(t + c) : t + c;
      p[c].fromBufferAttribute(position, at).applyMatrix4(matrix);
      mean.add(n.fromBufferAttribute(normal, at).applyMatrix3(turn));
      primed = Math.max(primed, primer ? primer.getX(at) : 0);
    }
    face.crossVectors(n.subVectors(p[1], p[0]), mean.clone().subVectors(p[2], p[0])).multiplyScalar(sign);
    const doubled = face.length();
    if (doubled === 0 || face.dot(mean.normalize()) / doubled >= OPPOSED_DOT) continue;
    found.push({ cm2: doubled * 5000, centre: p[0].add(p[1]).add(p[2]).divideScalar(3).toArray(), primer: primed });
  }
  return found;
}

function report(style, piece, geometry, matrix, groups) {
  if (!geometry?.getAttribute("position") || geometry.getAttribute("position").count === 0) return;
  const tris = trianglesOf(geometry, matrix);
  const opposed = opposedNormals(geometry, matrix);
  const c = edgeCensus(tris);
  console.log(`${style.padEnd(10)}${piece.padEnd(20)}tris ${String(c.triangles).padStart(5)}  open ${String(c.open).padStart(4)}  non-manifold ${String(c.nonManifold).padStart(3)}  flipped ${String(c.flipped).padStart(3)}  empty ${String(c.empty).padStart(3)}  opposed normals ${opposed.length}`);
  if (values.normals) for (const o of opposed) console.log(`    opposed ${o.cm2.toFixed(1)} cm2 at ${o.centre.map((x) => x.toFixed(2)).join(",")} primer ${o.primer}`);
  groups?.push({ piece, tris });
}

/** One style's car at rest: every visible mesh and part seat under its group, in the car's frame. */
function carPieces(id, groups) {
  const car = new DeformableCar({ name: "census", body: 0xffffff, accent: 0x444444 }, new THREE.Scene(), null, id);
  assignClass(car, STYLE_CLASS[id]);
  car.flushDeferredSkin();
  car.updateSkin();
  car.group.updateMatrixWorld(true);
  const look = car.lookMeshes();
  const names = new Map([[look.body, "body"], [look.hood, "hood"], [look.trunk, "trunk"]]);
  for (const [i, door] of look.doors.entries()) names.set(door, `door${i}`);
  for (const [i, bumper] of look.bumpers.entries()) names.set(bumper, `bumper${i}`);
  for (const pane of car.glassPanes) names.set(pane.mesh, `glass ${pane.name}`);
  const kinds = Object.fromEntries(Object.entries(PART_KIND).map(([name, kind]) => [kind, name]));
  const inverse = car.group.matrixWorld.clone().invert();
  const seen = new Map();
  car.group.traverse((o) => {
    const geometry = o instanceof PartSeat ? (o.showIf === null || o.showIf() ? o.drawn : null) : o instanceof THREE.Mesh ? o.geometry : null;
    if (geometry === null) return;
    for (let up = o; up; up = up.parent) if (up.name === "deform-rig" || !up.visible) return;
    const base = names.get(o) ?? (o instanceof PartSeat ? `part ${kinds[o.kind]}` : "trim");
    const nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    report(id, nth > 1 ? `${base} ${nth}` : base, geometry, new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld), groups);
  });
}

function writeObj(path, groups) {
  const lines = [];
  let base = 1;
  for (const { piece, tris } of groups) {
    lines.push(`o ${piece.replaceAll(" ", "_")}`);
    for (let k = 0; k < tris.length; k += 3) lines.push(`v ${tris[k]} ${-tris[k + 2]} ${tris[k + 1]}`);
    for (let k = 0; k < tris.length / 3; k += 3) lines.push(`f ${base + k} ${base + k + 1} ${base + k + 2}`);
    base += tris.length / 3;
  }
  writeFileSync(path, `${lines.join("\n")}\n`);
}

const SAME = new THREE.Matrix4();
if (values.obj) mkdirSync(values.obj, { recursive: true });
for (const id of values.style ? [values.style] : CAR_STYLE_IDS) {
  const groups = values.obj ? [] : null;
  carPieces(id, groups);
  for (const slot of LAMP_SLOTS) for (const side of [1, -1]) report(id, `lamp ${slot} ${side > 0 ? "R" : "L"}`, drawnLamp(CAR_STYLES[id], slot, side).geometry, SAME, null);
  if (groups) writeObj(join(values.obj, `${id}.obj`), groups);
}
if (!values.style) {
  for (const design of WHEEL_DESIGNS) report("wheel", design, makeWheelGeometry(design), SAME, null);
  report("wheel", "far", makeWheelGeometryFar(), SAME, null);
}
process.exit(0);
