import * as THREE from "three";

/** A hub further than this (m) from where the last drawn frame had it was put there (a guest's car as its host respawns it, a clip skipped ahead), not driven. */
const PUT_METRES = 6;
const ROW_FLOATS = 4;

/**
 * One wheel's hub over the drawn frames, for the velocity pass. Its spin is no part of it: at 26 m/s a wheel turns 78 degrees a frame, and the straight line between two places of a rim point smears the
 * rim into two. A wheel starts where it stands after a frame it was not drawn in and when its car was put on a spot (`placements`).
 */
export class HubTrail {
  private readonly at = new THREE.Vector3();
  private readonly before = new THREE.Vector3();
  private readonly gone = new THREE.Vector3();
  private frame = NaN;
  private placements = 0;

  /** How far (m, world axes) the hub at `world` went in drawn frame `frame`; the same vector each call. */
  follow(world: THREE.Matrix4, frame: number, placements: number): THREE.Vector3 {
    const { at, before, gone } = this;
    if (frame !== this.frame) {
      const drove = frame === this.frame + 1 && placements === this.placements;
      before.copy(drove ? at : at.setFromMatrixPosition(world));
      this.frame = frame;
      this.placements = placements;
    }
    gone.subVectors(at.setFromMatrixPosition(world), before);
    return gone.lengthSq() > PUT_METRES * PUT_METRES ? gone.set(0, 0, 0) : gone;
  }
}

/** How far each row of an instanced draw went since the last drawn frame, a texel a row. */
export class TravelRows {
  readonly texture: THREE.DataTexture;
  private readonly rows: Float32Array;

  constructor(count: number) {
    this.rows = new Float32Array(count * ROW_FLOATS);
    this.texture = new THREE.DataTexture(this.rows, count, 1, THREE.RGBAFormat, THREE.FloatType);
    this.texture.needsUpdate = true;
  }

  set(row: number, gone: THREE.Vector3): void {
    const { rows } = this;
    const at = row * ROW_FLOATS;
    const x = Math.fround(gone.x);
    const y = Math.fround(gone.y);
    const z = Math.fround(gone.z);
    if (rows[at] === x && rows[at + 1] === y && rows[at + 2] === z) return;
    rows[at] = x;
    rows[at + 1] = y;
    rows[at + 2] = z;
    this.texture.needsUpdate = true;
  }
}

const keepers = new WeakMap<THREE.Object3D, () => THREE.DataTexture>();

/** `mesh` tells the velocity pass how far its rows went by `rows` (asked for when a shader first reads them), in place of last frame's matrices. */
export function keepTravel(mesh: THREE.InstancedMesh, rows: () => THREE.DataTexture): void {
  keepers.set(mesh, rows);
}

export function keepsTravel(object: THREE.Object3D): boolean {
  return keepers.has(object);
}

export function travelTexture(object: THREE.Object3D): THREE.DataTexture | undefined {
  return keepers.get(object)?.();
}
