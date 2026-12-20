import { hypot3 } from "../kernel/physics-core.js";

/** Triangle queries over a posed mesh's flat positions (three floats a vertex): a grid of triangles to ask which are near a point, the nearest point of one, and whether two cross. Allocation-light; tests and the people census only. */

const XYZ = 3;
/** Plane distances under this (m) count as on the plane. */
const ON_PLANE_M = 1e-7;

/** The triangle (`a`, `b`, `c`: vertex indices) as 9 floats of `position`, into `out`. */
function corners(position: ArrayLike<number>, a: number, b: number, c: number, out: Float64Array): void {
  for (let axis = 0; axis < XYZ; axis++) {
    out[axis] = position[a * XYZ + axis]!;
    out[3 + axis] = position[b * XYZ + axis]!;
    out[6 + axis] = position[c * XYZ + axis]!;
  }
}

/** The key of grid cell (`x`, `y`, `z`): each index within +-512. */
function keyOf(x: number, y: number, z: number): number {
  return ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
}

/** A uniform grid over the triangles `index` names in `position`: each cell lists the triangles whose box reaches it. */
export class TriangleGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly cell: number;
  /** Each triangle's box: low xyz, high xyz. */
  private readonly boxes: Float64Array;

  constructor(position: ArrayLike<number>, index: ArrayLike<number>, cell: number) {
    this.cell = cell;
    const count = index.length / 3;
    this.boxes = new Float64Array(count * 6);
    for (let t = 0; t < count; t++) {
      for (let axis = 0; axis < XYZ; axis++) {
        const [a, b, c] = [0, 1, 2].map((k) => position[index[t * 3 + k]! * XYZ + axis]!);
        this.boxes[t * 6 + axis] = Math.min(a!, b!, c!);
        this.boxes[t * 6 + 3 + axis] = Math.max(a!, b!, c!);
      }
      const at = (offset: number): number[] => [0, 1, 2].map((axis) => Math.floor(this.boxes[t * 6 + offset + axis]! / cell));
      const [low, high] = [at(0), at(3)];
      for (let x = low[0]!; x <= high[0]!; x++) for (let y = low[1]!; y <= high[1]!; y++) for (let z = low[2]!; z <= high[2]!; z++) this.cellAt(keyOf(x, y, z)).push(t);
    }
  }

  private cellAt(key: number): number[] {
    let list = this.cells.get(key);
    if (list === undefined) this.cells.set(key, (list = []));
    return list;
  }

  /** `visit` for each triangle (a triangle may come twice) in a cell within `reach` m of (x, y, z). */
  near(x: number, y: number, z: number, reach: number, visit: (triangle: number) => void): void {
    const { cell } = this;
    for (let i = Math.floor((x - reach) / cell); i <= Math.floor((x + reach) / cell); i++) {
      for (let j = Math.floor((y - reach) / cell); j <= Math.floor((y + reach) / cell); j++) {
        for (let k = Math.floor((z - reach) / cell); k <= Math.floor((z + reach) / cell); k++) {
          const list = this.cells.get(keyOf(i, j, k));
          if (list !== undefined) for (const triangle of list) visit(triangle);
        }
      }
    }
  }

  /** `visit(a, b)` once for each pair of triangles whose boxes overlap (a < b), found in the one cell that holds the low corner of their overlap. */
  pairs(visit: (a: number, b: number) => void): void {
    const { boxes, cell } = this;
    for (const [key, list] of this.cells) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const [a, b] = [Math.min(list[i]!, list[j]!), Math.max(list[i]!, list[j]!)];
          if (overlapCell(boxes, a, b, cell) === key) visit(a, b);
        }
      }
    }
  }
}

/** The key of the cell holding the low corner of the overlap of triangles `a` and `b`'s boxes, -1 when they do not overlap. */
function overlapCell(boxes: Float64Array, a: number, b: number, cell: number): number {
  const first = [0, 0, 0];
  for (let axis = 0; axis < XYZ; axis++) {
    const low = Math.max(boxes[a * 6 + axis]!, boxes[b * 6 + axis]!);
    if (boxes[a * 6 + 3 + axis]! < low || boxes[b * 6 + 3 + axis]! < low) return -1;
    first[axis] = Math.floor(low / cell);
  }
  return keyOf(first[0]!, first[1]!, first[2]!);
}

const _t = new Float64Array(9);
const _n = new Float64Array(3);

/** Unit normal of the triangle in `t` (9 floats) into `_n`; the area (m²) it had. */
function normalOf(t: Float64Array): number {
  const [ux, uy, uz] = [t[3]! - t[0]!, t[4]! - t[1]!, t[5]! - t[2]!];
  const [vx, vy, vz] = [t[6]! - t[0]!, t[7]! - t[1]!, t[8]! - t[2]!];
  _n[0] = uy * vz - uz * vy;
  _n[1] = uz * vx - ux * vz;
  _n[2] = ux * vy - uy * vx;
  const twice = hypot3(_n[0]!, _n[1]!, _n[2]!);
  if (twice > 0) for (let axis = 0; axis < XYZ; axis++) _n[axis] = _n[axis]! / twice;
  return twice / 2;
}

/** Area (m²) of triangle (`a`, `b`, `c`) of `position`, and its unit normal into `normal` (zero for none). */
export function triangleFacts(position: ArrayLike<number>, a: number, b: number, c: number, normal: Float64Array): number {
  corners(position, a, b, c, _t);
  const area = normalOf(_t);
  normal.set(_n);
  return area;
}

/** How `closestOnTriangle` found its point: `signed` its distance from the plane (+ on the normal's side), `inside` whether the plane's foot lies inside the triangle. */
export type Closest = { signed: number; inside: boolean; distance: number };

/** Where point (`x`, `y`, `z`) stands against triangle (`a`, `b`, `c`) of `position`: its signed distance to the plane and whether it is over the triangle's face. */
export function closestOnTriangle(position: ArrayLike<number>, a: number, b: number, c: number, x: number, y: number, z: number, out: Closest): Closest {
  corners(position, a, b, c, _t);
  normalOf(_t);
  const signed = (x - _t[0]!) * _n[0]! + (y - _t[1]!) * _n[1]! + (z - _t[2]!) * _n[2]!;
  const foot = [x - signed * _n[0]!, y - signed * _n[1]!, z - signed * _n[2]!];
  out.signed = signed;
  out.distance = Math.abs(signed);
  out.inside = insideFace(_t, foot);
  return out;
}

/** Whether `foot` (on the triangle's plane) lies inside triangle `t` (9 floats), by the sign of each edge's turn about the normal in `_n`. */
function insideFace(t: Float64Array, foot: number[]): boolean {
  for (let edge = 0; edge < 3; edge++) {
    const [from, to] = [edge * 3, ((edge + 1) % 3) * 3];
    const [ex, ey, ez] = [t[to]! - t[from]!, t[to + 1]! - t[from + 1]!, t[to + 2]! - t[from + 2]!];
    const [px, py, pz] = [foot[0]! - t[from]!, foot[1]! - t[from + 1]!, foot[2]! - t[from + 2]!];
    const turn = (ey * pz - ez * py) * _n[0]! + (ez * px - ex * pz) * _n[1]! + (ex * py - ey * px) * _n[2]!;
    if (turn < 0) return false;
  }
  return true;
}

const _a = new Float64Array(9);
const _b = new Float64Array(9);
const _da = new Float64Array(3);
const _db = new Float64Array(3);

/** Signed distances of the corners of `from` to the plane of `plane` into `out`. */
function planeDistances(from: Float64Array, plane: Float64Array, out: Float64Array): void {
  normalOf(plane);
  for (let k = 0; k < 3; k++) out[k] = (from[k * 3]! - plane[0]!) * _n[0]! + (from[k * 3 + 1]! - plane[1]!) * _n[1]! + (from[k * 3 + 2]! - plane[2]!) * _n[2]!;
}

/** Whether the corners with distances `d` all lie on one side (or on the plane). */
function oneSided(d: Float64Array): boolean {
  return (d[0]! > ON_PLANE_M && d[1]! > ON_PLANE_M && d[2]! > ON_PLANE_M) || (d[0]! < -ON_PLANE_M && d[1]! < -ON_PLANE_M && d[2]! < -ON_PLANE_M);
}

/** The distance of the corner alone on its side of the plane the distances `d` measure (the others share the other side), 0 when none is. */
function loneCorner(d: Float64Array): number {
  const positive = [d[0]!, d[1]!, d[2]!].filter((value) => value > 0);
  const lone = positive.length === 1 ? positive : positive.length === 2 ? [d[0]!, d[1]!, d[2]!].filter((value) => value <= 0) : [];
  return lone.length === 1 ? Math.abs(lone[0]!) : 0;
}

/** The interval of the triangle `t` (distances `d`) along the line direction `dir` where the other's plane cuts it: the two crossing points' coordinates, sorted. */
function interval(t: Float64Array, d: Float64Array, dir: Float64Array, out: Float64Array): void {
  const along = (k: number): number => t[k * 3]! * dir[0]! + t[k * 3 + 1]! * dir[1]! + t[k * 3 + 2]! * dir[2]!;
  const crossings: number[] = [];
  for (let k = 0; k < 3; k++) {
    const next = (k + 1) % 3;
    if ((d[k]! > 0) === (d[next]! > 0)) continue;
    crossings.push(along(k) + ((along(next) - along(k)) * d[k]!) / (d[k]! - d[next]!));
  }
  out[0] = Math.min(...crossings);
  out[1] = Math.max(...crossings);
}

const _line = new Float64Array(3);
const _ia = new Float64Array(2);
const _ib = new Float64Array(2);

/**
 * How deep (m) triangle (`a0`, `a1`, `a2`) and triangle (`b0`, `b1`, `b2`) of `position` cross: the smaller of the two lone corners' distances through the other's plane; 0 when they do not cross
 * (or lie in one plane).
 */
export function crossDepth(position: ArrayLike<number>, a0: number, a1: number, a2: number, b0: number, b1: number, b2: number): number {
  corners(position, a0, a1, a2, _a);
  corners(position, b0, b1, b2, _b);
  planeDistances(_a, _b, _da);
  if (oneSided(_da)) return 0;
  planeDistances(_b, _a, _db);
  if (oneSided(_db)) return 0;
  normalOf(_a);
  const na = [_n[0]!, _n[1]!, _n[2]!];
  normalOf(_b);
  _line[0] = na[1]! * _n[2]! - na[2]! * _n[1]!;
  _line[1] = na[2]! * _n[0]! - na[0]! * _n[2]!;
  _line[2] = na[0]! * _n[1]! - na[1]! * _n[0]!;
  if (hypot3(_line[0]!, _line[1]!, _line[2]!) < 1e-9) return 0;
  interval(_a, _da, _line, _ia);
  interval(_b, _db, _line, _ib);
  if (_ia[1]! < _ib[0]! || _ib[1]! < _ia[0]!) return 0;
  return Math.min(loneCorner(_da), loneCorner(_db));
}
