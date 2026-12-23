import * as THREE from "three";

/**
 * Parts that sit on a panel a dent bends and are not bent with it: the door cards and the wipers (one rigid shape each to the batch) lean with it through their seats' matrices, the light bar goes where its roof does. Found when the panel's skin is written.
 */

/** Where a door card stands for its door's dent: moved across the car by `RIDE[0]` + `RIDE[1]` · y + `RIDE[2]` · z (m, the door's frame). */
const RIDE = new Float64Array(3);

/** The offset of the vertex of `rest` nearest (x, y, z). */
export function nearestVertex(rest: ArrayLike<number>, x: number, y: number, z: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let v = 0; v < rest.length; v += 3) {
    const d = (rest[v]! - x) ** 2 + (rest[v + 1]! - y) ** 2 + (rest[v + 2]! - z) ** 2;
    if (d >= bestD) continue;
    bestD = d;
    best = v;
  }
  return best;
}

/** Into `RIDE` the plane y, z → across nearest (least squares) the dent at the skin's `face`: how far each vertex stands off its rest across the car. */
function leanOf(face: Int32Array, rest: ArrayLike<number>, now: ArrayLike<number>, dz: number): void {
  const n = face.length;
  let my = 0;
  let mz = 0;
  let md = 0;
  for (let k = 0; k < n; k++) {
    const i = face[k]! * 3;
    my += now[i + 1]! / n;
    mz += (now[i + 2]! + dz) / n;
    md += (now[i]! - rest[i]!) / n;
  }
  let yy = 0;
  let yz = 0;
  let zz = 0;
  let yd = 0;
  let zd = 0;
  for (let k = 0; k < n; k++) {
    const i = face[k]! * 3;
    const y = now[i + 1]! - my;
    const z = now[i + 2]! + dz - mz;
    const d = now[i]! - rest[i]! - md;
    yy += y * y;
    yz += y * z;
    zz += z * z;
    yd += y * d;
    zd += z * d;
  }
  const over = yy * zz - yz * yz;
  RIDE[1] = over > 1e-9 ? (yd * zz - zd * yz) / over : 0;
  RIDE[2] = over > 1e-9 ? (zd * yy - yd * yz) / over : 0;
}

/** Sets `RIDE[0]` so that a side `sign` card at the lean in `RIDE` stands no further out than the skin's `face` anywhere, and touches it at one place; how far (m) it then stands in from it at most. */
function standUnder(face: Int32Array, sign: number, rest: ArrayLike<number>, now: ArrayLike<number>, dz: number): number {
  let least = Infinity;
  let most = -Infinity;
  for (let k = 0; k < face.length; k++) {
    const i = face[k]! * 3;
    const past = sign * (now[i]! - rest[i]! - RIDE[1]! * now[i + 1]! - RIDE[2]! * (now[i + 2]! + dz));
    least = Math.min(least, past);
    most = Math.max(most, past);
  }
  RIDE[0] = sign * least;
  return most - least;
}

/**
 * Into `out` how a side `sign` door card rides in with its door's dent, read at the skin's `face` vertices the card stands behind (`doorCardFace`; the skin stands `dz` along the door from the card's frame):
 * leaning as the dent does and pushed in until it is under the skin everywhere, or not leaning where that leaves it nearer the skin. How far (m) it stands in from the skin at most, more than as built.
 */
export function rideDoorCard(face: Int32Array, sign: number, rest: ArrayLike<number>, now: ArrayLike<number>, dz: number, out: THREE.Matrix4): number {
  RIDE.fill(0);
  let gap = standUnder(face, sign, rest, now, dz);
  if (gap > 0) {
    leanOf(face, rest, now, dz);
    const leaning = standUnder(face, sign, rest, now, dz);
    if (leaning < gap) gap = leaning;
    else {
      RIDE.fill(0);
      standUnder(face, sign, rest, now, dz);
    }
  }
  out.identity();
  out.elements[4] = RIDE[1]!;
  out.elements[8] = RIDE[2]!;
  out.elements[12] = RIDE[0]!;
  return gap;
}

/** A part lying on a pane, by the three of its vertices (offsets) the part goes with: the nearest to its left end, to its right end and to a place up the pane from its middle; and their frame at rest, inverted. */
export interface PaneRide {
  readonly verts: readonly [number, number, number];
  readonly rest: Float32Array;
  readonly fromRest: THREE.Matrix4;
}

const _left = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _normal = new THREE.Vector3();

/** Into `out` the frame of the three places at the offsets `a`, `b`, `c` of `at`: from the first to the second, from midway to the third, and the unit normal, seated midway. */
function frameOf(at: ArrayLike<number>, a: number, b: number, c: number, out: THREE.Matrix4): void {
  _left.set(at[a]!, at[a + 1]!, at[a + 2]!);
  _right.set(at[b]!, at[b + 1]!, at[b + 2]!);
  _up.set(at[c]!, at[c + 1]!, at[c + 2]!);
  const x = (_left.x + _right.x) / 2;
  const y = (_left.y + _right.y) / 2;
  const z = (_left.z + _right.z) / 2;
  _up.x -= x;
  _up.y -= y;
  _up.z -= z;
  _right.sub(_left);
  out.makeBasis(_right, _up, _normal.crossVectors(_right, _up).normalize());
  out.setPosition(x, y, z);
}

/** The part `drawn` on the pane whose built vertices are `pane`, both in one frame. */
export function rideOfPane(drawn: THREE.BufferGeometry, pane: Float32Array): PaneRide {
  const { min, max } = new THREE.Box3().setFromBufferAttribute(drawn.getAttribute("position") as THREE.BufferAttribute);
  const middle = min.clone().add(max).multiplyScalar(0.5);
  const verts = [
    nearestVertex(pane, min.x, middle.y, middle.z),
    nearestVertex(pane, max.x, middle.y, middle.z),
    nearestVertex(pane, middle.x, middle.y + (max.x - min.x) / 4, middle.z),
  ] as const;
  const rest = Float32Array.from(verts.flatMap((v) => [pane[v]!, pane[v + 1]!, pane[v + 2]!]));
  const fromRest = new THREE.Matrix4();
  frameOf(rest, 0, 3, 6, fromRest);
  return { verts, rest, fromRest: fromRest.invert() };
}

/** Into `out` how the part goes with its pane, whose vertices stand at `pane`: its three places carried exactly, the rest of it with them. On a pane as built, not at all. */
export function poseOnPane({ verts, rest, fromRest }: PaneRide, pane: ArrayLike<number>, out: THREE.Matrix4): void {
  let moved = false;
  for (let k = 0; k < 9; k++) if (pane[verts[Math.floor(k / 3)]! + (k % 3)] !== rest[k]) moved = true;
  if (!moved) {
    out.identity();
    return;
  }
  frameOf(pane, verts[0], verts[1], verts[2], out);
  out.multiply(fromRest);
}

/** The roof under a light bar: its vertices (offsets) nearest the bar's left foot, middle and right foot, where they stand as built, and how far (m) either foot is from the middle. */
export interface RoofRide {
  readonly verts: readonly [number, number, number];
  readonly rest: Float32Array;
  readonly reach: number;
}

/** The roof of `skin` (as built) under a bar standing at `y`, `z` whose feet are `reach` either side of the middle. */
export function rideOfRoof(skin: Float32Array, reach: number, y: number, z: number): RoofRide {
  const verts = [nearestVertex(skin, -reach, y, z), nearestVertex(skin, 0, y, z), nearestVertex(skin, reach, y, z)] as const;
  return { verts, rest: Float32Array.from(verts.flatMap((v) => [skin[v]!, skin[v + 1]!, skin[v + 2]!])), reach };
}

/** Moves a bar's points `at` (as built: `rest`), written by its cage, by `off`: how far (m) the roof stands from where that cage has it at the three places of `reach`, and between them in proportion. */
export function followRoof(at: Float32Array, rest: Float32Array, reach: number, off: Float64Array): void {
  for (let i = 0; i < at.length; i += 3) {
    const t = Math.max(-1, Math.min(1, rest[i]! / reach));
    const side = t < 0 ? 0 : 6;
    const share = Math.abs(t);
    for (let k = 0; k < 3; k++) at[i + k] = at[i + k]! + off[3 + k]! * (1 - share) + off[side + k]! * share;
  }
}
