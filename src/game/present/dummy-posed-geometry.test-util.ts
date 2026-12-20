import { hypot3 } from "../kernel/physics-core.js";

/** Triangle queries over a posed mesh's flat positions (three floats a vertex): which triangles are near a point, how far a point stands from the surface, how deep two triangles cross. Tests and the people census only. */

const XYZ = 3;
/** Plane distances under this (m) count as on the plane. */
const ON_PLANE_M = 1e-7;
/** Grid cell indices stay within this many cells of the origin (a posed figure fits a few metres). */
const CELL_RANGE = 512;
const CELLS_PER_AXIS = 2 * CELL_RANGE;

/** The triangle (`a`, `b`, `c`: vertex indices) as 9 floats of `position`, into `out`. */
function corners(position: ArrayLike<number>, a: number, b: number, c: number, out: Float64Array): void {
  for (let axis = 0; axis < XYZ; axis++) {
    out[axis] = position[a * XYZ + axis]!;
    out[3 + axis] = position[b * XYZ + axis]!;
    out[6 + axis] = position[c * XYZ + axis]!;
  }
}

/** The key of grid cell (`x`, `y`, `z`). */
function keyOf(x: number, y: number, z: number): number {
  return ((x + CELL_RANGE) * CELLS_PER_AXIS + (y + CELL_RANGE)) * CELLS_PER_AXIS + (z + CELL_RANGE);
}

const _t = new Float64Array(9);
const _n = new Float64Array(3);
const _closest = new Float64Array(3);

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

/** The point of triangle `t` (9 floats) nearest (`px`, `py`, `pz`) into `_closest` (Ericson, Real-Time Collision Detection, 5.1.5). */
function closestPointOn(t: Float64Array, px: number, py: number, pz: number): void {
  const [abx, aby, abz] = [t[3]! - t[0]!, t[4]! - t[1]!, t[5]! - t[2]!];
  const [acx, acy, acz] = [t[6]! - t[0]!, t[7]! - t[1]!, t[8]! - t[2]!];
  const [apx, apy, apz] = [px - t[0]!, py - t[1]!, pz - t[2]!];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  const at = (x: number, y: number, z: number): void => {
    _closest[0] = x;
    _closest[1] = y;
    _closest[2] = z;
  };
  if (d1 <= 0 && d2 <= 0) return at(t[0]!, t[1]!, t[2]!);
  const [bpx, bpy, bpz] = [px - t[3]!, py - t[4]!, pz - t[5]!];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return at(t[3]!, t[4]!, t[5]!);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const along = d1 / (d1 - d3);
    return at(t[0]! + along * abx, t[1]! + along * aby, t[2]! + along * abz);
  }
  const [cpx, cpy, cpz] = [px - t[6]!, py - t[7]!, pz - t[8]!];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return at(t[6]!, t[7]!, t[8]!);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const along = d2 / (d2 - d6);
    return at(t[0]! + along * acx, t[1]! + along * acy, t[2]! + along * acz);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const along = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at(t[3]! + along * (t[6]! - t[3]!), t[4]! + along * (t[7]! - t[4]!), t[5]! + along * (t[8]! - t[5]!));
  }
  const scale = 1 / (va + vb + vc);
  const [v, w] = [vb * scale, vc * scale];
  return at(t[0]! + abx * v + acx * w, t[1]! + aby * v + acy * w, t[2]! + abz * v + acz * w);
}

/** A uniform grid over the triangles `index` names in `position`: each cell lists the triangles whose box reaches it. */
export class TriangleGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly cell: number;
  private readonly position: ArrayLike<number>;
  private readonly index: ArrayLike<number>;
  /** Each triangle's box: low xyz, high xyz. */
  private readonly boxes: Float64Array;

  constructor(position: ArrayLike<number>, index: ArrayLike<number>, cell: number) {
    this.cell = cell;
    this.position = position;
    this.index = index;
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

  /** The vertex indices of triangle `t` of the grid's index. */
  cornersOf(t: number): [number, number, number] {
    return [this.index[t * 3]!, this.index[t * 3 + 1]!, this.index[t * 3 + 2]!];
  }

  /** The triangle of the grid nearest (x, y, z) within `reach` m among those `accept` takes, -1 when none is that near. */
  nearest(x: number, y: number, z: number, reach: number, accept: (triangle: number) => boolean): number {
    let squaredReach = reach * reach;
    let nearest = -1;
    this.near(x, y, z, reach, (triangle) => {
      if (!accept(triangle)) return;
      const squared = this.squaredDistanceTo(triangle, x, y, z);
      if (squared > squaredReach) return;
      squaredReach = squared;
      nearest = triangle;
    });
    return nearest;
  }

  /** How far (m) (x, y, z) stands from triangle `t` of the grid: positive on the side its normal faces, negative behind it. */
  signedDistanceTo(t: number, x: number, y: number, z: number): number {
    const squared = this.squaredDistanceTo(t, x, y, z);
    normalOf(_t);
    return (x * _n[0]! + y * _n[1]! + z * _n[2]! >= _t[0]! * _n[0]! + _t[1]! * _n[1]! + _t[2]! * _n[2]! ? 1 : -1) * Math.sqrt(squared);
  }

  /** The squared distance from (x, y, z) to triangle `t`'s nearest point; leaves the triangle's corners in `_t`. */
  private squaredDistanceTo(t: number, x: number, y: number, z: number): number {
    const [a, b, c] = this.cornersOf(t);
    corners(this.position, a, b, c, _t);
    closestPointOn(_t, x, y, z);
    const [dx, dy, dz] = [x - _closest[0]!, y - _closest[1]!, z - _closest[2]!];
    return dx * dx + dy * dy + dz * dz;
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

/** Area (m²) of triangle (`a`, `b`, `c`) of `position`, and its unit normal into `normal` (zero for none). */
export function triangleFacts(position: ArrayLike<number>, a: number, b: number, c: number, normal: Float64Array): number {
  corners(position, a, b, c, _t);
  const area = normalOf(_t);
  normal.set(_n);
  return area;
}

const _a = new Float64Array(9);
const _b = new Float64Array(9);
const _da = new Float64Array(3);
const _db = new Float64Array(3);
const _line = new Float64Array(3);
const _ia = new Float64Array(2);
const _ib = new Float64Array(2);

/** Signed distances of the corners of `from` to the plane of `plane` into `out`. */
function planeDistances(from: Float64Array, plane: Float64Array, out: Float64Array): void {
  normalOf(plane);
  for (let k = 0; k < 3; k++) out[k] = (from[k * 3]! - plane[0]!) * _n[0]! + (from[k * 3 + 1]! - plane[1]!) * _n[1]! + (from[k * 3 + 2]! - plane[2]!) * _n[2]!;
}

/** Whether the corners with distances `d` all lie on one side of the plane, clear of it. */
function oneSided(d: Float64Array): boolean {
  return (d[0]! > ON_PLANE_M && d[1]! > ON_PLANE_M && d[2]! > ON_PLANE_M) || (d[0]! < -ON_PLANE_M && d[1]! < -ON_PLANE_M && d[2]! < -ON_PLANE_M);
}

/** The distance of the corner alone on its side of the plane the distances `d` measure (the other two share the other side). */
function loneCorner(d: Float64Array): number {
  const positive = [d[0]!, d[1]!, d[2]!].filter((value) => value > 0);
  const lone = positive.length === 1 ? positive : [d[0]!, d[1]!, d[2]!].filter((value) => value <= 0);
  return lone.length === 1 ? Math.abs(lone[0]!) : 0;
}

/** The two coordinates along `dir` where the plane distances `d` of triangle `t` change sign: where the other triangle's plane cuts it, low then high. */
function cutInterval(t: Float64Array, d: Float64Array, dir: Float64Array, out: Float64Array): void {
  const along = (k: number): number => t[k * 3]! * dir[0]! + t[k * 3 + 1]! * dir[1]! + t[k * 3 + 2]! * dir[2]!;
  const crossings: number[] = [];
  for (let k = 0; k < 3; k++) {
    const next = (k + 1) % 3;
    if (d[k]! > 0 === d[next]! > 0) continue;
    crossings.push(along(k) + ((along(next) - along(k)) * d[k]!) / (d[k]! - d[next]!));
  }
  out[0] = Math.min(...crossings);
  out[1] = Math.max(...crossings);
}

/**
 * How deep (m) triangle (`a0`, `a1`, `a2`) and triangle (`b0`, `b1`, `b2`) of `position` cross: the smaller of the two lone corners' distances through the other's plane;
 * 0 when they do not cross (or lie in one plane).
 */
export function crossDepth(position: ArrayLike<number>, a0: number, a1: number, a2: number, b0: number, b1: number, b2: number): number {
  corners(position, a0, a1, a2, _a);
  corners(position, b0, b1, b2, _b);
  planeDistances(_a, _b, _da);
  if (oneSided(_da)) return 0;
  planeDistances(_b, _a, _db);
  if (oneSided(_db)) return 0;
  normalOf(_a);
  const normalA = [_n[0]!, _n[1]!, _n[2]!];
  normalOf(_b);
  _line[0] = normalA[1]! * _n[2]! - normalA[2]! * _n[1]!;
  _line[1] = normalA[2]! * _n[0]! - normalA[0]! * _n[2]!;
  _line[2] = normalA[0]! * _n[1]! - normalA[1]! * _n[0]!;
  if (hypot3(_line[0]!, _line[1]!, _line[2]!) < 1e-9) return 0;
  cutInterval(_a, _da, _line, _ia);
  cutInterval(_b, _db, _line, _ib);
  if (_ia[1]! < _ib[0]! || _ib[1]! < _ia[0]!) return 0;
  return Math.min(loneCorner(_da), loneCorner(_db));
}
