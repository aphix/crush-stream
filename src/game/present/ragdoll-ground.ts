import * as THREE from "three";
import type { Collider, ColliderDesc, World } from "@dimforge/rapier3d-simd";
import { OUT_OF_WORLD } from "../kernel/constants.ts";
import type { Rapier } from "../kernel/rapier.ts";
import { activeGround, type Ground } from "../world/ground.ts";
import { GRID, P_AX, P_BX, P_CX, P_OX, P_OY, P_OZ, P_RAD2, P_STEP, P_STEPV, P_STRIDE, P_U0, P_V0, PRISM, Q_KIND, Q_NU, Q_NV, Q_SOLID, Q_STRIDE, type Surface } from "../world/surfaces.ts";
import { DOLL_FLOOR_GROUPS, FIXED_GROUPS, PROP_FLOOR_GROUPS } from "./ragdoll-config.ts";
import { prismSolid, removeColliders, type Solid } from "./ragdoll-solids.ts";

/** A sandbox lamp post (`LampPole`'s fields that matter here): a thin upright cylinder while it stands. */
export type Pole = { group: { position: { x: number; z: number }; visible: boolean }; intact: boolean; radius: number };
/** Half-thickness (m) of a flat solid's slab, and how far under its lowest node a tilted patch's prism reaches. */
const SLAB = 0.5;
/** Sandbox lamp post height (m): the cinematic eye's occluder for it. */
const POLE_H = 5.3;

/** Terrain cell size (m). */
const CELL = 2;
/** Side (m) of a tile of ground (`GroundTiles`): whole cells, small enough that laying one costs no frame. */
const TILE = 16;
/** Ground is laid this far (m) round a body: two tiles a side hold it wherever he is. */
const LAID = TILE / 2;
/** Tiles are laid afresh once a body has less than this (m) of them on a side: more than the fastest throw flies in a frame, less than `LAID` so nobody on a seam lays and lifts them by turns. */
const LEAST = 6;
/** The ring of cells past a tile's edge dips this much (m) under its neighbour's: the edge has a next triangle, so a body sliding over the seam does not catch on it, and only one of the two tiles is touched. */
const HEM = 0.2;
/** Tiles are numbered by row and column in one integer: this many a row, the middle one at the origin. */
const TILES_A_ROW = 65536;
/** Half-size (m) of the sandbox's flat pad collider: past any spot a car reaches. */
const FLAT_HALF = 1000;
/** A static box among a prop's surroundings (`boxesOf`): centre (3), rotation (4), half extents (3). */
export const BOX = 10;
/**
 * The dummies' grip on the ground he lands on (pad, the range's sand, road, ramps, terrain; Max rule, over his own low `SLIDE`, which still holds
 * on cars, glass and props): clothing or skin sliding on asphalt, not a toy skating on it (owner, 2026-10-18). A sand of 3 spun a forearm planted
 * under the whole dummy about its own length at 160 rad/s in one step, its edge 6–11 cm into the ground.
 */
const GROUND_GRIP = 0.6;

/** A height (m) asked from under everything: the terrain itself, not a deck over it. */
const UNDER_ALL = -1e9;

const _q = new THREE.Quaternion();
const _r = new THREE.Vector3();

/** A one-cell grid patch (a plane, a ramp's face): its four nodes are all there is to it. */
function oneCell(s: Surface, k: number): boolean {
  const qo = k * Q_STRIDE;
  return s.q[qo + Q_KIND] === GRID && s.q[qo + Q_NU] === 2 && s.q[qo + Q_NV] === 2;
}

/**
 * The solid of one-cell patch `k` of `s`: a level one is a slab 0.5 m thick under its top (a cuboid, at most `FLAT_HALF` out
 * from its middle: the pad; a cylinder where the patch is round: the fleet disc), a tilted one the prism from its face down to
 * 0.5 m under its lowest node (a ramp's wedge).
 */
function cellSolid(R: Rapier, s: Surface, k: number): ColliderDesc | null {
  const P = s.p;
  const o = k * P_STRIDE;
  const hs = s.nodes[k]!;
  const ox = P[o + P_OX]!;
  const oy = P[o + P_OY]!;
  const oz = P[o + P_OZ]!;
  const [ax, ay, az] = [P[o + P_AX]!, P[o + P_AX + 1]!, P[o + P_AX + 2]!];
  const [bx, by, bz] = [P[o + P_BX]!, P[o + P_BX + 1]!, P[o + P_BX + 2]!];
  const [cx, cy, cz] = [P[o + P_CX]!, P[o + P_CX + 1]!, P[o + P_CX + 2]!];
  const u0 = P[o + P_U0]!;
  const v0 = P[o + P_V0]!;
  const du = P[o + P_STEP]!;
  const dv = P[o + P_STEPV]!;
  const level = by === 1 && ay === 0 && cy === 0 && hs[1] === hs[0] && hs[2] === hs[0] && hs[3] === hs[0];
  if (level) {
    const top = oy + hs[0]!;
    const r2 = P[o + P_RAD2]!;
    if (r2 > 0) return R.ColliderDesc.cylinder(SLAB, Math.sqrt(r2)).setTranslation(ox, top - SLAB, oz).setFriction(0.9);
    const um = u0 + du / 2;
    const vm = v0 + dv / 2;
    _q.setFromAxisAngle(_r.set(0, 1, 0), Math.atan2(-az, ax));
    return R.ColliderDesc.cuboid(Math.min(Math.abs(du) / 2, FLAT_HALF), SLAB, Math.min(Math.abs(dv) / 2, FLAT_HALF))
      .setTranslation(ox + ax * um + cx * vm, top - SLAB, oz + az * um + cz * vm)
      .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
  }
  const pts: number[] = [];
  let low = Infinity;
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const u = u0 + i * du;
      const v = v0 + j * dv;
      const h = hs[j * 2 + i]!;
      const y = oy + ay * u + by * h + cy * v;
      low = Math.min(low, y);
      pts.push(ox + ax * u + bx * h + cx * v, y, oz + az * u + bz * h + cz * v);
    }
  }
  for (let m = 0; m < 4; m++) pts.push(pts[m * 3]!, low - SLAB, pts[m * 3 + 2]!);
  return R.ColliderDesc.convexHull(new Float32Array(pts))?.setFriction(0.9) ?? null;
}

/** A piece of ground twice: as it always was (0.9) for props, purses and boxes, and with `GROUND_GRIP` for the dummies alone. */
function floorInto(R: Rapier, world: World, into: Collider[], desc: ColliderDesc): void {
  into.push(world.createCollider(desc.setFriction(0.9).setFrictionCombineRule(R.CoefficientCombineRule.Average).setCollisionGroups(PROP_FLOOR_GROUPS)));
  into.push(world.createCollider(desc.setFriction(GROUND_GRIP).setFrictionCombineRule(R.CoefficientCombineRule.Max).setCollisionGroups(DOLL_FLOOR_GROUPS)));
}

/** Tile (`i`, `j`) of `ground`'s terrain as one heightfield, its `HEM` round it. A bridge deck is not in it (`Solid.floor`): under one the terrain is the road. */
function terrainInto(R: Rapier, world: World, into: Collider[], ground: Ground, i: number, j: number): void {
  const n = TILE / CELL + 2;
  const size = n * CELL;
  const x0 = i * TILE - CELL;
  const z0 = j * TILE - CELL;
  const heights = new Float32Array((n + 1) * (n + 1));
  for (let ix = 0; ix <= n; ix++) {
    for (let iz = 0; iz <= n; iz++) {
      const h = ground.heightAt(x0 + ix * CELL, z0 + iz * CELL, UNDER_ALL);
      const hem = ix === 0 || iz === 0 || ix === n || iz === n ? HEM : 0;
      // Rapier's heightfield: rows run along z, columns along x.
      heights[iz + ix * (n + 1)] = Number.isFinite(h) ? h - hem : -40;
    }
  }
  // Its triangles' inner edges are fixed (`FIX_INTERNAL_EDGES`): a body sliding over the seam between two never catches on
  // it. Without, a crate slid flat at 11 m/s across the flat infield tipped 88° on a seam instead of sliding 7 m upright.
  floorInto(R, world, into, R.ColliderDesc.heightfield(n, n, heights, { x: size, y: 1, z: size }, R.HeightFieldFlags.FIX_INTERNAL_EDGES).setTranslation(x0 + size / 2, 0, z0 + size / 2));
}

/** Whether `ground` has terrain: a solid patch of more than one cell. */
function hasTerrain(ground: Ground): boolean {
  for (let k = 0; k < ground.count; k++) if (ground.q[k * Q_STRIDE + Q_KIND] !== PRISM && ground.q[k * Q_STRIDE + Q_SOLID] !== 0 && !oneCell(ground, k)) return true;
  return false;
}

/** `solid` in the world, into `into`: a wall, or (`Solid.floor`) a floor. */
function solidInto(R: Rapier, world: World, into: Collider[], solid: Solid): void {
  const desc = solid.make(R);
  if (desc === null) return;
  if (solid.floor === true) floorInto(R, world, into, desc);
  else into.push(world.createCollider(desc.setFriction(0.9).setCollisionGroups(FIXED_GROUPS)));
}

/** The active ground's own solids but its terrain (`cellSolid` for its one-cell patches, its prisms and `meshes`), the sandbox's standing `poles`, and every one of `solids`: what stands in the world whole, whoever is in it. */
export function groundColliders(R: Rapier, world: World, solids: readonly Solid[], poles: readonly Pole[]): Collider[] {
  const ground = activeGround();
  const into: Collider[] = [];
  const floor = (desc: ColliderDesc) => floorInto(R, world, into, desc);
  for (let k = 0; k < ground.count; k++) {
    // A scene's own prisms (the fleet's ramps and slab, the press plates) as the cars meet them, where they stand now.
    if (ground.q[k * Q_STRIDE + Q_KIND] === PRISM) {
      const desc = prismSolid(ground, k)?.make(R);
      if (desc) floor(desc);
      continue;
    }
    if (ground.q[k * Q_STRIDE + Q_SOLID] === 0 || !oneCell(ground, k)) continue;
    const desc = cellSolid(R, ground, k);
    if (desc) floor(desc);
  }
  for (const m of ground.meshes) floor(R.ColliderDesc.trimesh(m.vertices, m.indices));
  for (const p of poles) {
    if (!p.intact || !p.group.visible) continue;
    into.push(world.createCollider(R.ColliderDesc.cylinder(POLE_H / 2, p.radius).setTranslation(p.group.position.x, POLE_H / 2, p.group.position.z).setFriction(0.9).setCollisionGroups(FIXED_GROUPS)));
  }
  for (const solid of solids) solidInto(R, world, into, solid);
  return into;
}

/** The cuboids among `colliders`, `BOX` floats each (centre, rotation, half extents); reading them allocates. */
export function boxesOf(R: Rapier, colliders: readonly Collider[]): Float64Array {
  let n = 0;
  for (const c of colliders) if (c.shapeType() === R.ShapeType.Cuboid) n++;
  const out = new Float64Array(n * BOX);
  let b = 0;
  for (const c of colliders) {
    if (c.shapeType() !== R.ShapeType.Cuboid) continue;
    const t = c.translation();
    const q = c.rotation();
    const h = c.halfExtents();
    out.set([t.x, t.y, t.z, q.x, q.y, q.z, q.w, h.x, h.y, h.z], b);
    b += BOX;
  }
  return out;
}

/** The tiles laid under one body, columns `i0` to `i1` and rows `j0` to `j1`: none until `GroundTiles.hold`, and none of another `laying`'s. */
export class GroundHold {
  laying = -1;
  i0 = 0;
  i1 = -1;
  j0 = 0;
  j1 = -1;
}

/** A tile in the world: its terrain, which solids touch it, their static boxes once a car has asked for them, and how many bodies hold it. */
type Tile = { floor: Collider[]; solids: readonly number[]; boxes: Float64Array | null; refs: number };
const NO_INDICES: readonly number[] = [];

const tileKey = (i: number, j: number): number => (i + TILES_A_ROW / 2) * TILES_A_ROW + j + TILES_A_ROW / 2;
const tileOf = (at: number): number => Math.floor(at / TILE);

/**
 * The ground of the dummies' world, in tiles that never lie over each other: a body holds the tiles round it, every other body there holds the same ones, and the last to leave takes
 * them out. A solid that touches several tiles is in the world once. A scene's few solids stand whole instead (`RagdollPool.buildScenePatch`), and nobody holds anything there.
 */
export class GroundTiles {
  /** The posts of the course or scene broken this run, by placement: no tile laid from here on has them. */
  readonly broken = new Set<number>();
  /** The course's solid props that are not there (yet), by placement, whatever run it is (`standProp`). */
  readonly absent = new Set<number>();
  /** The static boxes of a scene that stands whole; null on a course and off one. */
  scene: Float64Array | null = null;
  private R: Rapier | null = null;
  private world: World | null = null;
  private ground: Ground | null = null;
  private solids: readonly Solid[] | null = null;
  private terrain = false;
  private laying = 0;
  private readonly tiles = new Map<number, Tile>();
  /** Per tile, the solids (indices) that touch it. */
  private readonly touching = new Map<number, number[]>();
  /** Per solid, its colliders and how many tiles in the world it touches. */
  private standing: Collider[][] = [];
  private refs = new Uint16Array(0);

  load(R: Rapier, world: World): void {
    this.R = R;
    this.world = world;
  }

  /** The tiles are of `ground` with `solids` on it from here on; those of another are gone from under everybody, who `hold` afresh. */
  lay(ground: Ground, solids: readonly Solid[]): void {
    if (ground === this.ground && solids === this.solids) return;
    for (const key of [...this.tiles.keys()]) this.lift(key);
    this.laying++;
    this.ground = ground;
    this.solids = solids;
    this.terrain = hasTerrain(ground);
    this.standing = solids.map(() => []);
    this.refs = new Uint16Array(solids.length);
    this.touching.clear();
    for (const [at, { x, z, r }] of solids.entries()) {
      for (let i = tileOf(x - r); i <= tileOf(x + r); i++) {
        for (let j = tileOf(z - r); j <= tileOf(z + r); j++) {
          const listed = this.touching.get(tileKey(i, j));
          if (listed === undefined) this.touching.set(tileKey(i, j), [at]);
          else listed.push(at);
        }
      }
    }
  }

  /** The body of `hold` is at (x, z), and the camera on him sees from (eyeX, eyeZ): the tiles round it and between the two are in the world, and the ones only it held before are not. */
  hold(hold: GroundHold, x: number, z: number, eyeX = x, eyeZ = z): void {
    if (!this.terrain && this.touching.size === 0) return;
    if (Math.max(Math.abs(x), Math.abs(z)) > OUT_OF_WORLD) return this.drop(hold);
    const x0 = Math.min(x, eyeX);
    const x1 = Math.max(x, eyeX);
    const z0 = Math.min(z, eyeZ);
    const z1 = Math.max(z, eyeZ);
    if (hold.laying === this.laying && x0 - LEAST >= hold.i0 * TILE && x1 + LEAST <= (hold.i1 + 1) * TILE && z0 - LEAST >= hold.j0 * TILE && z1 + LEAST <= (hold.j1 + 1) * TILE) return;
    const i0 = tileOf(x0 - LAID);
    const i1 = tileOf(x1 + LAID);
    const j0 = tileOf(z0 - LAID);
    const j1 = tileOf(z1 + LAID);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) this.take(i, j);
    this.drop(hold);
    hold.laying = this.laying;
    hold.i0 = i0;
    hold.i1 = i1;
    hold.j0 = j0;
    hold.j1 = j1;
  }

  /** The body of `hold` is gone. */
  drop(hold: GroundHold): void {
    if (hold.laying === this.laying) {
      for (let i = hold.i0; i <= hold.i1; i++) for (let j = hold.j0; j <= hold.j1; j++) if (--this.tiles.get(tileKey(i, j))!.refs === 0) this.lift(tileKey(i, j));
    }
    hold.laying = -1;
  }

  /** The static boxes (`boxesOf`) of the `nth` tile under `hold`, a scene's all as its first; null past the last. */
  boxes(hold: GroundHold, nth: number): Float64Array | null {
    if (this.scene !== null) return nth === 0 ? this.scene : null;
    if (hold.laying !== this.laying) return null;
    const columns = hold.i1 - hold.i0 + 1;
    const j = hold.j0 + Math.floor(nth / columns);
    if (j > hold.j1) return null;
    const tile = this.tiles.get(tileKey(hold.i0 + (nth % columns), j))!;
    return (tile.boxes ??= boxesOf(this.R!, tile.solids.flatMap((at) => this.standing[at]!)));
  }

  /** The pieces of post `index` are out of the world, and what leant on them is woken. */
  breakPost(index: number): void {
    this.putPieces(index, false);
  }

  /** Broken post `index` is whole again: its pieces are in the world where a tile that has them is. */
  mendPost(index: number): void {
    if (this.broken.delete(index)) this.putPieces(index, true);
  }

  /** The pieces of prop `index` are in the world where a tile that has them is, or out of it; what leant on them is woken. */
  standProp(index: number, stands: boolean): void {
    if (this.absent.has(index) !== stands) return;
    if (stands) this.absent.delete(index);
    else this.absent.add(index);
    this.putPieces(index, stands);
  }

  private putPieces(index: number, stands: boolean): void {
    for (let at = 0; at < this.standing.length; at++) {
      if (this.solids![at]!.post !== index) continue;
      if (!stands) removeColliders(this.world!, this.standing[at]!);
      else if (this.refs[at]! > 0) solidInto(this.R!, this.world!, this.standing[at]!, this.solids![at]!);
      for (const tile of this.tiles.values()) if (tile.solids.includes(at)) tile.boxes = null;
    }
  }

  private take(i: number, j: number): void {
    const key = tileKey(i, j);
    const kept = this.tiles.get(key);
    if (kept !== undefined) {
      kept.refs++;
      return;
    }
    const tile: Tile = { floor: [], solids: this.touching.get(key) ?? NO_INDICES, boxes: null, refs: 1 };
    if (this.terrain) terrainInto(this.R!, this.world!, tile.floor, this.ground!, i, j);
    for (const at of tile.solids) {
      const solid = this.solids![at]!;
      if (this.refs[at]!++ === 0 && (solid.post === undefined || !(this.broken.has(solid.post) || this.absent.has(solid.post)))) solidInto(this.R!, this.world!, this.standing[at]!, solid);
    }
    this.tiles.set(key, tile);
  }

  private lift(key: number): void {
    const { floor, solids } = this.tiles.get(key)!;
    this.tiles.delete(key);
    removeColliders(this.world!, floor);
    for (const at of solids) if (--this.refs[at]! === 0) removeColliders(this.world!, this.standing[at]!);
  }
}
