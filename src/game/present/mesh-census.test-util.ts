import type * as THREE from "three";

/** Positions closer than this (m) are one vertex. */
const WELD_M = 1e-4;
/** Boundary edges on one line are matched in this pitch (m) of offset and 1e-3 of direction. */
const LINE_M = 1e-3;
/** A triangle under this area (m²) is degenerate. */
const DEGENERATE_AREA = 1e-12;

/**
 * What a triangle soup's edges say about it, on welded positions. `gaps` are the boundary no opposite-facing boundary covers (a T-junction of exact edges is none); `free` the gaps
 * with a quarter, a half and three quarters point on no other surface (a hole or a rim, not an edge butted into a face), `freeM` their length.
 */
export type EdgeCensus = { tris: number; open: number; flipped: number; nonManifold: number; degenerate: number; volume: number; gaps: Gap[]; free: Gap[]; freeM: number };

const lengthOf = (gap: Gap): number => Math.sqrt((gap.to[0] - gap.from[0]) ** 2 + (gap.to[1] - gap.from[1]) ** 2 + (gap.to[2] - gap.from[2]) ** 2);

/** The corners of `geometries` (indexed or not) as one non-indexed position array. */
export function soupOf(geometries: readonly THREE.BufferGeometry[]): Float32Array {
  const parts = geometries.map((geometry) => (geometry.index === null ? geometry : geometry.toNonIndexed()).getAttribute("position").array);
  const soup = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    soup.set(part, at);
    at += part.length;
  }
  return soup;
}

/** The welded vertex id of every corner. */
function weldedIds(position: ArrayLike<number>, index: ArrayLike<number> | null): Int32Array {
  const corners = index === null ? position.length / 3 : index.length;
  const ids = new Int32Array(corners);
  const seen = new Map<string, number>();
  for (let corner = 0; corner < corners; corner++) {
    const v = (index === null ? corner : index[corner]!) * 3;
    const key = `${Math.round(position[v]! / WELD_M)},${Math.round(position[v + 1]! / WELD_M)},${Math.round(position[v + 2]! / WELD_M)}`;
    let id = seen.get(key);
    if (id === undefined) {
      id = seen.size;
      seen.set(key, id);
    }
    ids[corner] = id;
  }
  return ids;
}

/** A directed use of an edge: which welded vertex pair, and the corners its triangle walks it between. */
type EdgeUse = { forward: number; backward: number; from: number; to: number };

/** Every triangle's three edges, by vertex pair: how many triangles walk each way. */
function edgeUses(ids: Int32Array): Map<number, EdgeUse> {
  const uses = new Map<number, EdgeUse>();
  for (let corner = 0; corner < ids.length; corner += 3) {
    for (let side = 0; side < 3; side++) {
      const from = ids[corner + side]!;
      const to = ids[corner + ((side + 1) % 3)]!;
      if (from === to) continue;
      const key = Math.min(from, to) * 4194304 + Math.max(from, to);
      let use = uses.get(key);
      if (use === undefined) {
        use = { forward: 0, backward: 0, from: corner + side, to: corner + ((side + 1) % 3) };
        uses.set(key, use);
      }
      if (from < to) use.forward++;
      else use.backward++;
    }
  }
  return uses;
}

/** Signed volume (m³) and the count of zero-area triangles. */
function volumeAndDegenerate(position: ArrayLike<number>, index: ArrayLike<number> | null): { volume: number; degenerate: number } {
  const corners = index === null ? position.length / 3 : index.length;
  let volume = 0;
  let degenerate = 0;
  const at = (corner: number): number => (index === null ? corner : index[corner]!) * 3;
  for (let corner = 0; corner < corners; corner += 3) {
    const a = at(corner);
    const b = at(corner + 1);
    const c = at(corner + 2);
    const ux = position[b]! - position[a]!;
    const uy = position[b + 1]! - position[a + 1]!;
    const uz = position[b + 2]! - position[a + 2]!;
    const vx = position[c]! - position[a]!;
    const vy = position[c + 1]! - position[a + 1]!;
    const vz = position[c + 2]! - position[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < DEGENERATE_AREA) degenerate++;
    volume += (position[a]! * nx + position[a + 1]! * ny + position[a + 2]! * nz) / 6;
  }
  return { volume, degenerate };
}

/** A boundary edge as an interval along its line: `sign` is +1 when walked along the line's canonical direction. */
type Span = { line: string; t0: number; t1: number; sign: number; origin: Vec3; dir: Vec3 };

/** A stretch of boundary no boundary walked the other way covers. */
export type Gap = { from: Vec3; to: Vec3 };

type Vec3 = readonly [number, number, number];

/** The boundary edge from corner `from` to corner `to` as a span of its line. */
function spanOf(position: ArrayLike<number>, index: ArrayLike<number> | null, from: number, to: number): Span | null {
  const a = (index === null ? from : index[from]!) * 3;
  const b = (index === null ? to : index[to]!) * 3;
  let dx = position[b]! - position[a]!;
  let dy = position[b + 1]! - position[a + 1]!;
  let dz = position[b + 2]! - position[a + 2]!;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (length === 0) return null;
  dx /= length;
  dy /= length;
  dz /= length;
  const lead = Math.abs(dx) > LINE_M ? dx : Math.abs(dy) > LINE_M ? dy : dz;
  const sign = lead > 0 ? 1 : -1;
  const ux = dx * sign;
  const uy = dy * sign;
  const uz = dz * sign;
  const along = position[a]! * ux + position[a + 1]! * uy + position[a + 2]! * uz;
  const px = position[a]! - along * ux;
  const py = position[a + 1]! - along * uy;
  const pz = position[a + 2]! - along * uz;
  const line = `${Math.round(ux / LINE_M)},${Math.round(uy / LINE_M)},${Math.round(uz / LINE_M)}|${Math.round(px / LINE_M)},${Math.round(py / LINE_M)},${Math.round(pz / LINE_M)}`;
  const t1 = along + length * sign;
  return { line, t0: Math.min(along, t1), t1: Math.max(along, t1), sign, origin: [px, py, pz], dir: [ux, uy, uz] };
}

/** The stretches of one line where its spans of the two signs do not cancel. */
function gapsOnLine(spans: readonly Span[]): Gap[] {
  const breaks = [...new Set(spans.flatMap((span) => [span.t0, span.t1]))].sort((p, q) => p - q);
  const { origin, dir } = spans[0]!;
  const pointAt = (t: number): Vec3 => [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
  const gaps: Gap[] = [];
  for (let at = 0; at + 1 < breaks.length; at++) {
    const mid = (breaks[at]! + breaks[at + 1]!) / 2;
    let balance = 0;
    for (const span of spans) if (span.t0 < mid && mid < span.t1) balance += span.sign;
    if (balance !== 0) gaps.push({ from: pointAt(breaks[at]!), to: pointAt(breaks[at + 1]!) });
  }
  return gaps;
}

/** The boundary edges no boundary edge walked the other way covers. */
function gapsOf(spans: readonly Span[]): Gap[] {
  const lines = new Map<string, Span[]>();
  for (const span of spans) {
    const list = lines.get(span.line);
    if (list === undefined) lines.set(span.line, [span]);
    else list.push(span);
  }
  return [...lines.values()].flatMap(gapsOnLine);
}

/** The distance a point may stand off a face and still lie on it (m), and how far inside its edges it must be to be on its middle. */
const ON_FACE_M = 1e-3;

/** Whether `point` lies strictly inside some triangle of the soup. */
function onSomeFace(position: ArrayLike<number>, index: ArrayLike<number> | null, point: Vec3): boolean {
  const corners = index === null ? position.length / 3 : index.length;
  const at = (corner: number): number => (index === null ? corner : index[corner]!) * 3;
  for (let corner = 0; corner < corners; corner += 3) {
    const a = at(corner);
    const b = at(corner + 1);
    const c = at(corner + 2);
    if (insideTriangle(position, a, b, c, point)) return true;
  }
  return false;
}

/** Whether `point` is within `ON_FACE_M` of the plane of triangle (a, b, c) and at least that far inside its three edges. */
function insideTriangle(position: ArrayLike<number>, a: number, b: number, c: number, point: Vec3): boolean {
  const ex = position[b]! - position[a]!;
  const ey = position[b + 1]! - position[a + 1]!;
  const ez = position[b + 2]! - position[a + 2]!;
  const fx = position[c]! - position[a]!;
  const fy = position[c + 1]! - position[a + 1]!;
  const fz = position[c + 2]! - position[a + 2]!;
  const nx = ey * fz - ez * fy;
  const ny = ez * fx - ex * fz;
  const nz = ex * fy - ey * fx;
  const area2 = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (area2 < 1e-9) return false;
  const px = point[0] - position[a]!;
  const py = point[1] - position[a + 1]!;
  const pz = point[2] - position[a + 2]!;
  if (Math.abs(px * nx + py * ny + pz * nz) / area2 > ON_FACE_M) return false;
  return insideEdge(position, a, b, point, nx, ny, nz, area2) && insideEdge(position, b, c, point, nx, ny, nz, area2) && insideEdge(position, c, a, point, nx, ny, nz, area2);
}

/** Whether `point` is more than `ON_FACE_M` inside the edge from vertex `from` to vertex `to` of a triangle whose normal is n (length `area2`). */
function insideEdge(position: ArrayLike<number>, from: number, to: number, point: Vec3, nx: number, ny: number, nz: number, area2: number): boolean {
  const ex = position[to]! - position[from]!;
  const ey = position[to + 1]! - position[from + 1]!;
  const ez = position[to + 2]! - position[from + 2]!;
  // n × e points to the inside of a counter-clockwise triangle.
  const sx = ny * ez - nz * ey;
  const sy = nz * ex - nx * ez;
  const sz = nx * ey - ny * ex;
  const px = point[0] - position[from]!;
  const py = point[1] - position[from + 1]!;
  const pz = point[2] - position[from + 2]!;
  return (px * sx + py * sy + pz * sz) / (area2 * Math.sqrt(ex * ex + ey * ey + ez * ez)) > ON_FACE_M;
}

/** Where along a gap its cover is looked for: a diagonal of the face it lies on may pass through any one of them. */
const COVER_SAMPLES = [0.25, 0.5, 0.75] as const;

/** The gaps none of whose sample points lies on a face. */
function freeGaps(position: ArrayLike<number>, index: ArrayLike<number> | null, gaps: readonly Gap[]): Gap[] {
  return gaps.filter((gap) => !COVER_SAMPLES.some((s) => onSomeFace(position, index, [gap.from[0] + (gap.to[0] - gap.from[0]) * s, gap.from[1] + (gap.to[1] - gap.from[1]) * s, gap.from[2] + (gap.to[2] - gap.from[2]) * s])));
}

/**
 * Edge census of a triangle soup (`position` xyz triples, three corners a triangle; with `index`, corners are looked up in it): `open` edges one triangle has, `flipped` edges two
 * triangles walk the same way, `nonManifold` edges more than two share, `volume` negative for an inside-out shell.
 */
export function edgeCensus(position: ArrayLike<number>, index: ArrayLike<number> | null = null): EdgeCensus {
  const ids = weldedIds(position, index);
  const spans: Span[] = [];
  let open = 0;
  let flipped = 0;
  let nonManifold = 0;
  for (const use of edgeUses(ids).values()) {
    const walks = use.forward + use.backward;
    if (walks > 2) nonManifold++;
    else if (walks === 2 && use.forward !== 1) flipped++;
    else if (walks === 1) {
      open++;
      const span = spanOf(position, index, use.from, use.to);
      if (span !== null) spans.push(span);
    }
  }
  const gaps = gapsOf(spans);
  const free = freeGaps(position, index, gaps);
  return { tris: ids.length / 3, open, flipped, nonManifold, ...volumeAndDegenerate(position, index), gaps, free, freeM: free.reduce((sum, gap) => sum + lengthOf(gap), 0) };
}

/** An `.obj` of the soup, vertices welded, for the Sculta CLI. */
export function objOf(position: ArrayLike<number>): string {
  const ids = weldedIds(position, null);
  const written = new Map<number, number>();
  const lines: string[] = [];
  for (let corner = 0; corner < ids.length; corner++) {
    if (written.has(ids[corner]!)) continue;
    written.set(ids[corner]!, written.size + 1);
    lines.push(`v ${position[corner * 3]} ${position[corner * 3 + 1]} ${position[corner * 3 + 2]}`);
  }
  for (let corner = 0; corner < ids.length; corner += 3) lines.push(`f ${written.get(ids[corner]!)} ${written.get(ids[corner + 1]!)} ${written.get(ids[corner + 2]!)}`);
  return `${lines.join("\n")}\n`;
}
