import * as THREE from "three";
import { writtenVersion } from "./attribute-writes.ts";
import type { DetachPart } from "./car-core.ts";
import { skinMoved, unreadSkin } from "./lamp-hold.ts";
import type { PanelTies, RimRide, SinkRows, SkinPart } from "./panel-ties.ts";

/** A lid or door swung further than this (rad) stands open: the skin under it is seen, and a door is lifted off the ground (`posePart`). */
export const STANDS_OPEN = 0.05;
/** A point this little (m) short of its gap stands as it was built, to rounding: it sinks nothing. */
const AS_BUILT_M = 1e-5;
/** The furthest (m) a vertex is sunk, by all that hides it together. A point that stands further before its panel's face is not under it any more: it sinks nothing. */
const DEEPEST_M = 0.04;
/** The same (m) for a place in view beside a lamp or, of a grille or a plate, hidden by one, by each part it is beside: 1.5 cm takes 1 to 3 cm² more off two lenses and opens the gap behind the sedan's by 13. */
const DEEPEST_BESIDE_M = 0.01;
/** A panel's face turned from a vertex's way in past this (cosine) has folded over and says nothing of what is under it. */
const FOLDED_COS = 0.5;
/** Skin with a corner in view may be turned by its corners' sinking until this (cosine squared) of its own way, 59°: turned past square to it, it would be seen as a slit beside the panel. */
const TURN_COS2 = 0.265;
/** Skin turned further is brought back to this (cosine squared, 58.5°), found in so many halvings: brought back in steps, a guest's skin jumped 3 mm off its host's over the rounding of the wire. */
const BACK_TO_COS2 = 0.273;
const HALVINGS = 8;
/** A corner left sunk less than this (m) goes all the way back. */
const AT_HOME_M = 1e-4;
/** Numbers a panel's pose is told by: whether it covers its skin, then its matrix's three rows. */
const POSE_NUMBERS = 1 + 12;

/** A panel on the car: its part (what swings it, and whether it is off), its mesh, and where the mesh's frame stands in the body's: `pose`, or as the part poses it (null). */
interface SunkPanel {
  part: Pick<DetachPart, "detached" | "hinge" | "hingeT" | "swing" | "object">;
  mesh: THREE.Mesh;
  pose: THREE.Matrix4 | null;
}

/** What tells a real write from a blend between two frames (`PoseBlend`), which moves the attributes' versions too: counts of the writes of the skin, and of the panels' meshes over it. */
interface SkinWrites {
  readonly skinSerial: number;
  readonly panelSerial: number;
}

/** How far (m) a panel or part sinks each place it hides, and what that was read off: the skin under it, its pose and the write of its mesh (a part's never changes). */
interface Depths {
  readonly deep: Float64Array;
  readonly skin: Float32Array;
  readonly pose: THREE.Matrix4;
  mesh: number;
}

const _pose = new THREE.Matrix4();
const _inverse = new THREE.Matrix4();
/** What one sinking works in: by offset where the skin stood before it. Grown to the largest car. */
const WORK = { home: new Float32Array(0) };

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
 * A dented car's body skin as drawn under its shut panels and the parts on it: what one hides is pushed in under it, so the skin of a dent never stands out through a hood, a lid, a door, a bumper, a grille, a plate or a lamp.
 * It is laid over the finished skin and taken back (`raise`) before anything reads that skin or writes it again: a lamp's seat, a cover, a tyre hold and the sim see the skin itself. Only the lamps' units bend on it as it is drawn (`stand`).
 */
export class SkinSink {
  private readonly ties: PanelTies;
  private readonly skin: THREE.BufferAttribute;
  private readonly panels: readonly SunkPanel[];
  private readonly parts: readonly SkinPart[];
  private readonly writes: SkinWrites;
  /** The vertices sunk (offsets) in the order they were, each where it stood before and where it was put; made at the car's first dent. */
  private at = new Int32Array(0);
  private own = new Float32Array(0);
  private sunk = new Float32Array(0);
  private count = 0;
  /** Of each panel, then each part: made with `at`. */
  private depths: readonly Depths[] = [];
  /** Counts the times the sinking was found anew: with the skin's own writes, when the skin as drawn last changed. */
  finds = 0;
  private laid = false;
  /** The write of the skin, that of the panels' meshes and the panels' poses `sunk` was found for. */
  private skinAt = -1;
  private panelsAt = -1;
  private readonly poses: Float64Array;

  constructor(ties: PanelTies, skin: THREE.BufferAttribute, panels: readonly SunkPanel[], parts: readonly SkinPart[], writes: SkinWrites) {
    this.ties = ties;
    this.skin = skin;
    this.panels = panels;
    this.parts = parts;
    this.writes = writes;
    this.poses = new Float64Array(panels.length * POSE_NUMBERS).fill(NaN);
    if (WORK.home.length < skin.array.length) WORK.home = new Float32Array(skin.array.length);
  }

  /** The skin itself back where it was sunk, whatever a blend between two frames drew over it since (`PoseBlend`): called before anything else writes that skin. */
  raise(): void {
    if (!this.laid) return;
    this.laid = false;
    const skin = this.skin.array as Float32Array;
    const { at, own } = this;
    for (let i = 0, r = 0; i < this.count; i++, r += 3) {
      const o = at[i]!;
      skin[o] = own[r]!;
      skin[o + 1] = own[r + 1]!;
      skin[o + 2] = own[r + 2]!;
    }
  }

  /** While laid: each sunk vertex written `proud` m short of where it was put and at most `deepest` m in from where it stood before, no further out than that. */
  stand(proud: number, deepest: number): void {
    if (!this.laid) return;
    const skin = this.skin.array as Float32Array;
    const { at, own, sunk } = this;
    for (let i = 0, r = 0; i < this.count; i++, r += 3) {
      const o = at[i]!;
      const x = own[r]! - sunk[r]!;
      const y = own[r + 1]! - sunk[r + 1]!;
      const z = own[r + 2]! - sunk[r + 2]!;
      const depth = Math.sqrt(x * x + y * y + z * z);
      const back = Math.min(1, Math.max(proud, depth - deepest) / Math.max(1e-9, depth));
      skin[o] = sunk[r]! + x * back;
      skin[o + 1] = sunk[r + 1]! + y * back;
      skin[o + 2] = sunk[r + 2]! + z * back;
    }
  }

  /** The finished skin sunk under the panels as they stand now: found again only when the skin or a panel moved. `waits`: a new skin is owed and not written yet, so the one on show stays as it was last drawn, whatever its panels did since. */
  lay(waits: boolean): void {
    this.raise();
    const same = this.skinAt === this.writes.skinSerial;
    // The poses are not noted while the skin waits: what moved meanwhile is found when it comes.
    const found = (waits && (same || this.count === 0)) || (!this.readPoses() && same);
    const skin = this.skin.array as Float32Array;
    this.laid = true;
    if (found) {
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
    this.noteHome(skin);
    for (let k = 0; k < this.ties.rows.length; k++) {
      const rows = this.ties.rows[k]!;
      const at = rows.hidden.length === 0 ? null : this.standing(k);
      if (at === null) continue;
      const depths = this.depths[k]!;
      if (this.depthsMoved(k, rows, depths, skin)) this.readDepths(rows, at, skin, depths.deep);
      this.press(rows, skin, depths.deep);
    }
    this.keepFaces(skin);
    this.spread(skin);
    this.finds++;
    if (before > 0 || this.count > 0) this.skin.needsUpdate = true;
    this.skinAt = this.writes.skinSerial;
  }

  private makeRoom(): void {
    const { most } = this.ties;
    this.at = new Int32Array(most);
    this.own = new Float32Array(most * 3);
    this.sunk = new Float32Array(most * 3);
    this.depths = this.ties.rows.map((rows) => ({ deep: new Float64Array(rows.hidden.length), skin: unreadSkin(rows), pose: new THREE.Matrix4(), mesh: -1 }));
  }

  /** Whether panel or part `k`, in the frame `_pose`, its mesh or the skin under it stands elsewhere than where `depths` were read, which then takes them: a tyre's hold lifts the skin round one arch, and the panels away from it sink theirs as before. */
  private depthsMoved(k: number, rows: SinkRows, depths: Depths, skin: Float32Array): boolean {
    let moved = skinMoved(rows, skin, depths.skin);
    if (!depths.pose.equals(_pose)) {
      depths.pose.copy(_pose);
      moved = true;
    }
    const mesh = k < this.panels.length ? writtenVersion(this.panels[k]!.mesh.geometry.getAttribute("position") as THREE.BufferAttribute) : 0;
    if (mesh !== depths.mesh) moved = true;
    depths.mesh = mesh;
    return moved;
  }

  /** Reads which panels cover their skin, where each stands in the car's frame and whether their meshes were written; whether any changed. */
  private readPoses(): boolean {
    let moved = this.panelsAt !== this.writes.panelSerial;
    this.panelsAt = this.writes.panelSerial;
    for (let k = 0; k < this.panels.length; k++) {
      const panel = this.panels[k]!;
      const { part } = panel;
      const p = k * POSE_NUMBERS;
      const covers = part.detached || openBy(part) > STANDS_OPEN ? 0 : 1;
      if (this.poses[p] !== covers) moved = true;
      this.poses[p] = covers;
      if (covers === 0) continue;
      poseOf(panel);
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

  /**
   * The vertices of panel or part `k` as it stands now, their frame in the body's into `_pose`; null for one that covers nothing: open, or off the car. No part is asked whether it moved (`readPoses`):
   * a lamp is posed only when the skin is written, a grille or a plate only with the panel it hangs on.
   */
  private standing(k: number): Float32Array | null {
    if (k < this.panels.length) {
      if (this.poses[k * POSE_NUMBERS] === 0) return null;
      const panel = this.panels[k]!;
      poseOf(panel);
      return panel.mesh.geometry.getAttribute("position").array as Float32Array;
    }
    const { on, seat, stands } = this.parts[k - this.panels.length]!;
    const { at, toSeat } = this.ties.parts[k - this.panels.length]!;
    if (on < 0) _pose.copy(seat.matrix);
    else if (stands !== null) {
      if (this.panels[on]!.part.detached) return null;
      _pose.multiplyMatrices(stands, seat.matrix);
    } else {
      if (this.poses[on * POSE_NUMBERS] === 0) return null;
      poseOf(this.panels[on]!);
      _pose.multiply(seat.matrix);
    }
    _pose.multiply(toSeat);
    return at;
  }

  /** Into `deep`: how far a panel whose vertices are `at`, in the frame `_pose`, sinks each place, the most any point held there is short of its gap along that place's way in. */
  private readDepths(rows: SinkRows, at: Float32Array, skin: Float32Array, deep: Float64Array): void {
    const { own, lead, ways, verts, weights, corners, share, face, gap } = rows;
    deep.fill(0);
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
      const short = gap[h]! * long - under;
      if (short <= AS_BUILT_M * long || short > DEEPEST_M * long) continue;
      for (let q = r; q < r + 3; q++) {
        const place = corners[q]!;
        if (place < 0) continue;
        const along = nx * ways[place * 3]! + ny * ways[place * 3 + 1]! + nz * ways[place * 3 + 2]!;
        if (along < FOLDED_COS * long) continue;
        deep[place] = Math.max(deep[place]!, Math.min(place < own ? DEEPEST_M : DEEPEST_BESIDE_M, (short * share[q]!) / along));
      }
    }
    if (lead === null) return;
    // Each goes as far as the furthest it is in step with, whose first place is before it.
    for (let k = 0; k < own; k++) deep[lead[k]!] = Math.max(deep[lead[k]!]!, deep[k]!);
    for (let k = 0; k < own; k++) deep[k] = deep[lead[k]!]!;
  }

  /** Into `WORK.home`: where every vertex this may move, and every corner it must keep the face of, stands now. */
  private noteHome(skin: Float32Array): void {
    const { places, edges } = this.ties;
    const { home } = WORK;
    for (let k = 0; k < places.length; k++) {
      const o = places[k]!;
      home[o] = skin[o]!;
      home[o + 1] = skin[o + 1]!;
      home[o + 2] = skin[o + 2]!;
    }
    for (let k = 0; k < edges.length; k++) {
      const o = edges[k]!;
      home[o] = skin[o]!;
      home[o + 1] = skin[o + 1]!;
      home[o + 2] = skin[o + 2]!;
    }
  }

  /** The first vertex at each place of `rows` goes in as `deep` has it, no further than `DEEPEST_M` from where it was noted. */
  private press(rows: SinkRows, skin: Float32Array, deep: Float64Array): void {
    const { hidden, ways } = rows;
    const { home } = WORK;
    const m = _pose.elements;
    for (let k = 0, r = 0; k < hidden.length; k++, r += 3) {
      const by = deep[k]!;
      if (by === 0) continue;
      const wx = ways[r]!;
      const wy = ways[r + 1]!;
      const wz = ways[r + 2]!;
      const o = hidden[k]!;
      const x = skin[o]! - (m[0]! * wx + m[4]! * wy + m[8]! * wz) * by - home[o]!;
      const y = skin[o + 1]! - (m[1]! * wx + m[5]! * wy + m[9]! * wz) * by - home[o + 1]!;
      const z = skin[o + 2]! - (m[2]! * wx + m[6]! * wy + m[10]! * wz) * by - home[o + 2]!;
      const kept = Math.min(1, DEEPEST_M / Math.sqrt(x * x + y * y + z * z));
      skin[o] = home[o]! + x * kept;
      skin[o + 1] = home[o + 1]! + y * kept;
      skin[o + 2] = home[o + 2]! + z * kept;
    }
  }

  /** Where the sinking turned skin with a corner in view too far off its own way, its corners come back until it is not. */
  private keepFaces(skin: Float32Array): void {
    const { edges } = this.ties;
    // A corner that comes back may turn a triangle already read: until a whole pass finds none. Every step brings a corner nearer home, so it ends.
    for (let turning = true; turning; ) {
      turning = false;
      for (let t = 0; t < edges.length; t += 3) {
        const a = edges[t]!;
        const b = edges[t + 1]!;
        const c = edges[t + 2]!;
        if (!sunkAt(skin, a) && !sunkAt(skin, b) && !sunkAt(skin, c)) continue;
        while (turned(skin, a, b, c, 1, TURN_COS2)) {
          const kept = keptShare(skin, a, b, c);
          giveBack(skin, a, kept);
          giveBack(skin, b, kept);
          giveBack(skin, c, kept);
          turning = true;
        }
      }
    }
  }

  /** Every other vertex at a sunk place goes where its first went, and each is noted. */
  private spread(skin: Float32Array): void {
    const { places, nextCopy } = this.ties;
    const { at, own, sunk } = this;
    const { home } = WORK;
    for (let k = 0; k < places.length; k++) {
      const first = places[k]!;
      if (!sunkAt(skin, first)) continue;
      for (let v = first / 3; v >= 0; v = nextCopy[v]!) {
        const o = v * 3;
        const r = this.count * 3;
        const from = o === first ? home : skin;
        at[this.count++] = o;
        own[r] = from[o]!;
        own[r + 1] = from[o + 1]!;
        own[r + 2] = from[o + 2]!;
        skin[o] = skin[first]!;
        skin[o + 1] = skin[first + 1]!;
        skin[o + 2] = skin[first + 2]!;
        sunk[r] = skin[o]!;
        sunk[r + 1] = skin[o + 1]!;
        sunk[r + 2] = skin[o + 2]!;
      }
    }
  }
}

/** Whether the skin's vertex at `o` stands off where it was noted (`WORK.home`). */
function sunkAt(skin: Float32Array, o: number): boolean {
  const { home } = WORK;
  return skin[o] !== home[o] || skin[o + 1] !== home[o + 1] || skin[o + 2] !== home[o + 2];
}

/** Whether the triangle at `a`, `b`, `c`, its corners at `share` of the way from where they were noted, faces further than `cos2` (cosine squared) from how it did there. */
function turned(skin: Float32Array, a: number, b: number, c: number, share: number, cos2: number): boolean {
  const { home } = WORK;
  const ux = home[b]! - home[a]!;
  const uy = home[b + 1]! - home[a + 1]!;
  const uz = home[b + 2]! - home[a + 2]!;
  const vx = home[c]! - home[a]!;
  const vy = home[c + 1]! - home[a + 1]!;
  const vz = home[c + 2]! - home[a + 2]!;
  const px = ux + (skin[b]! - skin[a]! - ux) * share;
  const py = uy + (skin[b + 1]! - skin[a + 1]! - uy) * share;
  const pz = uz + (skin[b + 2]! - skin[a + 2]! - uz) * share;
  const qx = vx + (skin[c]! - skin[a]! - vx) * share;
  const qy = vy + (skin[c + 1]! - skin[a + 1]! - vy) * share;
  const qz = vz + (skin[c + 2]! - skin[a + 2]! - vz) * share;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const mx = py * qz - pz * qy;
  const my = pz * qx - px * qz;
  const mz = px * qy - py * qx;
  const dot = nx * mx + ny * my + nz * mz;
  return dot < 0 || dot * dot < cos2 * (nx * nx + ny * ny + nz * nz) * (mx * mx + my * my + mz * mz);
}

/** The most of its sinking the triangle at `a`, `b`, `c` keeps, to 1/256, turned no further than `BACK_TO_COS2`. Under 1, so `keepFaces` ends. */
function keptShare(skin: Float32Array, a: number, b: number, c: number): number {
  let low = 0;
  let high = 1;
  for (let k = 0; k < HALVINGS; k++) {
    const half = (low + high) / 2;
    if (turned(skin, a, b, c, half, BACK_TO_COS2)) high = half;
    else low = half;
  }
  return low;
}

/** The skin's vertex at `o` keeps `share` of the way from where it was noted, or none of it. */
function giveBack(skin: Float32Array, o: number, share: number): void {
  const { home } = WORK;
  const x = skin[o]! - home[o]!;
  const y = skin[o + 1]! - home[o + 1]!;
  const z = skin[o + 2]! - home[o + 2]!;
  const kept = x * x + y * y + z * z < AT_HOME_M * AT_HOME_M ? 0 : share;
  skin[o] = home[o]! + x * kept;
  skin[o + 1] = home[o + 1]! + y * kept;
  skin[o + 2] = home[o + 2]! + z * kept;
}

/** How far (rad) `part` stands open: its swing, or the crush its door's hinge jammed it ajar by (`posePart`). */
function openBy(part: SunkPanel["part"]): number {
  if (part.swing === null) return 0;
  return part.hinge === "door" ? Math.max(part.hingeT * part.swing.spec.jam, part.swing.theta) : part.swing.theta;
}

/** Into `_pose`: `panel`'s mesh's frame in the body's. The mesh is what its part poses, or a child of it. */
function poseOf(panel: SunkPanel): void {
  const { pose, part, mesh } = panel;
  if (pose !== null) {
    _pose.copy(pose);
    return;
  }
  part.object.updateMatrix();
  _pose.copy(part.object.matrix);
  if (mesh === part.object) return;
  mesh.updateMatrix();
  _pose.multiply(mesh.matrix);
}
