import * as THREE from "three";
import type { LampKind } from "./car-materials.ts";
import type { BodyStyle } from "./car-variants.ts";
import { type CoverTie, poseTied, tieToFaces } from "./cover-tie.ts";
import { anchorOnSkin, poseOnSkin, type SkinAnchor } from "./lamp-lights.ts";
import { drawnLamp, LAMP_LAYER, lampRest, lampSeatAt } from "./part-variants.ts";

/** A lamp is held at this many of its lens's points, spread as far apart as they go: half as many miss the fold a sedan's head lens stands furthest off. */
const HOLDS = 32;
/** Skin further (m) than this from the lens at rest holds none of it. */
const REACH = 0.05;
/** Steps a fit takes at most; it stops once a step would turn the lamp less than `TURN_MIN` (rad: 5 µm at the end of a half-metre lens), whether or not that is an even better fit, or the holds stand off by a thousandth of a millimetre together (`EVEN`, m⁶, as `uneven` reads it). */
const STEPS = 16;
const TURN_MIN = 1e-5;
const EVEN = 1e-36;
/** What a step is damped by at first, as a share of what it solves; at least, for the equations hold nothing about the lens's face and only this keeps them solvable; and at most, past which no better turn is found. */
const DAMPED = 1e-4;
const DAMPED_MIN = 1e-9;
const DAMPED_MAX = 1e3;

/**
 * A body lamp held to the skin all over its lens. Its seat keeps to the spot of skin it was built on (`anchor`); the rigid lamp turns about it until its lens stands as evenly over the
 * skin as it can, each hold read from the face that was under it. Shared by every car of the style.
 */
export interface LampHold {
  tie: CoverTie;
  anchor: SkinAnchor;
  /** (Float32Arrays, as all three's `fromArray` is handed here: `pointAt` says why.) The holds as built, from the seat, and the way the lens faces at each (x, y, z each, in the car's axes). */
  rest: Float32Array;
  out: Float32Array;
  /** The way the lens faces as a whole. */
  face: THREE.Vector3;
  /** The seat's turn as built. */
  turn: THREE.Quaternion;
  /** The first float of every skin vertex a fit reads (the holds' faces and the anchor's), each once: the lamp's seat depends on nothing else. */
  reads: Int32Array;
}

const HELD = new WeakMap<BodyStyle, Map<string, LampHold>>();
/** Where the skin puts the holds now, and the normal equations of one step: the symmetric matrix (xx, xy, xz, yy, yz, zz), then the right side. */
const PLACES = new Float32Array(HOLDS * 3);
const EQUATIONS = new Float64Array(9);
const _fit = new THREE.Quaternion();
const _tried = new THREE.Quaternion();
const _step = new THREE.Quaternion();
const _facet = new THREE.Quaternion();
const _face = new THREE.Vector3();
const _rest = new THREE.Vector3();
const _now = new THREE.Vector3();
const _was = new THREE.Vector3();
const _is = new THREE.Vector3();
const _by = new THREE.Vector3();

/** The lens's vertices of the drawn lamp `geometry` (all of one with no lens of its own) at `seat`, and the way they face together. */
function lensOf(geometry: THREE.BufferGeometry, seat: THREE.Matrix4): { points: THREE.Vector3[]; ways: THREE.Vector3[]; out: THREE.Vector3 } {
  const layers = geometry.userData.lampLayers as readonly number[] | undefined;
  const [position, normal] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
  const all = Array.from({ length: position.count }, (_, v) => v);
  const lens = all.filter((v) => layers?.[v] === LAMP_LAYER.lens);
  const own = lens.length > 0 ? lens : all;
  const points = own.map((v) => new THREE.Vector3().fromBufferAttribute(position, v).applyMatrix4(seat));
  const ways = own.map((v) => new THREE.Vector3().fromBufferAttribute(normal, v).transformDirection(seat));
  return { points, ways, out: ways.reduce((sum, way) => sum.add(way), new THREE.Vector3()).normalize() };
}

/** `count` of `points` at most (their places in it), each the furthest from those before it, the first the furthest from their middle. */
function spreadOut(points: readonly THREE.Vector3[], count: number): number[] {
  const middle = new THREE.Box3().setFromPoints([...points]).getCenter(new THREE.Vector3());
  const gaps = points.map((p) => p.distanceTo(middle));
  const chosen: number[] = [];
  while (chosen.length < count) {
    const at = gaps.indexOf(Math.max(...gaps));
    if (chosen.length > 0 && gaps[at]! < 1e-4) break;
    for (const [i, p] of points.entries()) gaps[i] = chosen.length === 0 ? p.distanceTo(points[at]!) : Math.min(gaps[i]!, p.distanceTo(points[at]!));
    chosen.push(at);
  }
  return chosen;
}

/** The faces of `skin` near the lens that look its way, three vertices each. */
function facesUnder(skin: THREE.BufferGeometry, points: readonly THREE.Vector3[], out: THREE.Vector3): number[] {
  const [positions, index] = [skin.getAttribute("position").array as Float32Array, skin.getIndex()!.array];
  const near = new THREE.Box3().setFromPoints([...points]).expandByScalar(REACH);
  const [tri, normal, faces]: [THREE.Triangle, THREE.Vector3, number[]] = [new THREE.Triangle(), new THREE.Vector3(), []];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!];
    tri.a.fromArray(positions, a * 3);
    tri.b.fromArray(positions, b * 3);
    tri.c.fromArray(positions, c * 3);
    if (near.intersectsTriangle(tri) && tri.getNormal(normal).dot(out) > 0) faces.push(a, b, c);
  }
  return faces;
}

/** How `style`'s `kind` lamp on `side` is held to the body's skin `skin`, which stands as built. */
export function lampHoldOf(style: BodyStyle, kind: LampKind, side: number, skin: THREE.BufferGeometry): LampHold {
  const key = `${kind}${side}`;
  const known = HELD.get(style)?.get(key);
  if (known) return known;
  const [origin, turn] = [lampSeatAt(style, kind, side), lampRest(kind, style, new THREE.Quaternion())];
  const { points, ways, out } = lensOf(drawnLamp(style, kind, side).geometry, new THREE.Matrix4().compose(origin, turn, new THREE.Vector3(1, 1, 1)));
  const holds = spreadOut(points, HOLDS);
  const faces = facesUnder(skin, points, out);
  if (faces.length === 0) throw new Error(`${style.id}: no skin under its ${key} lamp`);
  // Not three's `toArray`: grown fresh arrays at a car's build slow its every per-frame caller.
  const flat = (list: readonly THREE.Vector3[]): number[] => holds.flatMap((v) => [list[v]!.x, list[v]!.y, list[v]!.z]);
  const tie = tieToFaces(flat(points), holds.map((_, i) => i * 3), skin.getAttribute("position").array, faces);
  const anchor = anchorOnSkin(skin, origin, turn);
  const hold: LampHold = {
    tie,
    anchor,
    reads: Int32Array.from(new Set([...anchor.verts.map((v) => v * 3), ...tie.corners])),
    rest: Float32Array.from(flat(points.map((p) => p.clone().sub(origin)))),
    out: Float32Array.from(flat(ways)),
    face: out,
    turn,
  };
  if (!HELD.has(style)) HELD.set(style, new Map());
  HELD.get(style)!.set(key, hold);
  return hold;
}

/** What the last fit of a lamp or a crash bar read of the skin (`skinMoved`): nothing yet, so the first look finds it moved. */
export const unreadSkin = ({ reads }: Pick<LampHold, "reads">): Float32Array => new Float32Array(reads.length * 3).fill(NaN);

/** Whether `skin` stands anywhere else under the lamp (or before the crash bar) `reads` holds than in `last`, which then takes it: where it does not, the fit would end on the same bits. Allocates nothing. */
export function skinMoved({ reads }: Pick<LampHold, "reads">, skin: ArrayLike<number>, last: Float32Array): boolean {
  let same = 0;
  while (same < reads.length) {
    const v = reads[same]!;
    const k = same * 3;
    if (skin[v] !== last[k] || skin[v + 1] !== last[k + 1] || skin[v + 2] !== last[k + 2]) break;
    same++;
  }
  if (same === reads.length) return false;
  for (let i = same; i < reads.length; i++) {
    const v = reads[i]!;
    last[i * 3] = skin[v]!;
    last[i * 3 + 1] = skin[v + 1]!;
    last[i * 3 + 2] = skin[v + 2]!;
  }
  return true;
}

/** One step's turn from `EQUATIONS`, damped by `damp`, laid on `from` into `to`; how far (rad) it turns. */
function turnBy(from: THREE.Quaternion, to: THREE.Quaternion, damp: number): number {
  const e = EQUATIONS;
  const extra = damp * (e[0]! + e[3]! + e[5]!) + 1e-30;
  const xx = e[0]! + extra;
  const yy = e[3]! + extra;
  const zz = e[5]! + extra;
  const xy = e[1]!;
  const xz = e[2]!;
  const yz = e[4]!;
  const cx = yy * zz - yz * yz;
  const cy = xz * yz - xy * zz;
  const cz = xy * yz - xz * yy;
  const over = 1 / (xx * cx + xy * cy + xz * cz);
  const gx = e[6]!;
  const gy = e[7]!;
  const gz = e[8]!;
  _by.set((cx * gx + cy * gy + cz * gz) * over, (cy * gx + (xx * zz - xz * xz) * gy + (xy * xz - xx * yz) * gz) * over, (cz * gx + (xy * xz - xx * yz) * gy + (xx * yy - xy * xy) * gz) * over);
  // Half the turn as its tangent: past a right angle a step falls short, and the next makes it up.
  to.copy(from).premultiply(_step.set(_by.x / 2, _by.y / 2, _by.z / 2, 1).normalize());
  return _by.length();
}

/** Adds `w` times the square of (x, y, z) to the matrix of `EQUATIONS`. */
function addSquare(w: number, { x, y, z }: THREE.Vector3): void {
  const e = EQUATIONS;
  e[0] = e[0]! + w * x * x;
  e[1] = e[1]! + w * x * y;
  e[2] = e[2]! + w * x * z;
  e[3] = e[3]! + w * y * y;
  e[4] = e[4]! + w * y * z;
  e[5] = e[5]! + w * z * z;
}

/** Turns `_fit` from where it is until the holds lie nearest to their places, both about their own middles: the turn the skin under the lens took as a whole. */
function turnWithSkin(rest: Float32Array): void {
  const share = 3 / rest.length;
  _was.set(0, 0, 0);
  _is.set(0, 0, 0);
  for (let i = 0; i < rest.length; i += 3) {
    _was.add(_rest.fromArray(rest, i));
    _is.add(_now.fromArray(PLACES, i));
  }
  _was.multiplyScalar(share);
  _is.multiplyScalar(share);
  for (let step = 0; step < STEPS; step++) {
    const e = EQUATIONS.fill(0);
    for (let i = 0; i < rest.length; i += 3) {
      _rest.fromArray(rest, i).sub(_was).applyQuaternion(_fit);
      _now.fromArray(PLACES, i).sub(_is);
      const long = _rest.lengthSq();
      addSquare(-1, _rest);
      e[0] = e[0]! + long;
      e[3] = e[3]! + long;
      e[5] = e[5]! + long;
      _by.crossVectors(_rest, _now);
      e[6] = e[6]! + _by.x;
      e[7] = e[7]! + _by.y;
      e[8] = e[8]! + _by.z;
    }
    if (turnBy(_fit, _fit, 1e-9) < TURN_MIN) return;
  }
}

/** How uneven the lamp turned by `turned` about its seat at `at` stands over the skin: the sum of each hold's sixth power (m⁶) of its height off its place, along the lens's own way out, so the worst leads (by the fourth, one point stood out for the rest's sake). `solve`: with the next step's `EQUATIONS`, which tip the lamp and never spin it on its face: a flat lens spun stands no less even. */
function uneven({ rest, out, face }: LampHold, at: THREE.Vector3, turned: THREE.Quaternion, solve: boolean): number {
  if (solve) EQUATIONS.fill(0);
  _face.copy(face).applyQuaternion(turned);
  let sum = 0;
  for (let i = 0; i < rest.length; i += 3) {
    _was.fromArray(out, i);
    _rest.fromArray(rest, i);
    const built = _rest.dot(_was);
    _was.applyQuaternion(turned);
    _now.fromArray(PLACES, i).sub(at).negate();
    const off = built + _now.dot(_was);
    const fourth = off * off * off * off;
    sum += fourth * off * off;
    if (!solve) continue;
    _by.crossVectors(_was, _now);
    _by.addScaledVector(_face, -_by.dot(_face));
    addSquare(5 * fourth, _by);
    const pull = -fourth * off;
    EQUATIONS[6] = EQUATIONS[6]! + pull * _by.x;
    EQUATIONS[7] = EQUATIONS[7]! + pull * _by.y;
    EQUATIONS[8] = EQUATIONS[8]! + pull * _by.z;
  }
  return sum;
}

/** Turns `_fit` about the seat at `at` until no step makes the lens stand more evenly over the skin (Levenberg and Marquardt); how uneven it still stands. */
function settle(hold: LampHold, at: THREE.Vector3): number {
  let least = uneven(hold, at, _fit, true);
  let damp = DAMPED;
  for (let step = 0; step < STEPS && least > EVEN && damp < DAMPED_MAX; step++) {
    const angle = turnBy(_fit, _tried, damp);
    const tried = uneven(hold, at, _tried, false);
    const better = tried < least;
    if (better) {
      _fit.copy(_tried);
      least = tried;
    }
    if (angle < TURN_MIN) break;
    if (better) uneven(hold, at, _fit, true);
    damp = better ? Math.max(DAMPED_MIN, damp * 0.1) : damp * 10;
  }
  return least;
}

/** Takes out of `turned` what it spins the lamp on its face past the turn `skin`: what is left tips it from there. */
function unspun({ face }: LampHold, turned: THREE.Quaternion, skin: THREE.Quaternion): void {
  _face.copy(face).applyQuaternion(skin);
  _step.copy(skin).conjugate().premultiply(turned);
  const spin = _step.x * _face.x + _step.y * _face.y + _step.z * _face.z;
  _step.set(-_face.x * spin, -_face.y * spin, -_face.z * spin, _step.w).normalize();
  turned.multiply(_tried.copy(skin).conjugate()).multiply(_step).multiply(skin);
}

/** Seats the lamp `hold` holds on the body's skin `skin` as that is now. It starts from the turn the skin under the lens took, or tipped as its seat's own face is where that ends more even. Allocates nothing. */
export function poseLampHeld(hold: LampHold, skin: ArrayLike<number>, outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
  poseTied(hold.tie, skin, PLACES);
  poseOnSkin(hold.anchor, skin, outPos, outQuat);
  // Of length 1 even where the seat's facet is crushed to a line and has no turn of its own: the fit keeps the length it starts from.
  _facet.copy(hold.turn).conjugate().premultiply(outQuat).normalize();
  _fit.copy(_facet);
  turnWithSkin(hold.rest);
  unspun(hold, _facet, _fit);
  const least = settle(hold, outPos);
  if (least > EVEN && uneven(hold, outPos, _facet, false) < least) {
    _fit.copy(_facet);
    settle(hold, outPos);
  }
  outQuat.copy(_fit).multiply(hold.turn);
}
