import * as THREE from "three";
import { SHAPE_POINTS } from "./loose-step.ts";

type Point = readonly [number, number, number];

/** As `loose-step.ts` has them: a chosen point's least stand past a face (m), what counts as on it, the middle plane's reach, how near a drawn point is a mirror image to the bit, and how near one must be drawn. */
const PAST = 1e-3;
const ON_FACE = 1e-6;
const MIRRORED = 1e-4;
const SAME_IMAGE = 1e-5;
const CORNER_FILL = 0.02;

/** `object`'s drawn points in its own frame, in the order and with the arithmetic `boxShape` reads them. */
export function shellPoints(object: THREE.Object3D): Point[] {
  const out: Point[] = [];
  const rounded = (v: number): number => Math.round(v * 1e4) / 1e4;
  const visit = (o: THREE.Object3D, m: THREE.Matrix4): void => {
    if (o instanceof THREE.Mesh) {
      const geometry = o.geometry as THREE.BufferGeometry;
      const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
      const box = geometry.boundingBox!;
      const p = new THREE.Vector3();
      const own = new THREE.Box3().setFromBufferAttribute(pos).equals(box);
      for (let k = 0; k < (own ? pos.count : 8); k++) {
        if (own) p.fromBufferAttribute(pos, k);
        else p.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
        out.push(p.applyMatrix4(m).toArray());
      }
    }
    for (const child of o.children) visit(child, new THREE.Matrix4().multiplyMatrices(m, child.matrix));
  };
  const { x, y, z } = object.scale;
  visit(object, new THREE.Matrix4().makeScale(rounded(x), rounded(y), rounded(z)));
  return out;
}

/** The first of `drawn` farthest along `w` from `c` (the nearer to `w` of those as far). */
function farthestAlong(drawn: readonly Point[], c: THREE.Vector3, w: Point): number {
  let [far, near, at] = [-Infinity, Infinity, 0];
  for (const [i, p] of drawn.entries()) {
    const [x, y, z] = [p[0] - c.x, p[1] - c.y, p[2] - c.z];
    const along = x * w[0] + y * w[1] + z * w[2];
    const off = (x - w[0]) ** 2 + (y - w[1]) ** 2 + (z - w[2]) ** 2;
    if (!(along > far + 1e-9 || (along > far - 1e-9 && off < near))) continue;
    [far, near, at] = [Math.max(far, along), off, i];
  }
  return at;
}

/** The first of `drawn` nearest (`x`, `y`, `z`), null when none is within `CORNER_FILL`. */
function nearestDrawn(drawn: readonly Point[], x: number, y: number, z: number): Point | null {
  const off = (d: Point): number => (d[0] - x) ** 2 + (d[1] - y) ** 2 + (d[2] - z) ** 2;
  const nearest = drawn.reduce((a, b) => (off(b) < off(a) ? b : a));
  return off(nearest) <= CORNER_FILL * CORNER_FILL ? nearest : null;
}

/** The normal and offset of the face through three points looking `side`, null when they stand in line or one of `points` stands past it. */
function planeOf(points: readonly Point[], a: Point, b: Point, c: Point, side: number): readonly [number, number, number, number] | null {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
  const long = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) * side;
  if (Math.abs(long) < 1e-6) return null;
  const [x, y, z] = [n[0] / long, n[1] / long, n[2] / long];
  const off = x * a[0] + y * a[1] + z * a[2];
  return points.some((p) => x * p[0] + y * p[1] + z * p[2] - off > ON_FACE) ? null : [x, y, z, off];
}

/** Whether the middle's foot on `face` stands on the inner side of its edge from `a` to `b`, or on it. */
function footInside([x, y, z, off]: readonly [number, number, number, number], a: Point, b: Point, side: number): boolean {
  const [ex, ey, ez] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [fx, fy, fz] = [x * off - a[0], y * off - a[1], z * off - a[2]];
  return ((ey * fz - ez * fy) * x + (ez * fx - ex * fz) * y + (ex * fy - ey * fx) * z) * side >= -1e-9;
}

/** The index in `drawn` of the point not in `taken` farthest past any face of the hull of `points`, of the faces the middle stands over alone (`resting`) or of all; -1 for none. */
function farthestPast(drawn: readonly Point[], taken: ReadonlySet<number>, points: readonly Point[], c: THREE.Vector3, resting: boolean): number {
  let [most, at] = [PAST, -1];
  for (const [i, p] of points.entries()) {
    for (let j = i + 1; j < points.length; j++) {
      for (let k = j + 1; k < points.length; k++) {
        for (const side of [-1, 1]) {
          const [q, r] = [points[j]!, points[k]!];
          const face = planeOf(points, p, q, r, side);
          if (face === null || (resting && !(footInside(face, p, q, side) && footInside(face, q, r, side) && footInside(face, r, p, side)))) continue;
          const off = face[3] + c.x * face[0] + c.y * face[1] + c.z * face[2];
          for (const [v, d] of drawn.entries()) {
            const past = d[0] * face[0] + d[1] * face[1] + d[2] * face[2] - off;
            if (past > most && !taken.has(v)) [most, at] = [past, v];
          }
        }
      }
    }
  }
  return at;
}

/**
 * The points `supportShape` must choose of `drawn` about the middle `c`, found the plain way: every face of the chosen points' hull made anew for every point and each drawn point tried against it.
 * The game keeps the faces a new point leaves as they are; this says what that must come to.
 */
export function restPointsPlainly(drawn: readonly Point[], c: THREE.Vector3): number[] {
  const points: Point[] = [];
  const taken = new Set<number>();
  const put = (p: Point): void => {
    if (!points.some((q) => (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 < MIRRORED * MIRRORED)) points.push(p);
  };
  const take = (at: number): void => {
    taken.add(at);
    const x = drawn[at]![0];
    const [y, z] = [drawn[at]![1] - c.y, drawn[at]![2] - c.z];
    const twin = Math.abs(c.x) <= MIRRORED ? nearestDrawn(drawn, -x, y + c.y, z + c.z) : null;
    if (Math.abs(c.x) <= MIRRORED && Math.abs(x) <= CORNER_FILL / 2) put([-c.x, y, z]);
    else if (twin === null) put([x - c.x, y, z]);
    else if (points.length + 2 <= SHAPE_POINTS) {
      put([x - c.x, y, z]);
      const [tx, ty, tz] = [twin[0], twin[1] - c.y, twin[2] - c.z];
      put((tx + x) ** 2 + (ty - y) ** 2 + (tz - z) ** 2 > SAME_IMAGE * SAME_IMAGE ? [tx - c.x, ty, tz] : [-x - c.x, y, z]);
    }
  };
  for (const w of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) take(farthestAlong(drawn, c, w));
  while (points.length < SHAPE_POINTS) {
    const was = points.length;
    let at = farthestPast(drawn, taken, points, c, true);
    if (at < 0) at = farthestPast(drawn, taken, points, c, false);
    if (at < 0) break;
    take(at);
    if (points.length === was && was === SHAPE_POINTS - 1) break;
  }
  return Array.from({ length: SHAPE_POINTS }, (_, k) => points[Math.min(k, points.length - 1)]!).flat();
}
