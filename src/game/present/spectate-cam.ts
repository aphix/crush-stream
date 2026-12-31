import { hypot2, hypot3 } from "../kernel/physics-core.js";
import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { NO_FLOOR, type Ground } from "../world/ground.ts";
import { GROUND_PAINT_PREFABS, PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { propColliders, type Placed, type PropCollider } from "../world/placements.ts";
import { PATH_POINT } from "../world/path-grid.ts";
import { blankPoint, blankProjection, pointOn, projectPath, type Track, type TrackPath } from "../world/track.ts";
import { projectGrid, roadGrid, type RoadGrid } from "./road-grid.ts";
import { GANTRY_BEAM, RoadIndex, sampleAt, TUNNEL_SIDE } from "./track-mesh.ts";
import { TUNNEL_GAP } from "../world/constants.ts";
import { levelAt, sections } from "../world/track-sections.ts";
import { heightInto, PQ_SIZE, PQ_X, PQ_Y, PQ_Z } from "../world/surfaces.ts";
import { canopyOf, treeOf } from "./street-trees.ts";
import { pillarPieces } from "./track-structures.ts";
import { NEAR_BOX, NEAR_PAD, NEAR_X0, NEAR_X1, NEAR_Z0, NEAR_Z1, PROBE, PROBE_PAD, PROBE_X, PROBE_Y, PROBE_Z, RAY, RAY_FROM, RAY_PAD, RAY_T, RAY_TO, RAY_VX, RAY_VY, RAY_VZ, RAY_X, RAY_Y, RAY_Z } from "./sight-scratch.ts";
import { BELT_Y } from "./ragdoll-proxy.ts";

/**
 * Spectator cams beyond the chase views: the trackside cinematic (a fixed eye ahead of the car that tracks it past, then cuts
 * to the next spot) and the dutch wheel-well mount. No randomness: a shot follows from the car poses, the scene and the rig's
 * own counters. All sight-line work runs when a shot is picked, never per frame.
 */

/** A solid the cinematic eye may not stand in or look through: a yawed box (or upright cylinder, r = hx) over [y0, y1]. `hollow`: a house one can walk into, whose walls are solids of their own; it is none to a camera whose subject is inside. */
export type Occluder = { x: number; z: number; cos: number; sin: number; hx: number; hz: number; circle: boolean; y0: number; y1: number; hollow: boolean };

/** Box local x = (cos yaw, −sin yaw), local z = (sin yaw, cos yaw): the props' and the jersey slab's frame. */
export function occluder(x: number, z: number, yaw: number, hx: number, hz: number, circle: boolean, y0: number, y1: number): Occluder {
  return { x, z, cos: Math.cos(yaw), sin: Math.sin(yaw), hx, hz, circle, y0, y1, hollow: false };
}

/** The cars' solids reach this far (m) under their origin. */
const CAR_SIGHT_BELOW = 0.3;
/**
 * Every visible car but `except` (not vaporized) into `occ` as the solids the eye may not stand in or look through: its body
 * (the `frame.half` footprint turned with its flat heading, up to the style's belt, where hoods and decks end) and its cabin
 * (the greenhouse's span, up to the roof). A dummy flying over a hood is clear of it, as he is of the real car.
 */
export function addCars(occ: Occluder[], cars: readonly DeformableCar[], except: DeformableCar | null): void {
  for (const c of cars) {
    if (c === except || c.vaporized || !c.group.visible) continue;
    const p = c.group.position;
    const { half, comY } = c.frame;
    const cos = c.fwdFlat.z;
    const sin = c.fwdFlat.x;
    occ.push({ x: p.x, z: p.z, cos, sin, hx: half.x, hz: half.z, circle: false, y0: p.y - CAR_SIGHT_BELOW, y1: p.y + (c.style.proxyBelt ?? BELT_Y), hollow: false });
    const back = c.style.rearGlass.base[1];
    const front = c.style.windshield.base[1];
    const mid = (back + front) / 2;
    occ.push({ x: p.x + sin * mid, z: p.z + cos * mid, cos, sin, hx: half.x, hz: (front - back) / 2, circle: false, y0: p.y - CAR_SIGHT_BELOW, y1: p.y + comY + half.y, hollow: false });
  }
}

/** `s` with every visible car (not vaporized) as its tight box (its `frame.half` footprint turned with its flat heading, ground to roof): what a crash cam's eye is picked against (`carsBlock`), at the poses of the pick. */
export function withCars(s: Sight, cars: readonly DeformableCar[]): Sight {
  const boxes: Occluder[] = [];
  for (const c of cars) {
    if (c.vaporized || !c.group.visible) continue;
    const p = c.group.position;
    const h = c.frame.half;
    boxes.push({ x: p.x, z: p.z, cos: c.fwdFlat.z, sin: c.fwdFlat.x, hx: h.x, hz: h.z, circle: false, y0: p.y, y1: p.y + 2 * h.y, hollow: false });
  }
  return { ...s, cars: boxes };
}

/** The scene's solids, as the cinematic eye sees them. */
export type Sight = {
  /** Terrain, roads and bridge decks: below a surface (within its slab) is solid. */
  ground: Ground;
  /** The race loop (walls, tunnels; the eye goes ahead along it), or null off a race (ahead along the car's travel). */
  path: TrackPath | null;
  /** Race wall height (m) above the road. */
  wallTop: number;
  /** The derby arena's wall radius (m) the eye stays inside (derby); Infinity elsewhere. */
  rim: number;
  occ: readonly Occluder[];
  /**
   * The cars' tight boxes (`withCars`), for a crash cam's eye (`carsBlock`): none (unset) where the cars are already in `occ`
   * (the spectator rigs, as cylinders). The eye may not stand inside one, nor have one on its line to the point it films.
   */
  cars?: readonly Occluder[];
  /** Where `solid` starts its road projection (`roadGrid`); unset: from the whole path. */
  grid?: RoadGrid;
  /** `occ` as arrays (`footprintsOf`), for `gather`: valid only while its `occ` is this sight's (a copy or a filter of `occ` is scanned object by object). */
  feet?: Footprints;
  /** The street trees' lumps of leaves (`LEAF_FLOATS` each: middle x, y, z, radius across and up, m): no solid, but a still eye does not stand in them or right behind them (`inLeaves`). Unset: none. */
  leaves?: Float64Array;
};

export const CINE = {
  /** The eye stands this many seconds of the car's speed ahead, clamped (m): along the course, or along the travel off a race. */
  leadTime: 3,
  lead: [20, 90],
  leadOff: [8, 30],
  /** Lead fractions tried in order when a spot is blocked. */
  leadTry: [1, 0.65, 1.4, 0.4],
  /** Eye heights above the ground (m): about ground level to 3 × the car's height (1.36 m). */
  heights: [0.6, 1.5, 2.8, 4.1],
  /** Off a race: eye this far (m) to the side of the travel line. */
  sideOff: [3.5, 7],
  /** Clearance (m) the eye keeps from every solid, and the sight-line sample step (m). */
  pad: 0.5,
  step: 0.5,
  /** Sight lines stop this short (m) of the car: it may be touching a wall or a cone itself. */
  stop: 1.5,
  /** Aim this high (m) over the car's ground point. */
  aimUp: 0.7,
  /** Cut to the next spot this long (s) after the car passes the eye, after `maxShot` s, or past `lose` m. */
  after: 0.8,
  maxShot: 7,
  lose: 140,
  /** A car that turned off its straight way is looked for every `look` s; behind a solid for `hidden` s it has left the shot. */
  look: 0.2,
  hidden: 0.4,
  /** No clear spot: the old shot holds and the pick retries after this many seconds. */
  retry: 0.4,
  /** A search gives up (no clear spot: the old shot holds, or the chase) after this many spots that reached a sight line. */
  tries: 40,
  /** Sight-line samples a search spends per frame before it pauses (a call's first line always runs, ≤ `LINE_SAMPLES`); each candidate spot also costs `SPOT_COST`. */
  perFrame: 400,
  /** Lens (deg): `frame` m across the car at its range, clamped. */
  fov: [18, 60],
  frame: 6,
};

const raceSights = new WeakMap<Track, Sight>();

/**
 * The course's solids at their drawn size (the props' collider pieces, the start gantry's legs, bridge pillars); cached per track.
 * A round prop keeps 0.45 m at least, for a lamp's head and arm or a trunk's bark. A prop with no collider (the gantry) is its size box, but paint on the ground (a crossing, a manhole) is no solid at all.
 */
export function raceSight(track: Track, placed: readonly Placed[]): Sight {
  const hit = raceSights.get(track);
  if (hit) return hit;
  const occ = propColliders(placed).map((c) => {
    const r = Math.max(c.hx, 0.45);
    return c.kind === "circle" ? occluder(c.x, c.z, c.yaw, r, r, true, c.base, c.top) : occluder(c.x, c.z, c.yaw, c.hx, c.hz, false, c.base, c.top);
  });
  for (const p of placed) {
    const spec = PREFABS[p.prefab];
    if (spec.collider.length > 0 || GROUND_PAINT_PREFABS.has(p.prefab)) continue;
    const size = occluder(p.x, p.z, p.yaw, (spec.size[0] * p.sx) / 2, (spec.size[2] * p.sz) / 2, false, p.y, p.y + spec.size[1] * p.sy);
    size.hollow = p.prefab === PREFAB.buildingShell;
    occ.push(size);
  }
  for (const { x0, z0, x1, z1, y0, y1 } of track.json.environment.eyeWalls) occ.push(occluder((x0 + x1) / 2, (z0 + z1) / 2, 0, (x1 - x0) / 2, (z1 - z0) / 2, false, y0, y1));
  // Start gantry legs (art only, `TrackArt`): just past each side's wall line.
  const path = track.path;
  const ground = track.ground();
  const pt = pointOn(path, 0, blankPoint());
  for (const lat of [pt.half + path.runL[0]! + 1.2, -(pt.half + path.runR[0]! + 1.2)]) {
    const x = pt.x + pt.tz * lat;
    const z = pt.z - pt.tx * lat;
    const y = ground.heightAt(x, z, pt.y);
    occ.push(occluder(x, z, 0, 0.6, 0.6, false, y, y + GANTRY_BEAM + 0.5));
  }
  // Bridge pillars and pier caps, as `TrackArt` builds them (their bounding boxes).
  const paths = track.paths();
  const index = new RoadIndex(paths);
  const box = new THREE.Box3();
  for (const p of paths) {
    if (!p.deck.includes(1)) continue;
    for (const [geo] of pillarPieces(p, sections(p, 0), ground, index)) {
      geo.computeBoundingBox();
      box.copy(geo.boundingBox!);
      geo.dispose();
      occ.push(occluder((box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2, 0, (box.max.x - box.min.x) / 2, (box.max.z - box.min.z) / 2, false, box.min.y, box.max.y));
    }
  }
  const sight: Sight = { ground, path, wallTop: track.json.road.wallHeight, rim: Infinity, occ, grid: roadGrid(path), feet: footprintsOf(occ) };
  const leaves = placed.flatMap((p) => {
    const tree = treeOf(p);
    if (tree === null) return [];
    const cos = Math.cos(p.yaw + tree.yaw) * tree.scale;
    const sin = Math.sin(p.yaw + tree.yaw) * tree.scale;
    return canopyOf(tree.kind).flatMap(([x, y, z, rx, ry, rz]) => [p.x + x * cos + z * sin, p.y + y * tree.scale, p.z - x * sin + z * cos, Math.max(rx, rz) * tree.scale, ry * tree.scale]);
  });
  if (leaves.length > 0) sight.leaves = Float64Array.from(leaves);
  raceSights.set(track, sight);
  return sight;
}

/** The posts among `colliders` (`propColliders` of the placements `sight` was made of, whose solids its `occ` starts with) hide what is behind them, but for the broken ones (`knocked`, by placement), which are parked as `boxHit` reads it. */
export function sightPosts(sight: Sight, colliders: readonly PropCollider[], knocked: Uint8Array): void {
  for (let k = 0; k < colliders.length; k++) {
    const c = colliders[k]!;
    if (c.post !== undefined) sight.occ[k]!.y0 = knocked[c.index] === 1 ? Infinity : c.base;
  }
}

const _proj = blankProjection();
const _pt = blankPoint();
const _near: Occluder[] = [];
/** `solidAt`'s ground query: the point goes in and the height comes back in a typed array, so no double is boxed across the call. */
const _ground = new Float64Array(PQ_SIZE);

/** True when (x, y, z) is within `pad` of a solid. `occ`: the occluders to test (`gather`ed near a sight line). `terrain` false skips the hill / road-bed / deck test (a spot's side samples may stand beside a bank). */
export function solid(s: Sight, x: number, y: number, z: number, pad: number, occ: readonly Occluder[] = s.occ, terrain = true): boolean {
  PROBE[PROBE_X] = x;
  PROBE[PROBE_Y] = y;
  PROBE[PROBE_Z] = z;
  PROBE[PROBE_PAD] = pad;
  return solidAt(s, occ, terrain);
}

/** Per path: whether any of its nodes has a wall or a tunnel, the only things `solidAt` reads from the road projection. */
const pathBounds = new WeakMap<TrackPath, boolean>();

function boundsOf(p: TrackPath): boolean {
  let bounded = pathBounds.get(p);
  if (bounded === undefined) {
    bounded = false;
    for (let k = 0; k < p.count && !bounded; k++) bounded = p.tunnel[k] !== 0 || p.wallL[k] !== 0 || p.wallR[k] !== 0;
    pathBounds.set(p, bounded);
  }
  return bounded;
}

/** `solid` at the point and clearance in `PROBE`. */
export function solidAt(s: Sight, occ: readonly Occluder[], terrain: boolean): boolean {
  const x = PROBE[PROBE_X]!;
  const y = PROBE[PROBE_Y]!;
  const z = PROBE[PROBE_Z]!;
  const pad = PROBE[PROBE_PAD]!;
  // In a hill or a road's bed, or in a bridge deck's slab (the surface within `STEP_UP` over the point).
  if (terrain) {
    _ground[PQ_X] = x;
    _ground[PQ_Z] = z;
    _ground[PQ_Y] = y + pad;
    heightInto(s.ground, _ground);
    if (y < _ground[PQ_Y]! + pad) return true;
  }
  if (x * x + z * z > (s.rim - pad) ** 2) return true;
  const p = s.path;
  if (p && boundsOf(p)) {
    PATH_POINT[0] = x;
    PATH_POINT[1] = z;
    projectGrid(s.grid, p, _proj);
    const k = _proj.k;
    const lat = _proj.lateral;
    const left = lat > 0;
    const over = Math.abs(lat) - p.half[k]! - (left ? p.runL[k]! : p.runR[k]!);
    // The road's level is asked for last: the call boxes its doubles, and few samples stand by a roof or a wall.
    // A tunnel's rock past its inner face, or its roof.
    if (p.tunnel[k] && over < 30 && (over > TUNNEL_GAP - pad || y > levelAt(p, k, lat) + TUNNEL_SIDE - pad)) return true;
    // In a wall, or low behind it (so a sight line that leaves the corridor under the wall top is blocked).
    if ((left ? p.wallL[k] : p.wallR[k]) && over > -pad && over < 3 && y < levelAt(p, k, lat) + s.wallTop + pad) return true;
  }
  for (let i = 0; i < occ.length; i++) if (probeIn(occ[i]!)) return true;
  return false;
}

/** The point in `PROBE` is within its pad of occluder `o`; an occluder parked at `y0` = Infinity is never. */
export function probeIn(o: Occluder): boolean {
  const y = PROBE[PROBE_Y]!;
  const pad = PROBE[PROBE_PAD]!;
  if (y < o.y0 - pad || y > o.y1 + pad) return false;
  const ex = PROBE[PROBE_X]! - o.x;
  const ez = PROBE[PROBE_Z]! - o.z;
  if (o.circle) return ex * ex + ez * ez < (o.hx + pad) ** 2;
  return Math.abs(ex * o.cos - ez * o.sin) < o.hx + pad && Math.abs(ex * o.sin + ez * o.cos) < o.hz + pad;
}

/** A chase eye is pulled in at most this far (m) toward its subject, and bisected to 1 / 2^`PULL_BISECT` m. */
const PULL_MAX = 6;
const PULL_BISECT = 6;
/** The pull-in eases back out at this rate (1/s) once the way is clear. */
const PULL_OMEGA = 8;

function eyeSolid(s: Sight, eye: Vec3, dir: Vec3, d: number): boolean {
  return solid(s, eye.x + dir.x * d, eye.y + dir.y * d, eye.z + dir.z * d, CINE.pad);
}

/**
 * How far (m, at most `PULL_MAX`) a chase `eye` must move along `dir` (unit: its view) to stand `CINE.pad` clear of every
 * solid: 0 at one solid test when it already does. The first clear metre, bisected to 1.6 cm, so the distance changes
 * smoothly (whole metres popped the eye a metre in one frame).
 */
function pullIn(s: Sight, eye: Vec3, dir: Vec3): number {
  if (!eyeSolid(s, eye, dir, 0)) return 0;
  let hi = 1;
  while (hi < PULL_MAX && eyeSolid(s, eye, dir, hi)) hi++;
  if (eyeSolid(s, eye, dir, hi)) return PULL_MAX;
  let lo = hi - 1;
  for (let i = 0; i < PULL_BISECT; i++) {
    const mid = (lo + hi) / 2;
    if (eyeSolid(s, eye, dir, mid)) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * The pull-in of `ShotCam` (the Auto and reel chase; the driven and followed chase use `EyeClear`): an eye
 * inside a solid moves in along its view to stand clear (`pullIn`) at once, and eases back out (`PULL_OMEGA`) once the way is
 * clear unless the eased eye would stand in a solid, so it never shows inside one and never pops by whole metres.
 */
export class EyePull {
  /** How far (m) the eye is pulled in now. */
  private d = 0;

  reset(): void {
    this.d = 0;
  }

  /**
   * Move `eye` in along `dir` (unit, its view) past `s`'s solids, `dt` s after the last call. `dt` Infinity: no easing, so
   * the eye depends on where it stands alone (a reel's camera depends only on the poses, never on frame times).
   */
  apply(s: Sight, eye: THREE.Vector3, dir: THREE.Vector3, dt: number): void {
    let d = pullIn(s, eye, dir);
    if (d < this.d) {
      const e = d + (this.d - d) * Math.exp(-PULL_OMEGA * dt);
      if (e > d && e > 0.01 && !eyeSolid(s, eye, dir, e)) d = e;
    }
    this.d = d;
    eye.addScaledVector(dir, d);
  }
}

/** A static list of occluders as arrays, centre and footprint radius each: the scan `gather` makes every frame then walks no objects. */
type Footprints = { readonly occ: readonly Occluder[]; readonly x: Float64Array; readonly z: Float64Array; readonly r: Float64Array };

/** The radius of the circle about `o`'s centre that holds its footprint (m). */
function reachOf(o: Occluder): number {
  return o.circle ? o.hx : hypot2(o.hx, o.hz);
}

function footprintsOf(occ: readonly Occluder[]): Footprints {
  return { occ, x: Float64Array.from(occ, (o) => o.x), z: Float64Array.from(occ, (o) => o.z), r: Float64Array.from(occ, reachOf) };
}

/** A round prop narrower than this (half-width, m) hides nothing from an eye: a lamp or a trunk, whose collider is padded past what is drawn (`raceSight`). */
const THIN_PROP_M = 1;
const hidingSights = new WeakMap<Sight, Sight>();

/** `s` with only the solids that can hide a car (`CarCover`): the thin round props are left out. Cached per sight. */
export function hidingSight(s: Sight): Sight {
  let hit = hidingSights.get(s);
  if (hit === undefined) {
    const occ = s.occ.filter((o) => !o.circle || o.hx >= THIN_PROP_M);
    hit = { ...s, occ, feet: footprintsOf(occ) };
    hidingSights.set(s, hit);
  }
  return hit;
}

/** `_near` = the occluders whose footprint, grown by `pad`, can reach the flat box around a→b. */
export function gather(s: Sight, ax: number, az: number, bx: number, bz: number, pad: number): Occluder[] {
  NEAR_BOX[NEAR_X0] = Math.min(ax, bx);
  NEAR_BOX[NEAR_X1] = Math.max(ax, bx);
  NEAR_BOX[NEAR_Z0] = Math.min(az, bz);
  NEAR_BOX[NEAR_Z1] = Math.max(az, bz);
  NEAR_BOX[NEAR_PAD] = pad;
  return gatherIn(s);
}

/** `gather` over the box and pad in `NEAR_BOX`. */
export function gatherIn(s: Sight): Occluder[] {
  const x0 = NEAR_BOX[NEAR_X0]!;
  const x1 = NEAR_BOX[NEAR_X1]!;
  const z0 = NEAR_BOX[NEAR_Z0]!;
  const z1 = NEAR_BOX[NEAR_Z1]!;
  const pad = NEAR_BOX[NEAR_PAD]!;
  // Index writes and one length at the end: emptying the array first would drop its store, regrown every call.
  let kept = 0;
  const f = s.feet?.occ === s.occ ? s.feet : null;
  if (f !== null) {
    const { x, z, r } = f;
    for (let i = 0; i < x.length; i++) {
      const e = r[i]! + pad;
      if (x[i]! + e > x0 && x[i]! - e < x1 && z[i]! + e > z0 && z[i]! - e < z1) _near[kept++] = f.occ[i]!;
    }
    _near.length = kept;
    return _near;
  }
  const occ = s.occ;
  for (let i = 0; i < occ.length; i++) {
    const o = occ[i]!;
    const e = reachOf(o) + pad;
    if (o.x + e > x0 && o.x - e < x1 && o.z + e > z0 && o.z - e < z1) _near[kept++] = o;
  }
  _near.length = kept;
  return _near;
}

/** Most sight-line samples a line takes: longer lines sample coarser, with a wider half-step margin. */
const LINE_SAMPLES = 80;
/**
 * Sight from a to b up to `CINE.stop` m short of b: samples every `CINE.step` m (stretched to `len / LINE_SAMPLES` on a
 * line longer than that, so a 90 m line costs 80 tests, not 180), each kept half a step clear of every solid, so the
 * line between two samples can't clip a corner and a solid on the line is always met. Returns the samples taken, negated when one was solid.
 */
export function sightLine(s: Sight, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = hypot3(dx, dy, dz);
  const step = sampleStep(len);
  const pad = step / 2;
  const occ = gather(s, ax, az, bx, bz, pad);
  let n = 0;
  for (let d = step; d < len - CINE.stop + step; d += step) {
    const f = d / len;
    n++;
    if (solid(s, ax + dx * f, ay + dy * f, az + dz * f, pad, occ)) return -n;
  }
  return n;
}

/** Metres between the samples `sightLine` takes along a line of length `len`. */
function sampleStep(len: number): number {
  return Math.max(CINE.step, len / LINE_SAMPLES);
}

/** The samples `sightLine` takes along a line of length `len`. */
function lineSamples(len: number): number {
  return Math.max(0, Math.ceil((len - CINE.stop) / sampleStep(len)));
}

/** The occluder that `sightLine`'s sample `n` from a to b stands in; null where it is the ground, a wall or nothing. */
export function sightBlocker(s: Sight, ax: number, ay: number, az: number, bx: number, by: number, bz: number, n: number): Occluder | null {
  const len = hypot3(bx - ax, by - ay, bz - az);
  const step = sampleStep(len);
  const f = (n * step) / len;
  const occ = gather(s, ax, az, bx, bz, step / 2);
  PROBE[PROBE_X] = ax + (bx - ax) * f;
  PROBE[PROBE_Y] = ay + (by - ay) * f;
  PROBE[PROBE_Z] = az + (bz - az) * f;
  PROBE[PROBE_PAD] = step / 2;
  for (let i = 0; i < occ.length; i++) if (probeIn(occ[i]!)) return occ[i]!;
  return null;
}

/** How many samples either side of the one that met a solid are looked at for it again: the eye and the point move a sample or two between frames. */
const SLID = 2;
const NO_OCCLUDERS: readonly Occluder[] = [];

/** The sample of `sightLine`'s from a to b that stands in `o` (null: in the ground or a wall), looked for from the `n`th outward; 0 when none of those does. One is all it takes for that line to be blocked. */
export function sightMeets(s: Sight, o: Occluder | null, ax: number, ay: number, az: number, bx: number, by: number, bz: number, n: number): number {
  const len = hypot3(bx - ax, by - ay, bz - az);
  const step = sampleStep(len);
  const last = lineSamples(len);
  for (let j = 0; j <= 2 * SLID; j++) {
    const k = j % 2 === 0 ? n - j / 2 : n + (j + 1) / 2;
    if (k < 1 || k > last) continue;
    const f = (k * step) / len;
    PROBE[PROBE_X] = ax + (bx - ax) * f;
    PROBE[PROBE_Y] = ay + (by - ay) * f;
    PROBE[PROBE_Z] = az + (bz - az) * f;
    PROBE[PROBE_PAD] = step / 2;
    if (o === null ? solidAt(s, NO_OCCLUDERS, true) : probeIn(o)) return k;
  }
  return 0;
}

/** Every camera cut passes `clearSpot` and the predicted sight (`aheadPoints`) before it takes the shot. */
export const CLEAR = {
  /** `clearSpot`: samples this far (m) out of the spot, in `FLAT` directions round it, straight up and straight down. */
  radius: 2,
  /** The spot and each sample keep this far (m) from every solid; the spot itself over the ground too. */
  pad: 0.25,
  /** The target is sampled every `every` s over the shot's horizon (at most `most` times), after its place now: a gap this short keeps a crest or a corner from hiding the car between two samples. */
  every: 0.5,
  most: 8,
};
/** Flat sample directions: 30° apart, so a face at least 0.25 m thick within 1.9 m of the spot is always reached. */
const FLAT = 12;
const RING = Array.from({ length: FLAT }, (_, i) => [Math.cos((i * 2 * Math.PI) / FLAT), Math.sin((i * 2 * Math.PI) / FLAT)] as const);
/** What `clearSpot` costs a search budget: its solid tests (about one sight-line sample each). */
export const CLEAR_COST = FLAT + 3;
/** What a candidate spot's cheap checks (ground height, solid) cost a search budget, in sight-line samples: measured at about 20 µs each, a search tries up to 160 of them. */
const SPOT_COST = 20;

/**
 * True when a camera at (x, y, z) has `radius` m (2) of room: the spot is out of every solid and over the ground,
 * and so are the samples `radius` out round it, above it (a deck, a roof of rock) and below it (a roof or prop it
 * hovers over). The side samples skip the terrain test, so a spot beside a bank is fine; walls count, so a spot
 * hugging one (or behind one, low) is not. Cheap: the occluders near the spot are gathered once, ~15 solid tests.
 */
export function clearSpot(s: Sight, x: number, y: number, z: number, radius: number = CLEAR.radius): boolean {
  const pad = CLEAR.pad;
  const occ = gather(s, x - radius, z - radius, x + radius, z + radius, pad);
  if (solid(s, x, y, z, pad, occ)) return false;
  for (const [c, n] of RING) if (solid(s, x + c * radius, y, z + n * radius, pad, occ, false)) return false;
  return !solid(s, x, y + radius, z, pad, occ) && !solid(s, x, y - radius, z, pad, occ, false);
}

/**
 * True when a crash cam's `eye` is in a car's tight box (`s.cars`, grown by `CLEAR.pad`; above or below it is clear) or a
 * car's box stands on the straight line from `eye` to `target` (up to `CINE.stop` m short of it: the cars it films touch the
 * point itself). The line is clipped to each box's footprint and height: a car over or under the line's height is no wall.
 * A pure function of the boxes, the eye and the point; none when the sight has no `cars`.
 */
export function carsBlock(s: Sight, eye: Vec3, target: Vec3): boolean {
  const boxes = s.cars;
  if (!boxes) return false;
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  const len = hypot3(dx, dy, dz);
  const end = len > CINE.stop ? (len - CINE.stop) / len : 0;
  PROBE[PROBE_X] = eye.x;
  PROBE[PROBE_Y] = eye.y;
  PROBE[PROBE_Z] = eye.z;
  PROBE[PROBE_PAD] = CLEAR.pad;
  for (const o of boxes) {
    if (probeIn(o)) return true;
    if (end !== 0 && boxEntry(o, eye.x, eye.y, eye.z, dx, dy, dz, 0, end, 0) !== Infinity) return true;
  }
  return false;
}

const _slab = new Float64Array(5);
const SLAB_FROM = 0;
const SLAB_TO = 1;
const SLAB_AT = 2;
const SLAB_WAY = 3;
const SLAB_HALF = 4;

/** The first `t` in [`from`, `to`] at which (x, y, z) + t (vx, vy, vz) is within `pad` of box `o` (its circle flag ignored); Infinity when none is, or `o` is parked. */
function boxEntry(o: Occluder, x: number, y: number, z: number, vx: number, vy: number, vz: number, from: number, to: number, pad: number): number {
  RAY[RAY_X] = x;
  RAY[RAY_Y] = y;
  RAY[RAY_Z] = z;
  RAY[RAY_VX] = vx;
  RAY[RAY_VY] = vy;
  RAY[RAY_VZ] = vz;
  RAY[RAY_FROM] = from;
  RAY[RAY_TO] = to;
  RAY[RAY_PAD] = pad;
  boxHit(o);
  return RAY[RAY_T]!;
}

/** `boxEntry` for the line in `RAY`, its `t` into `RAY[RAY_T]`: true when the line meets the box. */
export function boxHit(o: Occluder): boolean {
  RAY[RAY_T] = Infinity;
  if (o.y0 === Infinity) return false;
  const pad = RAY[RAY_PAD]!;
  const vx = RAY[RAY_VX]!;
  const vz = RAY[RAY_VZ]!;
  const ex = RAY[RAY_X]! - o.x;
  const ez = RAY[RAY_Z]! - o.z;
  _slab[SLAB_FROM] = RAY[RAY_FROM]!;
  _slab[SLAB_TO] = RAY[RAY_TO]!;
  _slab[SLAB_AT] = ex * o.cos - ez * o.sin;
  _slab[SLAB_WAY] = vx * o.cos - vz * o.sin;
  _slab[SLAB_HALF] = o.hx + pad;
  slab();
  _slab[SLAB_AT] = ex * o.sin + ez * o.cos;
  _slab[SLAB_WAY] = vx * o.sin + vz * o.cos;
  _slab[SLAB_HALF] = o.hz + pad;
  slab();
  _slab[SLAB_AT] = RAY[RAY_Y]! - (o.y0 + o.y1) / 2;
  _slab[SLAB_WAY] = RAY[RAY_VY]!;
  _slab[SLAB_HALF] = (o.y1 - o.y0) / 2 + pad;
  slab();
  if (_slab[SLAB_FROM]! > _slab[SLAB_TO]!) return false;
  RAY[RAY_T] = _slab[SLAB_FROM]!;
  return true;
}

/** Narrows `_slab`'s share of a line (from, to) to where its coordinate `at + t way` lies within ±`half`. */
function slab(): void {
  const p = _slab[SLAB_AT]!;
  const v = _slab[SLAB_WAY]!;
  const half = _slab[SLAB_HALF]!;
  if (Math.abs(v) < 1e-12) {
    if (Math.abs(p) > half) _slab[SLAB_TO] = -1;
    return;
  }
  const a = (-half - p) / v;
  const b = (half - p) / v;
  _slab[SLAB_FROM] = Math.max(_slab[SLAB_FROM]!, Math.min(a, b));
  _slab[SLAB_TO] = Math.min(_slab[SLAB_TO]!, Math.max(a, b));
}

type Vec3 = { x: number; y: number; z: number };

/**
 * Where the target (tx, ty, tz) moving at (vx, vz) will be over `horizon` s, sampled every `CLEAR.every` s (into `out`
 * as x, y, z triples; the first is the target now). Straight on its velocity in the open; along the course at the
 * same speed on one (a bend or a street corner would put a straight line through the infield or a building), at the
 * same lateral offset and height over the road. A sample no car could stand at (off the ground, inside a solid) is
 * dropped. Returns the samples kept.
 */
export function aheadPoints(s: Sight, tx: number, ty: number, tz: number, vx: number, vz: number, horizon: number, out: Float64Array, hint = -1): number {
  const speed = hypot2(vx, vz);
  const steps = speed * horizon < 1 ? 0 : Math.min(CLEAR.most, Math.max(1, Math.ceil(horizon / CLEAR.every)));
  const path = s.path;
  let s0 = 0;
  let dir = 1;
  let lat = 0;
  let dy = 0;
  if (path && steps > 0) {
    projectPath(path, tx, tz, hint, _proj);
    s0 = _proj.s;
    lat = _proj.lateral;
    if (vx * path.tx[_proj.k]! + vz * path.tz[_proj.k]! < 0) dir = -1;
    dy = ty - pointOn(path, s0, _pt).y;
  }
  const g0 = s.ground.heightAt(tx, tz, ty + 1);
  out[0] = tx;
  out[1] = ty;
  out[2] = tz;
  let n = 1;
  for (let i = 1; i <= steps; i++) {
    const t = (horizon * i) / steps;
    let x = tx + vx * t;
    let z = tz + vz * t;
    let y: number;
    if (path) {
      pointOn(path, s0 + dir * speed * t, _pt);
      x = _pt.x + _pt.tz * lat;
      z = _pt.z - _pt.tx * lat;
      y = _pt.y + dy;
    } else {
      const g = s.ground.heightAt(x, z, ty + 1);
      if (g === NO_FLOOR) continue;
      y = g0 === NO_FLOOR ? ty : g + (ty - g0);
    }
    if (solid(s, x, y, z, 0)) continue;
    out[3 * n] = x;
    out[3 * n + 1] = y;
    out[3 * n + 2] = z;
    n++;
  }
  return n;
}

/**
 * The sight lines from one eye to the places a target will be (`aheadPoints`, into `points`), checked over several calls:
 * `start` (or `begin`), then `run` with a budget of samples until it answers. A line is never cut short, and a call goes
 * past its budget only by the first line it runs (at most `LINE_SAMPLES`). No allocation.
 */
/**
 * Floats a lump of leaves takes in `Sight.leaves`, the share of a lump's radii within which its leaves cover a lens, and how far (m) before a still eye that is asked too. Read off a crash's shots at a
 * street tree: from 0.68 of the radii out the leaves only fringe the picture, at 0.19 they are all of it; refusing the fringe too left the crash cam the low far spots only.
 */
const LEAF_FLOATS = 5;
const LEAF_CORE = 0.6;
const LEAVES_BEFORE = 1;

/** The first place a spot must see, as `inLeaves` takes it. */
const _toward = new THREE.Vector3();

/** Whether an eye at `eye` looking at `target` stands deep in leaves, or has them so on the first `ahead` m of its line there. */
export function inLeaves(s: Sight, eye: Vec3, target: Vec3, ahead = LEAVES_BEFORE): boolean {
  const { leaves } = s;
  if (leaves === undefined) return false;
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  const most = Math.min(1, ahead / (hypot3(dx, dy, dz) || 1));
  for (let at = 0; at < leaves.length; at += LEAF_FLOATS) {
    // The lump as a ball of radius 1, the line stretched along with it: how near it comes to the middle.
    const across = leaves[at + 3]! * LEAF_CORE;
    const up = leaves[at + 4]! * LEAF_CORE;
    const x = (eye.x - leaves[at]!) / across;
    const y = (eye.y - leaves[at + 1]!) / up;
    const z = (eye.z - leaves[at + 2]!) / across;
    const vx = dx / across;
    const vy = dy / up;
    const vz = dz / across;
    const u = Math.max(0, Math.min(most, -(x * vx + y * vy + z * vz) / (vx * vx + vy * vy + vz * vz || 1)));
    if ((x + vx * u) ** 2 + (y + vy * u) ** 2 + (z + vz * u) ** 2 < 1) return true;
  }
  return false;
}

export class SightLines {
  readonly points = new Float64Array(3 * (CLEAR.most + 1));
  readonly eye = new THREE.Vector3();
  /** Samples the last `run` took (the search budgets count them). */
  spent = 0;
  private s: Sight | null = null;
  private n = 0;
  private i = 0;

  /** Lines are being checked: `start` ran and `run` has not answered yet. */
  get active(): boolean {
    return this.n > 0;
  }

  /** Check the lines from (x, y, z) to the first `n` (1 or more) `points`, in `s`. */
  start(s: Sight, x: number, y: number, z: number, n: number): void {
    this.s = s;
    this.eye.set(x, y, z);
    this.n = n;
    this.i = 0;
  }

  /** `camUsable`'s question, begun: false when `eye` has no room (`clearSpot`; costs `CLEAR_COST`) or a car's box holds it or stands on its line to `target` (`carsBlock`), else its lines are started. */
  begin(s: Sight, eye: Vec3, target: Vec3, vel: Vec3, horizon: number, leafless = LEAVES_BEFORE): boolean {
    if (!clearSpot(s, eye.x, eye.y, eye.z) || carsBlock(s, eye, target) || inLeaves(s, eye, target, leafless)) return false;
    this.start(s, eye.x, eye.y, eye.z, aheadPoints(s, target.x, target.y, target.z, vel.x, vel.z, horizon, this.points));
    return true;
  }

  /** Drop the check in progress. */
  cancel(): void {
    this.n = 0;
    this.s = null;
  }

  /**
   * Check lines until one is blocked, all are clear, or the next line would take the call past `budget` samples ("more":
   * call again to go on with it). A call's first line always runs, so a line dearer than the budget still gets done.
   */
  run(budget: number): "clear" | "blocked" | "more" {
    this.spent = 0;
    const e = this.eye;
    while (this.i < this.n) {
      const k = 3 * this.i;
      const x = this.points[k]!;
      const y = this.points[k + 1]!;
      const z = this.points[k + 2]!;
      if (this.spent > 0 && this.spent + lineSamples(hypot3(x - e.x, y - e.y, z - e.z)) > budget) return "more";
      this.i++;
      const r = sightLine(this.s!, e.x, e.y, e.z, x, y, z);
      this.spent += Math.abs(r);
      if (r < 0) {
        this.cancel();
        return "blocked";
      }
    }
    this.cancel();
    return "clear";
  }
}

const _lines = new SightLines();

/**
 * The one question a camera cut (and a held shot, re-asked as it plays) answers: is `eye` clear (`clearSpot`) and
 * does it see `target` (the point it aims at) now and every `CLEAR.every` s over the next `horizon` s at its
 * velocity `vel` (`aheadPoints`; `vel.y` is ignored)? Walls, barriers, buildings, props and the other cars in `s` all
 * block. ~15 + (up to 9 sight lines) solid tests. A search that must not hitch asks it in slices (`SightLines`).
 */
export function camUsable(s: Sight, eye: Vec3, target: Vec3, vel: Vec3, horizon: number): boolean {
  return _lines.begin(s, eye, target, vel, horizon, Infinity) && _lines.run(Infinity) === "clear";
}

/** Candidate spots per lead distance: two sides × two lateral offsets × the heights. */
const PER_LEAD = 4 * CINE.heights.length;
const SPOTS = CINE.leadTry.length * PER_LEAD;

/** What the trackside cam frames: a car, or anything with a ground position, velocity and flat heading (a thrown dummy). */
export type Subject = { group: { position: THREE.Vector3 }; velocity: THREE.Vector3; fwdFlat: THREE.Vector3 };

/**
 * A search for a fixed eye that films something moving: the spots of a list (`spotAt`) are tried in order until one is out of every solid,
 * has room round it (`clearSpot`) and sees its subject now and at its places over the shot. A search tries at most `CINE.tries` spots that got
 * as far as a sight line and resumes where the last call's budget ran out, so it never hitches a frame.
 */
export abstract class SpotSearch<S> {
  readonly eye = new THREE.Vector3();
  /** Searches finished so far: the order the next one tries its spots in follows from it. */
  picks = 0;
  /** The next spot the search in progress tries (0: none in progress), and how many it has sent to a sight line. */
  protected next = 0;
  private tried = 0;
  /** Flat travel direction at the pick: the subject has passed once it is beyond the eye's plane across it. */
  protected tx = 0;
  protected tz = 1;
  /** Sight-line samples tested so far (the search budget counts them). */
  private spent = 0;
  /** The spot being checked: its sight lines (they go on over several `pick` calls) and the travel direction there. */
  protected readonly lines = new SightLines();
  protected readonly spot = new THREE.Vector3();
  protected sx = 0;
  protected sz = 1;
  /** Metres of room a spot has (`clearSpot`). */
  private readonly room: number;

  constructor(room: number) {
    this.room = room;
  }

  /** Reads `subject` for this call of `pick`: how many spots its list has. */
  protected abstract open(s: Sight, subject: S): number;
  /** Spot `c` of the list into `spot`, the travel direction there into `sx`, `sz`; false when there is no such place. */
  protected abstract spotAt(s: Sight, c: number): boolean;
  /** The subject's places the spot last asked for must see, into `lines.points`: how many. */
  protected abstract places(s: Sight): number;
  /** A last word on a spot that sees them all. */
  protected accepts(_s: Sight): boolean {
    return true;
  }

  /** Drop the search in progress. */
  protected cancel(): void {
    this.next = 0;
    this.tried = 0;
    this.lines.cancel();
  }

  /**
   * Try the list's spots, resuming where the last call stopped, until `budget` sight-line samples are spent (a spot's sight lines go on
   * over the calls, one line at a time): "found" (sets `eye` and the pass plane), "none" when every spot is blocked, "more" when the
   * budget ran out first. No allocation.
   */
  pick(s: Sight, subject: S, budget = Infinity): "found" | "none" | "more" {
    const stop = this.spent + budget;
    const spots = this.open(s, subject);
    // A spot the last call left half-checked is finished first.
    if (this.lines.active) {
      const r = this.verify(s, stop);
      if (r !== "blocked") return r;
      this.next++;
    }
    for (; this.next < spots && this.spent < stop; this.next++) {
      this.spent += SPOT_COST;
      if (!this.spotAt(s, this.next)) continue;
      const { x, y, z } = this.spot;
      if (solid(s, x, y, z, CINE.pad)) continue;
      this.spent += CLEAR_COST;
      if (!clearSpot(s, x, y, z, this.room)) continue;
      const n = this.places(s);
      if (inLeaves(s, this.spot, _toward.fromArray(this.lines.points))) continue;
      // A search stops after `CINE.tries` spots that got as far as a sight line.
      if (this.tried >= CINE.tries) {
        this.next = spots;
        break;
      }
      this.tried++;
      this.lines.start(s, x, y, z, n);
      const r = this.verify(s, stop);
      if (r !== "blocked") return r;
    }
    if (this.next < spots) return "more";
    this.next = 0;
    this.tried = 0;
    this.picks++;
    return "none";
  }

  /** Check the started spot's sight lines with what is left of `stop`; all clear: the spot becomes the shot. */
  private verify(s: Sight, stop: number): "found" | "blocked" | "more" {
    const r = this.lines.run(stop - this.spent);
    this.spent += this.lines.spent;
    if (r !== "clear") return r;
    if (!this.accepts(s)) return "blocked";
    this.eye.copy(this.lines.eye);
    this.tx = this.sx;
    this.tz = this.sz;
    this.next = 0;
    this.tried = 0;
    this.picks++;
    return "found";
  }
}

/** The lens (deg) that shows `half` m either side of a point `range` m off, within `limits`. */
export function lensFor(half: number, range: number, limits: readonly number[]): number {
  return THREE.MathUtils.clamp(2 * THREE.MathUtils.radToDeg(Math.atan2(half, range)), limits[0]!, limits[1]!);
}

/** `camera` on a lens of `fov` deg. */
export function setFov(camera: THREE.PerspectiveCamera, fov: number): void {
  if (Math.abs(fov - camera.fov) <= 0.01) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
}

/**
 * Trackside cinematic: a fixed eye ahead of the car, between ground level and ~3 car heights, out of every solid
 * with `CLEAR.radius` m of room (`clearSpot`) and clear sight to the car now and at its places over the shot
 * (`aheadPoints`). It tracks the car until `CINE.after` s after it passes, then cuts to the next spot ahead. Picks
 * alternate sides and walk the heights, so shots vary. A search tries at most `CINE.tries` spots that got as far as a
 * sight line, and spends about `CINE.perFrame` sight-line samples a frame (the old shot holds meanwhile), so it never
 * hitches a frame.
 */
export class CineCam extends SpotSearch<Subject> {
  /** A shot is set up (false until the first clear pick). */
  has = false;
  private car: Subject | null = null;
  private readonly last = new THREE.Vector3();
  private age = 0;
  private past = 0;
  private wait = 0;
  private looked = 0;
  private hidden = 0;
  /** The car `open` read: where it is, its velocity, speed and travel; on a course its place along it, the way it goes and its path sample (-1 off one). */
  private readonly p = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private speed = 0;
  private wx = 0;
  private wz = 1;
  private s0 = 0;
  private dir = 1;
  private k0 = -1;
  private lead = 0;
  private share = 1;

  constructor() {
    super(CLEAR.radius);
  }

  /** Forget the shot; the next `update` picks one. `seed` restarts the pick counter (replays: same seed, same shots). */
  reset(seed = this.picks): void {
    this.has = false;
    this.hidden = 0;
    this.wait = 0;
    this.cancel();
    this.picks = seed;
  }

  /**
   * Frame `car` from the eye (searching for the next one when due); false while no clear spot was found yet. `solids`: what may come between
   * the eye and a car that turned off (a house at a street corner): the shot ends there, and with no clear spot next it is over at once.
   */
  update(camera: THREE.PerspectiveCamera, car: Subject, sight: () => Sight, dt: number, solids?: () => Sight | null): boolean {
    const p = car.group.position;
    // A new car or a respawn jump: start over.
    if (this.car !== car || this.last.distanceToSquared(p) > 64) this.reset();
    this.car = car;
    this.last.copy(p);
    this.age += dt;
    this.wait -= dt;
    const ex = p.x - this.eye.x;
    const ez = p.z - this.eye.z;
    if (this.has && ex * this.tx + ez * this.tz > 0) this.past += dt;
    this.looked += dt;
    if (this.has && solids !== undefined && this.looked >= CINE.look) {
      const s = solids();
      this.hidden = s !== null && sightLine(s, this.eye.x, this.eye.y, this.eye.z, p.x, p.y + CINE.aimUp, p.z) < 0 ? this.hidden + this.looked : 0;
      this.looked = 0;
    }
    const lost = this.hidden >= CINE.hidden;
    const due = !this.has || lost || this.past > CINE.after || this.age > CINE.maxShot || ex * ex + ez * ez > CINE.lose * CINE.lose;
    if (due && this.wait <= 0) {
      const got = this.pick(sight(), car, CINE.perFrame);
      if (got === "found") {
        this.has = true;
        this.age = 0;
        this.past = 0;
        this.hidden = 0;
        this.looked = 0;
      } else if (got === "none") {
        if (lost) this.reset();
        this.wait = CINE.retry;
      }
    }
    if (!this.has) return false;
    camera.position.copy(this.eye);
    camera.lookAt(p.x, p.y + CINE.aimUp, p.z);
    setFov(camera, lensFor(CINE.frame, this.eye.distanceTo(p), CINE.fov));
    return true;
  }

  protected open(s: Sight, car: Subject): number {
    const p = this.p.copy(car.group.position);
    const v = this.v.copy(car.velocity);
    const speed = (this.speed = hypot2(v.x, v.z));
    this.wx = car.fwdFlat.x;
    this.wz = car.fwdFlat.z;
    if (speed > 1.5) {
      this.wx = v.x / speed;
      this.wz = v.z / speed;
    }
    const path = s.path;
    this.s0 = 0;
    this.dir = 1;
    this.k0 = -1;
    if (path) {
      projectPath(path, p.x, p.z, -1, _proj);
      this.s0 = _proj.s;
      // Along the course the way the car travels (forward unless it is rolling backward).
      this.k0 = _proj.k;
      if (speed > 1.5 && this.wx * path.tx[this.k0]! + this.wz * path.tz[this.k0]! < 0) this.dir = -1;
    }
    const [lo, hi] = path ? CINE.lead : CINE.leadOff;
    this.lead = THREE.MathUtils.clamp(speed * CINE.leadTime, lo!, hi!);
    return SPOTS;
  }

  /** The spots ahead of the car in a fixed order: lead distance, side, lateral offset, height. */
  protected spotAt(s: Sight, c: number): boolean {
    const { p, lead, dir, picks: seq } = this;
    const path = s.path;
    const hs = CINE.heights;
    const f = (this.share = CINE.leadTry[Math.floor(c / PER_LEAD)]!);
    const side = (Math.floor(c / (2 * hs.length)) + seq) % 2 === 0 ? 1 : -1;
    const outer = Math.floor(c / hs.length) % 2 === 0;
    const hh = hs[(c + (seq >> 1)) % hs.length]!;
    // The spot's ground frame: the course point and its tangent, or straight down the travel.
    let ax = p.x + this.wx * lead * f;
    let az = p.z + this.wz * lead * f;
    let ay = p.y;
    let fx = this.wx;
    let fz = this.wz;
    // Left of travel = (fz, −fx). On a course: behind the wall (looking over it) or on the runoff inside it.
    let lat = outer ? CINE.sideOff[1]! : CINE.sideOff[0]!;
    if (path) {
      const at = this.s0 + dir * lead * f;
      pointOn(path, at, _pt);
      const k = sampleAt(path, at);
      ax = _pt.x;
      az = _pt.z;
      ay = _pt.y;
      fx = _pt.tx * dir;
      fz = _pt.tz * dir;
      const left = side * dir > 0;
      const limit = path.half[k]! + (left ? path.runL[k]! : path.runR[k]!);
      lat = outer ? limit + 1.1 : limit - 0.9;
      if (!outer && lat < path.half[k]! + 0.6) return false;
      // Behind a wall the eye looks over it.
      if (outer && (left ? path.wallL[k] : path.wallR[k]) && hh < s.wallTop + 0.5) return false;
    }
    const x = ax + fz * lat * side;
    const z = az - fx * lat * side;
    const gy = s.ground.heightAt(x, z, ay + 1);
    if (gy === NO_FLOOR) return false;
    this.spot.set(x, gy + hh, z);
    this.sx = fx;
    this.sz = fz;
    return true;
  }

  /** The car's places until it has passed the eye a moment (the shot cuts then). */
  protected places(s: Sight): number {
    const { p, v } = this;
    return aheadPoints(s, p.x, p.y + CINE.aimUp, p.z, v.x, v.z, Math.min(CINE.maxShot, (this.lead * this.share) / Math.max(this.speed, 1) + CINE.after), this.lines.points, this.k0);
  }
}
