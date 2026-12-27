import type * as THREE from "three";
import { computeNormalsFast } from "../deform/fast-normals.ts";
import { passesFor, smoothNormals, smoothNormalsNear } from "./normal-smooth.ts";
import { writesOf, writtenVersion } from "./attribute-writes.ts";

/** Draws round a shell a tyre hold re-lifted on a frame its skin was not written, always from raw normals: rounding is not idempotent. */
export class HeldRound {
  /** The normals as last drawn here: their `writtenVersion`, the relax passes and the rest normals they were drawn with. */
  private version = -1;
  private passes = 0;
  private restNormals: Float32Array | null = null;
  /** The fewest changed vertices whose reach was too wide to draw alone since the skin was written: as many are not listed again. */
  private tooMany = Infinity;
  /** The normals the shell was last drawn round from: a lift turns a few, and only what they show in is drawn again. */
  private readonly flat: Float32Array;

  /** `numbers`: how many a shell's positions or normals have. */
  constructor(numbers: number) {
    this.flat = new Float32Array(numbers);
  }

  /** `lays`: how often the hold moved the mesh since the last draw, the last time at the `n` `changed` vertices, and `lit` how many of those times it wrote their normals too. Any other writer since (the version says so) has the whole shell drawn. */
  draw(geometry: THREE.BufferGeometry, rest: ArrayLike<number>, strength: number, restNormals: Float32Array | null, lays: number, lit: number, changed: ArrayLike<number>, n: number): void {
    const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
    const passes = passesFor(strength);
    const holdsOnly = writtenVersion(normals) === this.version + lit && passes === this.passes && restNormals === this.restNormals;
    if (holdsOnly && lays === 0) {
      writesOf(normals).keeps++;
      return;
    }
    if (!holdsOnly) this.tooMany = Infinity;
    const alone = holdsOnly && lays === 1 && n < this.tooMany;
    if (!alone || !smoothNormalsNear(geometry, rest, strength, restNormals, this.flat, changed, n)) {
      if (alone) this.tooMany = n;
      computeNormalsFast(geometry);
      smoothNormals(geometry, rest, strength, restNormals, this.flat);
    }
    this.version = writtenVersion(normals);
    this.passes = passes;
    this.restNormals = restNormals;
  }
}
