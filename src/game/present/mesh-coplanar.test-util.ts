/** Two triangles on one plane whose interiors overlap: `same` when they face the same way (they fight for the depth buffer), else back to back. `at` is the overlap's middle. */
export type CoplanarOverlap = { a: number; b: number; areaM2: number; same: boolean; at: Vec3; corners: Vec3[] };

type Vec3 = readonly [number, number, number];

/** Two planes are one when their normals agree to this (per component) and their offsets to `PLANE_M`; an overlap under `MIN_OVERLAP_M2` is a touch, not a fight. */
const NORMAL_PITCH = 1e-3;
const PLANE_M = 1e-3;
const MIN_OVERLAP_M2 = 1e-4;

type Point2 = readonly [number, number];

/** One triangle: its three corners, unit normal and plane offset. */
type Tri = { c: Float64Array; n: [number, number, number]; d: number };

function triangleAt(position: ArrayLike<number>, corner: number): Tri | null {
  const c = new Float64Array(9);
  for (let k = 0; k < 9; k++) c[k] = position[corner * 3 + k]!;
  const ux = c[3]! - c[0]!;
  const uy = c[4]! - c[1]!;
  const uz = c[5]! - c[2]!;
  const vx = c[6]! - c[0]!;
  const vy = c[7]! - c[1]!;
  const vz = c[8]! - c[2]!;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (length < 1e-6) return null;
  nx /= length;
  ny /= length;
  nz /= length;
  return { c, n: [nx, ny, nz], d: nx * c[0]! + ny * c[1]! + nz * c[2]! };
}

/** The plane's bucket: the normal turned to a canonical sign, with its offset. */
function planeKey(t: Tri): string {
  const flip = t.n[0] < -NORMAL_PITCH || (Math.abs(t.n[0]) <= NORMAL_PITCH && (t.n[1] < -NORMAL_PITCH || (Math.abs(t.n[1]) <= NORMAL_PITCH && t.n[2] < 0))) ? -1 : 1;
  return `${Math.round((t.n[0] * flip) / NORMAL_PITCH)},${Math.round((t.n[1] * flip) / NORMAL_PITCH)},${Math.round((t.n[2] * flip) / NORMAL_PITCH)}|${Math.round((t.d * flip) / PLANE_M)}`;
}

/** The triangle's corners with the axis `drop` removed, counter-clockwise in that projection. */
function projected(t: Tri, drop: number): Point2[] {
  const keep = [0, 1, 2].filter((axis) => axis !== drop);
  const points = [0, 1, 2].map((corner): Point2 => [t.c[corner * 3 + keep[0]!]!, t.c[corner * 3 + keep[1]!]!]);
  const area2 = (points[1]![0] - points[0]![0]) * (points[2]![1] - points[0]![1]) - (points[1]![1] - points[0]![1]) * (points[2]![0] - points[0]![0]);
  return area2 < 0 ? [points[0]!, points[2]!, points[1]!] : points;
}

/** The polygon `subject` clipped to the half plane left of the edge from `a` to `b`. */
function clipLeft(subject: readonly Point2[], a: Point2, b: Point2): Point2[] {
  const out: Point2[] = [];
  const side = (p: Point2): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0; i < subject.length; i++) {
    const p = subject[i]!;
    const q = subject[(i + 1) % subject.length]!;
    const sp = side(p);
    const sq = side(q);
    if (sp >= 0) out.push(p);
    if (sp >= 0 !== sq >= 0) out.push([p[0] + ((q[0] - p[0]) * sp) / (sp - sq), p[1] + ((q[1] - p[1]) * sp) / (sp - sq)]);
  }
  return out;
}

/** The overlap of two counter-clockwise triangles: its corners. */
function overlapOf(a: readonly Point2[], b: readonly Point2[]): Point2[] {
  let polygon: Point2[] = [...b];
  for (let i = 0; i < 3 && polygon.length > 0; i++) polygon = clipLeft(polygon, a[i]!, a[(i + 1) % 3]!);
  return polygon;
}

const areaOf = (polygon: readonly Point2[]): number => {
  let area2 = 0;
  for (let i = 0; i < polygon.length; i++) area2 += polygon[i]![0] * polygon[(i + 1) % polygon.length]![1] - polygon[(i + 1) % polygon.length]![0] * polygon[i]![1];
  return Math.abs(area2) / 2;
};

/** The pairs of triangles of the soup `position` (three corners a triangle) that lie on one plane and overlap there. */
export function coplanarOverlaps(position: ArrayLike<number>): CoplanarOverlap[] {
  const groups = new Map<string, { t: Tri; at: number }[]>();
  for (let at = 0; at < position.length / 9; at++) {
    const t = triangleAt(position, at * 3);
    if (t === null) continue;
    const key = planeKey(t);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [{ t, at }]);
    else group.push({ t, at });
  }
  const found: CoplanarOverlap[] = [];
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) overlapIfAny(group[i]!, group[j]!, found);
    }
  }
  return found;
}

/** Pushes the overlap of two same-plane triangles when it is more than a touch. */
function overlapIfAny(p: { t: Tri; at: number }, q: { t: Tri; at: number }, found: CoplanarOverlap[]): void {
  const drop = p.t.n.map(Math.abs).indexOf(Math.max(...p.t.n.map(Math.abs)));
  const polygon = overlapOf(projected(p.t, drop), projected(q.t, drop));
  const area = areaOf(polygon);
  if (area < MIN_OVERLAP_M2) return;
  const keep = [0, 1, 2].filter((axis) => axis !== drop);
  const lift = (point: Point2): Vec3 => {
    const out: [number, number, number] = [0, 0, 0];
    out[keep[0]!] = point[0];
    out[keep[1]!] = point[1];
    out[drop] = (p.t.d - p.t.n[keep[0]!]! * point[0] - p.t.n[keep[1]!]! * point[1]) / p.t.n[drop]!;
    return out;
  };
  const middle = lift([polygon.reduce((sum, c) => sum + c[0], 0) / polygon.length, polygon.reduce((sum, c) => sum + c[1], 0) / polygon.length]);
  const same = p.t.n[0] * q.t.n[0] + p.t.n[1] * q.t.n[1] + p.t.n[2] * q.t.n[2] > 0;
  found.push({ a: p.at, b: q.at, areaM2: area, same, at: middle, corners: polygon.map(lift) });
}
