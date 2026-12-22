import * as THREE from "three";
import type { Piece } from "../prefab-pieces.ts";

/** A box's twelve triangles are 36 corners; its six faces are two triangles each. */
const BOX_CORNERS = 36;
const TRIANGLE_CORNERS = 3;
const FACES = 6;
const BOUND_FLOATS = 6;
const POINT_FLOATS = 3;
/** Where a box's underside and top stand in its bounds. */
const LOW_Y = 2;
const HIGH_Y = 3;
/** A box hides what lies inside it only from this size (m) on every side: a thinner plate or rod is a surface. */
const SOLID_MIN_M = 0.02;
/** A corner is on its box's bound within this (m). */
const CORNER_M = 1e-5;
/** A face is asked what lies this far (m) beyond it, and a covering box must hold that point this far (m) inside its own faces. */
const PROBE_M = 1e-3;
const INSIDE_M = 1e-6;
/** An index of this many corners or fewer fits 16 bits. */
const MAX_SHORT_INDEX = 65535;
/** A covering box's edge may stop this far (m) short of a face's edge along the face and still hold it. */
const FLUSH_M = 1e-5;

/** Scratch for one box's six face counts, and for the bounds of a box counted but not kept. */
const faceCount = new Int8Array(FACES);
const spare = new Float64Array(BOUND_FLOATS);

/** The solid boxes of a list of pieces: each one's bounds (x0, x1, y0, y1, z0, z1), the piece it is in and the first corner of its run in that piece. */
export type SolidBoxes = { count: number; bounds: Float64Array; piece: Int32Array; corner: Int32Array };

const cornersOf = (geometry: THREE.BufferGeometry): number => (geometry.index === null ? geometry.getAttribute("position").count : geometry.index.count);

/** Whether the 36 corners from `first` of `geometry` are a closed axis-aligned box (two triangles on each face, each on its bounds) of at least `SOLID_MIN_M` a side: its bounds into `out` at `at`. */
function readBox(geometry: THREE.BufferGeometry, first: number, out: Float64Array, at: number): boolean {
  const position = geometry.getAttribute("position").array;
  const index = geometry.index === null ? null : geometry.index.array;
  for (let axis = 0; axis < POINT_FLOATS; axis++) {
    out[at + axis * 2] = Infinity;
    out[at + axis * 2 + 1] = -Infinity;
  }
  for (let corner = first; corner < first + BOX_CORNERS; corner++) {
    const vertex = (index === null ? corner : index[corner]!) * POINT_FLOATS;
    for (let axis = 0; axis < POINT_FLOATS; axis++) {
      const value = position[vertex + axis]!;
      if (value < out[at + axis * 2]!) out[at + axis * 2] = value;
      if (value > out[at + axis * 2 + 1]!) out[at + axis * 2 + 1] = value;
    }
  }
  for (let axis = 0; axis < POINT_FLOATS; axis++) if (!(out[at + axis * 2 + 1]! - out[at + axis * 2]! >= SOLID_MIN_M)) return false;
  faceCount.fill(0);
  for (let triangle = 0; triangle < BOX_CORNERS; triangle += TRIANGLE_CORNERS) {
    const corner = first + triangle;
    const face = faceOf(position, (index === null ? corner : index[corner]!) * POINT_FLOATS, (index === null ? corner + 1 : index[corner + 1]!) * POINT_FLOATS, (index === null ? corner + 2 : index[corner + 2]!) * POINT_FLOATS, out, at);
    if (face < 0) return false;
    faceCount[face]!++;
  }
  for (let face = 0; face < FACES; face++) if (faceCount[face] !== 2) return false;
  return true;
}

/** Which face of the box with bounds `bounds` (from `at`) the triangle of vertices `a`, `b`, `c` lies on: axis * 2 for the low side, axis * 2 + 1 for the high; -1 when it lies on none. */
function faceOf(position: ArrayLike<number>, a: number, b: number, c: number, bounds: Float64Array, at: number): number {
  for (let axis = 0; axis < POINT_FLOATS; axis++) {
    const low = bounds[at + axis * 2]!;
    const high = bounds[at + axis * 2 + 1]!;
    const pa = position[a + axis]!;
    const pb = position[b + axis]!;
    const pc = position[c + axis]!;
    if (Math.abs(pa - low) < CORNER_M && Math.abs(pb - low) < CORNER_M && Math.abs(pc - low) < CORNER_M) return axis * 2;
    if (Math.abs(pa - high) < CORNER_M && Math.abs(pb - high) < CORNER_M && Math.abs(pc - high) < CORNER_M) return axis * 2 + 1;
  }
  return -1;
}

/** The solid boxes `pieces` are made of: each run of 36 corners that is a closed box. A piece that is not boxes (a cylinder, a grid) has none. */
export function solidBoxes(pieces: readonly Piece[]): SolidBoxes {
  let boxes = 0;
  for (let at = 0; at < pieces.length; at++) {
    const geometry = pieces[at]![0];
    for (let first = 0; first + BOX_CORNERS <= cornersOf(geometry); first += BOX_CORNERS) if (readBox(geometry, first, spare, 0)) boxes++;
  }
  const found: SolidBoxes = { count: 0, bounds: new Float64Array(boxes * BOUND_FLOATS), piece: new Int32Array(boxes), corner: new Int32Array(boxes) };
  for (let at = 0; at < pieces.length; at++) {
    const geometry = pieces[at]![0];
    for (let first = 0; first + BOX_CORNERS <= cornersOf(geometry); first += BOX_CORNERS) {
      if (!readBox(geometry, first, found.bounds, found.count * BOUND_FLOATS)) continue;
      found.piece[found.count] = at;
      found.corner[found.count++] = first;
    }
  }
  return found;
}

/** Whether the corner at `vertex`, moved `out` along `normalAxis`, lies inside the box with bounds from `at` of `bounds`, its other coordinates reaching the box's edges or passing them. */
function holdsCorner(position: ArrayLike<number>, vertex: number, normalAxis: number, out: number, bounds: Float64Array, at: number): boolean {
  for (let axis = 0; axis < POINT_FLOATS; axis++) {
    const value = position[vertex + axis]!;
    const low = bounds[at + axis * 2]!;
    const high = bounds[at + axis * 2 + 1]!;
    if (axis === normalAxis) {
      const probe = value + out;
      if (!(probe > low + INSIDE_M && probe < high - INSIDE_M)) return false;
    } else if (!(value >= low - FLUSH_M && value <= high + FLUSH_M)) return false;
  }
  return true;
}

/** Whether every corner of the triangle of vertices `a`, `b`, `c`, moved `PROBE_M` out of its face (`face`: `faceOf`'s number), lies inside the box with bounds from `at` of `bounds`. */
function holds(position: ArrayLike<number>, a: number, b: number, c: number, face: number, bounds: Float64Array, at: number): boolean {
  const out = face % 2 === 0 ? -PROBE_M : PROBE_M;
  return holdsCorner(position, a, face >> 1, out, bounds, at) && holdsCorner(position, b, face >> 1, out, bounds, at) && holdsCorner(position, c, face >> 1, out, bounds, at);
}

/** Whether `bounds` boxes `a` and `b` (at the float offsets given) are within `PROBE_M` of each other on every axis. */
function near(bounds: Float64Array, a: number, other: Float64Array, b: number): boolean {
  for (let axis = 0; axis < POINT_FLOATS; axis++) if (bounds[a + axis * 2]! > other[b + axis * 2 + 1]! + PROBE_M || other[b + axis * 2]! > bounds[a + axis * 2 + 1]! + PROBE_M) return false;
  return true;
}

/** Boxes in the order of their undersides, and per place in it the highest top up to there: the neighbours of a box lie between two places, and a room's storeys part most of the rest. */
type Stack = { order: Int32Array; topSoFar: Float64Array };

function stackOf({ count, bounds }: SolidBoxes): Stack {
  const order = Int32Array.from({ length: count }, (_, box) => box).sort((a, b) => bounds[a * BOUND_FLOATS + LOW_Y]! - bounds[b * BOUND_FLOATS + LOW_Y]!);
  const topSoFar = new Float64Array(count);
  let top = -Infinity;
  for (let place = 0; place < count; place++) {
    top = Math.max(top, bounds[order[place]! * BOUND_FLOATS + HIGH_Y]!);
    topSoFar[place] = top;
  }
  return { order, topSoFar };
}

/** The index that makes `geometry` draw only the corners flagged in `keep` (a triangle's three, in order): its own index cut to them, or, for a geometry with none, the numbers of those corners. */
function indexKeeping(geometry: THREE.BufferGeometry, keep: Uint8Array): THREE.BufferAttribute {
  let kept = 0;
  for (let corner = 0; corner < keep.length; corner++) kept += keep[corner]!;
  const from = geometry.index === null ? null : geometry.index.array;
  // The numbers stored are vertex numbers: their width goes by how many vertices there are, not how many corners are kept.
  const to = geometry.getAttribute("position").count > MAX_SHORT_INDEX ? new Uint32Array(kept) : new Uint16Array(kept);
  let at = 0;
  for (let corner = 0; corner < keep.length; corner++) if (keep[corner]) to[at++] = from === null ? corner : from[corner]!;
  return new THREE.BufferAttribute(to, 1);
}

/** Some pieces cut to what is seen: the pieces' numbers, and per piece the index that draws only that (never written, so every build of the room shares it). */
export type HiddenFaces = { piece: Int32Array; index: THREE.BufferAttribute[] };

/**
 * The triangles of `pieces`' solid boxes (`own`, as `solidBoxes` read them) that a box covers whole: a face buried in another box, or set against one that is at least as big, is seen from nowhere.
 * `others`: boxes of a list that outlives these pieces (the envelope under a room's furnishing), which cover them too. Boxes that meet face to face lose both faces where each holds the other's whole; faces that
 * only lie in one plane side by side (the same way) cover nothing of each other, so both stay.
 * The pieces are not changed; `withoutHidden` applies the result to them, and to any later build of the same room. It reads every box against its neighbours, so a room's is read once and kept.
 */
export function hiddenFaces(pieces: readonly Piece[], own: SolidBoxes, others: SolidBoxes | null = null): HiddenFaces {
  const nearby = new Int32Array(own.count + (others?.count ?? 0));
  const flags = new Map<number, Uint8Array>();
  const { order, topSoFar } = stackOf(own);
  for (let box = 0; box < own.count; box++) {
    const [geometry] = pieces[own.piece[box]!]!;
    const position = geometry.getAttribute("position").array;
    const index = geometry.index === null ? null : geometry.index.array;
    let candidates = 0;
    const low = own.bounds[box * BOUND_FLOATS + LOW_Y]!;
    const high = own.bounds[box * BOUND_FLOATS + HIGH_Y]!;
    let place = 0;
    while (low > topSoFar[place]! + PROBE_M) place++;
    for (; place < own.count && own.bounds[order[place]! * BOUND_FLOATS + LOW_Y]! <= high + PROBE_M; place++) {
      const other = order[place]!;
      if (other !== box && near(own.bounds, box * BOUND_FLOATS, own.bounds, other * BOUND_FLOATS)) nearby[candidates++] = other;
    }
    if (others !== null) for (let other = 0; other < others.count; other++) if (near(own.bounds, box * BOUND_FLOATS, others.bounds, other * BOUND_FLOATS)) nearby[candidates++] = own.count + other;
    if (candidates === 0) continue;
    let keep = flags.get(own.piece[box]!);
    for (let triangle = 0; triangle < BOX_CORNERS; triangle += TRIANGLE_CORNERS) {
      const first = own.corner[box]! + triangle;
      const a = (index === null ? first : index[first]!) * POINT_FLOATS;
      const b = (index === null ? first + 1 : index[first + 1]!) * POINT_FLOATS;
      const c = (index === null ? first + 2 : index[first + 2]!) * POINT_FLOATS;
      const face = faceOf(position, a, b, c, own.bounds, box * BOUND_FLOATS);
      let buried = false;
      for (let at = 0; at < candidates && !buried; at++) {
        const other = nearby[at]!;
        buried = other < own.count ? holds(position, a, b, c, face, own.bounds, other * BOUND_FLOATS) : holds(position, a, b, c, face, others!.bounds, (other - own.count) * BOUND_FLOATS);
      }
      if (!buried) continue;
      if (keep === undefined) {
        keep = new Uint8Array(cornersOf(geometry)).fill(1);
        flags.set(own.piece[box]!, keep);
      }
      keep.fill(0, first, first + TRIANGLE_CORNERS);
    }
  }
  const hidden: HiddenFaces = { piece: new Int32Array(flags.size), index: [] };
  for (const [piece, keep] of flags) {
    hidden.piece[hidden.index.length] = piece;
    hidden.index.push(indexKeeping(pieces[piece]![0], keep));
  }
  return hidden;
}

/** `pieces` drawing only what `hidden` leaves of them (the same pieces, their geometries cut); a piece left with no triangle goes. */
export function withoutHidden(pieces: readonly Piece[], hidden: HiddenFaces): Piece[] {
  for (let at = 0; at < hidden.piece.length; at++) pieces[hidden.piece[at]!]![0].setIndex(hidden.index[at]!);
  const kept: Piece[] = [];
  for (let at = 0; at < pieces.length; at++) if (cornersOf(pieces[at]![0]) > 0) kept.push(pieces[at]!);
  return kept;
}
