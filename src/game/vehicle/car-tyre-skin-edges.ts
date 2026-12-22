import type * as THREE from "three";
import { incidenceOf, type Incidence } from "../deform/fast-normals.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { INNER_PANEL, PRIMER_ATTRIBUTE, WELL_PANEL } from "./constants.ts";
import { DIRTY_WORD, ROW_KEEP } from "./tyre-carried.ts";

/** How fast (m per m of rest distance) a carried lift falls off along the skin at least: past the rows above a held point it spreads a hand's width, where a near-flat deck would carry it whole. */
const SPREAD = 0.5;

/** A mesh's edges between distinct rest points (a crease's copies welded into one), each from its lower end to its higher one. The points are numbered lowest first, so an edge always leads to a higher number. */
export type RestEdges = { weld: Int32Array; start: Int32Array; to: Int32Array; drop: Float32Array };

/** The upward edges of the mesh over `rest` (`index` its triangles); `drop`: how much of a lift the higher end may stand short of it (`ROW_KEEP`, `SPREAD`). */
export function restEdges(rest: Float32Array, index: THREE.BufferAttribute | null): RestEdges {
  const count = rest.length / 3;
  const weld = new Int32Array(count);
  // A point is its first vertex's position, welded by exact value (-0 with 0): an open-addressed table of point numbers, probed in a power of two at least twice the vertices.
  const bits = new Uint32Array(rest.buffer, rest.byteOffset, rest.length);
  const mask = (1 << (32 - Math.clz32(Math.max(8, 2 * count) - 1))) - 1;
  const shift = Math.clz32(mask);
  const table = new Int32Array(mask + 1).fill(-1);
  const points = new Int32Array(count);
  let found = 0;
  for (let v = 0; v < count; v++) {
    const o = v * 3;
    const x = rest[o]!;
    const y = rest[o + 1]!;
    const z = rest[o + 2]!;
    // The product's top bits, so sign and exponent (an x-mirrored twin) reach the slot.
    let slot = Math.imul(Math.imul(Math.imul(x === 0 ? 0 : bits[o]!, 0x9e3779b1) ^ (y === 0 ? 0 : bits[o + 1]!), 0x85ebca6b) ^ (z === 0 ? 0 : bits[o + 2]!), 0xc2b2ae35) >>> shift;
    for (;;) {
      const p = table[slot]!;
      if (p < 0) {
        table[slot] = found;
        weld[v] = found;
        points[found++] = v;
        break;
      }
      const at = points[p]! * 3;
      if (rest[at] === x && rest[at + 1] === y && rest[at + 2] === z) {
        weld[v] = p;
        break;
      }
      slot = (slot + 1) & mask;
    }
  }
  // Points ranked lowest first, then each point's rest position by rank.
  const order = Int32Array.from(points.subarray(0, found).keys()).sort((p, q) => rest[points[p]! * 3 + 1]! - rest[points[q]! * 3 + 1]!);
  const rank = new Int32Array(found);
  const at = new Int32Array(found);
  for (let k = 0; k < found; k++) {
    rank[order[k]!] = k;
    at[k] = points[order[k]!]! * 3;
  }
  for (let v = 0; v < count; v++) weld[v] = rank[weld[v]!]!;
  // The upward edges (lower rank, higher rank) in triangle order, then grouped by lower rank (CSR) in that order.
  const corners = index ? index.count : count;
  const lows = new Int32Array(corners);
  const highs = new Int32Array(corners);
  const start = new Int32Array(found + 1);
  let edges = 0;
  for (let t = 0; t + 2 < corners; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = weld[index ? index.getX(t + k) : t + k]!;
      const b = weld[index ? index.getX(t + ((k + 1) % 3)) : t + ((k + 1) % 3)]!;
      const ya = rest[at[a]! + 1]!;
      const yb = rest[at[b]! + 1]!;
      if (ya < yb) {
        lows[edges] = a;
        highs[edges++] = b;
      } else if (yb < ya) {
        lows[edges] = b;
        highs[edges++] = a;
      }
    }
  }
  for (let e = 0; e < edges; e++) start[lows[e]! + 1]!++;
  for (let p = 0; p < found; p++) start[p + 1] = start[p + 1]! + start[p]!;
  const fill = start.slice(0, found);
  const to = new Int32Array(edges);
  const drop = new Float32Array(edges);
  for (let e = 0; e < edges; e++) {
    const slot = fill[lows[e]!]!++;
    const from = at[lows[e]!]!;
    const upTo = at[highs[e]!]!;
    const rise = rest[upTo + 1]! - rest[from + 1]!;
    to[slot] = highs[e]!;
    drop[slot] = Math.max((1 - ROW_KEEP) * rise, SPREAD * hypot3(rest[upTo]! - rest[from]!, rise, rest[upTo + 2]! - rest[from + 2]!));
  }
  return { weld, start, to, drop };
}

/** Each welded point's neighbours over every edge of the mesh (CSR, `start`/`to`), and `rep`, a vertex standing for each point. */
export type SkinNeighbours = { start: Int32Array; to: Int32Array; rep: Int32Array };

function skinNeighbours(weld: Int32Array, points: number, corners: ArrayLike<number>): SkinNeighbours {
  const rep = new Int32Array(points).fill(-1);
  for (let v = 0; v < weld.length; v++) if (rep[weld[v]!]! < 0) rep[weld[v]!] = v;
  const raw = new Int32Array(points + 1);
  for (let t = 0; t + 2 < corners.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = weld[corners[t + k]!]!;
      const b = weld[corners[t + ((k + 1) % 3)]!]!;
      if (a === b) continue;
      raw[a + 1]!++;
      raw[b + 1]!++;
    }
  }
  for (let p = 0; p < points; p++) raw[p + 1] = raw[p + 1]! + raw[p]!;
  const filled = raw.slice(0, points);
  const all = new Int32Array(raw[points]!);
  for (let t = 0; t + 2 < corners.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = weld[corners[t + k]!]!;
      const b = weld[corners[t + ((k + 1) % 3)]!]!;
      if (a === b) continue;
      all[filled[a]!++] = b;
      all[filled[b]!++] = a;
    }
  }
  // An edge shared by two triangles was listed twice: keep each neighbour once per point.
  const start = new Int32Array(points + 1);
  const seen = new Int32Array(points).fill(-1);
  let n = 0;
  for (let p = 0; p < points; p++) {
    for (let e = raw[p]!; e < raw[p + 1]!; e++) {
      const q = all[e]!;
      if (seen[q] === p) continue;
      seen[q] = p;
      all[n++] = q;
    }
    start[p + 1] = n;
  }
  return { start, to: all.slice(0, n), rep };
}

/** The upward edges the other way (CSR): the points with an edge up to each point. */
function downEdges({ start, to }: RestEdges, points: number): Pick<SkinShape, "downStart" | "downTo"> {
  const downStart = new Int32Array(points + 2);
  for (let e = 0; e < to.length; e++) downStart[to[e]! + 2]!++;
  for (let q = 0; q < points; q++) downStart[q + 2]! += downStart[q + 1]!;
  const downTo = new Int32Array(to.length);
  for (let p = 0; p < points; p++) for (let e = start[p]!; e < start[p + 1]!; e++) downTo[downStart[to[e]! + 1]!++] = p;
  return { downStart: downStart.subarray(0, points + 1), downTo };
}

/** Per vertex, 1 for a wheel well's liner by its rest tone: nearer the liner's than the bay panel's, since the bay's arch edges blend from one to the other. */
function linerOf(geometry: THREE.BufferGeometry, vertices: number): Uint8Array {
  const liner = new Uint8Array(vertices);
  const tone = geometry.getAttribute(PRIMER_ATTRIBUTE);
  if (tone) for (let v = 0; v < vertices; v++) liner[v] = tone.getX(v) >= (INNER_PANEL + WELL_PANEL) / 2 ? 1 : 0;
  return liner;
}

/** What a tyre hold needs only while it runs, per welded point unless said: `TyreSkin` and `Carried` name each. Every hold leaves `bump`, `dirty`, `mark`, `queued` and `triangleMark` zero. */
export type HoldRoom = {
  lift: Float32Array;
  push: Float32Array;
  pushDir: Float32Array;
  bump: Float32Array;
  ownLift: Float32Array;
  dirty: Uint8Array;
  dirtyWords: Uint32Array;
  queue: Int32Array;
  queued: Uint8Array;
  seen: Uint8Array;
  cap: Float64Array;
  touched: Int32Array;
  mark: Uint8Array;
  /** Per vertex. */
  scratch: Int32Array;
  /** Per triangle. */
  triangleMark: Uint8Array;
};

function holdRoom(vertices: number, points: number, triangles: number): HoldRoom {
  const dirtyBytes = new ArrayBuffer(Math.ceil(points / DIRTY_WORD) * DIRTY_WORD);
  return {
    lift: new Float32Array(points),
    push: new Float32Array(points),
    pushDir: new Float32Array(points * 3),
    bump: new Float32Array(points),
    ownLift: new Float32Array(points),
    dirty: new Uint8Array(dirtyBytes),
    dirtyWords: new Uint32Array(dirtyBytes),
    queue: new Int32Array(points),
    queued: new Uint8Array(points),
    seen: new Uint8Array(points),
    cap: new Float64Array(points),
    touched: new Int32Array(points),
    mark: new Uint8Array(points),
    scratch: new Int32Array(vertices),
    triangleMark: new Uint8Array(triangles),
  };
}

/** What a tyre hold reads of a mesh at rest, and the room it works in: the same for every car that draws the mesh, so one stands for all of them (`skinShape`). */
export type SkinShape = {
  /** The mesh's vertex ids, three a triangle, and each vertex's triangles. */
  corners: ArrayLike<number>;
  incidence: Incidence;
  edges: RestEdges;
  neighbours: SkinNeighbours;
  /** `edges` the other way: `downTo[downStart[q]..downStart[q + 1]]` are the points with an upward edge to `q`. */
  downStart: Int32Array;
  downTo: Int32Array;
  /** Per vertex, 1 for a wheel well's liner. */
  liner: Uint8Array;
  room: HoldRoom;
};

/** Per index array, which every car of a style shares (`ownGeometry`), the mesh's shape. */
const shapes = new WeakMap<ArrayLike<number>, SkinShape>();

/** The shape of `geometry` whose vertices rest at `rest`: built by the first car of the style, before it is ever hit, and read by the rest. A mesh with no index has one of its own. */
export function skinShape(rest: Float32Array, geometry: THREE.BufferGeometry): SkinShape {
  const { index } = geometry;
  const known = index === null ? undefined : shapes.get(index.array);
  if (known !== undefined) return known;
  const vertices = rest.length / 3;
  const corners = index === null ? Int32Array.from({ length: vertices }, (_, v) => v) : index.array;
  const edges = restEdges(rest, index);
  const points = edges.start.length - 1;
  const shape: SkinShape = {
    corners,
    incidence: incidenceOf(corners, vertices),
    edges,
    neighbours: skinNeighbours(edges.weld, points, corners),
    ...downEdges(edges, points),
    liner: linerOf(geometry, vertices),
    room: holdRoom(vertices, points, Math.floor(corners.length / 3)),
  };
  if (index !== null) shapes.set(index.array, shape);
  return shape;
}
