import * as THREE from "three";

/** Triangles, 9 numbers each, wound to face out. */
export type Triangles = ArrayLike<number>;

/** A triangle under this (m²) is collapsed: its neighbours hold all of it, and with two corners at one place its nearest point is no number. */
const COLLAPSED_M2 = 1e-9;
/** Faces this near to equally far (m) are tied: of two that share an edge, the one squarer to the point tells which side it is on. */
const TIED_M = 1e-6;
/** A point further than 60 degrees (cosine) off the normal of its nearest face stands past that face's edge, not over it; one this near (m) lies on it. */
export const PAST_EDGE = 0.5;
export const ON_IT_M = 1e-4;
/** A face looks a given way when its normal is within 25 degrees (cosine) of it: a bevel round an opening does not look the way the skin beside it does. */
const LOOKS_WAY = 0.9;
/** A face looks against a part's outside when its normal is within 60 degrees (cosine) of straight against it. */
const AGAINST = -0.5;
/** Faces this near to equally far aside (m) of a point stand over one another there. */
const STACKED_M = 0.001;
/** Faces in a leaf of the search tree, and the numbers of a node: its box's low and high corner, its first face or right child, its count (0: a branch). */
const LEAF = 8;
const NODE = 8;
/** How far a face's own normal is tilted, each way in turn, to ask whether it looks out of a hollow. */
const TILTS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Vector3();
const _off = new THREE.Vector3();
const _tri = new THREE.Triangle(_a, _b, _c);
const _ray = new THREE.Ray();
const _box = new THREE.Box3();

/** The nearest face to a point: how far (m), where on it, its normal, and how squarely the point stands over it (1: straight out, -1: straight in, near 0: past its edge). */
export interface Nearest {
  face: number;
  gap: number;
  square: number;
  at: THREE.Vector3;
  normal: THREE.Vector3;
}

/** A named surface's triangles, found by place. `keep`: the triangles that count (all of them unless given). */
export class Faces {
  readonly name: string;
  readonly triangles: Triangles;
  /** Triangles left out because they are collapsed or hold a number that is none. */
  collapsed = 0;
  private readonly order: Int32Array;
  private readonly normals: Float64Array;
  private readonly nodes: number[] = [];

  constructor(name: string, triangles: Triangles, keep: Uint8Array | null = null) {
    this.name = name;
    this.triangles = triangles;
    this.normals = new Float64Array(triangles.length);
    const solid: number[] = [];
    for (let face = 0; face * 9 < triangles.length; face++) {
      if (keep !== null && keep[face] === 0) continue;
      this.load(face);
      if (!(_tri.getArea() >= COLLAPSED_M2)) {
        this.collapsed++;
        continue;
      }
      _tri.getNormal(_q).toArray(this.normals, face * 3);
      solid.push(face);
    }
    this.order = Int32Array.from(solid);
    if (solid.length > 0) this.build(0, solid.length);
  }

  get count(): number {
    return this.order.length;
  }

  private load(face: number): void {
    _a.fromArray(this.triangles, face * 9);
    _b.fromArray(this.triangles, face * 9 + 3);
    _c.fromArray(this.triangles, face * 9 + 6);
  }

  private build(from: number, to: number): void {
    const node = this.nodes.length;
    _box.makeEmpty();
    for (let k = from; k < to; k++) {
      this.load(this.order[k]!);
      _box.expandByPoint(_a).expandByPoint(_b).expandByPoint(_c);
    }
    this.nodes.push(..._box.min.toArray(), ..._box.max.toArray(), from, to - from);
    if (to - from <= LEAF) return;
    const size = _box.getSize(_q);
    const axis = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
    const { triangles } = this;
    const sum = (face: number): number => triangles[face * 9 + axis]! + triangles[face * 9 + 3 + axis]! + triangles[face * 9 + 6 + axis]!;
    this.order.subarray(from, to).sort((f, g) => sum(f) - sum(g));
    const middle = (from + to) >> 1;
    this.build(from, middle);
    this.nodes[node + 6] = this.nodes.length;
    this.nodes[node + 7] = 0;
    this.build(middle, to);
  }

  private loadBox(node: number): THREE.Box3 {
    _box.min.fromArray(this.nodes, node);
    _box.max.fromArray(this.nodes, node + 3);
    return _box;
  }

  /** Writes the face nearest `p` into `out`; `out.gap` is Infinity where this surface has none. `outside`: the way the part's outside looks at `p`; a face that looks against it is an inner wall, and holds nothing. */
  nearest(p: THREE.Vector3, out: Nearest, outside: THREE.Vector3 | null = null): Nearest {
    out.face = -1;
    out.gap = Infinity;
    out.square = 0;
    if (this.nodes.length > 0) this.search(0, p, out, outside);
    return out;
  }

  /** Writes into `out` the face beside `p` that looks `way`: the least aside of the line through `p` along it, and of those that stand over one another there the outermost, so a move along `way` picks no other. None further than `aside` and `along` (m) counts. */
  beside(p: THREE.Vector3, way: THREE.Vector3, aside: number, along: number, out: Nearest): Nearest {
    out.face = -1;
    out.gap = Infinity;
    out.square = 0;
    let [least, top] = [Infinity, -Infinity];
    const reach = Math.sqrt(aside * aside + along * along);
    const stack = this.nodes.length > 0 ? [0] : [];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      if (this.loadBox(node).distanceToPoint(p) > reach) continue;
      const count = this.nodes[node + 7]!;
      if (count === 0) stack.push(node + NODE, this.nodes[node + 6]!);
      for (let k = this.nodes[node + 6]!; k < this.nodes[node + 6]! + count; k++) {
        const face = this.order[k]!;
        const square = _off.fromArray(this.normals, face * 3).dot(way);
        if (square < LOOKS_WAY) continue;
        this.load(face);
        const toPlane = _q.subVectors(_a, p).dot(_off) / square;
        _tri.closestPointToPoint(_off.copy(p).addScaledVector(way, toPlane), _q);
        const off = _off.subVectors(_q, p);
        const up = off.dot(way);
        const side = Math.sqrt(Math.max(0, off.lengthSq() - up * up));
        if (side > aside || Math.abs(up) > along || side > least + STACKED_M || (side >= least - STACKED_M && up <= top)) continue;
        least = Math.min(least, side);
        top = up;
        out.face = face;
        out.gap = off.length();
        out.at.copy(_q);
        out.normal.fromArray(this.normals, face * 3);
        out.square = out.gap === 0 ? 1 : -off.dot(out.normal) / out.gap;
      }
    }
    return out;
  }

  private search(node: number, p: THREE.Vector3, out: Nearest, outside: THREE.Vector3 | null): void {
    const { nodes, order } = this;
    const count = nodes[node + 7]!;
    if (count > 0) {
      for (let k = nodes[node + 6]!; k < nodes[node + 6]! + count; k++) this.offer(order[k]!, p, out, outside);
      return;
    }
    const [left, right] = [node + NODE, nodes[node + 6]!];
    const toLeft = this.loadBox(left).distanceToPoint(p);
    const toRight = this.loadBox(right).distanceToPoint(p);
    const [first, second] = toLeft <= toRight ? [left, right] : [right, left];
    if (Math.min(toLeft, toRight) <= out.gap + TIED_M) this.search(first, p, out, outside);
    if (Math.max(toLeft, toRight) <= out.gap + TIED_M) this.search(second, p, out, outside);
  }

  private offer(face: number, p: THREE.Vector3, out: Nearest, outside: THREE.Vector3 | null): void {
    if (outside !== null && _off.fromArray(this.normals, face * 3).dot(outside) < AGAINST) return;
    this.load(face);
    _tri.closestPointToPoint(p, _q);
    const gap = _q.distanceTo(p);
    if (gap > out.gap + TIED_M) return;
    const square = gap <= TIED_M ? 1 : (_off.subVectors(p, _q).dot(_c.fromArray(this.normals, face * 3)) / gap);
    if (gap >= out.gap - TIED_M && Math.abs(square) <= Math.abs(out.square)) return;
    out.face = face;
    out.gap = gap;
    out.square = square;
    out.at.copy(_q);
    out.normal.fromArray(this.normals, face * 3);
  }

  /** This surface, its faces numbered as here, without those that look `way` by `least` (cosine) or less, or are under `area` (m²). */
  lookingOut(way: THREE.Vector3, least: number, area: number): Faces {
    const keep = new Uint8Array(this.triangles.length / 9);
    for (const face of this.order) {
      this.load(face);
      if (_tri.getArea() >= area && this.normalOf(face, _off).dot(way) > least) keep[face] = 1;
    }
    return new Faces(this.name, this.triangles, keep);
  }

  /** How far (m) `p` stands over the plane of face `face`, past its edge or not. */
  planeOver(face: number, p: THREE.Vector3): number {
    return _off.subVectors(p, _a.fromArray(this.triangles, face * 9)).dot(_c.fromArray(this.normals, face * 3));
  }

  /** How far (m) `p` stands over the one face `face`; NaN where it is past that face's edge. */
  levelOver(face: number, p: THREE.Vector3): number {
    this.load(face);
    const gap = _tri.closestPointToPoint(p, _q).distanceTo(p);
    const level = this.planeOver(face, p);
    return gap > ON_IT_M && Math.abs(level) < gap * PAST_EDGE ? NaN : level;
  }

  normalOf(face: number, out: THREE.Vector3): THREE.Vector3 {
    return out.fromArray(this.normals, face * 3);
  }

  /** How far (m) the nearest face stands from `p`. */
  gapTo(p: THREE.Vector3): number {
    return this.nearest(p, _near).gap;
  }

  /** The furthest face, no further than `reach` (m), that a ray from `from` along the unit `along` passes through, and how far off it is; `gap` is -1 for none. `outward`: only faces that look the ray's way. `skip`: a face not asked. `any`: the first one met will do. */
  furthest(from: THREE.Vector3, along: THREE.Vector3, reach: number, outward: boolean, skip = -1, any = false): { face: number; gap: number } {
    const met = { face: -1, gap: -1 };
    _ray.set(from, along);
    const stack = this.nodes.length > 0 ? [0] : [];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      const box = this.loadBox(node);
      if (box.distanceToPoint(from) > reach || _ray.intersectBox(box, _q) === null) continue;
      const count = this.nodes[node + 7]!;
      if (count === 0) stack.push(node + NODE, this.nodes[node + 6]!);
      for (let k = this.nodes[node + 6]!; k < this.nodes[node + 6]! + count; k++) {
        const face = this.order[k]!;
        if (face === skip || (outward && _off.fromArray(this.normals, face * 3).dot(along) <= 0)) continue;
        this.load(face);
        if (_ray.intersectTriangle(_a, _b, _c, false, _q) === null) continue;
        const gap = _q.distanceTo(from);
        if (gap > reach || gap <= met.gap) continue;
        met.face = face;
        met.gap = gap;
        if (any) return met;
      }
    }
    return met;
  }
}

export const blankNearest = (): Nearest => ({ face: -1, gap: Infinity, square: 0, at: new THREE.Vector3(), normal: new THREE.Vector3() });
const _near = blankNearest();

/** Per triangle of `triangles`, 1 where nothing of `over` stands within `reach` (m) before its middle. `fan`: one free way of five round its normal is enough, as for a face in a shallow recess. */
export function facesInView(triangles: Triangles, over: Faces, reach: number, fan: boolean): Uint8Array {
  const own = over.triangles === triangles;
  const [middle, normal, across, up, along] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  return Uint8Array.from({ length: triangles.length / 9 }, (_, face) => {
    _a.fromArray(triangles, face * 9);
    _b.fromArray(triangles, face * 9 + 3);
    _c.fromArray(triangles, face * 9 + 6);
    if (!(_tri.getArea() >= COLLAPSED_M2)) return 0;
    _tri.getMidpoint(middle);
    _tri.getNormal(normal);
    across.set(normal.y, normal.z, normal.x).cross(normal).normalize();
    up.crossVectors(normal, across);
    for (const [x, y] of fan ? TILTS : TILTS.slice(0, 1)) {
      along.copy(normal).addScaledVector(across, x).addScaledVector(up, y).normalize();
      if (over.furthest(middle, along, reach, false, own ? face : -1, true).gap < 0) return 1;
    }
    return 0;
  });
}

/** `geometry`'s triangles under `matrix` (as they are without one); `keep` picks by a triangle's first vertex. */
export function trianglesOf(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4 | null = null, keep: ((vertex: number) => boolean) | null = null): number[] {
  const position = geometry.getAttribute("position");
  const { index } = geometry;
  const corners = index ? index.count : position.count;
  // A mirrored matrix turns the winding over.
  const order = matrix !== null && matrix.determinant() < 0 ? [0, 2, 1] : [0, 1, 2];
  const out: number[] = [];
  for (let t = 0; t + 2 < corners; t += 3) {
    if (keep !== null && !keep(index ? index.getX(t) : t)) continue;
    for (const k of order) {
      _q.fromBufferAttribute(position, index ? index.getX(t + k) : t + k);
      if (matrix !== null) _q.applyMatrix4(matrix);
      out.push(_q.x, _q.y, _q.z);
    }
  }
  return out;
}
