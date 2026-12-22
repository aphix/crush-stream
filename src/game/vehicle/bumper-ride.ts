import * as THREE from "three";
import { computeNormalsFast } from "../deform/fast-normals.ts";
import { shellGrid } from "./car-bumper-shell.ts";
import type { BodyStyle } from "./car-variants.ts";
import { FITTING_ATTRIBUTE, FITTING_TONE } from "./constants.ts";

/** Over a dent the cover stands this far (m) off every skin vertex it hides, or as near as it stood at rest. */
const STAND = 0.003;
/** A band inlay's points lie this near (m) the cover's own. */
const INLAY_NEAR = 0.006;
/** Skin this far (m) behind the cover, or nearer, is what it hides; deeper is the car's inside. */
const BEHIND = 0.09;
/** A cover vertex within this far (m) of its furthest reach along the car is its face, which a push bar stands ahead of. */
const FACE_EPS = 0.005;
/** The body's skin beside the cover faces its way by at least this (cosine): an inner panel does not. */
const FACING = 0.3;
/** A lift along two slightly different normals falls short by their angle: made this much longer. */
const LIFT_OVER = 1.1;

/**
 * A style's bumper cover tied to its body's drawn skin: each of its `places` (`shellGrid`) to the skin triangle nearest it at rest (`verts`, `weights`, and `offsets` from
 * there), and each skin vertex it hides to the cover face over it. The mesh's own vertices (`points`) stand at a place, an inlay's `apart` from one. Shared by every car of the style.
 */
export interface CoverRide {
  verts: Int32Array;
  weights: Float32Array;
  offsets: Float32Array;
  faces: Int32Array;
  hidden: Int32Array;
  hiddenFace: Int32Array;
  hiddenDepth: Float32Array;
  points: Int32Array;
  pointPlace: Int32Array;
  pointApart: Float32Array;
  rest: Float32Array;
  /** The `points` on the cover's face at rest, and how far along the car (m, the bumper's frame) it reaches there. */
  facePoints: Int32Array;
  face: number;
}

/** One body triangle beside the cover: its first index, itself and its unit normal. */
interface SkinFace {
  at: number;
  tri: THREE.Triangle;
  normal: THREE.Vector3;
}

const RIDES = new WeakMap<BodyStyle, { front?: CoverRide; rear?: CoverRide }>();
/** What one ride works in: the places as carried, their normals and lifts. Grown to the largest cover. */
const WORK = { at: new Float64Array(0), normals: new Float64Array(0), lifts: new Float64Array(0), faceNormals: new Float64Array(0) };
const _inverse = new THREE.Matrix4();

/** The faces' unit normals of places `at` into `faceNormals`, and each place's into `normals`. */
function readNormals(faces: Int32Array, at: Float64Array, faceNormals: Float64Array, normals: Float64Array): void {
  normals.fill(0);
  for (let f = 0; f < faces.length; f += 3) {
    const a = faces[f]! * 3;
    const b = faces[f + 1]! * 3;
    const c = faces[f + 2]! * 3;
    const ux = at[b]! - at[a]!;
    const uy = at[b + 1]! - at[a + 1]!;
    const uz = at[b + 2]! - at[a + 2]!;
    const vx = at[c]! - at[a]!;
    const vy = at[c + 1]! - at[a + 1]!;
    const vz = at[c + 2]! - at[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const over = 1 / Math.max(1e-12, Math.sqrt(nx * nx + ny * ny + nz * nz));
    faceNormals[f] = nx * over;
    faceNormals[f + 1] = ny * over;
    faceNormals[f + 2] = nz * over;
    for (let k = f; k < f + 3; k++) {
      const p = faces[k]! * 3;
      normals[p] = normals[p]! + nx;
      normals[p + 1] = normals[p + 1]! + ny;
      normals[p + 2] = normals[p + 2]! + nz;
    }
  }
  for (let p = 0; p < normals.length; p += 3) {
    const over = 1 / Math.max(1e-12, Math.sqrt(normals[p]! ** 2 + normals[p + 1]! ** 2 + normals[p + 2]! ** 2));
    normals[p] = normals[p]! * over;
    normals[p + 1] = normals[p + 1]! * over;
    normals[p + 2] = normals[p + 2]! * over;
  }
}

/** The body's triangles that may stand beside the cover: within its box grown by `BEHIND`. */
function skinBeside(index: ArrayLike<number>, skin: Float32Array, box: THREE.Box3): SkinFace[] {
  const grown = box.clone().expandByScalar(BEHIND);
  const own = new THREE.Box3();
  const out: SkinFace[] = [];
  for (let t = 0; t < index.length; t += 3) {
    const tri = new THREE.Triangle(new THREE.Vector3().fromArray(skin, index[t]! * 3), new THREE.Vector3().fromArray(skin, index[t + 1]! * 3), new THREE.Vector3().fromArray(skin, index[t + 2]! * 3));
    if (!own.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c).intersectsBox(grown) || tri.getArea() < 1e-9) continue;
    out.push({ at: t, tri, normal: tri.getNormal(new THREE.Vector3()) });
  }
  return out;
}

/** Each place's nearest skin triangle that faces its way (`normals`), or the nearest of any where none does. */
function tieToSkin(places: Float64Array, normals: Float64Array, index: ArrayLike<number>, beside: readonly SkinFace[]): Pick<CoverRide, "verts" | "weights" | "offsets"> {
  const [verts, weights, offsets] = [new Int32Array(places.length), new Float32Array(places.length), new Float32Array(places.length)];
  const [p, n, q, near, bary] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < places.length; i += 3) {
    p.fromArray(places, i);
    n.fromArray(normals, i);
    let best = -1;
    let bestScore = Infinity;
    for (let k = 0; k < beside.length; k++) {
      const { tri, normal } = beside[k]!;
      const score = tri.closestPointToPoint(p, q).distanceTo(p) + (normal.dot(n) < FACING ? 1 : 0);
      if (score >= bestScore) continue;
      bestScore = score;
      best = k;
      near.copy(q);
    }
    const { at, tri } = beside[best]!;
    tri.getBarycoord(near, bary);
    for (let k = 0; k < 3; k++) {
      verts[i + k] = index[at + k]! * 3;
      weights[i + k] = bary.getComponent(k);
      offsets[i + k] = p.getComponent(k) - near.getComponent(k);
    }
  }
  return { verts, weights, offsets };
}

/** The skin vertices the cover hides, the face over each, and how deep under it each may stand once dented: as at rest, `STAND` at most. */
function skinHidden(places: Float64Array, faces: Int32Array, faceNormals: Float64Array, index: ArrayLike<number>, skin: Float32Array, beside: readonly SkinFace[]): Pick<CoverRide, "hidden" | "hiddenFace" | "hiddenDepth"> {
  const facing = new Map<number, THREE.Vector3>();
  for (const { at, normal } of beside) for (let k = 0; k < 3; k++) facing.set(index[at + k]!, (facing.get(index[at + k]!) ?? new THREE.Vector3()).add(normal));
  const tris = Array.from({ length: faces.length / 3 }, (_, f) => new THREE.Triangle(...([0, 1, 2].map((k) => new THREE.Vector3().fromArray(places, faces[f * 3 + k]! * 3)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])));
  const [hidden, hiddenFace, hiddenDepth]: [number[], number[], number[]] = [[], [], []];
  const [p, n, foot] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const [vertex, way] of facing) {
    p.fromArray(skin, vertex * 3);
    let best = -1;
    let bestDepth = BEHIND;
    for (let f = 0; f < tris.length; f++) {
      n.fromArray(faceNormals, f * 3);
      const depth = n.dot(foot.subVectors(tris[f]!.a, p));
      if (depth < 0 || depth >= bestDepth || n.dot(way) < FACING * way.length() || !tris[f]!.containsPoint(foot.copy(p).addScaledVector(n, depth))) continue;
      bestDepth = depth;
      best = f;
    }
    if (best < 0) continue;
    hidden.push(vertex * 3);
    hiddenFace.push(best * 3);
    hiddenDepth.push(Math.min(STAND, bestDepth));
  }
  return { hidden: Int32Array.from(hidden), hiddenFace: Int32Array.from(hiddenFace), hiddenDepth: Float32Array.from(hiddenDepth) };
}

/** The mesh vertices that lie on the cover (its push bar, pipes and hitch keep to the bumper's own pose) and the place each stands at. */
function pointsOn(geometry: THREE.BufferGeometry, places: Float64Array, seat: THREE.Vector3): Pick<CoverRide, "points" | "pointPlace" | "pointApart"> {
  const position = geometry.getAttribute("position");
  const tone = geometry.hasAttribute(FITTING_ATTRIBUTE) ? geometry.getAttribute(FITTING_ATTRIBUTE) : null;
  const bar = geometry.userData.bar as { from: number; to: number } | undefined;
  const [points, pointPlace, pointApart]: [number[], number[], number[]] = [[], [], []];
  const [p, q] = [new THREE.Vector3(), new THREE.Vector3()];
  for (let v = 0; v < position.count; v++) {
    const own = tone?.getX(v) ?? 0;
    if ((own !== 0 && own !== FITTING_TONE.black) || (bar && v >= bar.from && v < bar.to)) continue;
    p.fromBufferAttribute(position, v).add(seat);
    let best = -1;
    let bestD = own === 0 ? Infinity : INLAY_NEAR;
    for (let i = 0; i < places.length; i += 3) {
      const d = q.fromArray(places, i).distanceTo(p);
      if (d >= bestD) continue;
      bestD = d;
      best = i;
    }
    if (best < 0) continue;
    points.push(v * 3);
    pointPlace.push(best);
    q.fromArray(places, best);
    pointApart.push(p.x - q.x, p.y - q.y, p.z - q.z);
  }
  return { points: Int32Array.from(points), pointPlace: Int32Array.from(pointPlace), pointApart: Float32Array.from(pointApart) };
}

/** `style`'s `front` or rear cover (its drawn mesh `geometry`, at rest) tied to its body's rest skin, built by the style's first car. */
export function coverRideOf(style: BodyStyle, front: boolean, geometry: THREE.BufferGeometry, body: THREE.BufferGeometry, skin: Float32Array): CoverRide {
  const end = front ? "front" : "rear";
  const known = RIDES.get(style)?.[end];
  if (known) return known;
  const { seat } = style.bumpers[end];
  const { places, faces } = shellGrid(front, style);
  const [faceNormals, normals] = [new Float64Array(faces.length), new Float64Array(places.length)];
  readNormals(faces, places, faceNormals, normals);
  const index = body.getIndex()!.array;
  const beside = skinBeside(index, skin, new THREE.Box3().setFromArray(places));
  const rest = Float32Array.from(geometry.getAttribute("position").array);
  const on = pointsOn(geometry, places, new THREE.Vector3(0, seat.y, front ? seat.z : -seat.z));
  const s = front ? 1 : -1;
  const face = on.points.reduce((most, v) => Math.max(most, s * rest[v + 2]!), -Infinity);
  const ride: CoverRide = {
    ...tieToSkin(places, normals, index, beside),
    faces,
    ...skinHidden(places, faces, faceNormals, index, skin, beside),
    ...on,
    rest,
    facePoints: on.points.filter((v) => s * rest[v + 2]! > face - FACE_EPS),
    face: s * face,
  };
  RIDES.set(style, { ...RIDES.get(style), [end]: ride });
  if (WORK.at.length < places.length) for (const name of ["at", "normals"] as const) WORK[name] = new Float64Array(places.length);
  if (WORK.lifts.length < places.length / 3) WORK.lifts = new Float64Array(places.length / 3);
  if (WORK.faceNormals.length < faces.length) WORK.faceNormals = new Float64Array(faces.length);
  return ride;
}

/** Writes `geometry`'s cover where the body's skin `skin` has carried it, lifted clear of every skin vertex it hides, in the frame of its bumper as posed (`pose`: its group in the car's). How far (m) its face stands ahead of its rest place there. Allocates nothing. */
export function rideCover(geometry: THREE.BufferGeometry, ride: CoverRide, skin: Float32Array, pose: THREE.Matrix4): number {
  const { verts, weights, offsets, faces, hidden, hiddenFace, hiddenDepth, points, pointPlace, pointApart, facePoints, face } = ride;
  const { at, normals, lifts, faceNormals } = WORK;
  for (let i = 0; i < verts.length; i += 3) {
    const a = verts[i]!;
    const b = verts[i + 1]!;
    const c = verts[i + 2]!;
    const wa = weights[i]!;
    const wb = weights[i + 1]!;
    const wc = weights[i + 2]!;
    at[i] = skin[a]! * wa + skin[b]! * wb + skin[c]! * wc + offsets[i]!;
    at[i + 1] = skin[a + 1]! * wa + skin[b + 1]! * wb + skin[c + 1]! * wc + offsets[i + 1]!;
    at[i + 2] = skin[a + 2]! * wa + skin[b + 2]! * wb + skin[c + 2]! * wc + offsets[i + 2]!;
  }
  readNormals(faces, at, faceNormals, normals);
  lifts.fill(0);
  for (let h = 0; h < hidden.length; h++) {
    const s = hidden[h]!;
    const f = hiddenFace[h]!;
    const a = faces[f]! * 3;
    const over = (skin[s]! - at[a]!) * faceNormals[f]! + (skin[s + 1]! - at[a + 1]!) * faceNormals[f + 1]! + (skin[s + 2]! - at[a + 2]!) * faceNormals[f + 2]! + hiddenDepth[h]!;
    if (over <= 0) continue;
    for (let k = f; k < f + 3; k++) if (lifts[faces[k]!]! < over) lifts[faces[k]!] = over;
  }
  const e = _inverse.copy(pose).invert().elements;
  const arr = (geometry.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
  for (let i = 0; i < points.length; i++) {
    const p = pointPlace[i]!;
    const lift = lifts[p / 3]! * LIFT_OVER;
    const x = at[p]! + normals[p]! * lift + pointApart[i * 3]!;
    const y = at[p + 1]! + normals[p + 1]! * lift + pointApart[i * 3 + 1]!;
    const z = at[p + 2]! + normals[p + 2]! * lift + pointApart[i * 3 + 2]!;
    const v = points[i]!;
    arr[v] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
    arr[v + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
    arr[v + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
  }
  geometry.getAttribute("position").needsUpdate = true;
  // A torn bumper is measured by its box (`boxShape`): the rest one would have it fly as eight empty corners.
  geometry.boundingBox = null;
  geometry.boundingSphere = null;
  computeNormalsFast(geometry);
  const s = face < 0 ? -1 : 1;
  let reach = -Infinity;
  for (let i = 0; i < facePoints.length; i++) reach = Math.max(reach, s * arr[facePoints[i]! + 2]!);
  return reach - s * face;
}
