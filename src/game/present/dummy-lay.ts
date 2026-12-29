import * as THREE from "three";
import { detCos, detSin } from "../kernel/physics-core.js";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { restFits } from "./dummy-fit.ts";
import { BODY_INDEX } from "./dummy-loft.ts";
import { seamTwins, skinWeights } from "./dummy-weights.ts";
import { HEAD, LEFT_ARM, RIGHT_ARM, type Fit, type Place } from "./dummy-rig.ts";

/** Cloth laid on a fitted body's skin: each corner has its seat there and moves by that skin's own weights, so whatever lies outside it at rest lies outside it in every pose. */

/** Where a ray from inside the body leaves it: from (x, y) straight ahead, level from the neck's middle at a bearing (degrees from straight ahead toward +x) and height, or straight up at (x, z). */
export type Aim = readonly ["ahead", x: number, y: number] | readonly ["round", bearing: number, y: number] | readonly ["up", x: number, z: number];
/** A place on the skin: the point, the way out of it, the bone it shares with the torso, and where the man has the same skin at rest (x, y), as marks painted on the cloth are placed. */
export type Seat = { at: THREE.Vector3; out: THREE.Vector3; bone: number; share: number; mark: readonly [x: number, y: number] };

/** The planes the rays ahead and up start from (m): inside every build's chest and shoulders. */
const AHEAD_FROM_Z = -0.06;
const UP_FROM_Y = 1.36;
/** A triangle seen this near edge on (twice its area, m², times the cosine) is no way out. */
const LEAST_FACING = 1e-12;
/** A middle seat is looked for from this far (m) under the line between the two it lies between. */
const MIDDLE_FROM = 0.06;

/** Each vertex's own way out of `fit`'s skin, the split vertices of a baked seam taking one between them. */
function skinNormals(fit: Fit): Float32Array {
  const { rest } = fit;
  const twin = seamTwins(rest);
  const out = new Float32Array(BODY_VERTICES * 3);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < BODY_INDEX.length; t += 3) {
    a.fromArray(rest, BODY_INDEX[t]! * 3);
    b.fromArray(rest, BODY_INDEX[t + 1]! * 3).sub(a);
    c.fromArray(rest, BODY_INDEX[t + 2]! * 3).sub(a);
    b.cross(c);
    for (let k = 0; k < 3; k++) {
      const at = twin[BODY_INDEX[t + k]!]! * 3;
      a.fromArray(out, at).add(b).toArray(out, at);
    }
  }
  // A twin comes after its first, so each reads a normal already of length 1 or its own sum.
  for (let v = 0; v < BODY_VERTICES; v++) a.fromArray(out, twin[v]! * 3).normalize().toArray(out, v * 3);
  return out;
}

/** Cloth is laid between these heights (m): no ray meets skin outside them. */
const LAID = [1.03, 1.62] as const;

/** The body triangles of `fit` a ray may leave by: about a third of them. */
function laidTriangles({ rest }: Fit): number[] {
  const starts: number[] = [];
  for (let t = 0; t < BODY_INDEX.length; t += 3) {
    const ys = [0, 1, 2].map((k) => rest[BODY_INDEX[t + k]! * 3 + 1]!);
    if (Math.max(...ys) > LAID[0] && Math.min(...ys) < LAID[1]) starts.push(t);
  }
  return starts;
}

/** The skin of one fitted body, asked where rays leave it. */
export class Skin {
  private readonly fit: Fit;
  /** Every build's body is skinned by the man's weights (`paintBody`). */
  private readonly neckWeight = restFits().man.neckWeight;
  private readonly armWeight = skinWeights().arm;
  private readonly normals: Float32Array;
  private readonly triangles: readonly number[];
  /** Their corners, nine numbers each. */
  private readonly corners: Float32Array;
  private readonly neckZ: number;
  private readonly ray = new THREE.Ray();

  /** `neckZ`: how far ahead (m) the middle of the build's neck is. */
  constructor(fit: Fit, neckZ: number) {
    this.fit = fit;
    this.normals = skinNormals(fit);
    this.triangles = laidTriangles(fit);
    this.corners = Float32Array.from({ length: this.triangles.length * 9 }, (_, i) => fit.rest[BODY_INDEX[this.triangles[Math.floor(i / 9)]! + Math.floor((i % 9) / 3)]! * 3 + (i % 3)]!);
    this.neckZ = neckZ;
  }

  seat(aim: Aim): Seat {
    const { origin, direction } = this.ray;
    if (aim[0] === "ahead") {
      origin.set(aim[1], aim[2], AHEAD_FROM_Z);
      direction.set(0, 0, 1);
    } else if (aim[0] === "up") {
      origin.set(aim[1], UP_FROM_Y, aim[2]);
      direction.set(0, 1, 0);
    } else {
      const bearing = (aim[1] * Math.PI) / 180;
      origin.set(0, aim[2], this.neckZ);
      direction.set(detSin(bearing), 0, detCos(bearing));
    }
    return this.leaving();
  }

  /** The seat halfway between two others, on the skin between them. */
  between(a: Seat, b: Seat): Seat {
    const { origin, direction } = this.ray;
    direction.addVectors(a.out, b.out).normalize();
    origin.addVectors(a.at, b.at).multiplyScalar(0.5).addScaledVector(direction, -MIDDLE_FROM);
    return this.leaving();
  }

  /** Where the ray first leaves the skin. */
  private leaving(): Seat {
    const { corners } = this;
    const { origin, direction } = this.ray;
    const { x: dx, y: dy, z: dz } = direction;
    let nearest = Infinity;
    let triangle = -1;
    for (let at = 0; at < corners.length; at += 9) {
      const [ex, ey, ez] = [corners[at + 3]! - corners[at]!, corners[at + 4]! - corners[at + 1]!, corners[at + 5]! - corners[at + 2]!];
      const [fx, fy, fz] = [corners[at + 6]! - corners[at]!, corners[at + 7]! - corners[at + 1]!, corners[at + 8]! - corners[at + 2]!];
      const [px, py, pz] = [dy * fz - dz * fy, dz * fx - dx * fz, dx * fy - dy * fx];
      const facing = ex * px + ey * py + ez * pz;
      // Over 0 the ray goes in by it, not out.
      if (facing > -LEAST_FACING) continue;
      const [sx, sy, sz] = [origin.x - corners[at]!, origin.y - corners[at + 1]!, origin.z - corners[at + 2]!];
      const u = (sx * px + sy * py + sz * pz) / facing;
      if (u < 0 || u > 1) continue;
      const [qx, qy, qz] = [sy * ez - sz * ey, sz * ex - sx * ez, sx * ey - sy * ex];
      const v = (dx * qx + dy * qy + dz * qz) / facing;
      const along = (fx * qx + fy * qy + fz * qz) / facing;
      if (v < 0 || u + v > 1 || along < 0 || along >= nearest) continue;
      nearest = along;
      triangle = this.triangles[at / 9]!;
    }
    if (triangle < 0) throw new RangeError(`no skin ahead of (${origin.x}, ${origin.y}, ${origin.z}) toward (${direction.x}, ${direction.y}, ${direction.z})`);
    return this.seatIn(triangle, direction.clone().multiplyScalar(nearest).add(origin));
  }

  /** The seat at `at` in the body triangle whose corners start at `t` in the index. */
  private seatIn(t: number, at: THREE.Vector3): Seat {
    const corners = [BODY_INDEX[t]!, BODY_INDEX[t + 1]!, BODY_INDEX[t + 2]!];
    const [a, b, c] = corners.map((v) => new THREE.Vector3().fromArray(this.fit.rest, v * 3));
    const shares = new THREE.Triangle(a, b, c).getBarycoord(at, new THREE.Vector3())!.toArray();
    const out = new THREE.Vector3();
    const his = restFits().man.rest;
    let [head, arm, markX, markY] = [0, 0, 0, 0];
    for (const [k, v] of corners.entries()) {
      out.addScaledVector(new THREE.Vector3().fromArray(this.normals, v * 3), shares[k]!);
      head += shares[k]! * this.neckWeight[v]!;
      arm += shares[k]! * this.armWeight[v]!;
      markX += shares[k]! * his[v * 3]!;
      markY += shares[k]! * his[v * 3 + 1]!;
    }
    const isNeck = head >= arm;
    return { at, out: out.normalize(), bone: isNeck ? HEAD : at.x < 0 ? LEFT_ARM : RIGHT_ARM, share: isNeck ? head : arm, mark: [markX, markY] };
  }
}

/** The corner `off` m out from `seat`. */
export function placeOver({ at, out, bone, share }: Seat, off: number): Place {
  return [at.x + off * out.x, at.y + off * out.y, at.z + off * out.z, bone, share];
}
