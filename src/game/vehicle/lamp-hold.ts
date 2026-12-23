import * as THREE from "three";
import type { LampKind } from "./car-materials.ts";
import type { BodyStyle } from "./car-variants.ts";
import { type CoverTie, poseTied, tieToFaces } from "./cover-tie.ts";
import { drawnLamp, LAMP_LAYER, lampRest, lampSeatAt } from "./part-variants.ts";

/** A lamp is held at this many of its lens's points, spread as far apart as they go. */
const HOLDS = 12;
/** Skin further (m) than this from the lens at rest holds none of it. */
const REACH = 0.05;
/** Turns the fit takes at most, and the turn (rad) it stops under. */
const TURNS = 40;
const TURN_MIN = 1e-7;

/** A body lamp held to the skin all over its lens: each hold by the face under it, the rigid lamp where it stands nearest to all of them. Shared by every car of the style. */
export interface LampHold {
  tie: CoverTie;
  /** The holds as built, from their middle (x, y, z each). */
  rest: Float64Array;
  /** The seat's origin as built, from that middle, and its turn. */
  origin: THREE.Vector3;
  turn: THREE.Quaternion;
}

const HELD = new WeakMap<BodyStyle, Map<string, LampHold>>();
/** Where the skin puts the holds now; what the fit turns them by, a column a rest axis. */
const PLACES = new Float32Array(HOLDS * 3);
const SPREAD = new Float64Array(9);
const _fit = new THREE.Quaternion();
const _step = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _to = new THREE.Vector3();
const _by = new THREE.Vector3();

/** The lens's vertices of the drawn lamp `geometry` (all of one with no lens of its own) at `seat`, and the way they face together. */
function lensOf(geometry: THREE.BufferGeometry, seat: THREE.Matrix4): { points: THREE.Vector3[]; out: THREE.Vector3 } {
  const layers = geometry.userData.lampLayers as readonly number[] | undefined;
  const [position, normal] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
  const all = Array.from({ length: position.count }, (_, v) => v);
  const lens = all.filter((v) => layers?.[v] === LAMP_LAYER.lens);
  const out = new THREE.Vector3();
  const points = (lens.length > 0 ? lens : all).map((v) => {
    out.add(_to.fromBufferAttribute(normal, v));
    return new THREE.Vector3().fromBufferAttribute(position, v).applyMatrix4(seat);
  });
  return { points, out: out.transformDirection(seat) };
}

/** `count` of `points` at most, each the furthest from those before it, the first the furthest from their middle. */
function spreadOut(points: readonly THREE.Vector3[], count: number): THREE.Vector3[] {
  const middle = new THREE.Box3().setFromPoints([...points]).getCenter(new THREE.Vector3());
  const gaps = points.map((p) => p.distanceTo(middle));
  const chosen: THREE.Vector3[] = [];
  while (chosen.length < count) {
    const at = gaps.indexOf(Math.max(...gaps));
    if (chosen.length > 0 && gaps[at]! < 1e-4) break;
    const next = points[at]!;
    for (const [i, p] of points.entries()) gaps[i] = chosen.length === 0 ? p.distanceTo(next) : Math.min(gaps[i]!, p.distanceTo(next));
    chosen.push(next);
  }
  return chosen;
}

/** The faces of `skin` near the lens that look its way, three vertices each. */
function facesUnder(skin: THREE.BufferGeometry, points: readonly THREE.Vector3[], out: THREE.Vector3): number[] {
  const [positions, index] = [skin.getAttribute("position").array, skin.getIndex()!.array];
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
  const { points, out } = lensOf(drawnLamp(style, kind, side).geometry, new THREE.Matrix4().compose(origin, turn, new THREE.Vector3(1, 1, 1)));
  const holds = spreadOut(points, HOLDS);
  const faces = facesUnder(skin, points, out);
  if (faces.length === 0) throw new Error(`${style.id}: no skin under its ${key} lamp`);
  const middle = holds.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(holds.length);
  const hold: LampHold = {
    tie: tieToFaces(holds.flatMap((p) => p.toArray()), holds.map((_, i) => i * 3), skin.getAttribute("position").array, faces),
    rest: Float64Array.from(holds.flatMap((p) => p.clone().sub(middle).toArray())),
    origin: origin.sub(middle),
    turn,
  };
  if (!HELD.has(style)) HELD.set(style, new Map());
  HELD.get(style)!.set(key, hold);
  return hold;
}

/** Turns `_fit`, from no turn, until the holds at rest lie nearest to where `SPREAD` says they went (Müller and others 2016, "A Robust Method to Extract the Rotational Part of Deformations"). */
function fitTurn(): void {
  _fit.identity();
  for (let turn = 0; turn < TURNS; turn++) {
    _by.set(0, 0, 0);
    let along = 0;
    for (let k = 0; k < 3; k++) {
      _axis.set(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0).applyQuaternion(_fit);
      _to.set(SPREAD[k * 3]!, SPREAD[k * 3 + 1]!, SPREAD[k * 3 + 2]!);
      along += _axis.dot(_to);
      _by.add(_axis.cross(_to));
    }
    _by.divideScalar(Math.abs(along) + 1e-12);
    if (_by.lengthSq() < TURN_MIN * TURN_MIN) return;
    _step.set(_by.x / 2, _by.y / 2, _by.z / 2, 1).normalize();
    _fit.premultiply(_step);
  }
}

/** Seats the lamp `hold` holds where it stands nearest to its places on the body's skin `skin` as that is now. Allocates nothing. */
export function poseLampHeld({ tie, rest, origin, turn }: LampHold, skin: ArrayLike<number>, outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
  poseTied(tie, skin, PLACES);
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < rest.length; i += 3) {
    x += PLACES[i]!;
    y += PLACES[i + 1]!;
    z += PLACES[i + 2]!;
  }
  const share = 3 / rest.length;
  x *= share;
  y *= share;
  z *= share;
  SPREAD.fill(0);
  for (let i = 0; i < rest.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const r = rest[i + k]!;
      SPREAD[k * 3] = SPREAD[k * 3]! + (PLACES[i]! - x) * r;
      SPREAD[k * 3 + 1] = SPREAD[k * 3 + 1]! + (PLACES[i + 1]! - y) * r;
      SPREAD[k * 3 + 2] = SPREAD[k * 3 + 2]! + (PLACES[i + 2]! - z) * r;
    }
  }
  fitTurn();
  outPos.copy(origin).applyQuaternion(_fit);
  outPos.set(outPos.x + x, outPos.y + y, outPos.z + z);
  outQuat.copy(_fit).multiply(turn);
}
