import * as THREE from "three";

/** A cover face smaller than this (m²) carries nothing: a weight read across a sliver throws its vertex far off once the sliver bends. */
export const SLIVER = 1e-6;

/** What lies on a bumper's cover between its grid's places (a lens, a dark intake), each vertex held to one cover face: it keeps its place in that face and its height over it however the cover bends. */
export interface CoverTie {
  /** The first float of each tied vertex in its mesh's positions. */
  points: Int32Array;
  /** Per tied vertex, the first floats of its face's three places. */
  corners: Int32Array;
  /** Per tied vertex, how far along the face's first and second edges it stands (shares of them; past 0 to 1 for one just off the face), and its height (m) along the face's normal. */
  along: Float32Array;
}

/** The point at float `at` of `values`. Not three's `fromArray`: one kind of array too many through it, and every caller in the game gets each number it reads boxed. */
export const pointAt = (values: ArrayLike<number>, at: number): THREE.Vector3 => new THREE.Vector3(values[at]!, values[at + 1]!, values[at + 2]!);

/** Ties the floats `points` of `at` (the car's frame, as `places`) each to the nearest face of the cover, the first of equals, so vertices at one point stay together. */
export function tieToFaces(at: ArrayLike<number>, points: readonly number[], places: ArrayLike<number>, faces: ArrayLike<number>): CoverTie {
  const tris: { corner: number; tri: THREE.Triangle }[] = [];
  for (let f = 0; f < faces.length; f += 3) {
    const tri = new THREE.Triangle(pointAt(places, faces[f]! * 3), pointAt(places, faces[f + 1]! * 3), pointAt(places, faces[f + 2]! * 3));
    if (tri.getArea() > SLIVER) tris.push({ corner: f, tri });
  }
  const [corners, along] = [new Int32Array(points.length * 3), new Float32Array(points.length * 3)];
  const [p, near, n, u, v] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const [i, point] of points.entries()) {
    p.set(at[point]!, at[point + 1]!, at[point + 2]!);
    let best = tris[0]!;
    let bestD = Infinity;
    for (const each of tris) {
      const d = each.tri.closestPointToPoint(p, near).distanceToSquared(p);
      if (d >= bestD) continue;
      bestD = d;
      best = each;
    }
    const { corner, tri } = best;
    for (let k = 0; k < 3; k++) corners[i * 3 + k] = faces[corner + k]! * 3;
    u.subVectors(tri.b, tri.a);
    v.subVectors(tri.c, tri.a);
    p.sub(tri.a);
    const [uu, uv, vv, pu, pv] = [u.dot(u), u.dot(v), v.dot(v), p.dot(u), p.dot(v)];
    const over = 1 / (uu * vv - uv * uv);
    along[i * 3] = (pu * vv - pv * uv) * over;
    along[i * 3 + 1] = (pv * uu - pu * uv) * over;
    along[i * 3 + 2] = p.dot(tri.getNormal(n));
  }
  return { points: Int32Array.from(points), corners, along };
}

/** Writes every tied vertex into `at` where its face stands now, `places` being the cover's in `at`'s frame. Allocates nothing. */
export function poseTied(tie: CoverTie, places: ArrayLike<number>, at: Float32Array): void {
  const { points, corners, along } = tie;
  for (let i = 0; i < points.length; i++) {
    const k = i * 3;
    const a = corners[k]!;
    const b = corners[k + 1]!;
    const c = corners[k + 2]!;
    const ax = places[a]!;
    const ay = places[a + 1]!;
    const az = places[a + 2]!;
    const ux = places[b]! - ax;
    const uy = places[b + 1]! - ay;
    const uz = places[b + 2]! - az;
    const vx = places[c]! - ax;
    const vy = places[c + 1]! - ay;
    const vz = places[c + 2]! - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const s = along[k]!;
    const t = along[k + 1]!;
    // A face crushed to a line has no normal: what lay on it lies in it.
    const height = along[k + 2]! / Math.max(1e-9, Math.sqrt(nx * nx + ny * ny + nz * nz));
    const p = points[i]!;
    at[p] = ax + ux * s + vx * t + nx * height;
    at[p + 1] = ay + uy * s + vy * t + ny * height;
    at[p + 2] = az + uz * s + vz * t + nz * height;
  }
}

/** Moves the vertices of `arr` that begin at the floats `points` by the matrix elements `e`. */
export function moveBy(arr: Float32Array, points: Int32Array, e: readonly number[]): void {
  for (let i = 0; i < points.length; i++) {
    const v = points[i]!;
    const x = arr[v]!;
    const y = arr[v + 1]!;
    const z = arr[v + 2]!;
    arr[v] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
    arr[v + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
    arr[v + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
  }
}
