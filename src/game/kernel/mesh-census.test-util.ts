/** What a triangle mesh's welded edges say about it: open edges (one face), non-manifold edges (three or more), edges whose two faces wind the same way, zero-area triangles, and each closed piece's signed volume. */
type MeshCensus = {
  triangles: number;
  open: number;
  nonManifold: number;
  flipped: number;
  degenerate: number;
  pieces: readonly MeshPiece[];
};

/** One connected piece of the welded mesh: its triangles, open edges, signed volume (m³; negative: wound inside out) and bounding box (x, y, z lows then highs). */
type MeshPiece = { triangles: number; open: number; volume: number; box: number[] };

/** The edge between welded vertices `from` and `to` is the same key either way round. */
function edgeKey(from: number, to: number, vertices: number): number {
  return from < to ? from * vertices + to : to * vertices + from;
}

/** Each vertex's welded id: the lowest vertex of its position at `tolerance` (m), so duplicated seam vertices count once. */
export function weldIds(position: ArrayLike<number>, tolerance: number): Int32Array {
  const count = position.length / 3;
  const ids = new Int32Array(count);
  const first = new Map<string, number>();
  for (let v = 0; v < count; v++) {
    const key = `${Math.round(position[v * 3]! / tolerance)},${Math.round(position[v * 3 + 1]! / tolerance)},${Math.round(position[v * 3 + 2]! / tolerance)}`;
    const seen = first.get(key);
    if (seen === undefined) first.set(key, v);
    ids[v] = seen ?? v;
  }
  return ids;
}

/** Per welded edge: how many triangles use it, and the sum of the directions they run it in (+1 low to high, -1 back): two consistent faces cancel. */
function edgeUses(ids: Int32Array, index: ArrayLike<number>): { uses: Map<number, number>; sense: Map<number, number> } {
  const uses = new Map<number, number>();
  const sense = new Map<number, number>();
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const from = ids[index[t + k]!]!;
      const to = ids[index[t + (k + 1) % 3]!]!;
      if (from === to) continue;
      const key = edgeKey(from, to, ids.length);
      uses.set(key, (uses.get(key) ?? 0) + 1);
      sense.set(key, (sense.get(key) ?? 0) + (from < to ? 1 : -1));
    }
  }
  return { uses, sense };
}

/** Twice the area of triangle (a, b, c) of `position`, squared: zero for a sliver. */
function areaSquared(position: ArrayLike<number>, a: number, b: number, c: number): number {
  const ux = position[b * 3]! - position[a * 3]!;
  const uy = position[b * 3 + 1]! - position[a * 3 + 1]!;
  const uz = position[b * 3 + 2]! - position[a * 3 + 2]!;
  const vx = position[c * 3]! - position[a * 3]!;
  const vy = position[c * 3 + 1]! - position[a * 3 + 1]!;
  const vz = position[c * 3 + 2]! - position[a * 3 + 2]!;
  const x = uy * vz - uz * vy;
  const y = uz * vx - ux * vz;
  const z = ux * vy - uy * vx;
  return x * x + y * y + z * z;
}

/** The root of `v` in the union-find `parent`, flattening the path. */
function rootOf(parent: Int32Array, v: number): number {
  let root = v;
  while (parent[root] !== root) root = parent[root]!;
  for (let at = v; parent[at] !== root; ) [parent[at], at] = [root, parent[at]!];
  return root;
}

/** The welded mesh's pieces joined through shared vertices: each vertex's piece root. */
function pieceRoots(index: ArrayLike<number>, ids: Int32Array): Int32Array {
  const parent = Int32Array.from(ids.keys());
  for (let t = 0; t < index.length; t += 3) {
    const root = rootOf(parent, ids[index[t]!]!);
    for (let k = 1; k < 3; k++) parent[rootOf(parent, ids[index[t + k]!]!)] = root;
  }
  return parent;
}

/** Six times the signed volume of the tetrahedron from `centre` over triangle (a, b, c). */
function tetrahedron(position: ArrayLike<number>, a: number, b: number, c: number, centre: readonly number[]): number {
  const [ax, ay, az] = [position[a * 3]! - centre[0]!, position[a * 3 + 1]! - centre[1]!, position[a * 3 + 2]! - centre[2]!];
  const [bx, by, bz] = [position[b * 3]! - centre[0]!, position[b * 3 + 1]! - centre[1]!, position[b * 3 + 2]! - centre[2]!];
  const [cx, cy, cz] = [position[c * 3]! - centre[0]!, position[c * 3 + 1]! - centre[1]!, position[c * 3 + 2]! - centre[2]!];
  return ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
}

/** The welded mesh's connected pieces, each with its triangle count, open-edge count, bounding box and signed volume taken about its box's middle (so an open tube reads its outward flux, not the origin's). */
function piecesOf(position: ArrayLike<number>, index: ArrayLike<number>, ids: Int32Array, uses: Map<number, number>): MeshPiece[] {
  const parent = pieceRoots(index, ids);
  const pieces = new Map<number, MeshPiece>();
  for (let t = 0; t < index.length; t += 3) {
    const key = rootOf(parent, ids[index[t]!]!);
    const piece = pieces.get(key) ?? { triangles: 0, open: 0, volume: 0, box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] };
    piece.triangles++;
    for (let k = 0; k < 3; k++) for (let axis = 0; axis < 3; axis++) {
      piece.box[axis] = Math.min(piece.box[axis]!, position[index[t + k]! * 3 + axis]!);
      piece.box[axis + 3] = Math.max(piece.box[axis + 3]!, position[index[t + k]! * 3 + axis]!);
    }
    pieces.set(key, piece);
  }
  for (let t = 0; t < index.length; t += 3) {
    const piece = pieces.get(rootOf(parent, ids[index[t]!]!))!;
    const centre = [0, 1, 2].map((axis) => (piece.box[axis]! + piece.box[axis + 3]!) / 2);
    piece.volume += tetrahedron(position, index[t]!, index[t + 1]!, index[t + 2]!, centre) / 6;
  }
  for (const [key, count] of uses) {
    if (count === 1) pieces.get(rootOf(parent, Math.floor(key / ids.length)))!.open++;
  }
  return [...pieces.values()];
}

/** The census of the triangles `index` names in `position` (three floats a vertex), vertices within `tolerance` (m) welded. */
export function meshCensus(position: ArrayLike<number>, index: ArrayLike<number>, tolerance = 1e-5): MeshCensus {
  const ids = weldIds(position, tolerance);
  const { uses, sense } = edgeUses(ids, index);
  let [open, nonManifold, flipped, degenerate] = [0, 0, 0, 0];
  for (const [key, count] of uses) {
    if (count === 1) open++;
    else if (count > 2) nonManifold++;
    else if (sense.get(key) !== 0) flipped++;
  }
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [ids[index[t]!]!, ids[index[t + 1]!]!, ids[index[t + 2]!]!];
    if (a === b || b === c || a === c || areaSquared(position, index[t]!, index[t + 1]!, index[t + 2]!) < 1e-14) degenerate++;
  }
  return { triangles: index.length / 3, open, nonManifold, flipped, degenerate, pieces: piecesOf(position, index, ids, uses) };
}
