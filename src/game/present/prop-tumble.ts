import * as THREE from "three";
import { COUNT, countPart } from "../kernel/frame-parts.ts";
import { PREFABS, type PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { isFarTreeSkin, propCell } from "../world/course-trees.ts";
import type { Placed } from "../world/placements.ts";
import { assetDrawGroupOf } from "../world/scenery-assets/draw-group.ts";
import { type DrawnPose, painted, type PrefabMaterials, type PrefabPart, type Skin } from "./prefab-pieces.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { MAT } from "../kernel/material-ids.ts";
import { postOf } from "../world/posts.ts";
import type { DarkAt } from "../vehicle/street-lamps.ts";
import { leanTurn } from "./post-lean.ts";
import { withAssetAttributes } from "./scenery-assets-art.ts";
import { prefabParts } from "./prefabs.ts";
import { drawCell } from "./track-mesh.ts";
import type { SnowPress } from "./snow-press.ts";
import type { DrawnFloor } from "./civilian-pose.ts";
import { askStreet, LIFTED, POINT } from "./street-lift.ts";
import { hypot3 } from "../kernel/physics-core.js";

const _up = new THREE.Vector3(0, 1, 0);
const _along = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion();
const _lean = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _half = new THREE.Vector3();
const _middle = new THREE.Vector3();
const _corner = new THREE.Vector3();
const _drawn = new THREE.Vector3();
/** A turn's x² + z² from which on a thing no longer stands on its feet: 37 degrees off upright. */
const TIPPED = 0.1;
/** This far (m) off its spot a prop is all the way up on the street as drawn. */
const LEAVES = 0.25;
/** What stands on its wheels is up there on its spot too: a bolted foot may end in the slab, a wheel may not. */
const ON_WHEELS: ReadonlySet<PrefabId> = new Set([PREFAB.bikeRack]);
const _rest = new THREE.Matrix4();
const _by = new THREE.Matrix4();

/** A lean eases to where the sim has it as a damped spring: this fast (rad/s) and this damped, about 0.1 s with a tenth of overshoot; it is settled within this much (rad, and rad/s) of it. */
const SWAY_RATE = 32;
const SWAY_DAMPING = 0.6;
const SWAY_STILL = 0.002;
/** The longest step (s) the spring is taken in. */
const SWAY_STEP = 1 / (2 * FRAME_HZ);
/** One that stands again swings up from this far over (rad) at this rate (rad/s): slow enough to be seen, about 1.5 s until it is still. */
const RISE_FROM = 1.4;
const RISE_RATE = 8;
/** A broken lamp's head: its glass dark (sRGB hex). */
const DEAD_GLASS = 0x1f2226;

const FLOWN = 1;
const HIDDEN = 2;
const LEANT = 3;

/** One leaning post, or a prop that swings up, as drawn: where its lean (rad, a plan vector the way its head went) is, how fast it goes, where it goes to, and its spring's rate (rad/s). */
type Sway = { x: number; z: number; vx: number; vz: number; toX: number; toZ: number; rate: number; still: boolean };

/** Told of a placement drawn off its rest: `by` the world transform from where it stood to where it is drawn, `broken` off its foot (null: it stands again). */
type Follower = (index: number, by: THREE.Matrix4 | null, broken: boolean) => void;

/**
 * `geometry`, of a prop that can move, without the uv its untextured material never reads: with it WebGPU's 16 vertex inputs have no room for last frame's matrices.
 * Three also shares one shader between meshes of the same material and attributes, so a still prop, which keeps its uv, never hands a moving one the shader that leaves them out.
 */
function dropUnreadUv(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  return geometry.deleteAttribute("uv");
}

/** Placement `p`'s standing matrix into `out`, turned and sized by its drawn `pose` when it has one, then tipped `lean` about its own z (a far cluster member's tilt). */
function restMatrix(p: Placed, pose: DrawnPose | null, out: THREE.Matrix4): THREE.Matrix4 {
  _q.setFromAxisAngle(_up, pose === null ? p.yaw : p.yaw + pose.yaw);
  if (p.lean) _q.multiply(_lean.setFromAxisAngle(_along, p.lean));
  const scale = pose === null ? 1 : pose.scale;
  return out.compose(_p.set(p.x, p.y, p.z), _q, _s.set(p.sx * scale, p.sy * scale, p.sz * scale));
}

/**
 * Placed props drawn, one InstancedMesh per part of each prefab per draw cell (`drawCell`), so three culls each cell by
 * its own bounds (a scenery asset's group is its kind and family in a wider cell, `assetDrawGroupOf`); each placement at its slot: standing where it was put, a knocked one where the dummies' world has it
 * tumbling (`RagdollSystem.knockProp` moves it, `place`). A course's (`TrackArt`) and the Lab's (`LabArt`) props.
 */
export class PropTumble {
  private readonly placed: readonly Placed[];
  /** Per prefab and cell: its parts' meshes. */
  private readonly meshes: THREE.InstancedMesh[][] = [];
  /** Per placement: its prefab and cell's index in `meshes`. */
  private readonly cell: Int32Array;
  /** Per placement: instance slot in its cell's meshes. */
  private readonly slot: Int32Array;
  /** Per placement since the last `reset`: 0 on its spot, `FLOWN` drawn off it, `HIDDEN` where it stands (`hide`), `LEANT` a post leaning there; a flown or leant one's cell's bounds grew. */
  private readonly moved: Uint8Array;
  /** Per placement: its drawn pose (`drawnPose`), null for none. */
  private readonly poses: (DrawnPose | null)[];
  /** Per group of `meshes`: what each part is of a lamp (`PrefabPart.light`), null for a prefab with no light; and its dark heads, made when the first lamp of it breaks. */
  private readonly lights: (readonly PrefabPart["light"][] | null)[] = [];
  private readonly deadHeads = new Map<number, THREE.InstancedMesh>();
  /** Per placement: 1 for a lamp with no power, which stands with its dark head. */
  private readonly unlit: Uint8Array;
  /** Per group: the placement a hook may take by instance slot, -1 for what stays put: a knockable prop, a post once it is broken (`mesh.userData.knockOf`). */
  private readonly knockOf: Int32Array[] = [];
  private readonly sways = new Map<number, Sway>();
  /** How many of `sways` still move. */
  private swaying = 0;
  /** What is drawn elsewhere and moves with a post (a street sign's names, a signal's head and lamps). */
  readonly followers: Follower[] = [];
  /** How high the street is drawn over the ground: what is knocked over lies on it. */
  private floor: DrawnFloor | null = null;
  /** The snow a knocked prop comes down on, set by whoever has a map for it. */
  private snow: SnowPress | null = null;
  private readonly plain: THREE.Material;
  private readonly add: (mesh: THREE.InstancedMesh, id: PrefabId, shared: THREE.Material | null, cast: boolean) => void;
  private readonly m4 = new THREE.Matrix4();
  private readonly sc = new THREE.Vector3();
  private readonly sphere = new THREE.Sphere();

  /**
   * Each placement standing in its slot of its prefab's meshes (`prefabParts` in `mats`, in the skin `styleOf` names: a building's facade style, an asset's family), coloured where `tint` says; `add` takes
   * each mesh as it is made (`shared`: its part's material when that is the scene's, else null). A group of scenery assets draws from its own copy of the geometry, each instance carrying its sprite's atlas cell.
   * `drawnPose` turns and sizes a placement's drawing only (a street tree facing its street).
   */
  constructor(
    placed: readonly Placed[],
    mats: PrefabMaterials,
    add: (mesh: THREE.InstancedMesh, id: PrefabId, shared: THREE.Material | null, cast: boolean) => void,
    tint: (id: PrefabId, i: number, out: THREE.Color, style: Skin) => boolean = () => false,
    styleOf: (p: Placed) => Skin = () => null,
    drawnPose: (p: Placed) => DrawnPose | null = () => null,
  ) {
    this.placed = placed;
    this.plain = mats.plain;
    this.add = add;
    this.poses = placed.map(drawnPose);
    const byCell = new Map<string, number[]>();
    for (const [idx, pl] of placed.entries()) {
      const key = pl.far || pl.wood ? `${pl.prefab}:${styleOf(pl) ?? ""}!far` : pl.asset === undefined ? `${pl.prefab}:${styleOf(pl) ?? ""}@${drawCell(pl.x, pl.z, propCell(styleOf(pl)))}` : assetDrawGroupOf(pl.asset, pl.x, pl.z);
      let list = byCell.get(key);
      if (!list) byCell.set(key, (list = []));
      list.push(idx);
    }
    this.cell = new Int32Array(placed.length);
    this.slot = new Int32Array(placed.length);
    this.moved = new Uint8Array(placed.length);
    this.unlit = new Uint8Array(placed.length);
    const col = new THREE.Color();
    const parts = new Map<string, PrefabPart[]>();
    for (const list of byCell.values()) {
      const first = placed[list[0]!]!;
      const id = first.prefab;
      const style = styleOf(first);
      const partsKey = `${id}:${style ?? ""}`;
      let built = parts.get(partsKey);
      const knocks = PREFABS[id].body === "knock";
      const leans = postOf(id, first.style) !== undefined;
      if (!built) {
        parts.set(partsKey, (built = prefabParts(id, mats, style)));
        if (knocks || leans) for (const part of built) if (part.material === mats.plain) dropUnreadUv(part.geometry);
      }
      const knockOf = Int32Array.from(list, (idx) => (knocks ? idx : -1));
      this.knockOf.push(knockOf);
      const group = this.meshes.length;
      // Told here, not as its meshes are filled: a prefab that draws nothing (a signal's pole) has none, and would answer to the first group's first prop.
      for (const [s, idx] of list.entries()) {
        this.cell[idx] = group;
        this.slot[idx] = s;
      }
      this.lights.push(built.some((part) => part.light !== undefined) ? built.map((part) => part.light) : null);
      this.meshes.push(
        built.map((part, pi) => {
          const geometry = first.asset === undefined ? part.geometry : withAssetAttributes(part.geometry, placed, list);
          const mesh = new THREE.InstancedMesh(geometry, part.material, list.length);
          for (const [s, idx] of list.entries()) {
            mesh.setMatrixAt(s, restMatrix(placed[idx]!, this.poses[idx]!, this.m4));
            if (pi === 0 && tint(id, idx, col, style)) mesh.setColorAt(s, col);
          }
          mesh.computeBoundingSphere();
          mesh.userData.knockOf = knockOf;
          mesh.userData.leans = leans;
          add(mesh, id, part.shared ? part.material : null, part.shadow !== false && !first.far && !first.wood && !isFarTreeSkin(style));
          return mesh;
        }),
      );
    }
  }

  /** Draw placement `index` with its base at `base`, turned `q`; its cell's bounds grow to hold it wherever it flies (no allocation). A post drawn so is broken: its lean is over, its light out. */
  place(index: number, base: THREE.Vector3, q: THREE.Quaternion): void {
    const p = this.placed[index]!;
    const first = this.moved[index] !== FLOWN;
    this.moved[index] = FLOWN;
    if (first) {
      this.endSway(index);
      this.knockOf[this.cell[index]!]![this.slot[index]!] = index;
    }
    const drawn = this.onStreet(p, base, q);
    const m = this.m4.compose(drawn, q, this.sc.set(p.sx, p.sy, p.sz));
    if (this.lights[this.cell[index]!] === null) this.grow(this.write(index, m), m);
    else this.placeLamp(index, m, first);
    this.follow(index, drawn, q, true);
    if (this.snow === null) return;
    // On four thin legs it leaves no print to be seen; its box would press a plate.
    if (p.prefab === PREFAB.lawnChair && q.x * q.x + q.z * q.z < TIPPED) {
      this.snow.lift(index);
      return;
    }
    const [w, h, d] = PREFABS[p.prefab].size;
    _half.set((w * p.sx) / 2, (h * p.sy) / 2, (d * p.sz) / 2);
    this.snow.touch(index, _middle.set(0, _half.y, 0).applyQuaternion(q).add(base), q, _half, false);
  }

  /** Where the foot of `p`, at `base` turned `q`, is drawn: up by what its lowest corner lacks to the street as drawn. What stands, stands in the slab: it comes up as it leaves its spot (`LEAVES`) or falls, not at the knock. */
  private onStreet(p: Placed, base: THREE.Vector3, q: THREE.Quaternion): THREE.Vector3 {
    _drawn.copy(base);
    if (this.floor === null) return _drawn;
    const [w, h, d] = PREFABS[p.prefab].size;
    POINT[LIFTED] = 0;
    for (let corner = 0; corner < 8; corner++) {
      _corner.set((((corner & 1) - 0.5) * w) * p.sx, ((corner >> 1) & 1) * h * p.sy, ((corner >> 2) - 0.5) * d * p.sz).applyQuaternion(q).add(base);
      POINT[0] = _corner.x;
      POINT[1] = _corner.y;
      POINT[2] = _corner.z;
      askStreet(this.floor);
    }
    const leans = 2 * (q.x * q.x + q.z * q.z);
    _drawn.y += POINT[LIFTED]! * (ON_WHEELS.has(p.prefab) ? 1 : Math.min(1, hypot3(base.x - p.x, base.y - p.y, base.z - p.z) / LEAVES + 2 * leans));
    return _drawn;
  }

  /** From now on the street is drawn as `floor` has it. */
  standOn(floor: DrawnFloor | null): void {
    this.floor = floor;
    for (let index = 0; index < this.placed.length; index++) if (ON_WHEELS.has(this.placed[index]!.prefab) && this.moved[index] === 0) this.stand(index);
  }

  /** Whatever is knocked over from now on presses `snow`. */
  pressInto(snow: SnowPress): void {
    snow.reset(this.placed.length);
    this.snow = snow;
  }

  /** The lean post `index` is drawn at now (rad, a plan vector) into `out`: where it stands from when it breaks. */
  leanOf(index: number, out: THREE.Vector2): THREE.Vector2 {
    const sway = this.sways.get(index);
    return sway === undefined ? out.set(0, 0) : out.set(sway.x, sway.z);
  }

  /** The lean post `index` comes to rest at (rad, a plan vector) into `out`: none for one swinging up again. */
  leansTo(index: number, out: THREE.Vector2): THREE.Vector2 {
    const sway = this.sways.get(index);
    return sway === undefined ? out.set(0, 0) : out.set(sway.toX, sway.toZ);
  }

  /** Post `index` leans by the plan vector (`x`, `z`), rad: drawn easing there over the next frames (`frame`), or `settled`, there at the next one. */
  lean(index: number, x: number, z: number, settled = false): void {
    if (this.moved[index] === FLOWN) return;
    let sway = this.sways.get(index);
    if (sway === undefined) this.sways.set(index, (sway = { x: 0, z: 0, vx: 0, vz: 0, toX: 0, toZ: 0, rate: SWAY_RATE, still: true }));
    sway.toX = x;
    sway.toZ = z;
    sway.rate = SWAY_RATE;
    if (settled) {
      sway.x = x;
      sway.z = z;
      sway.vx = 0;
      sway.vz = 0;
    }
    if (sway.still) this.swaying++;
    sway.still = false;
    this.moved[index] = LEANT;
  }

  /** Placement `index`, off its spot, leaning or hidden, stands there again: at once, or (`swing`) swinging up over the next frames (`frame`) out of its lean, or from lying at its foot. */
  standUp(index: number, swing: boolean): void {
    if (this.moved[index] === 0) return;
    const { yaw } = this.placed[index]!;
    const leant = this.sways.get(index);
    this.putBack(index);
    if (!swing) return;
    this.lean(index, leant?.x ?? RISE_FROM * Math.sin(yaw), leant?.z ?? RISE_FROM * Math.cos(yaw), true);
    const sway = this.sways.get(index)!;
    sway.toX = 0;
    sway.toZ = 0;
    sway.rate = RISE_RATE;
    this.drawSway(index, sway);
  }

  /** The lamps where `isDark` says so stand with their dark heads, the others with their lit ones, until told again. */
  darken(isDark: DarkAt): void {
    for (let index = 0; index < this.placed.length; index++) {
      if (this.lights[this.cell[index]!] === null) continue;
      const { x, z } = this.placed[index]!;
      const dark = isDark(x, z) ? 1 : 0;
      if (this.unlit[index] === dark) continue;
      this.unlit[index] = dark;
      // A broken one is dark as it is, and takes its light from here as it stands again.
      if (this.moved[index] === FLOWN || this.moved[index] === HIDDEN) continue;
      this.stand(index);
      const sway = this.sways.get(index);
      if (sway !== undefined) this.drawSway(index, sway);
    }
  }

  /** Placement `index` is drawn on its spot. */
  private stand(index: number): readonly THREE.InstancedMesh[] {
    const p = this.placed[index]!;
    const matrix = restMatrix(p, this.poses[index]!, this.m4);
    if (ON_WHEELS.has(p.prefab)) matrix.setPosition(this.onStreet(p, _p, _q));
    const meshes = this.write(index, matrix);
    if (this.unlit[index] === 0) this.writeDeadHead(index, _rest.makeScale(0, 0, 0));
    return meshes;
  }

  /** Once a drawn frame, `dt` s: the leaning posts that still move. Nothing to do, and nothing written, once they are still. */
  frame(dt: number): void {
    if (this.swaying > 0 && dt > 0) this.swayAll(Math.min(dt, 0.1));
  }

  private swayAll(dt: number): void {
    for (const [index, sway] of this.sways) {
      if (sway.still) continue;
      this.ease(sway, dt);
      if (sway.still) this.swaying--;
      if (sway.still && sway.toX === 0 && sway.toZ === 0) this.putBack(index);
      else this.drawSway(index, sway);
    }
  }

  private drawSway(index: number, sway: Sway): void {
    const p = this.placed[index]!;
    leanTurn(sway.x, sway.z, _q).multiply(_lean.setFromAxisAngle(_up, p.yaw));
    const m = this.m4.compose(_p.set(p.x, p.y, p.z), _q, this.sc.set(p.sx, p.sy, p.sz));
    this.grow(this.write(index, m, true), m);
    this.follow(index, _p, _q, false);
  }

  private ease(sway: Sway, dt: number): void {
    const steps = Math.ceil(dt / SWAY_STEP);
    const h = dt / steps;
    const { rate } = sway;
    for (let step = 0; step < steps; step++) {
      sway.vx += (rate * rate * (sway.toX - sway.x) - 2 * SWAY_DAMPING * rate * sway.vx) * h;
      sway.vz += (rate * rate * (sway.toZ - sway.z) - 2 * SWAY_DAMPING * rate * sway.vz) * h;
      sway.x += sway.vx * h;
      sway.z += sway.vz * h;
    }
    if (Math.abs(sway.toX - sway.x) + Math.abs(sway.toZ - sway.z) > SWAY_STILL || Math.abs(sway.vx) + Math.abs(sway.vz) > SWAY_STILL * rate) return;
    sway.x = sway.toX;
    sway.z = sway.toZ;
    sway.still = true;
  }

  private endSway(index: number): void {
    const sway = this.sways.get(index);
    if (sway === undefined) return;
    if (!sway.still) this.swaying--;
    this.sways.delete(index);
  }

  /** A broken lamp: its iron at `m`, its glowing head and its pool gone, a dark head in the glowing one's place. */
  private placeLamp(index: number, m: THREE.Matrix4, first: boolean): void {
    const group = this.cell[index]!;
    const meshes = this.meshes[group]!;
    const lights = this.lights[group]!;
    const slot = this.slot[index]!;
    const { x, y, z } = this.placed[index]!;
    countPart(COUNT.propsMoved, 1);
    for (let k = 0; k < meshes.length; k++) {
      if (lights[k] !== undefined && !first) continue;
      // On its spot: at the origin it would be in its cell's bounds when they are read again (`putBack`).
      meshes[k]!.setMatrixAt(slot, lights[k] === undefined ? m : _rest.makeScale(0, 0, 0).setPosition(x, y, z));
      meshes[k]!.instanceMatrix.needsUpdate = true;
      if (lights[k] === undefined) this.growOne(meshes[k]!, m);
    }
    const dead = this.deadHeads.get(group) ?? this.makeDeadHeads(group, this.placed[index]!.prefab);
    dead.setMatrixAt(slot, m);
    dead.instanceMatrix.needsUpdate = true;
    this.growOne(dead, m);
  }

  /** The dark heads of the lamps of `group`: one instance a lamp, none of them showing yet. */
  private makeDeadHeads(group: number, id: PrefabId): THREE.InstancedMesh {
    const lit = this.meshes[group]![this.lights[group]!.indexOf("head")]!;
    const dead = new THREE.InstancedMesh(dropUnreadUv(painted([[lit.geometry.clone(), DEAD_GLASS, MAT.LAMP_POLE]])), this.plain, lit.count);
    _rest.makeScale(0, 0, 0);
    for (let slot = 0; slot < dead.count; slot++) dead.setMatrixAt(slot, _rest);
    dead.geometry.computeBoundingSphere();
    dead.boundingSphere = lit.boundingSphere!.clone();
    dead.userData.knockOf = this.knockOf[group]!;
    this.add(dead, id, null, false);
    this.deadHeads.set(group, dead);
    return dead;
  }

  private grow(meshes: readonly THREE.InstancedMesh[], m: THREE.Matrix4): void {
    for (let k = 0; k < meshes.length; k++) this.growOne(meshes[k]!, m);
  }

  private growOne(mesh: THREE.InstancedMesh, m: THREE.Matrix4): void {
    mesh.boundingSphere!.union(this.sphere.copy(mesh.geometry.boundingSphere!).applyMatrix4(m));
  }

  /** The followers of post `index`, now drawn from `base` turned `q`: told how it moved from where it stood. */
  private follow(index: number, base: THREE.Vector3, q: THREE.Quaternion, broken: boolean): void {
    if (this.followers.length === 0) return;
    const p = this.placed[index]!;
    if (postOf(p.prefab, p.style) === undefined) return;
    _by.compose(base, q, _s.set(1, 1, 1)).multiply(_rest.makeRotationY(p.yaw).setPosition(p.x, p.y, p.z).invert());
    for (let k = 0; k < this.followers.length; k++) this.followers[k]!(index, _by, broken);
  }

  /** Draw placement `index` and what hangs on it no more (scaled to nothing where it stands: its cell's bounds hold), until it stands again (`standUp`, `reset`). */
  hide(index: number): void {
    const p = this.placed[index]!;
    this.endSway(index);
    this.snow?.lift(index);
    if (!this.moved[index]) this.moved[index] = HIDDEN;
    const nothing = this.m4.compose(_p.set(p.x, p.y, p.z), _q.identity(), _s.set(0, 0, 0));
    this.write(index, nothing);
    this.writeDeadHead(index, nothing);
    for (let k = 0; k < this.followers.length; k++) this.followers[k]!(index, nothing, true);
  }

  /** A lamp's dark head, where its kind has them yet, drawn at `m`. */
  private writeDeadHead(index: number, m: THREE.Matrix4): void {
    const dead = this.deadHeads.get(this.cell[index]!);
    if (dead === undefined) return;
    dead.setMatrixAt(this.slot[index]!, m);
    dead.instanceMatrix.needsUpdate = true;
  }

  /** Placement `index` is drawn as it was placed, its lamp lit, and its cell's bounds hold what is drawn there now. */
  private putBack(index: number): void {
    const was = this.moved[index]!;
    this.moved[index] = 0;
    this.snow?.lift(index);
    this.endSway(index);
    if (PREFABS[this.placed[index]!.prefab].body !== "knock") this.knockOf[this.cell[index]!]![this.slot[index]!] = -1;
    const meshes = this.stand(index);
    if (was !== HIDDEN) for (let k = 0; k < meshes.length; k++) meshes[k]!.computeBoundingSphere();
    for (let k = 0; k < this.followers.length; k++) this.followers[k]!(index, null, false);
  }

  /** Every prop drawn back in place (a restart), each cell's bounds its standing props' again. */
  reset(): void {
    for (let i = 0; i < this.placed.length; i++) if (this.moved[i] !== 0) this.putBack(i);
    for (const dead of this.deadHeads.values()) {
      dead.removeFromParent();
      dead.geometry.dispose();
      dead.dispose();
    }
    this.deadHeads.clear();
    for (let i = 0; i < this.placed.length; i++) if (this.unlit[i] === 1) this.stand(i);
  }

  /** Placement `index`'s matrix in every part's mesh; `standing`: its pool of light stays on the ground where it is. */
  private write(index: number, m: THREE.Matrix4, standing = false): readonly THREE.InstancedMesh[] {
    const meshes = this.meshes[this.cell[index]!]!;
    const lights = this.lights[this.cell[index]!]!;
    const { x, y, z } = this.placed[index]!;
    const isUnlit = this.unlit[index] === 1;
    countPart(COUNT.propsMoved, 1);
    for (let k = 0; k < meshes.length; k++) {
      if (standing && lights !== null && lights[k] === "pool") continue;
      meshes[k]!.setMatrixAt(this.slot[index]!, isUnlit && lights?.[k] !== undefined ? _rest.makeScale(0, 0, 0).setPosition(x, y, z) : m);
      meshes[k]!.instanceMatrix.needsUpdate = true;
    }
    if (isUnlit) {
      const group = this.cell[index]!;
      if (!this.deadHeads.has(group)) this.makeDeadHeads(group, this.placed[index]!.prefab);
      this.writeDeadHead(index, m);
    }
    return meshes;
  }
}
