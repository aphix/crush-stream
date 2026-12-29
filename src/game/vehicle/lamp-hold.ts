import * as THREE from "three";
import type { BodyStyle } from "./car-variants.ts";
import { type CoverTie, poseTied, tieToFaces } from "./cover-tie.ts";
import { anchorOnSkin, poseOnSkin, type SkinAnchor } from "./lamp-lights.ts";
import { drawnLamp, LAMP_LAYER, lampRest, lampSeatAt } from "./part-variants.ts";

/** A lamp is held at this many of its lens's points, spread as far apart as they go: half as many miss the fold a sedan's head lens stands furthest off. */
const HOLDS = 32;
/** Skin further (m) than this from the lens at rest holds none of it. */
const REACH = 0.05;
/** Steps a fit takes at most; it stops once a step would turn the lamp less than `TURN_MIN` (rad: 0.05 mm at the end of a half-metre lens), or lift it less than that (m), whether or not that is an even better fit, or the holds stand off by a thousandth of a millimetre together (`EVEN`, m², as `uneven` reads it). */
const STEPS = 16;
const TURN_MIN = 1e-4;
const EVEN = 1e-14;
/** A hold may stand this far (m) out of its height as built, or in, before it counts in full: a fold no rigid lens can follow then tips the lens less than the rest of its skin does. */
const OUT = 0.003;
const IN = 0.001;
/** The share all of a hold's height counts by, so a lens within those still lies even. */
const WITHIN = 0.05;
/** A body lamp may stand this far (m) out of its seat's spot of skin, never in: there the skin would show before the lens. */
const RISE = 0.004;
/** What a step is damped by at first, as a share of what it solves; at least; and at most, past which no better one is found. */
const DAMPED = 1e-4;
const DAMPED_MIN = 1e-9;
const DAMPED_MAX = 1e3;

/** What wears a lens held here: the lamps on the body's skin, and their shares on the hood and the boot lid. */
export type HeldLamp = Parameters<typeof drawnLamp>[1];

/** A rigid lamp held to the skin all over its lens, each hold read from the face that was under it as built. Shared by every car of the style. */
export interface LampHold {
  tie: CoverTie;
  /** (Float32Arrays, as all three's `fromArray` is handed here: `pointAt` says why.) The holds as built, from the lamp's pivot (a body lamp's seat, a share's middle), and the way the lens faces at each (x, y, z each, in the axes of the skin's own frame). */
  rest: Float32Array;
  out: Float32Array;
  /** The way the lens faces as a whole. */
  face: THREE.Vector3;
  /** The seat's turn as built; its place and the holds' middle, from the pivot. */
  turn: THREE.Quaternion;
  seat: THREE.Vector3;
  middle: THREE.Vector3;
  /** The spot of skin a body lamp's seat was built on, where its light comes from; null for a share on a lid, which has none. */
  anchor: SkinAnchor | null;
  /** The first float of every skin vertex a fit reads, each once: the lamp's seat depends on nothing else. */
  reads: Int32Array;
}

const HELD = new WeakMap<BodyStyle, Map<string, LampHold>>();
/** Where the skin puts the holds now, and the normal equations of one step: the symmetric matrix (xx, xy, xz, yy, yz, zz), then the right side. */
const PLACES = new Float32Array(HOLDS * 3);
const EQUATIONS = new Float64Array(9);
const _fit = new THREE.Quaternion();
const _tried = new THREE.Quaternion();
const _step = new THREE.Quaternion();
/** Where the pivot stands, as fitted and as a step tries it. */
const _at = new THREE.Vector3();
const _to = new THREE.Vector3();
const _spot = new THREE.Vector3();
const _face = new THREE.Vector3();
const _rest = new THREE.Vector3();
const _now = new THREE.Vector3();
const _was = new THREE.Vector3();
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
export function facesUnder(skin: THREE.BufferGeometry, points: readonly THREE.Vector3[], out: THREE.Vector3): number[] {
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

/** Where `style`'s `kind` lamp on `side` is built in the frame of the skin it lies on. */
export function builtSeat(style: BodyStyle, kind: HeldLamp, side: number): { origin: THREE.Vector3; turn: THREE.Quaternion } {
  // A lid's share is drawn in its lid's own frame.
  if (kind === "hood" || kind === "boot") return { origin: new THREE.Vector3(), turn: new THREE.Quaternion() };
  return { origin: lampSeatAt(style, kind, side), turn: lampRest(kind, style, new THREE.Quaternion()) };
}

/** How `style`'s `kind` lamp on `side` is held to `skin` (the body's, or its lid's for a share), which stands as built. */
export function lampHoldOf(style: BodyStyle, kind: HeldLamp, side: number, skin: THREE.BufferGeometry): LampHold {
  const key = `${kind}${side}`;
  const known = HELD.get(style)?.get(key);
  if (known) return known;
  const { origin, turn } = builtSeat(style, kind, side);
  const { points, ways, out } = lensOf(drawnLamp(style, kind, side).geometry, new THREE.Matrix4().compose(origin, turn, new THREE.Vector3(1, 1, 1)));
  const holds = spreadOut(points, HOLDS);
  const faces = facesUnder(skin, points, out);
  if (faces.length === 0) throw new Error(`${style.id}: no skin under its ${key} lamp`);
  // Not three's `toArray`: grown fresh arrays at a car's build slow its every per-frame caller.
  const flat = (list: readonly THREE.Vector3[]): number[] => holds.flatMap((v) => [list[v]!.x, list[v]!.y, list[v]!.z]);
  const middle = holds.reduce((sum, v) => sum.add(points[v]!), new THREE.Vector3()).divideScalar(holds.length);
  const tie = tieToFaces(flat(points), holds.map((_, i) => i * 3), skin.getAttribute("position").array, faces);
  const anchor = kind === "head" || kind === "tail" ? anchorOnSkin(skin, origin, turn) : null;
  const pivot = anchor === null ? middle : origin;
  const hold: LampHold = {
    tie,
    rest: Float32Array.from(flat(points.map((p) => p.clone().sub(pivot)))),
    out: Float32Array.from(flat(ways)),
    face: out,
    turn,
    seat: origin.clone().sub(pivot),
    middle: middle.clone().sub(pivot),
    anchor,
    reads: Int32Array.from(new Set([...tie.corners, ...(anchor?.verts ?? []).map((v) => v * 3)])),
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

/** One damped step from `EQUATIONS`: `from` turned into `to`, and with a `face` `_at` lifted along it into `_to`; how far (rad and m) it goes. */
function stepBy(from: THREE.Quaternion, to: THREE.Quaternion, damp: number, face: THREE.Vector3 | null): number {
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
  const far = _by.length();
  if (face !== null) {
    const up = _by.dot(face);
    _to.copy(_at).addScaledVector(face, up);
    _by.addScaledVector(face, -up);
  }
  // Half the turn as its tangent: past a right angle a step falls short, and the next makes it up.
  to.copy(from).premultiply(_step.set(_by.x / 2, _by.y / 2, _by.z / 2, 1).normalize());
  return far;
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

/** Puts `_at` in the middle of the holds' places and turns `_fit` until the holds lie nearest to them: where the skin under the lens went as a whole. */
function goWithSkin({ rest, middle }: LampHold): void {
  _at.set(0, 0, 0);
  for (let i = 0; i < rest.length; i += 3) _at.add(_now.fromArray(PLACES, i));
  _at.multiplyScalar(3 / rest.length);
  _fit.identity();
  for (let step = 0; step < STEPS; step++) {
    const e = EQUATIONS.fill(0);
    for (let i = 0; i < rest.length; i += 3) {
      _rest.fromArray(rest, i).sub(middle).applyQuaternion(_fit);
      _now.fromArray(PLACES, i).sub(_at);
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
    if (stepBy(_fit, _fit, 1e-9, null) < TURN_MIN) return;
  }
}

/** How uneven (m²) the lens stands over its skin with the pivot at `at`, turned by `turned`. Fills `EQUATIONS` for a step from there, with a lift along the face if the lamp `lifts`; a spin on the face is left out, for a flat lens stands no less even spun. */
function uneven({ rest, out, face }: LampHold, lifts: boolean, at: THREE.Vector3, turned: THREE.Quaternion): number {
  EQUATIONS.fill(0);
  _face.copy(face).applyQuaternion(turned);
  let sum = 0;
  for (let i = 0; i < rest.length; i += 3) {
    _was.fromArray(out, i);
    _rest.fromArray(rest, i);
    const built = _rest.dot(_was);
    _was.applyQuaternion(turned);
    _now.fromArray(PLACES, i).sub(at).negate();
    const off = built + _now.dot(_was);
    const past = off > OUT ? off - OUT : off < -IN ? off + IN : 0;
    sum += past * past + WITHIN * off * off;
    _by.crossVectors(_was, _now);
    // Along the face, where a turn would only spin it, stands what a lift does.
    _by.addScaledVector(_face, (lifts ? _was.dot(_face) : 0) - _by.dot(_face));
    addSquare(past === 0 ? WITHIN : 1 + WITHIN, _by);
    const pull = -past - WITHIN * off;
    EQUATIONS[6] = EQUATIONS[6]! + pull * _by.x;
    EQUATIONS[7] = EQUATIONS[7]! + pull * _by.y;
    EQUATIONS[8] = EQUATIONS[8]! + pull * _by.z;
  }
  return sum;
}

/** Levenberg and Marquardt's steps from `_fit` and `_at` to where the lens stands most evenly. */
function settle(hold: LampHold, lifts: boolean): void {
  let least = uneven(hold, lifts, _at, _fit);
  _to.copy(_at);
  let damp = DAMPED;
  for (let step = 0; step < STEPS && least > EVEN && damp < DAMPED_MAX; step++) {
    const far = stepBy(_fit, _tried, damp, lifts ? _face.copy(hold.face).applyQuaternion(_fit) : null);
    const tried = uneven(hold, lifts, _to, _tried);
    const better = tried < least;
    if (better) {
      _fit.copy(_tried);
      _at.copy(_to);
      least = tried;
    }
    if (far < TURN_MIN) return;
    // A step not taken left its own equations.
    if (!better) uneven(hold, lifts, _at, _fit);
    damp = better ? Math.max(DAMPED_MIN, damp * 0.1) : damp * 10;
  }
}

/** Seats the lamp `hold` holds on its `skin` as that is now. Allocates nothing. */
export function poseLampHeld(hold: LampHold, skin: ArrayLike<number>, outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
  poseTied(hold.tie, skin, PLACES);
  goWithSkin(hold);
  if (hold.anchor === null) {
    settle(hold, true);
  } else {
    poseOnSkin(hold.anchor, skin, _spot, outQuat);
    _at.copy(_spot);
    settle(hold, true);
    _face.copy(hold.face).applyQuaternion(_fit);
    const rose = _to.copy(_at).sub(_spot).dot(_face);
    const kept = Math.max(0, Math.min(RISE, rose));
    _at.copy(_spot).addScaledVector(_face, kept);
    if (kept !== rose) settle(hold, false);
  }
  outPos.copy(hold.seat).applyQuaternion(_fit).add(_at);
  outQuat.copy(_fit).multiply(hold.turn);
}
