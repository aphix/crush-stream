import type * as THREE from "three";
import { computeNormalsFast } from "../deform/fast-normals.ts";
import { passesFor, smoothNormals, smoothNormalsNear } from "./normal-smooth.ts";

/** Draws round a shell a tyre hold re-lifted on a frame its skin was not written, always from raw normals: rounding is not idempotent. */
export class HeldRound {
  /** The normals as last drawn here: their attribute's version, the relax passes and the rest normals they were drawn with. */
  private version = -1;
  private passes = 0;
  private restNormals: Float32Array | null = null;

  /** `lays`: how often the hold rewrote the normals since the last draw, the last time near the `n` `changed` vertices. Any other writer since (the version says so) has the whole shell drawn. */
  draw(geometry: THREE.BufferGeometry, rest: ArrayLike<number>, strength: number, restNormals: Float32Array | null, lays: number, changed: ArrayLike<number>, n: number): void {
    const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
    const passes = passesFor(strength);
    const holdsOnly = normals.version === this.version + lays && passes === this.passes && restNormals === this.restNormals;
    if (holdsOnly && lays === 0) return;
    if (!holdsOnly || lays > 1 || !smoothNormalsNear(geometry, rest, strength, restNormals, changed, n)) {
      computeNormalsFast(geometry);
      smoothNormals(geometry, rest, strength, restNormals);
    }
    this.version = normals.version;
    this.passes = passes;
    this.restNormals = restNormals;
  }
}
