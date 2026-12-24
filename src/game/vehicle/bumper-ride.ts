import * as THREE from "three";
import { computeNormalsFast } from "../deform/fast-normals.ts";
import { shellGrid } from "./car-bumper-shell.ts";
import type { BodyStyle } from "./car-variants.ts";
import { type CoverTie, moveBy, poseTied, tieToFaces } from "./cover-tie.ts";
import { type FittingHold, type FittingSeat, holdFitting, type Lid } from "./fitting-hold.ts";
import { lampRange } from "./bumper-lamps.ts";
import { FITTING_ATTRIBUTE, FITTING_TONE } from "./constants.ts";

/** A band inlay's points lie this near (m) the cover's own. */
const INLAY_NEAR = 0.006;
/** The body's triangles within this far (m) of the cover's box are what it may ride. */
const BEHIND = 0.09;
/** A cover vertex within this far (m) of its furthest reach along the car is its face, which a push bar stands ahead of. */
const FACE_EPS = 0.005;
/** The body's skin beside the cover faces its way by at least this (cosine): an inner panel does not. */
const FACING = 0.3;
/** Skin that faces right away from the cover counts as this much further (m) from it than it is, and skin turned less as much less: an inner panel gives way to the outer one beside it, not to skin a hand's breadth off. */
const TURNED_AWAY = 0.06;

/**
 * A style's bumper cover tied to its body's drawn skin: each of its `places` (`shellGrid`) to the skin triangle nearest it at rest (`verts`, `weights`, and `offsets` from
 * there). The mesh's own vertices (`points`) stand at a place, an inlay's `apart` from one. Shared by every car of the style.
 */
export interface CoverRide {
  verts: Int32Array;
  weights: Float32Array;
  offsets: Float32Array;
  points: Int32Array;
  pointPlace: Int32Array;
  pointApart: Float32Array;
  /** The bumper's lamps, each vertex held to the cover's face under it; null on a bumper without. */
  lamps: CoverTie | null;
  /** The bumper's grille or plate; null on a bumper that draws none. */
  fitting: FittingHold | null;
  /** The body's vertices (offsets, each once) that the cover and its fitting are laid by: while none of them moves, both lie as they were laid. */
  reads: Int32Array;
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
/** The places as one ride carries them. Grown to the largest cover. */
const WORK = { at: new Float64Array(0) };
const _inverse = new THREE.Matrix4();

/** The unit normal of the faces round each of `places`, by their areas. */
function normalsAt(faces: Int32Array, places: Float64Array): Float64Array {
  const normals = new Float64Array(places.length);
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let f = 0; f < faces.length; f += 3) {
    a.fromArray(places, faces[f]! * 3);
    b.fromArray(places, faces[f + 1]! * 3).sub(a);
    c.fromArray(places, faces[f + 2]! * 3).sub(a);
    b.cross(c);
    for (let k = f; k < f + 3; k++) n.fromArray(normals, faces[k]! * 3).add(b).toArray(normals, faces[k]! * 3);
  }
  for (let p = 0; p < normals.length; p += 3) n.fromArray(normals, p).normalize().toArray(normals, p);
  return normals;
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

/** Each place's nearest skin triangle, one that does not face its way (`normals`) counted further off (`TURNED_AWAY`). */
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
      const score = tri.closestPointToPoint(p, q).distanceTo(p) + (TURNED_AWAY * Math.max(0, FACING - normal.dot(n))) / (1 + FACING);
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

/** The mesh vertices that lie on the cover (its push bar, pipes and hitch keep to the bumper's own pose) and the place each stands at. */
function pointsOn(geometry: THREE.BufferGeometry, places: Float64Array, seat: THREE.Vector3): Pick<CoverRide, "points" | "pointPlace" | "pointApart"> {
  const position = geometry.getAttribute("position");
  const tone = geometry.hasAttribute(FITTING_ATTRIBUTE) ? geometry.getAttribute(FITTING_ATTRIBUTE) : null;
  const bar = geometry.userData.bar as { from: number; to: number } | undefined;
  const count = lampRange(geometry)?.from ?? position.count;
  const [points, pointPlace, pointApart]: [number[], number[], number[]] = [[], [], []];
  const [p, q] = [new THREE.Vector3(), new THREE.Vector3()];
  for (let v = 0; v < count; v++) {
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

/** `geometry`'s lamps, its bumper seated at `seat`, tied to the cover's faces. */
function lampsOn(geometry: THREE.BufferGeometry, places: Float64Array, faces: Int32Array, seat: THREE.Vector3): CoverTie | null {
  const lamps = lampRange(geometry);
  if (!lamps) return null;
  const position = geometry.getAttribute("position");
  const at = Float64Array.from(position.array, (value, i) => value + seat.getComponent(i % 3));
  return tieToFaces(at, Array.from({ length: position.count - lamps.from }, (_, i) => (lamps.from + i) * 3), places, faces);
}

/** `style`'s `front` or rear cover (its drawn mesh `geometry`, at rest, its `fitting` at its seat, the boot's `lid` beside a rear one) tied to its body's rest skin, built by the style's first car. */
export function coverRideOf(style: BodyStyle, front: boolean, geometry: THREE.BufferGeometry, body: THREE.BufferGeometry, skin: Float32Array, fitting: FittingSeat, lid: Lid | null): CoverRide {
  const end = front ? "front" : "rear";
  const known = RIDES.get(style)?.[end];
  if (known) return known;
  const { seat } = style.bumpers[end];
  const { places, faces } = shellGrid(front, style);
  const index = body.getIndex()!.array;
  const beside = skinBeside(index, skin, new THREE.Box3().setFromArray(places));
  const rest = Float32Array.from(geometry.getAttribute("position").array);
  const seated = new THREE.Vector3(0, seat.y, front ? seat.z : -seat.z);
  const on = pointsOn(geometry, places, seated);
  const s = front ? 1 : -1;
  const covers = new Set(Array.from(on.points, (v) => v / 3));
  const face = on.points.reduce((most, v) => Math.max(most, s * rest[v + 2]!), -Infinity);
  const tied = tieToSkin(places, normalsAt(faces, places), index, beside);
  const held = holdFitting(fitting, front, { index: geometry.getIndex()!.array, positions: rest, counts: (v) => covers.has(v) }, { index, positions: skin, counts: () => true }, lid, seated);
  const ride: CoverRide = {
    ...tied,
    ...on,
    lamps: lampsOn(geometry, places, faces, seated),
    fitting: held,
    reads: Int32Array.from(new Set([...tied.verts, ...(held?.body.corners ?? [])])),
    rest,
    facePoints: on.points.filter((v) => s * rest[v + 2]! > face - FACE_EPS),
    face: s * face,
  };
  RIDES.set(style, { ...RIDES.get(style), [end]: ride });
  if (WORK.at.length < places.length) WORK.at = new Float64Array(places.length);
  return ride;
}

/** `geometry`'s box and sphere round its points `arr`, the numbers `computeBoundingBox` and `computeBoundingSphere` give: a laid cover is hung and culled by them the same frame, and three's own took longer than laying it. */
function boundPoints(geometry: THREE.BufferGeometry, arr: Float32Array): void {
  const { boundingBox: box, boundingSphere: sphere } = geometry;
  if (box === null || sphere === null) {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return;
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < arr.length; i += 3) {
    x0 = Math.min(x0, arr[i]!);
    y0 = Math.min(y0, arr[i + 1]!);
    z0 = Math.min(z0, arr[i + 2]!);
    x1 = Math.max(x1, arr[i]!);
    y1 = Math.max(y1, arr[i + 1]!);
    z1 = Math.max(z1, arr[i + 2]!);
  }
  box.min.set(x0, y0, z0);
  box.max.set(x1, y1, z1);
  const { x: cx, y: cy, z: cz } = box.getCenter(sphere.center);
  let far = 0;
  for (let i = 0; i < arr.length; i += 3) {
    const dx = cx - arr[i]!;
    const dy = cy - arr[i + 1]!;
    const dz = cz - arr[i + 2]!;
    far = Math.max(far, dx * dx + dy * dy + dz * dz);
  }
  sphere.radius = Math.sqrt(far);
}

/** Writes `geometry`'s cover where the body's skin `skin` has carried it, in the frame of its bumper as posed (`pose`: its group in the car's). How far (m) its face stands ahead of its rest place there. Allocates nothing. */
export function rideCover(geometry: THREE.BufferGeometry, ride: CoverRide, skin: Float32Array, pose: THREE.Matrix4): number {
  const { verts, weights, offsets, points, pointPlace, pointApart, lamps, facePoints, face } = ride;
  const { at } = WORK;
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
  const e = _inverse.copy(pose).invert().elements;
  const arr = (geometry.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
  for (let i = 0; i < points.length; i++) {
    const p = pointPlace[i]!;
    const v = points[i]!;
    arr[v] = at[p]! + pointApart[i * 3]!;
    arr[v + 1] = at[p + 1]! + pointApart[i * 3 + 1]!;
    arr[v + 2] = at[p + 2]! + pointApart[i * 3 + 2]!;
  }
  moveBy(arr, points, e);
  if (lamps !== null) {
    poseTied(lamps, at, arr);
    moveBy(arr, lamps.points, e);
  }
  geometry.getAttribute("position").needsUpdate = true;
  boundPoints(geometry, arr);
  computeNormalsFast(geometry);
  const s = face < 0 ? -1 : 1;
  let reach = -Infinity;
  for (let i = 0; i < facePoints.length; i++) reach = Math.max(reach, s * arr[facePoints[i]! + 2]!);
  return reach - s * face;
}
