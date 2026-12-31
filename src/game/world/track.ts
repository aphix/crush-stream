import * as THREE from "three";
import { Ground, STEP_UP } from "./ground.ts";
import { detTan } from "../kernel/det-tan-core.js";
import { detAtan2, detCos, hypot2 } from "../kernel/physics-core.js";
import { clamp01, wrapPi } from "../kernel/scalar.ts";
import { SURFACE } from "./constants.ts";
import { SURFACE_IDS, type SurfaceId } from "./catalog.ts";
import { parseTrack, type SurvivalSpec, type TrackJson } from "./track-schema.ts";
import { checkPlateaus, paintGrid, raisePlateaus } from "./terrain.ts";
import { cellarLids, sinkCellars } from "./cellars.ts";
import { capsuleRow, sameRun } from "./ground-stamp.ts";
import { RoadCrease } from "./road-crease.ts";
import { bendsOf, type Bend } from "./track-bends.ts";
import { TUNNEL_GAP } from "./constants.ts";
import { longestSegment, nearestOnPath, PATH_POINT } from "./path-grid.ts";
import { bakeTerrainCells, type TerrainCells, TERRAIN_SPAN } from "./terrain-cells.ts";

/**
 * A track JSON compiled into arc-length samples (≈1 m apart), gates, the start
 * grid, wall clipping and a baked ground. Pure: THREE is used for maths only.
 *
 * Frame: yaw 0 faces +Z, forward = (sin yaw, cos yaw), left = (tz, −tx);
 * `lateral` > 0 is left of the driving direction.
 */

const STEP = 1;
/** Projection search half-window (samples) around a hint. */
export const WINDOW = 24;
/** `projectPath` skips a sample further than the best distance plus the longest segment, widened by this much (relative) to cover rounding. */
const PRUNE_MARGIN = 1e-6;
/** Beyond the wall line the ground eases back to the base terrain over this (m). */
const BLEND = 24;
/**
 * A side path's ground eases onto the main loop's over this distance (m) beyond the main road + runoff, and is the
 * main loop's on it. Its own grade left lips inside the runoff where it leaves a banked or sloping main road: a mouth
 * held 0.25 m above the falling road beside it (rally node 6), a ford dropping off a bank's high side (0.35 m).
 */
const MEET = 8;
/** `capsuleRow`'s out: the x run's two ends. */
const _row = new Float64Array(2);
/** Edge (m) of a cell of the baked ground. */
export const CELL = 1;
/** A tunnel's floor is marked at every half cell, so no node of it is missed at a slant. */
const ROOF_STEP = 0.5;
/**
 * A gate reaches this far (m) past its road and runoff: `WALL_REACH` where a wall stands, `OPEN_REACH` on a side with no wall
 * (a shortcut's road, an opening in the main wall at a mouth). A car fishtailing or knocked 5-10 m off the road where there is no
 * wall still crosses the gate, and a designed shortcut usually crosses open ground (the oval's infield) where a car on the grass
 * beside the dirt is still taking it. The checkpoints are invisible: a car that wandered round the end of one would never know
 * how far back to go.
 */
const WALL_REACH = 1.5;
export const OPEN_REACH = 12;
/** A gate counts a wall as open on a side when the wall is down anywhere within this many samples (m) of it: a car leaving through an opening is outside the wall at the gate. */
const OPEN_SPAN = 12;
/** The most (m) the road's height may bend across the start line's three samples, 1 m apart (a 50 m crest radius); every course's own is under 5 mm. */
const START_BEND = 0.02;

/** A gate segment a→b; crossing it along (nx, nz) counts. */
type Gate = { ax: number; az: number; bx: number; bz: number; nx: number; nz: number; s: number };

/** A sampled spline: the main loop or a shortcut path. */
export type TrackPath = {
  closed: boolean;
  count: number;
  length: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** Flat unit tangent. */
  tx: Float64Array;
  tz: Float64Array;
  /** Half road width. */
  half: Float64Array;
  /** Bank (rad), > 0 raises the right edge. */
  bank: Float64Array;
  /** Dish (m): the edges' rise over the centre, `dishRise` across the road. */
  dish: Float64Array;
  /** Signed curvature (1/m), > 0 turns left. */
  curv: Float64Array;
  /** Longest segment (m) between two samples, the wrapping one included on a closed path: how far a segment reaches from its first sample. */
  maxSegment: number;
  runL: Float64Array;
  runR: Float64Array;
  wallL: Uint8Array;
  wallR: Uint8Array;
  /** Index into `SURFACE_IDS`. */
  surface: Uint8Array;
  runSurface: Uint8Array;
  /** 1 on a bridge span (analytic deck, not in the heightfield). */
  deck: Uint8Array;
  /** 1 under a tunnel roof (art only). */
  tunnel: Uint8Array;
};

type Shortcut = { id: string; from: number; to: number; ordered: boolean; path: TrackPath; gates: Gate[] };

/** A traffic side street. */
type Route = { id: string; path: TrackPath; count: number; lanes: readonly { offset: number; dir: 1 | -1 }[] };

export type Projection = {
  /** Segment start sample. */
  k: number;
  /** Arc length (m) of the nearest centreline point. */
  s: number;
  lateral: number;
  dist2: number;
  /** Nearest centreline point. */
  cx: number;
  cz: number;
};

export function blankProjection(): Projection {
  return { k: -1, s: 0, lateral: 0, dist2: 0, cx: 0, cz: 0 };
}

export type TrackPoint = { x: number; y: number; z: number; tx: number; tz: number; half: number };

export function blankPoint(): TrackPoint {
  return { x: 0, y: 0, z: 0, tx: 0, tz: 1, half: 0 };
}

/** Segment k → k + 1 of a path (wrapping) and where a point falls along it: f = 0 at k, 1 at k + 1, unclamped. */
type PathSegment = { b: number; ex: number; ez: number; len2: number; f: number };

export function blankSegment(): PathSegment {
  return { b: 0, ex: 0, ez: 0, len2: 0, f: 0 };
}

export function segmentAt(p: TrackPath, k: number, x: number, z: number, out: PathSegment): PathSegment {
  const b = (out.b = (k + 1) % p.count);
  const ex = (out.ex = p.x[b]! - p.x[k]!);
  const ez = (out.ez = p.z[b]! - p.z[k]!);
  out.len2 = ex * ex + ez * ez || 1e-12;
  out.f = ((x - p.x[k]!) * ex + (z - p.z[k]!) * ez) / out.len2;
  return out;
}

/** A spot on the course: position (y = the path's height there, for picking the ground layer) and heading. */
type Placement = { x: number; y: number; z: number; yaw: number };

type NodeAttrs = {
  y: number[];
  width: number[];
  bank: number[];
  dish: number[];
  surface: number[];
  runL: number[];
  runR: number[];
  runSurface: number[];
  wallL: number[];
  wallR: number[];
  deck: number[];
  tunnel: number[];
};

/** Resolve inheritance: an omitted field takes the previous node's value; node 0 takes `road`. */
function nodeAttrs(t: TrackJson): NodeAttrs {
  const a: NodeAttrs = { y: [], width: [], bank: [], dish: [], surface: [], runL: [], runR: [], runSurface: [], wallL: [], wallR: [], deck: [], tunnel: [] };
  let deck = false;
  let tunnel = false;
  let y = 0;
  let width = t.road.width;
  let dish = t.road.dish ?? 0;
  let surface: SurfaceId = t.road.surface;
  let run = t.road.runoff;
  let runSurface: SurfaceId = t.road.runoffSurface;
  let wall = t.road.wall;
  for (const n of t.nodes) {
    y = n.y ?? y;
    width = n.width ?? width;
    dish = n.dish ?? dish;
    surface = n.surface ?? surface;
    run = n.runoff ?? run;
    runSurface = n.runoffSurface ?? runSurface;
    wall = n.wall ?? wall;
    deck = n.deck ?? deck;
    tunnel = n.tunnel ?? tunnel;
    a.y.push(y);
    a.width.push(width);
    a.bank.push((n.bank * Math.PI) / 180);
    a.dish.push(dish);
    a.surface.push(SURFACE_IDS.indexOf(surface));
    a.runL.push(run[0]);
    a.runR.push(run[1]);
    a.runSurface.push(SURFACE_IDS.indexOf(runSurface));
    a.wallL.push(wall[0] ? 1 : 0);
    a.wallR.push(wall[1] ? 1 : 0);
    a.deck.push(deck ? 1 : 0);
    a.tunnel.push(tunnel ? 1 : 0);
  }
  return a;
}

/** Sample a centripetal Catmull-Rom through `pts` every ≈STEP m; per-node scalars are lerped (flags stepped) by segment. */
function samplePath(pts: THREE.Vector3[], closed: boolean, attrs: NodeAttrs): { path: TrackPath; param: Float64Array } {
  const curve = new THREE.CatmullRomCurve3(pts, closed, "centripetal");
  const segs = closed ? pts.length : pts.length - 1;
  curve.arcLengthDivisions = segs * 64;
  const length = curve.getLength();
  const count = Math.max(8, Math.round(length / STEP));
  const n = closed ? count : count + 1;
  const path: TrackPath = {
    closed,
    count: n,
    length,
    x: new Float64Array(n),
    y: new Float64Array(n),
    z: new Float64Array(n),
    tx: new Float64Array(n),
    tz: new Float64Array(n),
    half: new Float64Array(n),
    bank: new Float64Array(n),
    dish: new Float64Array(n),
    curv: new Float64Array(n),
    runL: new Float64Array(n),
    runR: new Float64Array(n),
    wallL: new Uint8Array(n),
    wallR: new Uint8Array(n),
    surface: new Uint8Array(n),
    runSurface: new Uint8Array(n),
    deck: new Uint8Array(n),
    tunnel: new Uint8Array(n),
    maxSegment: 0,
  };
  const param = new Float64Array(n);
  const p = new THREE.Vector3();
  const last = attrs.y.length - 1;
  for (let k = 0; k < n; k++) {
    const t = curve.getUtoTmapping(k / count, 0);
    curve.getPoint(t, p);
    path.x[k] = p.x;
    path.y[k] = p.y;
    path.z[k] = p.z;
    param[k] = t * segs;
    const i = Math.min(Math.floor(t * segs), segs - 1);
    const f = t * segs - i;
    const j = closed ? (i + 1) % pts.length : Math.min(i + 1, last);
    const lerp = (arr: number[]) => arr[i]! + (arr[j]! - arr[i]!) * f;
    path.half[k] = lerp(attrs.width) * 0.5;
    path.bank[k] = lerp(attrs.bank);
    path.dish[k] = lerp(attrs.dish);
    path.runL[k] = lerp(attrs.runL);
    path.runR[k] = lerp(attrs.runR);
    path.wallL[k] = attrs.wallL[i]!;
    path.wallR[k] = attrs.wallR[i]!;
    path.surface[k] = attrs.surface[i]!;
    path.runSurface[k] = attrs.runSurface[i]!;
    path.deck[k] = attrs.deck[i]!;
    path.tunnel[k] = attrs.tunnel[i]!;
  }
  for (let k = 0; k < n; k++) {
    const a = closed ? (k - 1 + n) % n : Math.max(0, k - 1);
    const b = closed ? (k + 1) % n : Math.min(n - 1, k + 1);
    const dx = path.x[b]! - path.x[a]!;
    const dz = path.z[b]! - path.z[a]!;
    const len = hypot2(dx, dz) || 1;
    path.tx[k] = dx / len;
    path.tz[k] = dz / len;
  }
  const ds = length / count;
  for (let k = 0; k < n; k++) {
    const a = closed ? (k - 1 + n) % n : Math.max(0, k - 1);
    const b = closed ? (k + 1) % n : Math.min(n - 1, k + 1);
    const dh = wrapPi(detAtan2(path.tx[b]!, path.tz[b]!) - detAtan2(path.tx[a]!, path.tz[a]!));
    path.curv[k] = b === a ? 0 : dh / (ds * (b > a ? b - a : b + n - a));
  }
  path.maxSegment = longestSegment(path);
  return { path, param };
}

/** Arc length of curve parameter `u` (in node units) by search over the sampled params. */
function sAtParam(path: TrackPath, param: Float64Array, u: number): number {
  const ds = path.length / (path.closed ? path.count : path.count - 1);
  let lo = 0;
  let hi = path.count - 1;
  if (u <= param[0]!) return 0;
  if (u >= param[hi]!) {
    if (!path.closed) return path.length;
    const span = param.length > 1 ? path.x.length : 1;
    const end = param[hi]!;
    return (hi + (u - end) / Math.max(1e-9, span - end)) * ds;
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (param[mid]! <= u) lo = mid;
    else hi = mid;
  }
  return (lo + (u - param[lo]!) / Math.max(1e-9, param[hi]! - param[lo]!)) * ds;
}

/** Forward crossing of `g` by the move (x0,z0)→(x1,z1): fraction along the move in [0,1], or −1. */
export function crossGate(g: Gate, x0: number, z0: number, x1: number, z1: number): number {
  const mx = x1 - x0;
  const mz = z1 - z0;
  if (mx * g.nx + mz * g.nz <= 0) return -1;
  const ex = g.bx - g.ax;
  const ez = g.bz - g.az;
  const den = mx * ez - mz * ex;
  if (Math.abs(den) < 1e-12) return -1;
  const wx = g.ax - x0;
  const wz = g.az - z0;
  const t = (wx * ez - wz * ex) / den;
  const u = (wx * mz - wz * mx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

/** Whether `wall` is down on any of the samples within `OPEN_SPAN` of `k`. */
export function openNear(path: TrackPath, wall: Uint8Array, k: number): boolean {
  for (let d = -OPEN_SPAN; d <= OPEN_SPAN; d++) {
    const i = path.closed ? (k + d + path.count) % path.count : Math.max(0, Math.min(path.count - 1, k + d));
    if (wall[i] === 0) return true;
  }
  return false;
}

function gateAt(path: TrackPath, s: number): Gate {
  const pt = pointOn(path, s, blankPoint());
  const k = sampleAt(path, s);
  const lx = pt.tz;
  const lz = -pt.tx;
  const left = pt.half + path.runL[k]! + (openNear(path, path.wallL, k) ? OPEN_REACH : WALL_REACH);
  const right = pt.half + path.runR[k]! + (openNear(path, path.wallR, k) ? OPEN_REACH : WALL_REACH);
  return { ax: pt.x + lx * left, az: pt.z + lz * left, bx: pt.x - lx * right, bz: pt.z - lz * right, nx: pt.tx, nz: pt.tz, s };
}

/**
 * Whether the projection `p` onto `path` lies on its road: the width, the runoff and the wall's thickness (the part of a gate that
 * is road, as against the stretch it reaches past an opening for a car that left through it).
 */
export function inCorridor(path: TrackPath, p: Projection): boolean {
  return Math.abs(p.lateral) <= path.half[p.k]! + (p.lateral > 0 ? path.runL[p.k]! : path.runR[p.k]!) + WALL_REACH;
}

/** Sample index at arc length `s` on `path` (wrapped on a loop, clamped on an open path). */
export function sampleAt(path: TrackPath, s: number): number {
  const segs = path.closed ? path.count : path.count - 1;
  const u = (s / path.length) * segs;
  const k = Math.floor(u);
  return path.closed ? ((k % path.count) + path.count) % path.count : Math.max(0, Math.min(path.count - 1, k));
}

/** Point at arc length `s` on `path` (wrapped on a loop, clamped on an open path). */
export function pointOn(path: TrackPath, s: number, out: TrackPoint): TrackPoint {
  const n = path.count;
  const segs = path.closed ? n : n - 1;
  let u = (s / path.length) * segs;
  if (path.closed) u = ((u % n) + n) % n;
  else u = Math.max(0, Math.min(segs, u));
  let a = Math.floor(u);
  if (!path.closed && a >= n - 1) a = n - 2;
  const f = u - a;
  const b = path.closed ? (a + 1) % n : a + 1;
  out.x = path.x[a]! + (path.x[b]! - path.x[a]!) * f;
  out.y = path.y[a]! + (path.y[b]! - path.y[a]!) * f;
  out.z = path.z[a]! + (path.z[b]! - path.z[a]!) * f;
  const tx = path.tx[a]! + (path.tx[b]! - path.tx[a]!) * f;
  const tz = path.tz[a]! + (path.tz[b]! - path.tz[a]!) * f;
  const len = hypot2(tx, tz) || 1;
  out.tx = tx / len;
  out.tz = tz / len;
  out.half = path.half[a]! + (path.half[b]! - path.half[a]!) * f;
  return out;
}

/** Nearest centreline point; searches ±WINDOW samples around `hint` (≥ 0), the whole path otherwise or when that lands off the corridor. */
export function projectPath(path: TrackPath, x: number, z: number, hint: number, out: Projection): Projection {
  PATH_POINT[0] = x;
  PATH_POINT[1] = z;
  return projectPathAt(path, hint, out);
}

/** `projectPath` from the point in `PATH_POINT` (path-grid.ts), written by the caller. */
export function projectPathAt(path: TrackPath, hint: number, out: Projection): Projection {
  const x = PATH_POINT[0]!;
  const z = PATH_POINT[1]!;
  out.dist2 = Infinity;
  const n = path.count;
  if (hint >= 0 && hint < n) {
    // In offset order (the first of equal distances wins), no division where the point clamps to a segment's end, no `%`.
    const closed = path.closed;
    const segs = closed ? n : n - 1;
    let k = closed ? (((hint - WINDOW) % n) + n) % n : hint - WINDOW;
    const maxSegment = path.maxSegment;
    // The hint's own segment bounds the answer: a sample further from the query than `cut` cannot start a nearer segment.
    let bound = Infinity;
    if (closed || hint < n - 1) {
      const hb = hint + 1 === n ? 0 : hint + 1;
      const hex = path.x[hb]! - path.x[hint]!;
      const hez = path.z[hb]! - path.z[hint]!;
      const hlen2 = hex * hex + hez * hez || 1e-12;
      const hnum = (x - path.x[hint]!) * hex + (z - path.z[hint]!) * hez;
      const hf = hnum <= 0 ? 0 : hnum >= hlen2 ? 1 : hnum / hlen2;
      const hdx = x - (path.x[hint]! + hex * hf);
      const hdz = z - (path.z[hint]! + hez * hf);
      bound = hdx * hdx + hdz * hdz;
    }
    let reachCut = Math.sqrt(bound) + maxSegment;
    let cut = reachCut * reachCut * (1 + PRUNE_MARGIN) + PRUNE_MARGIN;
    for (let d = -WINDOW; d <= WINDOW; d++, k++) {
      if (closed) {
        if (k >= n) k -= n;
      } else if (k < 0 || k >= n - 1) continue;
      const ax = path.x[k]!;
      const az = path.z[k]!;
      const qx = x - ax;
      const qz = z - az;
      if (qx * qx + qz * qz > cut) continue;
      const b = k + 1 === n ? 0 : k + 1;
      const ex = path.x[b]! - ax;
      const ez = path.z[b]! - az;
      const len2 = ex * ex + ez * ez || 1e-12;
      const num = qx * ex + qz * ez;
      const f = num <= 0 ? 0 : num >= len2 ? 1 : num / len2;
      const cx = ax + ex * f;
      const cz = az + ez * f;
      const dx = x - cx;
      const dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= out.dist2) continue;
      if (d2 < bound) {
        bound = d2;
        reachCut = Math.sqrt(d2) + maxSegment;
        cut = reachCut * reachCut * (1 + PRUNE_MARGIN) + PRUNE_MARGIN;
      }
      out.dist2 = d2;
      out.k = k;
      out.s = ((k + f) / segs) * path.length;
      out.cx = cx;
      out.cz = cz;
      out.lateral = (dx * ez - dz * ex) / Math.sqrt(len2);
    }
    const reach = path.half[out.k]! + Math.max(path.runL[out.k]!, path.runR[out.k]!) + 8;
    if (out.dist2 <= reach * reach) return out;
    out.dist2 = Infinity;
  }
  nearestOnPath(path, out);
  return out;
}

/** A dished road's rise (m) over its centre at lateral `lat` of a road `half` wide: `dish` × (lat / half)², held at `dish` past the edge. */
export function dishRise(dish: number, lat: number, half: number): number {
  const u = lat / half;
  return dish * Math.min(1, u * u);
}

/** How far (m) `pits` sink the ground at (x, z): each its `depth` at its centre, easing to 0 at its `radius` on a cosine (slope and height both continuous). */
function pitSink(pits: TrackJson["environment"]["pits"], x: number, z: number): number {
  let sink = 0;
  for (let i = 0; i < pits.length; i++) {
    const p = pits[i]!;
    const r = hypot2(x - p.x, z - p.z);
    if (r < p.radius) sink += p.depth * 0.5 * (1 + detCos((Math.PI * r) / p.radius));
  }
  return sink;
}

/** Height of a path's stamped road at (x, z): its banked plane, dished, held flat past the edge (`stampPath`'s road and runoff). */
function roadHeight(p: TrackPath, x: number, z: number): number {
  const pr = projectPath(p, x, z, -1, blankProjection());
  const k = pr.k;
  const { b, f: fu } = segmentAt(p, k, x, z, blankSegment());
  const f = clamp01(fu);
  const lat = pr.lateral;
  const half = p.half[k]! + (p.half[b]! - p.half[k]!) * f;
  const bank = p.bank[k]! + (p.bank[b]! - p.bank[k]!) * f;
  const dish = p.dish[k]! + (p.dish[b]! - p.dish[k]!) * f;
  const y = p.y[k]! + (p.y[b]! - p.y[k]!) * f - Math.max(-half, Math.min(half, lat)) * detTan(bank);
  return dish === 0 ? y : y + dishRise(dish, lat, half);
}

/** An unwalled side path (shortcut or traffic street) of one width and surface; a point's own `surface` paves the run to the next point. */
function sidePath(pts: readonly { x: number; z: number; y?: number; surface?: SurfaceId }[], width: number, surface: SurfaceId, closed: boolean): { path: TrackPath; param: Float64Array } {
  const n = pts.length;
  const fill = <T>(v: T) => Array.from({ length: n }, () => v);
  const ys = pts.map((p) => p.y ?? 0);
  const sid = SURFACE_IDS.indexOf(surface);
  const pointSurfaces = pts.map((p) => (p.surface === undefined ? sid : SURFACE_IDS.indexOf(p.surface)));
  return samplePath(
    pts.map((p, i) => new THREE.Vector3(p.x, ys[i]!, p.z)),
    closed,
    { y: ys, width: fill(width), bank: fill(0), dish: fill(0), surface: pointSurfaces, runL: fill(0), runR: fill(0), runSurface: fill(sid), wallL: fill(0), wallR: fill(0), deck: fill(0), tunnel: fill(0) },
  );
}

/** Distance from (x, z) to gate segment a→b. */
function segDist(g: Gate, x: number, z: number): number {
  const ex = g.bx - g.ax;
  const ez = g.bz - g.az;
  const f = clamp01(((x - g.ax) * ex + (z - g.az) * ez) / (ex * ex + ez * ez || 1));
  return hypot2(x - g.ax - ex * f, z - g.az - ez * f);
}

export class Track {
  readonly json: TrackJson;
  readonly id: string;
  readonly name: string;
  readonly path: TrackPath;
  readonly length: number;
  /** Main checkpoint chain in driving order; gates[0] is the start/finish line (s = 0). */
  readonly gates: Gate[];
  readonly shortcuts: Shortcut[];
  /** Arc length (m) of each JSON node on the main loop. */
  readonly nodeS: readonly number[];
  readonly routes: Route[];
  /** The streets drawn past the course (`environment.beyond`): on no list of its roads. */
  readonly beyond: readonly TrackPath[];
  /** Survival mode's start and cop formation slots; null on a course without them. */
  readonly survival: SurvivalSpec | null;
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  private baked: TrackGround | null = null;
  private called: readonly Bend[] | null = null;
  private readonly pt = blankPoint();

  constructor(json: unknown) {
    this.json = parseTrack(json);
    this.id = this.json.id;
    this.name = this.json.name;
    this.survival = this.json.survival ?? null;
    const attrs = nodeAttrs(this.json);
    const pts = this.json.nodes.map((n, i) => new THREE.Vector3(n.x, attrs.y[i]!, n.z));
    const { path, param } = samplePath(pts, true, attrs);
    this.path = path;
    this.length = path.length;
    for (let k = 0; k < path.count; k++) {
      const r = Math.abs(path.curv[k]!);
      const inner = path.curv[k]! > 0 ? path.half[k]! + path.runL[k]! : path.half[k]! + path.runR[k]!;
      if (r > 1e-6 && 1 / r < inner) {
        throw new Error(`${this.id}: turn radius ${(1 / r).toFixed(1)} m at s=${k} is inside its own corridor (${inner.toFixed(1)} m)`);
      }
    }
    this.nodeS = this.json.nodes.map((_, i) => (i === 0 ? 0 : sAtParam(path, param, i)));
    this.gates = this.json.checkpoints.map((c) => gateAt(path, c.node === 0 && c.t === 0 ? 0 : sAtParam(path, param, c.node + c.t)));
    this.shortcuts = this.json.shortcuts.map((sc) => {
      // The mouths sit on the main road's surface: authored at centreline height, a mouth on a bank's low inside
      // edge stamped a lip up to 1.7 m high across the main road (stunt's quarry-cut).
      const last = sc.path.length - 1;
      const pts = sc.path.map((q, i) => (i === 0 || i === last ? { ...q, y: roadHeight(path, q.x, q.z) } : q));
      const sub = sidePath(pts, sc.width, sc.surface, false);
      const n = sc.path.length;
      const gates = sc.path.map((_, i) => gateAt(sub.path, i === 0 ? 0 : i === n - 1 ? sub.path.length : sAtParam(sub.path, sub.param, i)));
      return { id: sc.id, from: sc.from, to: sc.to, ordered: sc.ordered, path: sub.path, gates };
    });
    this.routes = (this.json.traffic?.routes ?? []).map((r) => ({
      id: r.id,
      path: sidePath(r.path, r.width, r.surface, r.loop).path,
      count: r.count,
      lanes: r.lanes,
    }));
    this.beyond = (this.json.environment.beyond?.streets ?? []).map((street) => sidePath(street.path, street.width, SURFACE.asphalt, false).path);
    this.checkCrossings();
    this.checkStartLine();
    for (let k = 0; k < path.count; k++) if (path.deck[k] && path.dish[k]) throw new Error(`${this.id}: a bridge deck at s=${k} is dished: a deck's top is a plane`);
    checkPlateaus(this.id, this.json.environment.plateaus, this.paths());
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of this.paths()) {
      for (let k = 0; k < p.count; k++) {
        const r = p.half[k]! + Math.max(p.runL[k]!, p.runR[k]!);
        minX = Math.min(minX, p.x[k]! - r);
        maxX = Math.max(maxX, p.x[k]! + r);
        minZ = Math.min(minZ, p.z[k]! - r);
        maxZ = Math.max(maxZ, p.z[k]! + r);
      }
    }
    this.bounds = { minX, maxX, minZ, maxZ };
  }

  /** Every drivable path: the main loop, the shortcuts, the traffic routes. */
  paths(): TrackPath[] {
    return [this.path, ...this.shortcuts.map((s) => s.path), ...this.routes.map((r) => r.path)];
  }

  /**
   * Where the main loop passes over or under itself: no gate may sit there (a car on the other
   * level would cross it), and one of the two levels must be a deck (the heightfield holds one).
   */
  private checkCrossings(): void {
    const p = this.path;
    const n = p.count;
    const L = this.length;
    const ds = L / n;
    for (let a = 0; a < n; a += 2) {
      for (let b = a + 2; b < n; b += 2) {
        const apart = Math.min(b - a, n - (b - a)) * ds;
        if (apart < 40) continue;
        const reach = p.half[a]! + p.half[b]! + 1;
        const dx = p.x[a]! - p.x[b]!;
        const dz = p.z[a]! - p.z[b]!;
        if (dx * dx + dz * dz > reach * reach) continue;
        const dy = Math.abs(p.y[a]! - p.y[b]!);
        if (dy > 1 && !p.deck[a] && !p.deck[b]) {
          throw new Error(`${this.id}: the loop crosses itself ${dy.toFixed(1)} m apart in height near (${p.x[a]!.toFixed(0)}, ${p.z[a]!.toFixed(0)}) without a deck`);
        }
        if (dy > 1 && dy < 4.5) {
          throw new Error(`${this.id}: only ${dy.toFixed(1)} m between the levels near (${p.x[a]!.toFixed(0)}, ${p.z[a]!.toFixed(0)}); a car needs 4.5 m`);
        }
        for (const g of this.gates) {
          for (const k of [a, b]) {
            const sk = k * ds;
            const gap = Math.abs(sk - g.s);
            if (Math.min(gap, L - gap) < 20) continue;
            if (segDist(g, p.x[k]!, p.z[k]!) < p.half[k]! + 3) {
              throw new Error(`${this.id}: checkpoint at s=${g.s.toFixed(0)} sits over another part of the loop`);
            }
          }
        }
      }
    }
  }

  /**
   * The road's height at the start/finish line, centre and both edges, must not bend across it: the loop's closing seam is
   * where a bank, a width or a height authored on node 0 alone shows (four-count's 8° at the line over 0° beside it creased
   * the road 1.4 m across at the chequers).
   */
  private checkStartLine(): void {
    const p = this.path;
    const n = p.count;
    const h = (k: number, side: number) => p.y[k]! - side * p.half[k]! * detTan(p.bank[k]!) + side * side * p.dish[k]!;
    for (const side of [-1, 0, 1]) {
      const bend = Math.abs(h(n - 1, side) - 2 * h(0, side) + h(1, side));
      if (bend > START_BEND) throw new Error(`${this.id}: the road bends ${bend.toFixed(2)} m across the start line (side ${side}): its height, bank or width at node 0 breaks from the nodes beside it`);
    }
  }

  get laps(): number {
    return this.json.laps;
  }

  /** Main-loop point at arc length `s` (wrapped). */
  pointAt(s: number, out: TrackPoint): TrackPoint {
    return pointOn(this.path, s, out);
  }

  project(x: number, z: number, hint: number, out: Projection): Projection {
    return projectPath(this.path, x, z, hint, out);
  }

  /** Whether (x, z) is on the main road (`inCorridor`): the nearest point of the whole loop, so it takes no hint; `out` is scratch. */
  onRoad(x: number, z: number, out: Projection): boolean {
    return inCorridor(this.path, projectPath(this.path, x, z, -1, out));
  }

  /** Arc length of main checkpoint `i`. */
  gateS(i: number): number {
    return this.gates[i]!.s;
  }

  /** Start slot `i` (0 = pole) behind the line, staggered, facing the race direction. */
  gridSlot(i: number): Placement {
    const g = this.json.grid;
    const row = Math.floor(i / g.perRow);
    const col = i % g.perRow;
    const s = this.length - g.back - row * g.spacing - (col * g.spacing) / g.perRow;
    const pt = this.pointAt(s, this.pt);
    const lat = g.perRow === 1 ? 0 : (0.5 - col / (g.perRow - 1)) * 2 * pt.half * 0.55;
    return { x: pt.x + pt.tz * lat, y: pt.y, z: pt.z - pt.tx * lat, yaw: detAtan2(pt.tx, pt.tz) };
  }

  /** The main loop's turns as they are called to a driver, worked out on first use. */
  get bends(): readonly Bend[] {
    return (this.called ??= bendsOf(this.path));
  }

  /** The baked ground (built on first use, ≈1 m heightfield over the track bounds). */
  ground(): TrackGround {
    this.baked ??= new TrackGround(this);
    return this.baked;
  }
}

/**
 * `gap`: how far (m) a cell lies beyond the main loop's road + runoff (0 on it). A side path's blend skirt never
 * replaces the main loop's road or runoff, and a side path's height meets the main loop's within `MEET` of it.
 * `under`: the field as the main loop left it; a side path's skirt eases back to it, not to the bare terrain.
 * `level`: the main loop's road plane held level past its edge, what a side path's road meets: met at `under`, a mouth leaving
 * a road on a shelf or a dam took that road's falling skirt as a trench 0.45-0.81 m deep across the shortcut.
 */
type Stamp = { d2: Float32Array; h: Float32Array; surf: Uint8Array; gap: Float32Array; under: Float32Array; level: Float32Array };

/** The first node of a row or column starting at world `min` (m) that is a corner of the drawn terrain's cells (even world metres). */
function nodeOnLattice(min: number): number {
  return (((-min % TERRAIN_SPAN) + TERRAIN_SPAN) % TERRAIN_SPAN) / CELL;
}

/** Heightfield + surface grid baked from a track: road plane (banked), shoulders, eased back to the base terrain. */
export class TrackGround extends Ground {
  readonly minX: number;
  readonly minZ: number;
  readonly nx: number;
  readonly nz: number;
  readonly heights: Float32Array;
  readonly surf: Uint8Array;
  /** The main loop's road + runoff, crease kept (`RoadCrease`). */
  private readonly crease: RoadCrease;
  /** What the bake did, for the tests that pin its cost: street runs stamped, cells measured against them, cells looked at by the paint polygons, patches registered and grid cells bounded by the surface store. */
  readonly bakeCounts = { runsStamped: 0, cellsMeasured: 0, paintCellsVisited: 0, patches: 0, cellsBounded: 0 };
  private readonly terrainHills: TrackJson["environment"]["hills"];
  private readonly pits: TrackJson["environment"]["pits"];
  private readonly terrain: number;
  /** The drawn terrain's cells over the baked nodes (`bakeTerrainCells`): which are fine, and the heights the mesh draws; the ground reads their triangles. */
  readonly terrainCells: TerrainCells;

  constructor(track: Track) {
    super();
    const env = track.json.environment;
    this.terrainHills = env.hills;
    this.pits = env.pits;
    this.terrain = SURFACE_IDS.indexOf(env.terrain);
    const m = BLEND + 4;
    this.minX = Math.floor(track.bounds.minX - m);
    this.minZ = Math.floor(track.bounds.minZ - m);
    this.nx = Math.ceil((track.bounds.maxX + m - this.minX) / CELL) + 1;
    this.nz = Math.ceil((track.bounds.maxZ + m - this.minZ) / CELL) + 1;
    // Past the baked grid the ground is the hills alone: a pit reaching there would end in a ledge at the grid's edge.
    for (const p of env.pits) {
      if (p.x - p.radius < this.minX || p.z - p.radius < this.minZ || p.x + p.radius > this.minX + (this.nx - 1) * CELL || p.z + p.radius > this.minZ + (this.nz - 1) * CELL) {
        throw new Error(`${track.id}: the pit at (${p.x}, ${p.z}) reaches past the baked ground`);
      }
    }
    const cells = this.nx * this.nz;
    this.heights = new Float32Array(cells);
    this.surf = new Uint8Array(cells).fill(this.terrain);
    this.crease = new RoadCrease(cells);
    const stamp: Stamp = { d2: new Float32Array(cells).fill(Infinity), h: this.heights, surf: this.surf, gap: new Float32Array(cells).fill(Infinity), under: this.heights, level: new Float32Array(cells) };
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < this.nx; i++) this.heights[j * this.nx + i] = this.base(this.minX + i * CELL, this.minZ + j * CELL);
    }
    this.stampPath(track.path, stamp, false);
    stamp.under = this.heights.slice();
    for (const p of track.paths()) if (p !== track.path) this.stampPath(p, stamp, true);
    this.bakeCounts.paintCellsVisited = paintGrid(env.paint, this.surf, this.terrain, this.minX, this.minZ, this.nx, CELL);
    raisePlateaus(env.plateaus, this.heights, this.surf, this.minX, this.minZ, this.nx, CELL);
    sinkCellars(env.cellars, this.heights, this.minX, this.minZ, this.nx, CELL);
    this.terrainCells = bakeTerrainCells(this.heights, this.crease.lat, this.nx, this.nz, nodeOnLattice(this.minX), nodeOnLattice(this.minZ), env.fineMiss);
    for (const p of track.paths()) if (p.tunnel.includes(1)) this.roofOver(p);
    this.register(track);
    this.bakeCounts.patches = this.count;
    this.bakeCounts.cellsBounded = this.cellsBounded;
  }

  /**
   * The baked field as one unbounded patch (the base terrain's hills past its grid, the road's crease kept where all four
   * corners have a lateral) and each bridge-deck segment of the main loop as a crease patch; the store's index is built once.
   */
  private register(track: Track): void {
    const th = this.terrainHills;
    const hills = new Float64Array(th.length * 4);
    for (let i = 0; i < th.length; i++) hills.set([th[i]!.x, th[i]!.z, th[i]!.height, th[i]!.radius], i * 4);
    this.addGrid({
      nu: this.nx,
      nv: this.nz,
      step: CELL,
      stepV: CELL,
      u0: 0,
      v0: 0,
      heights: this.terrainCells.drawn,
      ox: this.minX,
      oy: 0,
      oz: this.minZ,
      reach: Infinity,
      lattice: this.terrainCells,
      surface: -1,
      surfs: this.surf,
      crease: [this.crease.centre, this.crease.lat, this.crease.drop],
      outside: { surface: this.terrain, hills },
      unbounded: true,
    });
    // A floor over a cellar is a deck to whoever asks from on it, and nothing to whoever is under it.
    for (const cellar of track.json.environment.cellars) for (const lid of cellarLids(cellar)) this.addPlane(0, lid.x0, lid.x1, lid.z0, lid.z1, STEP_UP, 0, this.terrain);
    const p = track.path;
    for (let k = 0; k < p.count; k++) {
      if (!p.deck[k]) continue;
      const b = (k + 1) % p.count;
      this.addDeck(p.x[k]!, p.y[k]!, p.z[k]!, p.x[b]!, p.y[b]!, p.z[b]!, p.half[k]!, p.runL[k]!, p.runR[k]!, p.bank[k]!, p.surface[k]!, p.runSurface[k]!, STEP_UP);
    }
    this.seal();
  }

  /** Marks the ground in `p`'s tunnels, from one inner face to the other. */
  private roofOver(p: TrackPath): void {
    if (this.roofed.length === 0) this.roofed = new Uint8Array(this.nx * this.nz);
    const segments = p.closed ? p.count : p.count - 1;
    for (let k = 0; k < segments; k++) {
      if (p.tunnel[k] !== 1) continue;
      const next = (k + 1) % p.count;
      const left = p.half[k]! + p.runL[k]! + TUNNEL_GAP;
      const right = p.half[k]! + p.runR[k]! + TUNNEL_GAP;
      for (let along = 0; along <= 1; along += ROOF_STEP) {
        const x = p.x[k]! + (p.x[next]! - p.x[k]!) * along;
        const z = p.z[k]! + (p.z[next]! - p.z[k]!) * along;
        for (let across = -right; across <= left; across += ROOF_STEP * CELL) {
          const column = Math.round((x + p.tz[k]! * across - this.minX) / CELL);
          const row = Math.round((z - p.tx[k]! * across - this.minZ) / CELL);
          this.roofed[row * this.nx + column] = 1;
        }
      }
    }
  }

  override isUnderRoof(x: number, z: number): boolean {
    return this.roofed.length > 0 && this.roofed[Math.round((z - this.minZ) / CELL) * this.nx + Math.round((x - this.minX) / CELL)] === 1;
  }

  /** Base terrain: gaussian hills over y = 0, less the pits. */
  base(x: number, z: number): number {
    let h = 0;
    for (const hl of this.terrainHills) {
      const dx = x - hl.x;
      const dz = z - hl.z;
      h += hl.height * Math.exp(-(dx * dx + dz * dz) / (hl.radius * hl.radius));
    }
    return h - pitSink(this.pits, x, z);
  }

  /** `side`: a shortcut or traffic street, stamped after the main loop. */
  private stampPath(p: TrackPath, st: Stamp, side: boolean): void {
    const segs = p.closed ? p.count : p.count - 1;
    const { d2: nearest, gap, level, surf, under, h: heights } = st;
    const { minX, minZ, nx } = this;
    for (let k = 0; k < segs; k++) {
      // Bridge spans are analytic decks, not terrain: the ground under them stays.
      if (p.deck[k]) continue;
      // An open side street's straight run of like samples is stamped as one segment: each cell is measured once against it,
      // not again for every metre's sample within its reach (a city of long straight streets baked each cell some 60 times).
      let b = (k + 1) % p.count;
      if (side && !p.closed) while (b < segs && sameRun(p, k, b + 1)) b++;
      // Ends of the stamped run (an open path's ends, a deck's abutments) are rounded off, not stretched along.
      const openEnd = (!p.closed && b === p.count - 1) || (p.deck[b] === 1 && b < segs);
      const openStart = (!p.closed && k === 0) || p.deck[(k - 1 + p.count) % p.count] === 1;
      this.bakeCounts.runsStamped++;
      const xk = p.x[k]!;
      const zk = p.z[k]!;
      const xb = p.x[b]!;
      const zb = p.z[b]!;
      const yk = p.y[k]!;
      const dy = p.y[b]! - yk;
      const halfK = p.half[k]!;
      const dHalf = p.half[b]! - halfK;
      const bankK = p.bank[k]!;
      const dBank = p.bank[b]! - bankK;
      const dishK = p.dish[k]!;
      const dDish = p.dish[b]! - dishK;
      const runL = p.runL[k]!;
      const runR = p.runR[k]!;
      const surface = p.surface[k]!;
      const runSurface = p.runSurface[k]!;
      const reach = halfK + Math.max(runL, runR) + BLEND;
      const reach2 = reach * reach;
      const i0 = Math.max(0, Math.floor((Math.min(xk, xb) - reach - minX) / CELL));
      const i1 = Math.min(nx - 1, Math.ceil((Math.max(xk, xb) + reach - minX) / CELL));
      const j0 = Math.max(0, Math.floor((Math.min(zk, zb) - reach - minZ) / CELL));
      const j1 = Math.min(this.nz - 1, Math.ceil((Math.max(zk, zb) + reach - minZ) / CELL));
      const ex = xb - xk;
      const ez = zb - zk;
      const len2 = ex * ex + ez * ez || 1e-12;
      const len = Math.sqrt(len2);
      for (let j = j0; j <= j1; j++) {
        const z = minZ + j * CELL;
        // Only the row's run inside the segment's reach (a cell wider each way) can be stamped.
        if (!capsuleRow(xk, zk, xb, zb, reach, z, _row)) continue;
        const r0 = Math.max(i0, Math.floor((_row[0]! - minX) / CELL) - 1);
        const r1 = Math.min(i1, Math.ceil((_row[1]! - minX) / CELL) + 1);
        this.bakeCounts.cellsMeasured += r1 - r0 + 1;
        for (let i = r0; i <= r1; i++) {
          const x = minX + i * CELL;
          let f = ((x - xk) * ex + (z - zk) * ez) / len2;
          const beyond = (f > 1 && openEnd) || (f < 0 && openStart);
          f = f < 0 ? 0 : f > 1 ? 1 : f;
          const cx = xk + ex * f;
          const cz = zk + ez * f;
          const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
          if (d2 > reach2) continue;
          const c = j * nx + i;
          const perp = ((x - cx) * ez - (z - cz) * ex) / len;
          const lat = beyond ? Math.sign(perp || 1) * Math.sqrt(d2) : perp;
          const half = halfK + dHalf * f;
          const run = lat > 0 ? runL : runR;
          const a = Math.abs(lat);
          const out = a - half - run;
          // Nearest centreline wins, except that a side path's blend skirt never replaces the main loop's road or
          // runoff: a shortcut's mouth skirt dented a banked turn's inside edge 0.35 m (stunt's quarry-cut).
          if (d2 >= nearest[c]! || (side && out > 0 && gap[c] === 0)) continue;
          nearest[c] = d2;
          const bank = bankK + dBank * f;
          // A dished road's rise rides the crease's centre: piecewise linear between 1 m nodes (2 mm off the parabola at 1 m of dish on 22 m).
          const dish = dishK + dDish * f;
          const yc = (dish === 0 ? yk + dy * f : yk + dy * f + dishRise(dish, lat, half)) - pitSink(this.pits, x, z);
          const edge = yc - Math.max(-half, Math.min(half, lat)) * detTan(bank);
          if (!side) {
            gap[c] = Math.max(0, out);
            level[c] = edge;
            this.crease.set(c, out, lat, half, yc, bank);
          }
          let h = edge;
          if (a <= half) {
            surf[c] = surface;
          } else if (out <= 0) {
            surf[c] = runSurface;
          } else {
            const t = Math.min(1, out / BLEND);
            const e = t * t * (3 - 2 * t);
            h = edge + ((side ? under[c]! : this.base(x, z)) - edge) * e;
            surf[c] = this.terrain;
          }
          if (side) {
            // Its road meets the main loop's road plane, its skirt eases from that plane to the field beneath over `MEET` off its edge.
            const m = clamp01(1 - gap[c]! / MEET);
            const u = clamp01(out / MEET);
            const meet = level[c]! + (under[c]! - level[c]!) * u * u * (3 - 2 * u);
            h += (meet - h) * m * m * (3 - 2 * m);
          }
          heights[c] = h;
        }
      }
      if (b > k) k = b - 1;
    }
  }
}
