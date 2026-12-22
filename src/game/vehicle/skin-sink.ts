import * as THREE from "three";
import type { PanelTies, RimRide, SinkRows } from "./panel-ties.ts";

/** A lid or door swung further than this (rad) stands open: the skin under it is seen. */
const OPEN = 0.05;
/** The furthest (m) one held point sinks a vertex. */
const DEEPEST = 0.15;
/** Numbers a panel's pose is told by: whether it covers its skin, then its matrix's three rows. */
const POSE = 1 + 12;

/** A panel on the car: its part (what swings it, and whether it is off), the object that part poses and its mesh there. */
export interface SunkPanel {
  part: { detached: boolean; swing: { theta: number } | null; object: THREE.Object3D };
  mesh: THREE.Mesh;
}

const _pose = new THREE.Matrix4();
const _inverse = new THREE.Matrix4();
/** Per skin vertex, 1 + its place among the ones sunk so far this pass; all 0 between passes. Grown to the largest body. */
const WORK = { slot: new Int32Array(0) };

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
  /** The vertices sunk (offsets), each where the skin has it and where it is drawn; made at the car's first dent. */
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
    this.poses = new Float64Array(panels.length * POSE).fill(NaN);
    if (WORK.slot.length < skin.count) WORK.slot = new Int32Array(skin.count);
  }

  /** The skin itself back where it was sunk; a vertex written since stands as written. */
  raise(): void {
    if (!this.laid) return;
    this.laid = false;
    const skin = this.skin.array as Float32Array;
    const { at, own, sunk } = this;
    for (let i = 0, r = 0; i < this.count; i++, r += 3) {
      const o = at[i]!;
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
    for (let k = 0; k < this.panels.length; k++) if (this.poses[k * POSE] === 1) this.sinkUnder(k, skin);
    this.spreadToCopies(skin);
    if (before > 0 || this.count > 0) this.skin.needsUpdate = true;
    this.version = this.skin.version;
  }

  private makeRoom(): void {
    const { hidden } = this.ties;
    this.at = new Int32Array(hidden);
    this.own = new Float32Array(hidden * 3);
    this.sunk = new Float32Array(hidden * 3);
  }

  /** Reads which panels cover their skin and where each stands in the car's frame; whether any changed. */
  private readPoses(): boolean {
    let moved = false;
    for (let k = 0; k < this.panels.length; k++) {
      const { part, mesh } = this.panels[k]!;
      const p = k * POSE;
      const covers = part.detached || (part.swing !== null && part.swing.theta > OPEN) ? 0 : 1;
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

  /** Sinks what panel `k` keeps under it: each held point short of its gap goes in along the face over it, carried by its hidden corners. */
  private sinkUnder(k: number, skin: Float32Array): void {
    const { part, mesh } = this.panels[k]!;
    const { verts, weights, face, gap, sinks, share }: SinkRows = this.ties.rows[k]!;
    const at = mesh.geometry.getAttribute("position").array as Float32Array;
    poseOf(part.object, mesh);
    const m = _pose.elements;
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
      const over = 1 / Math.max(1e-12, Math.sqrt(nx * nx + ny * ny + nz * nz));
      const deep = ((ax - e[0]! * x - e[4]! * y - e[8]! * z - e[12]!) * nx + (ay - e[1]! * x - e[5]! * y - e[9]! * z - e[13]!) * ny + (az - e[2]! * x - e[6]! * y - e[10]! * z - e[14]!) * nz) * over;
      const short = gap[h]! - deep;
      if (short <= 0) continue;
      const by = Math.min(DEEPEST, short * share[h]!) * over;
      const dx = (m[0]! * nx + m[4]! * ny + m[8]! * nz) * by;
      const dy = (m[1]! * nx + m[5]! * ny + m[9]! * nz) * by;
      const dz = (m[2]! * nx + m[6]! * ny + m[10]! * nz) * by;
      const bits = sinks[h]!;
      if ((bits & 1) !== 0) this.push(skin, i, dx, dy, dz);
      if ((bits & 2) !== 0) this.push(skin, j, dx, dy, dz);
      if ((bits & 4) !== 0) this.push(skin, l, dx, dy, dz);
    }
  }

  /** The vertex at `o` moved in by (dx, dy, dz), its own place kept the first time. */
  private push(skin: Float32Array, o: number, dx: number, dy: number, dz: number): void {
    const { slot } = WORK;
    if (slot[o / 3] === 0) {
      const r = this.count * 3;
      this.at[this.count++] = o;
      slot[o / 3] = this.count;
      this.own[r] = skin[o]!;
      this.own[r + 1] = skin[o + 1]!;
      this.own[r + 2] = skin[o + 2]!;
    }
    skin[o] = skin[o]! - dx;
    skin[o + 1] = skin[o + 1]! - dy;
    skin[o + 2] = skin[o + 2]! - dz;
  }

  /** Every vertex at a sunk place goes with the first of them, and each is noted as drawn. */
  private spreadToCopies(skin: Float32Array): void {
    const { at, own, sunk } = this;
    const { nextCopy } = this.ties;
    const places = this.count;
    for (let i = 0; i < places; i++) {
      const o = at[i]!;
      WORK.slot[o / 3] = 0;
      const x = skin[o]!;
      const y = skin[o + 1]!;
      const z = skin[o + 2]!;
      sunk[i * 3] = x;
      sunk[i * 3 + 1] = y;
      sunk[i * 3 + 2] = z;
      for (let v = nextCopy[o / 3]!; v >= 0; v = nextCopy[v]!) {
        const r = this.count * 3;
        const c = v * 3;
        at[this.count++] = c;
        own[r] = skin[c]!;
        own[r + 1] = skin[c + 1]!;
        own[r + 2] = skin[c + 2]!;
        sunk[r] = skin[c] = x;
        sunk[r + 1] = skin[c + 1] = y;
        sunk[r + 2] = skin[c + 2] = z;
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
