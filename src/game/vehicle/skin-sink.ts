import * as THREE from "three";
import type { PanelTies, RimRide, SinkRows } from "./panel-ties.ts";

/** A lid or door swung further than this (rad) stands open: the skin under it is seen. */
const STANDS_OPEN = 0.05;
/** The furthest (m) a vertex is sunk. What would have to go further is not under its panel any more: it stays where it is. */
const DEEPEST_M = 0.04;
/** A panel's face turned from a vertex's way in past this (cosine) has folded over and says nothing of what is under it. */
const FOLDED_COS = 0.5;
/** Numbers a panel's pose is told by: whether it covers its skin, then its matrix's three rows. */
const POSE_NUMBERS = 1 + 12;

/** A panel on the car: its part (what swings it, and whether it is off), the object that part poses and its mesh there. */
interface SunkPanel {
  part: { detached: boolean; swing: { theta: number } | null; object: THREE.Object3D };
  mesh: THREE.Mesh;
}

const _pose = new THREE.Matrix4();
const _inverse = new THREE.Matrix4();
/** How far (m) the panel being read sinks each place it hides. Grown to the most any panel hides. */
const WORK = { deep: new Float64Array(0) };

/** Writes `position`, a lid's vertices as its cage has them, where the skin `skin` carries its rim. Allocates nothing. */
export function rideRim(position: Float32Array, rim: RimRide, skin: Float32Array): void {
  const { verts, keep, skin: on, weights, add } = rim;
  for (let i = 0, r = 0; i < verts.length; i++, r += 3) {
    const o = verts[i]!;
    const a = on[r]!;
    const b = on[r + 1]!;
    const c = on[r + 2]!;
    const wa = weights[r]!;
    const wb = weights[r + 1]!;
    const wc = weights[r + 2]!;
    const k = keep[i]!;
    position[o] = position[o]! * k + skin[a]! * wa + skin[b]! * wb + skin[c]! * wc + add[r]!;
    position[o + 1] = position[o + 1]! * k + skin[a + 1]! * wa + skin[b + 1]! * wb + skin[c + 1]! * wc + add[r + 1]!;
    position[o + 2] = position[o + 2]! * k + skin[a + 2]! * wa + skin[b + 2]! * wb + skin[c + 2]! * wc + add[r + 2]!;
  }
}

/**
 * A dented car's body skin as drawn under its shut panels: what a panel hides is pushed in under it, so the skin of a dent never stands out through a hood, a lid, a door or a bumper.
 * It is laid last, over the finished skin, and taken back (`raise`) before anything reads that skin or writes it again: a lamp, a cover, a tyre hold and the sim see the skin itself.
 */
export class SkinSink {
  private readonly ties: PanelTies;
  private readonly skin: THREE.BufferAttribute;
  private readonly panels: readonly SunkPanel[];
  /** The vertices sunk (offsets) in the order they were, each where it stood before and where it was put; made at the car's first dent. */
  private at = new Int32Array(0);
  private own = new Float32Array(0);
  private sunk = new Float32Array(0);
  private count = 0;
  private laid = false;
  /** The skin's version and the panels' poses `sunk` was found for. */
  private version = -1;
  private readonly poses: Float64Array;

  constructor(ties: PanelTies, skin: THREE.BufferAttribute, panels: readonly SunkPanel[]) {
    this.ties = ties;
    this.skin = skin;
    this.panels = panels;
    this.poses = new Float64Array(panels.length * POSE_NUMBERS).fill(NaN);
    for (const { hidden } of ties.rows) if (WORK.deep.length < hidden.length) WORK.deep = new Float64Array(hidden.length);
  }

  /** The skin itself back where it was sunk; a vertex written since stands as written. */
  raise(): void {
    if (!this.laid) return;
    this.laid = false;
    const skin = this.skin.array as Float32Array;
    const { at, own, sunk } = this;
    // Last sunk first: a place under two panels was sunk twice.
    for (let i = this.count - 1; i >= 0; i--) {
      const o = at[i]!;
      const r = i * 3;
      if (skin[o] !== sunk[r] || skin[o + 1] !== sunk[r + 1] || skin[o + 2] !== sunk[r + 2]) continue;
      skin[o] = own[r]!;
      skin[o + 1] = own[r + 1]!;
      skin[o + 2] = own[r + 2]!;
    }
  }

  /** The finished skin sunk under the panels as they stand now: found again only when the skin or a panel moved. */
  lay(): void {
    this.raise();
    const moved = this.readPoses();
    const skin = this.skin.array as Float32Array;
    this.laid = true;
    if (!moved && this.version === this.skin.version) {
      const { at, sunk } = this;
      for (let i = 0, r = 0; i < this.count; i++, r += 3) {
        const o = at[i]!;
        skin[o] = sunk[r]!;
        skin[o + 1] = sunk[r + 1]!;
        skin[o + 2] = sunk[r + 2]!;
      }
      return;
    }
    const before = this.count;
    this.count = 0;
    if (this.at.length === 0) this.makeRoom();
    for (let k = 0; k < this.panels.length; k++) {
      if (this.poses[k * POSE_NUMBERS] === 0) continue;
      this.readDepths(k, skin);
      this.sinkPlaces(this.ties.rows[k]!, skin);
    }
    if (before > 0 || this.count > 0) this.skin.needsUpdate = true;
    this.version = this.skin.version;
  }

  private makeRoom(): void {
    const { most } = this.ties;
    this.at = new Int32Array(most);
    this.own = new Float32Array(most * 3);
    this.sunk = new Float32Array(most * 3);
  }

  /** Reads which panels cover their skin and where each stands in the car's frame; whether any changed. */
  private readPoses(): boolean {
    let moved = false;
    for (let k = 0; k < this.panels.length; k++) {
      const { part, mesh } = this.panels[k]!;
      const p = k * POSE_NUMBERS;
      const covers = part.detached || (part.swing !== null && part.swing.theta > STANDS_OPEN) ? 0 : 1;
      if (this.poses[p] !== covers) moved = true;
      this.poses[p] = covers;
      if (covers === 0) continue;
      poseOf(part.object, mesh);
      const e = _pose.elements;
      for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 3; r++) {
          const at = p + 1 + c * 3 + r;
          if (this.poses[at] !== e[c * 4 + r]!) moved = true;
          this.poses[at] = e[c * 4 + r]!;
        }
      }
    }
    return moved;
  }

  /** Into `WORK.deep`: how far panel `k` sinks each place it hides, the most any point held there is short of its gap along that place's way in; leaves the panel's pose in `_pose`. */
  private readDepths(k: number, skin: Float32Array): void {
    const { part, mesh } = this.panels[k]!;
    const { hidden, ways, verts, weights, corners, share, face, gap }: SinkRows = this.ties.rows[k]!;
    const { deep } = WORK;
    deep.fill(0, 0, hidden.length);
    const at = mesh.geometry.getAttribute("position").array as Float32Array;
    poseOf(part.object, mesh);
    const e = _inverse.copy(_pose).invert().elements;
    for (let h = 0, r = 0; h < gap.length; h++, r += 3) {
      const i = verts[r]!;
      const j = verts[r + 1]!;
      const l = verts[r + 2]!;
      const wi = weights[r]!;
      const wj = weights[r + 1]!;
      const wl = weights[r + 2]!;
      const x = skin[i]! * wi + skin[j]! * wj + skin[l]! * wl;
      const y = skin[i + 1]! * wi + skin[j + 1]! * wj + skin[l + 1]! * wl;
      const z = skin[i + 2]! * wi + skin[j + 2]! * wj + skin[l + 2]! * wl;
      const a = face[r]!;
      const b = face[r + 1]!;
      const c = face[r + 2]!;
      const ax = at[a]!;
      const ay = at[a + 1]!;
      const az = at[a + 2]!;
      const ux = at[b]! - ax;
      const uy = at[b + 1]! - ay;
      const uz = at[b + 2]! - az;
      const vx = at[c]! - ax;
      const vy = at[c + 1]! - ay;
      const vz = at[c + 2]! - az;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const long = Math.sqrt(nx * nx + ny * ny + nz * nz);
      const under = (ax - e[0]! * x - e[4]! * y - e[8]! * z - e[12]!) * nx + (ay - e[1]! * x - e[5]! * y - e[9]! * z - e[13]!) * ny + (az - e[2]! * x - e[6]! * y - e[10]! * z - e[14]!) * nz;
      // Short of its gap by this much, times the face's length of normal.
      const short = (gap[h]! * long - under) * share[h]!;
      if (short <= 0) continue;
      for (let q = r; q < r + 3; q++) {
        const place = corners[q]!;
        if (place < 0) continue;
        const along = nx * ways[place * 3]! + ny * ways[place * 3 + 1]! + nz * ways[place * 3 + 2]!;
        if (along < FOLDED_COS * long) continue;
        const by = short / along;
        if (by <= DEEPEST_M && by > deep[place]!) deep[place] = by;
      }
    }
  }

  /** Every vertex at the places of `rows` goes in as `WORK.deep` has it, and each is noted. */
  private sinkPlaces(rows: SinkRows, skin: Float32Array): void {
    const { hidden, ways } = rows;
    const { nextCopy } = this.ties;
    const { at, own, sunk } = this;
    const { deep } = WORK;
    const m = _pose.elements;
    for (let k = 0; k < hidden.length; k++) {
      const by = deep[k]!;
      if (by === 0) continue;
      const wx = ways[k * 3]!;
      const wy = ways[k * 3 + 1]!;
      const wz = ways[k * 3 + 2]!;
      const first = hidden[k]!;
      const x = skin[first]! - (m[0]! * wx + m[4]! * wy + m[8]! * wz) * by;
      const y = skin[first + 1]! - (m[1]! * wx + m[5]! * wy + m[9]! * wz) * by;
      const z = skin[first + 2]! - (m[2]! * wx + m[6]! * wy + m[10]! * wz) * by;
      for (let v = first / 3; v >= 0; v = nextCopy[v]!) {
        const o = v * 3;
        const r = this.count * 3;
        at[this.count++] = o;
        own[r] = skin[o]!;
        own[r + 1] = skin[o + 1]!;
        own[r + 2] = skin[o + 2]!;
        skin[o] = x;
        skin[o + 1] = y;
        skin[o + 2] = z;
        // As the skin holds them (singles): `raise` knows its own by them.
        sunk[r] = skin[o]!;
        sunk[r + 1] = skin[o + 1]!;
        sunk[r + 2] = skin[o + 2]!;
      }
    }
  }
}

/** Into `_pose`: `mesh`'s frame in the body's, `object` (the mesh itself or its parent) being what its part poses. */
function poseOf(object: THREE.Object3D, mesh: THREE.Mesh): void {
  object.updateMatrix();
  _pose.copy(object.matrix);
  if (mesh === object) return;
  mesh.updateMatrix();
  _pose.multiply(mesh.matrix);
}
