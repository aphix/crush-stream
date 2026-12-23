/**
 * What shows through a car's lamps, read over their triangles with no GL: each lamp and the panels round it are drawn into depth grids from a fan of outside views, and every
 * grid point where a panel stands before the lens, or a lens before its own cell, strip or bezel, is counted as area.
 */
import * as THREE from "three";
import { trianglesOf } from "./drawn-shapes.mjs";

/** A lamp's layers by the number its vertices carry (`userData.lampLayers`): 0 is no lamp. */
export const LAMP_LAYERS = ["none", "lens", "cell", "inlay", "bezel", "foot"];
const [LENS, CELL, INLAY, BEZEL, FOOT] = [1, 2, 3, 4, 5];
/** The panels a lamp lies on. */
export const LAMP_SKINS = new Set(["body", "hood", "trunk", "bumper0", "bumper1"]);

/** The grid's step (m), and how many steps in from a lens's or cell's outline a point counts from: 3 mm. */
const STEP = 0.0015;
const INSET = 2;
/** What stands before a lamp by more than this (m) is another part of the car seen past, not its own skin. */
const NEAR = 0.03;
/** A layer this much (m) behind another is hidden by it, not level with it. */
const BEHIND = 0.0001;
/** What comes through a layer stands over the very place it hides; a panel's step further off to the side than this (m) stands before it as any edge does. */
const BESIDE = 0.005;
/** A surface turned further from the eye than this (cosine) is seen edge-on, where the skin beside a flush lamp rightly hides it. */
const FACING = 0.35;
/** A lens further (m) off the skin under it floats; read where it faces the eye at least this squarely. */
const FLOAT = 0.008;
const FLOAT_FACING = 0.8;
/** Grid kept round a lamp (m). */
const MARGIN = 0.012;
/** The views: turns (degrees) from straight behind or ahead round to the lamp's own side, at each lift above level. */
const TURNS = [-25, 0, 25, 50, 75, 90];
const LIFTS = [-10, 10, 35];

/** The layer of each triangle of `piece`: its vertices' own, or the lens for a boxed lamp (a marker, a high brake lamp) that names none. */
function layersOf({ geometry, lamp }) {
  const { index } = geometry;
  const corners = index ? index.count : geometry.getAttribute("position").count;
  const own = geometry.userData.lampLayers;
  return Array.from({ length: corners / 3 }, (_, t) => (own ? own[index ? index.getX(t * 3) : t * 3] : lamp ? LENS : 0));
}

/** The triangles of panel `piece` without the lamps drawn in its mesh (a bumper's), 9 numbers each. */
export function panelTriangles(piece) {
  const all = trianglesOf(piece.geometry, piece.matrix);
  if (piece.geometry.userData.lampLayers === undefined) return all;
  return Float64Array.from(layersOf(piece).flatMap((layer, t) => (layer === 0 ? Array.from(all.subarray(t * 9, t * 9 + 9)) : [])));
}

/** The skin's normal under every corner `trianglesOf` lists, which a lamp's vertices carry as their own. */
function normalsOf({ geometry, matrix }) {
  const normal = geometry.getAttribute("normal");
  const bare = new THREE.BufferGeometry().setAttribute("position", normal).setIndex(geometry.index);
  return trianglesOf(bare, matrix.clone().setPosition(0, 0, 0));
}

/** A triangle's `corners` and `normals` (9 numbers each), cut at the car's middle where it lies across it: [side, corners, normals] a part. A lamp that runs across a bumper is read a half at a time. */
function halvesOf(corners, normals) {
  const x = [corners[0], corners[3], corners[6]];
  if (Math.min(...x) >= 0 || Math.max(...x) <= 0) return [[x[0] + x[1] + x[2] >= 0 ? 1 : -1, corners, normals]];
  const right = x.map((value) => value > 0);
  const alone = [0, 1, 2].find((k) => right[k] !== right[(k + 1) % 3] && right[k] !== right[(k + 2) % 3]);
  const [a, b, c] = [alone, (alone + 1) % 3, (alone + 2) % 3];
  const cut = (list, to) => [0, 1, 2].map((k) => list[a * 3 + k] + (x[a] / (x[a] - x[to])) * (list[to * 3 + k] - list[a * 3 + k]));
  const parts = (list) => {
    const [pa, pb, pc] = [a, b, c].map((k) => [...list.slice(k * 3, k * 3 + 3)]);
    const [ab, ac] = [cut(list, b), cut(list, c)];
    return [[...pa, ...ab, ...ac], [...ab, ...pb, ...pc], [...ab, ...pc, ...ac]];
  };
  const cutNormals = parts(normals);
  return parts(corners).map((part, k) => [(k === 0) === right[a] ? 1 : -1, part, cutNormals[k]]);
}

/** The lamps of a car's `pieces` (`carPieces`, seated), in place: { name, end, side, face, layers, normals } with `layers[layer]` that layer's triangles and `normals[layer]` the skin's normals under them, 9 numbers each. `face`: where a boxed lamp looks. A fitting that carries both sides' lamps is two. */
export function lampUnits(pieces) {
  const units = new Map();
  for (const piece of pieces) {
    if (piece.lamp === undefined && piece.geometry.userData.lampLayers === undefined) continue;
    const [triangles, normals] = [trianglesOf(piece.geometry, piece.matrix), normalsOf(piece)];
    const face = piece.geometry.userData.lampLayers === undefined ? new THREE.Vector3().setFromMatrixColumn(piece.matrix, 2).normalize() : null;
    for (const [t, layer] of layersOf(piece).entries()) {
      if (layer === 0) continue;
      const at = t * 9;
      const [corners, under] = [triangles.subarray(at, at + 9), normals.subarray(at, at + 9)];
      const end = corners[2] >= 0 ? "front" : "rear";
      for (const [side, part, partNormals] of halvesOf(corners, under)) {
        const name = `${end} ${piece.lamp?.split(" ")[0] ?? "bumper"} ${side > 0 ? "r" : "l"}`;
        if (!units.has(name)) units.set(name, { name, end, side, face, layers: LAMP_LAYERS.map(() => []), normals: LAMP_LAYERS.map(() => []) });
        units.get(name).layers[layer].push(...part);
        units.get(name).normals[layer].push(...partNormals);
      }
    }
  }
  return [...units.values()];
}

/** The lamps' triangles of `pieces` by end and layer, both sides together: { end, layer, triangles }. */
export function lampTriangles(pieces) {
  const units = lampUnits(pieces);
  return ["front", "rear"].flatMap((end) => [LENS, CELL, INLAY, BEZEL, FOOT].map((layer) => ({ end, layer, triangles: units.filter((unit) => unit.end === end).flatMap((unit) => unit.layers[layer]) })));
}

const boundsOf = (triangles) => new THREE.Box3().setFromArray(triangles);

/** The panels' triangles whose bounds meet `box`. */
function skinNear(skins, box) {
  const near = [];
  for (const triangles of skins) {
    for (let at = 0; at < triangles.length; at += 9) {
      let meets = true;
      for (let axis = 0; axis < 3 && meets; axis++) {
        const [a, b, c] = [triangles[at + axis], triangles[at + 3 + axis], triangles[at + 6 + axis]];
        meets = Math.max(a, b, c) >= box.min.getComponent(axis) && Math.min(a, b, c) <= box.max.getComponent(axis);
      }
      if (meets) near.push(...triangles.subarray(at, at + 9));
    }
  }
  return near;
}

/** The fan of eyes on a lamp at `end` of side `side`: each { turn, lift, right, up, toward }, `toward` pointing at the eye. */
function viewsOn({ end, side }) {
  const back = end === "front" ? 1 : -1;
  return LIFTS.flatMap((lift) =>
    TURNS.map((turn) => {
      const [t, l] = [(turn * Math.PI) / 180, (lift * Math.PI) / 180];
      const toward = new THREE.Vector3(side * Math.sin(t) * Math.cos(l), Math.sin(l), back * Math.cos(t) * Math.cos(l));
      const right = new THREE.Vector3(0, 1, 0).cross(toward).normalize();
      return { turn, lift, right, up: toward.clone().cross(right), toward };
    }),
  );
}

/** An empty grid over `triangles` as `view` sees them. */
function gridOver(triangles, view) {
  const p = new THREE.Vector3();
  const box = new THREE.Box2();
  for (let at = 0; at < triangles.length; at += 3) {
    p.fromArray(triangles, at);
    box.expandByPoint(new THREE.Vector2(p.dot(view.right), p.dot(view.up)));
  }
  box.expandByScalar(MARGIN);
  return { left: box.min.x, bottom: box.min.y, width: Math.ceil((box.max.x - box.min.x) / STEP), height: Math.ceil((box.max.y - box.min.y) / STEP) };
}

/** How squarely the triangle a-b-c, flattened into grid steps with its depth in metres, faces the eye. */
function ownFacing(a, b, c, area) {
  const [bz, cz] = [(b.z - a.z) / STEP, (c.z - a.z) / STEP];
  const [nx, ny] = [(b.y - a.y) * cz - bz * (c.y - a.y), bz * (c.x - a.x) - (b.x - a.x) * cz];
  return Math.abs(area) / Math.sqrt(nx * nx + ny * ny + area * area);
}

/** `triangles` drawn into `grid`: per point the depth of the nearest one (toward the eye) and how squarely the skin of its `normals` faces it (its own face without them). `frontOnly`: those turned away are not drawn, as a lamp's are not. */
function drawn(triangles, view, grid, { normals = null, frontOnly = false }) {
  const depth = new Float32Array(grid.width * grid.height).fill(-Infinity);
  const facing = new Float32Array(depth.length);
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const flat = (at, out) => {
    out.fromArray(triangles, at);
    const [x, y, z] = [(out.dot(view.right) - grid.left) / STEP, (out.dot(view.up) - grid.bottom) / STEP, out.dot(view.toward)];
    return out.set(x, y, z);
  };
  for (let at = 0; at < triangles.length; at += 9) {
    flat(at, a);
    flat(at + 3, b);
    flat(at + 6, c);
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (area === 0 || (frontOnly && area < 0)) continue;
    const [na, nb, nc] = normals === null ? new Array(3).fill(ownFacing(a, b, c, area)) : [0, 3, 6].map((corner) => n.fromArray(normals, at + corner).normalize().dot(view.toward));
    const [x1, y1] = [Math.min(grid.width - 1, Math.floor(Math.max(a.x, b.x, c.x))), Math.min(grid.height - 1, Math.floor(Math.max(a.y, b.y, c.y)))];
    for (let y = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y))); y <= y1; y++) {
      for (let x = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x))); x <= x1; x++) {
        const v = ((x - a.x) * (c.y - a.y) - (y - a.y) * (c.x - a.x)) / area;
        const w = ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        const z = a.z + v * (b.z - a.z) + w * (c.z - a.z);
        const point = y * grid.width + x;
        if (z <= depth[point]) continue;
        depth[point] = z;
        facing[point] = na + v * (nb - na) + w * (nc - na);
      }
    }
  }
  return { depth, facing };
}

/** The points of `layer` at least `INSET` steps inside its outline. */
function insideOf({ depth }, { width, height }) {
  const inside = new Uint8Array(depth.length);
  for (let y = INSET; y < height - INSET; y++) {
    for (let x = INSET; x < width - INSET; x++) {
      let whole = 1;
      for (let dy = -INSET; dy <= INSET && whole; dy++) for (let dx = -INSET; dx <= INSET && whole; dx++) whole = depth[(y + dy) * width + x + dx] > -Infinity ? 1 : 0;
      inside[y * width + x] = whole;
    }
  }
  return inside;
}

/** Points of the grid no lamp layer draws, either side of it, that the lamp wholly rings: holes in it. */
function holesIn({ depth }, { width, height }) {
  const outside = Uint8Array.from(depth, (z) => (z > -Infinity ? 1 : 0));
  const queue = [0];
  outside[0] = 2;
  while (queue.length > 0) {
    const point = queue.pop();
    const x = point % width;
    for (const [next, on] of [[point - 1, x > 0], [point + 1, x < width - 1], [point - width, point >= width], [point + width, point < width * (height - 1)]]) {
      if (!on || outside[next] !== 0) continue;
      outside[next] = 2;
      queue.push(next);
    }
  }
  return outside.map((state) => (state === 0 ? 1 : 0));
}

/** The faults read, each { is(point): whether that grid point shows it } over the layers `see` drew. */
function faultsOf({ skin, under: beside, layers, inside, holes, face }) {
  const [, lens, cell, inlay, bezel] = layers;
  const hidden = (under, over, point) => {
    const [ahead, facing] = [over.depth[point] - under.depth[point], under.facing[point]];
    return facing >= FACING && ahead > BEHIND && ahead < NEAR && ahead * Math.sqrt(Math.max(0, 1 - facing * facing)) < BESIDE;
  };
  return {
    skinOverLens: (point) => inside[LENS][point] === 1 && hidden(lens, skin, point),
    skinOverCell: (point) => inside[CELL][point] === 1 && hidden(cell, skin, point),
    skinOverInlay: (point) => hidden(inlay, skin, point),
    skinOverBezel: (point) => hidden(bezel, skin, point),
    lensOverCell: (point) => inside[CELL][point] === 1 && hidden(cell, lens, point),
    underOverInlay: (point) => hidden(inlay, lens, point) || hidden(inlay, cell, point),
    lensOverBezel: (point) => hidden(bezel, lens, point),
    hole: (point) => holes[point] === 1 && skin.facing[point] >= FACING,
    floats: (point) => face === null && inside[LENS][point] === 1 && lens.facing[point] >= FLOAT_FACING && (lens.depth[point] - beside[point]) * lens.facing[point] > FLOAT,
  };
}

/** `depth` with every point raised to the nearest surface within `BESIDE` of it: at a panel's step a lens lies on the step's edge, not on the skin past it. */
function besideOf(depth, { width, height }) {
  const reach = Math.floor(BESIDE / STEP);
  const along = (from, step, count, stride, lines) => {
    const out = new Float32Array(from.length);
    for (let line = 0; line < lines; line++) {
      for (let i = 0; i < count; i++) {
        let most = -Infinity;
        for (let k = Math.max(0, i - reach); k <= Math.min(count - 1, i + reach); k++) most = Math.max(most, from[line * stride + k * step]);
        out[line * stride + i * step] = most;
      }
    }
    return out;
  };
  return along(along(depth, 1, width, width, height), width, height, 1, width);
}

/** Everything one eye sees of a lamp and the skin round it. */
function see(unit, all, skin, view) {
  const grid = gridOver(all, view);
  const layers = unit.layers.map((triangles, layer) => drawn(triangles, view, grid, { normals: unit.normals[layer], frontOnly: true }));
  const panels = drawn(skin, view, grid, {});
  return { grid, layers, skin: panels, under: besideOf(panels.depth, grid), inside: layers.map((layer) => insideOf(layer, grid)), holes: holesIn(drawn(all, view, grid, {}), grid), face: unit.face };
}

/** One fault's area (cm²) in one view, and its middle in the car's frame. */
function areaOf(isFault, { grid, layers, skin }, view) {
  let count = 0;
  const middle = new THREE.Vector3();
  for (let point = 0; point < grid.width * grid.height; point++) {
    if (!isFault(point)) continue;
    count++;
    const depth = Math.max(skin.depth[point], ...layers.map((layer) => layer.depth[point]));
    middle.addScaledVector(view.right, grid.left + (point % grid.width) * STEP).addScaledVector(view.up, grid.bottom + Math.floor(point / grid.width) * STEP);
    if (depth > -Infinity) middle.addScaledVector(view.toward, depth);
  }
  return { cm2: count * STEP * STEP * 1e4, at: middle.divideScalar(Math.max(1, count)).toArray().map((n) => +n.toFixed(3)) };
}

/** `unit` as it is read: a boxed lamp by its face alone, its sides standing in the skin by design. */
function readable(unit) {
  if (unit.face === null) return unit;
  const kept = unit.normals.map((normals) => Array.from({ length: normals.length / 9 }, (_, t) => t).filter((t) => new THREE.Vector3().fromArray(normals, t * 9).normalize().dot(unit.face) > 0.9));
  const only = (lists) => lists.map((list, layer) => kept[layer].flatMap((t) => list.slice(t * 9, t * 9 + 9)));
  return { ...unit, layers: only(unit.layers), normals: only(unit.normals) };
}

/** Each lamp of a car's `pieces`: { name, faults } with every fault's worst view, { cm2, at, view: [turn, lift] }. */
export function lampFaults(pieces) {
  const skins = pieces.filter(({ piece }) => LAMP_SKINS.has(piece)).map(panelTriangles);
  return lampUnits(pieces).map(readable).map((unit) => {
    const all = unit.layers.flat();
    const skin = skinNear(skins, boundsOf(all).expandByScalar(2 * NEAR));
    const faults = {};
    for (const view of viewsOn(unit)) {
      const seen = see(unit, all, skin, view);
      for (const [fault, isFault] of Object.entries(faultsOf(seen))) {
        const { cm2, at } = areaOf(isFault, seen, view);
        if (faults[fault] === undefined || cm2 > faults[fault].cm2) faults[fault] = { cm2, at, view: [view.turn, view.lift] };
      }
    }
    return { name: unit.name, faults };
  });
}
