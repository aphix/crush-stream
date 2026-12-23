import * as THREE from "three";
import { type CoverTie, moveBy, poseTied, tieToFaces } from "./cover-tie.ts";
import { anchorTo, poseOnSkin, type SkinAnchor } from "./lamp-lights.ts";

/** A face smaller than this (m²) holds nothing: a sliver's normal swings with every dent. */
const SMALL = 1e-5;
/** Only faces that look out of the car's end by at least this (cosine) hold a corner; an inner panel's do not. */
const LOOKS_OUT = 0.3;

/** A bumper's rigid fitting (a grille, a number plate): its drawn shape at its seat, in the bumper's frame. */
export interface FittingSeat {
  drawn: THREE.BufferGeometry;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

/**
 * A fitting held at its four corners, each by the face it stands over: the bumper's cover's or, for a grille on the nose or a plate on the tail, the body's. The part is rigid, so it takes the one place that shares a dent's twist
 * equally between the four. A plate whose four corners all stand nearest the boot lid belongs to the lid: it opens and tears off with it. Shared by every car of the style.
 */
export interface FittingHold {
  /** Whether it hangs on the boot lid, not on its bumper. */
  onLid: boolean;
  /** The corners over the panel it hangs on (that panel's frame: the lid's, or the cover's in the bumper's), and those over the body's skin (the car's; none of a lid's). */
  panel: CoverTie;
  body: CoverTie;
  anchor: SkinAnchor;
}

/** What may hold a corner: an indexed surface's positions, and which of its vertices count. */
interface Holding {
  index: ArrayLike<number>;
  positions: ArrayLike<number>;
  counts: (vertex: number) => boolean;
}

/** The boot lid at rest, in its own frame, which stands at `origin` in the car's. */
export interface Lid extends Holding {
  origin: THREE.Vector3;
}

/** The four corners (left, right, then those above them) and the three points `anchorTo` reads of them, as one pose finds them. */
const CORNERS = new Float32Array(12);
const FRAME = new Float32Array(9);
const _inverse = new THREE.Matrix4();

/** `surface`'s faces that look out of the car's `front` or rear, three vertices each. */
function facesOut({ index, positions, counts }: Holding, front: boolean): { faces: number[]; tris: THREE.Triangle[] } {
  const [faces, tris]: [number[], THREE.Triangle[]] = [[], []];
  const normal = new THREE.Vector3();
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!];
    if (!counts(a) || !counts(b) || !counts(c)) continue;
    const tri = new THREE.Triangle(new THREE.Vector3().fromArray(positions, a * 3), new THREE.Vector3().fromArray(positions, b * 3), new THREE.Vector3().fromArray(positions, c * 3));
    if (tri.getArea() < SMALL || tri.getNormal(normal).z * (front ? 1 : -1) < LOOKS_OUT) continue;
    faces.push(a, b, c);
    tris.push(tri);
  }
  return { faces, tris };
}

/** Writes `FRAME` from `CORNERS`: the middle of the left pair, the middle of the right pair, and a metre up from the first toward the upper pair. */
function frameCorners(): void {
  let up = 0;
  for (let k = 0; k < 3; k++) {
    FRAME[k] = (CORNERS[k]! + CORNERS[6 + k]!) / 2;
    FRAME[3 + k] = (CORNERS[3 + k]! + CORNERS[9 + k]!) / 2;
    FRAME[6 + k] = CORNERS[6 + k]! + CORNERS[9 + k]! - CORNERS[k]! - CORNERS[3 + k]!;
    up += FRAME[6 + k]! * FRAME[6 + k]!;
  }
  const per = 1 / Math.max(1e-9, Math.sqrt(up));
  for (let k = 0; k < 3; k++) FRAME[6 + k] = FRAME[k]! + FRAME[6 + k]! * per;
}

/** `fitting` held to what its corners stand over at rest: all four to `lid` where that is nearest to each, else each to `cover` (the bumper's frame, `seated` in the car's) or `body`. Null for one that draws nothing. */
export function holdFitting({ drawn, position, quaternion }: FittingSeat, front: boolean, cover: Holding, body: Holding, lid: Lid | null, seated: THREE.Vector3): FittingHold | null {
  const shape = drawn.getAttribute("position") as THREE.BufferAttribute;
  if (shape.count === 0) return null;
  const { min, max } = new THREE.Box3().setFromBufferAttribute(shape).translate(position);
  const corners = [0, 1, 2, 3].map((k) => new THREE.Vector3(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, (min.z + max.z) / 2));
  const inCar = corners.map((c) => c.clone().add(seated));
  const [onCover, onBody] = [facesOut(cover, front), facesOut(body, front)];
  const near = new THREE.Vector3();
  const gap = (tris: readonly THREE.Triangle[], p: THREE.Vector3): number => tris.reduce((least, tri) => Math.min(least, tri.closestPointToPoint(p, near).distanceTo(p)), Infinity);
  const covered = corners.map((c, k) => gap(onCover.tris, c) <= gap(onBody.tris, inCar[k]!));
  const floats = (keep: boolean): number[] => [0, 1, 2, 3].filter((k) => covered[k] === keep).map((k) => k * 3);
  const flat = (list: readonly THREE.Vector3[]): number[] => list.flatMap((c) => c.toArray());
  if (lid !== null) {
    const onLid = facesOut(lid, front);
    const inLid = inCar.map((c) => c.clone().sub(lid.origin));
    if (inLid.every((c, k) => gap(onLid.tris, c) < Math.min(gap(onCover.tris, corners[k]!), gap(onBody.tris, inCar[k]!)))) {
      CORNERS.set(flat(inLid));
      frameCorners();
      const panel = tieToFaces(flat(inLid), [0, 3, 6, 9], lid.positions, onLid.faces);
      return { onLid: true, panel, body: tieToFaces([], [], body.positions, onBody.faces), anchor: anchorTo(FRAME, [0, 1, 2], position.clone().add(seated).sub(lid.origin), quaternion) };
    }
  }
  CORNERS.set(flat(corners));
  frameCorners();
  return {
    onLid: false,
    panel: tieToFaces(flat(corners), floats(true), cover.positions, onCover.faces),
    body: tieToFaces(flat(inCar), floats(false), body.positions, onBody.faces),
    anchor: anchorTo(FRAME, [0, 1, 2], position, quaternion),
  };
}

/** Where `hold` puts its fitting (its panel's frame) with that panel's mesh at `panel`, which stands at `pose` in the car's frame, and the body's skin at `skin`. Allocates nothing. */
export function poseHeld(hold: FittingHold, panel: Float32Array, skin: Float32Array, pose: THREE.Matrix4, outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
  poseTied(hold.body, skin, CORNERS);
  moveBy(CORNERS, hold.body.points, _inverse.copy(pose).invert().elements);
  poseTied(hold.panel, panel, CORNERS);
  frameCorners();
  poseOnSkin(hold.anchor, FRAME, outPos, outQuat);
}
