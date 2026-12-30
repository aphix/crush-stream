import { hypot2, detSin, detCos, detAtan2 } from "../kernel/physics-core.js";
import { wrapPi } from "../kernel/scalar.ts";
import { PREFABS, type PrefabId } from "./catalog.ts";
import { CHEVRON_GAP, CHEVRON_RUN, CHEVRON_SLOTS, CHEVRON_STANDOFF, CHEVRON_TURN, PREFAB, SCENERY_ARM, type SceneryArm } from "./constants.ts";
import { junctionsOf } from "./junctions.ts";
import { ALONG_BOTH, type TrackJson } from "./track-schema.ts";
import { SCENERY_ASSETS } from "./scenery-assets/index.ts";
import { assetScale } from "./scenery-assets/pick.ts";
import { placeScenery } from "./scenery.ts";
import { VERGE_REACH, noGenOf } from "./scenery-biome.ts";
import { KNOCK, PROP, Surface, WALL } from "./surfaces.ts";
import { PostField, postOf, type PostStrength } from "./posts.ts";
import { streetTrunk } from "./openworld/openworld-trunks.ts";
import { blankPoint, blankProjection, blankSegment, openNear, pointOn, projectPath, segmentAt, type Projection, type Track, type TrackPath } from "./track.ts";

/**
 * Where every prop of a track stands, and what it collides with. Pure and deterministic
 * (seeded scatter), so every peer derives the same list from the same JSON.
 *
 * Facing: a prefab's front (grandstand seats, billboard face, lamp arm) is its local +X.
 * At yaw = the local heading, +X points left of travel, so `along` copies on the right side
 * take the heading and copies on the left the heading + π: their fronts face the road.
 */

/** A placed prefab: ground point, yaw (rad, +Z forward at 0), scale factors on `PREFABS[prefab].size`. A scenery asset's generic prefab is unit size and its `asset` indexes `SCENERY_ASSETS`: the scale is then the asset's own size (m). `far` marks a drawn-only cluster member the cheaper effects tiers leave out, `wood` a tree of a course's `drawn` scatter, which they thin; `lean` tips it that far (rad) from upright about its local z. */
export type Placed = { prefab: PrefabId; x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number; asset?: number; style?: string; stairs?: true; far?: true; wood?: true; lean?: number };

/**
 * Footprint of a solid / knock placement, or of a piece of a course wall (`wallColliders`). Box half-extents (`hx`, `hz`)
 * lie in the collider's yawed frame: local x = (cos yaw, −sin yaw), local z = (sin yaw, cos yaw). A circle has
 * hx = hz = r; `r` is the bounding radius for both kinds. `mass` (kg) scales with the prop's volume.
 */
export type PropCollider = {
  /** Index into `placeProps` (a wall piece: into `wallColliders`). */
  index: number;
  /** The prop's prefab; null for a piece of a course wall. */
  prefab: PrefabId | null;
  body: "solid" | "knock";
  x: number;
  z: number;
  yaw: number;
  kind: "circle" | "box";
  r: number;
  hx: number;
  hz: number;
  mass: number;
  /** Heights (m, world) of its foot and its top: a car whose highest point is under `base` passes beneath it (a deck's wall or prop over a road), one whose lowest point is above `top` flies over. */
  base: number;
  top: number;
  /**
   * Which ends of a box are faces: bit 0 its −z end, bit 1 its +z end. A cleared bit is the joint to the next piece of a
   * course wall, never met on its own: the wall there goes on. Every prop has both.
   */
  ends: number;
  /** Share of a hit's crush energy the struck car takes: 1 (the default) a rigid solid, less where the solid gives (`PrefabSpec.hardness`). */
  hardness?: number;
  /** A knock prop's knock speed (m/s, `PrefabSpec.knockSpeed`): a car closing at or under it meets the prop as a solid. */
  knockSpeed?: number;
  /** What holds a post (`postOf`); absent: the prop is no post. */
  post?: PostStrength;
};

/** Scatter points closer than this (m) beyond a corridor's wall line, plus the prop's radius, are rejected. */
const SCATTER_CLEAR = 3;
/** Scatter keeps this far (m) from the start line. */
const START_CLEAR = 25;
const SCATTER_TRIES = 40;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Signed distance (m) from (x, z) to the wall line of `path`'s corridor (< 0 inside road + runoff). */
function wallGap(path: TrackPath, x: number, z: number, proj: Projection): number {
  projectPath(path, x, z, -1, proj);
  const k = proj.k;
  return Math.sqrt(proj.dist2) - path.half[k]! - (proj.lateral > 0 ? path.runL[k]! : path.runR[k]!);
}

/** `wallGap` to the nearest of `corridors`. */
function nearestWallGap(corridors: readonly TrackPath[], x: number, z: number, proj: Projection): number {
  let gap = Infinity;
  for (const path of corridors) gap = Math.min(gap, wallGap(path, x, z, proj));
  return gap;
}

function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const ex = bx - ax;
  const ez = bz - az;
  const len2 = ex * ex + ez * ez || 1e-12;
  const f = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / len2));
  const dx = x - ax - ex * f;
  const dz = z - az - ez * f;
  return Math.sqrt(dx * dx + dz * dz);
}

/** Distance (m) from segment (u0, v0)→(u1, v1) to the box |u| ≤ hw, |v| ≤ hd; 0 when they touch. */
function segBoxDist(u0: number, v0: number, u1: number, v1: number, hw: number, hd: number): number {
  // Liang–Barsky clip: any part of the segment inside the box?
  const du = u1 - u0;
  const dv = v1 - v0;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    return t0 <= t1;
  };
  if (clip(-du, u0 + hw) && clip(du, hw - u0) && clip(-dv, v0 + hd) && clip(dv, hd - v0)) return 0;
  // Apart: the gap closes at an endpoint or a box corner.
  const toBox = (u: number, v: number) => hypot2(Math.max(Math.abs(u) - hw, 0), Math.max(Math.abs(v) - hd, 0));
  let d = Math.min(toBox(u0, v0), toBox(u1, v1));
  for (const cu of [-hw, hw]) for (const cv of [-hd, hd]) d = Math.min(d, segDist(cu, cv, u0, v0, u1, v1));
  return d;
}

/**
 * Clearance (m) from a drawn footprint (oriented box: centre x, z; `yaw`; half-extents hw on local x,
 * hd on local z) to `path`'s road + runoff; ≤ 0 when it reaches onto them. Exact for the corridor as
 * the union of its segments, each widened by its half width + runoff on the box's side.
 */
export function boxClear(path: TrackPath, x: number, z: number, yaw: number, hw: number, hd: number): number {
  const c = detCos(yaw);
  const sn = detSin(yaw);
  const reach = hypot2(hw, hd);
  const segs = path.closed ? path.count : path.count - 1;
  let best = Infinity;
  for (let k = 0; k < segs; k++) {
    const b = (k + 1) % path.count;
    const ax = path.x[k]!;
    const az = path.z[k]!;
    const ex = path.x[b]! - ax;
    const ez = path.z[b]! - az;
    const lat = (x - ax) * ez - (z - az) * ex;
    const w = path.half[k]! + (lat > 0 ? path.runL[k]! : path.runR[k]!);
    if (segDist(x, z, ax, az, ax + ex, az + ez) - reach - w >= best) continue;
    // Segment ends in the box's frame: local x = (cos yaw, −sin yaw), local z = (sin yaw, cos yaw).
    const u0 = (ax - x) * c - (az - z) * sn;
    const v0 = (ax - x) * sn + (az - z) * c;
    best = Math.min(best, segBoxDist(u0, v0, u0 + ex * c - ez * sn, v0 + ex * sn + ez * c, hw, hd) - w);
  }
  return best;
}

/**
 * Height a prop stands at: the ground (terrain or a road at ground level), or a bridge deck when
 * the point is on a deck's road / runoff and not also on a road passing underneath.
 */
function standY(track: Track, x: number, z: number): number {
  const ground = track.ground();
  const field = ground.heightAt(x, z, -1e9);
  const top = ground.heightAt(x, z);
  if (top - field < 0.5) return field;
  const seg = blankSegment();
  for (const p of track.paths()) {
    const segs = p.closed ? p.count : p.count - 1;
    for (let k = 0; k < segs; k++) {
      if (p.deck[k]) continue;
      const { ex, ez, len2, f } = segmentAt(p, k, x, z, seg);
      if (f < 0 || f > 1) continue;
      const lat = ((x - p.x[k]!) * ez - (z - p.z[k]!) * ex) / Math.sqrt(len2);
      if (Math.abs(lat) <= p.half[k]! + (lat > 0 ? p.runL[k]! : p.runR[k]!)) return field;
    }
  }
  return top;
}

/** Index of the segment of `path` that arc length `s` falls in (wrapped on a loop, clamped on an open path). */
function segmentIndexAt(path: TrackPath, s: number): number {
  const L = path.length;
  const segs = path.closed ? path.count : path.count - 1;
  const u = Math.floor((path.closed ? ((s % L) + L) % L : Math.max(0, Math.min(L, s))) * (segs / L));
  return path.closed ? u % path.count : Math.min(path.count - 1, u);
}

/**
 * `CHEVRON_RUN` chevron boards on the main loop's outer edge of a turn, the first slot at arc length `startS` and each `stride` m
 * further along the loop, beyond the run-off by `CHEVRON_STANDOFF`. `heading` is the driver's yaw as the boards come into view and
 * `turn` (rad, + left) the turn they announce: each board stands square to the driver with its arrow a quarter turn off `heading`
 * toward the turn. A slot that would put a board onto any road or its run-off, onto a bridge or into a tunnel stays empty.
 */
function placeChevronRun(track: Track, corridors: readonly TrackPath[], startS: number, stride: number, heading: number, turn: number, out: Placed[]): void {
  const path = track.path;
  const pt = blankPoint();
  const outside = turn > 0 ? -1 : 1;
  const yaw = wrapPi(heading + Math.sign(turn) * (Math.PI / 2) - Math.PI);
  const [thick, , width] = PREFABS[PREFAB.chevron].size;
  let standing = 0;
  for (let slot = 0; slot < CHEVRON_SLOTS && standing < CHEVRON_RUN; slot++) {
    const s = startS + slot * stride;
    pointOn(path, s, pt);
    const k = segmentIndexAt(path, s);
    if (path.deck[k] || path.tunnel[k]) continue;
    const lat = outside * (pt.half + (outside > 0 ? path.runL[k]! : path.runR[k]!) + CHEVRON_STANDOFF + width / 2);
    const x = pt.x + pt.tz * lat;
    const z = pt.z - pt.tx * lat;
    if (corridors.some((c) => boxClear(c, x, z, yaw, thick / 2, width / 2) < 0)) continue;
    out.push({ prefab: PREFAB.chevron, x, y: standY(track, x, z), z, yaw, sx: 1, sy: 1, sz: 1 });
    standing++;
  }
}

/**
 * The chevron signs of every shortcut junction that turns more than `CHEVRON_TURN`: a run leading up to the mouth, on the outside of
 * the turn from the loop onto the shortcut, and a run leading on from the rejoin, on the outside of the turn from the shortcut's end
 * back onto the loop. They go last in the list, so no other placement's index (a knock prop's collider id) moves; per shortcut in order,
 * the mouth's run (if it turns enough) and then the rejoin's, `CHEVRON_RUN` boards each.
 */
function placeChevrons(track: Track, out: Placed[]): void {
  const corridors = track.paths();
  const pt = blankPoint();
  for (const junction of junctionsOf(track)) {
    if (Math.abs(junction.mouthTurn) > CHEVRON_TURN) {
      const main = track.pointAt(junction.mouthS, pt);
      placeChevronRun(track, corridors, junction.mouthS, -CHEVRON_GAP, detAtan2(main.tx, main.tz), junction.mouthTurn, out);
    }
    if (Math.abs(junction.exitTurn) > CHEVRON_TURN) placeChevronRun(track, corridors, junction.exitS, CHEVRON_GAP, junction.exitYaw, junction.exitTurn, out);
  }
}

/** Index in `SCENERY_ASSETS` of each asset id: what an authored placement's `asset` names. */
const ASSET_INDEX: ReadonlyMap<string, number> = new Map(SCENERY_ASSETS.map((row, index) => [row.id, index]));

function placeWritten(track: Track, p: TrackJson["props"][number]): Placed {
  if (p.asset !== undefined) {
    const asset = ASSET_INDEX.get(p.asset)!;
    const [sx, sy, sz] = p.size ? p.size : assetScale(SCENERY_ASSETS[asset]!, 1);
    return { prefab: p.prefab, x: p.x, y: standY(track, p.x, p.z), z: p.z, yaw: p.yaw, sx: sx * p.scale, sy: sy * p.scale, sz: sz * p.scale, asset };
  }
  const size = PREFABS[p.prefab].size;
  const s = p.scale;
  return {
    prefab: p.prefab,
    x: p.x,
    y: standY(track, p.x, p.z),
    z: p.z,
    yaw: p.yaw,
    sx: (p.size ? p.size[0] / size[0] : 1) * s,
    sy: (p.size ? p.size[1] / size[1] : 1) * s,
    sz: (p.size ? p.size[2] / size[2] : 1) * s,
    style: p.style,
    stairs: p.stairs,
  };
}

/** The props drawn past the course (`environment.beyond`): on no list of its own props, one draw a kind however far apart they stand. */
export function placeBeyond(track: Track): Placed[] {
  return (track.json.environment.beyond?.props ?? []).map((prop) => ({ ...placeWritten(track, prop), far: true }));
}

/** A slab may lie this far (m) onto a road's edge. */
const PAVING_OVER_ROAD = 0.05;
const SLAB_POINTS = [-0.5, 0, 0.5].flatMap((across) => [-0.5, 0, 0.5].map((along) => [across, along] as const));

function slabPoints(slab: Placed): { x: number; z: number }[] {
  const [width, , length] = PREFABS[slab.prefab].size;
  const cos = detCos(slab.yaw);
  const sin = detSin(slab.yaw);
  return SLAB_POINTS.map(([across, along]) => {
    const u = across * width * slab.sx;
    const v = along * length * slab.sz;
    return { x: slab.x + u * cos + v * sin, z: slab.z - u * sin + v * cos };
  });
}

/** `drawn` without what stands on a street past the course and the paving slabs that reach onto one: a sidewalk is open where a street leaves. */
export function openToBeyond(track: Track, drawn: readonly Placed[]): readonly Placed[] {
  const streets = track.json.environment.beyond?.streets ?? [];
  const onStreet = ({ x, z }: { x: number; z: number }): boolean =>
    streets.some(({ path, width }) => segDist(x, z, path[0]!.x, path[0]!.z, path[path.length - 1]!.x, path[path.length - 1]!.z) < width / 2 - PAVING_OVER_ROAD);
  return drawn.filter((prop) => !(prop.prefab === PREFAB.sidewalk ? slabPoints(prop) : [prop]).some(onStreet));
}

/**
 * The course's authored props, in order: `props` as written, then `along` repeats (beside the race
 * loop, or a traffic route's centreline with `route`; copies on any other road, beside a bridge
 * span or in a tunnel are skipped), then seeded `scatter` (clear of every road: loop, shortcuts,
 * routes), then the chevron runs of the shortcut junctions (`placeChevrons`). y: see `standY` (ground level, or a deck for a prop on a bridge).
 */
function placeAuthored(track: Track): Placed[] {
  const json = track.json;
  const out: Placed[] = [];
  const proj = blankProjection();
  const pt = blankPoint();
  const corridors = track.paths();

  for (const p of json.props) out.push(placeWritten(track, p));

  const nodeS = (i: number, field: string): number => {
    const s = track.nodeS[i];
    if (s === undefined) throw new Error(`${track.id}: ${field} ${i} ≥ ${track.nodeS.length} nodes`);
    return s;
  };
  for (const [ai, a] of json.along.entries()) {
    const route = a.route === undefined ? null : track.routes.find((r) => r.id === a.route);
    if (route === undefined) throw new Error(`${track.id}: along[${ai}].route ${a.route} is not a traffic route`);
    // The race loop between two nodes (whole loop when the range is empty), or a route's whole centreline.
    const path = route ? route.path : track.path;
    const L = path.length;
    const from = route ? 0 : nodeS(a.fromNode ?? 0, `along[${ai}].fromNode`);
    const to = route ? (path.closed ? 0 : L) : a.toNode === undefined ? from : nodeS(a.toNode, `along[${ai}].toNode`);
    const span = path.closed ? (((to - from) % L) + L) % L : to - from;
    const whole = path.closed && span < 1e-6;
    // A whole loop spreads its copies evenly so the seam at `from` has no short gap.
    const n = whole ? Math.max(1, Math.round(L / a.every)) : Math.floor(span / a.every + 1e-9) + 1;
    const step = whole ? L / n : a.every;
    const others = corridors.filter((c) => c !== path);
    const r = PREFABS[a.prefab].foot * a.scale;
    // On its own corridor the drawn footprint (oriented box) must clear the road and runoff too: on a
    // bend the box turns into the road, so a lot inside a corner stays empty. A knock prop (hay bale,
    // cone) may stand on that runoff when the author's `offset` puts it there.
    const size = PREFABS[a.prefab].size;
    const hw = (size[0] * a.scale) / 2;
    const hd = (size[2] * a.scale) / 2;
    const ownClear = PREFABS[a.prefab].body !== "knock";
    for (let j = 0; j < n; j++) {
      const s = from + j * step;
      pointOn(path, s, pt);
      const k = segmentIndexAt(path, s);
      // Nothing beside a bridge span (it would stand on the ground far below) or inside a tunnel.
      if (path.deck[k] || path.tunnel[k]) continue;
      const heading = detAtan2(pt.tx, pt.tz);
      for (const sign of a.side === ALONG_BOTH ? [1, -1] : a.side === "left" ? [1] : [-1]) {
        const lat = sign * (pt.half + (sign > 0 ? path.runL[k]! : path.runR[k]!) + a.offset);
        const x = pt.x + pt.tz * lat;
        const z = pt.z - pt.tx * lat;
        const yaw = sign > 0 ? heading + Math.PI : heading;
        // Never on another road: the footprint's bounding circle keeps off it (lots stay clear of junctions).
        if (others.some((c) => wallGap(c, x, z, proj) < r)) continue;
        if (ownClear && boxClear(path, x, z, yaw, hw, hd) < 0) continue;
        out.push({
          prefab: a.prefab,
          x,
          y: standY(track, x, z),
          z,
          yaw,
          sx: a.scale,
          sy: a.scale,
          sz: a.scale,
        });
      }
    }
  }

  const g0 = track.gates[0]!;
  const b = track.bounds;
  for (const sc of json.scatter) {
    if (sc.drawn) continue;
    const rnd = mulberry32(sc.seed);
    const x0 = b.minX - sc.far;
    const z0 = b.minZ - sc.far;
    const w = b.maxX - b.minX + 2 * sc.far;
    const d = b.maxZ - b.minZ + 2 * sc.far;
    for (let i = 0; i < sc.count; i++) {
      for (let t = 0; t < SCATTER_TRIES; t++) {
        const x = x0 + rnd() * w;
        const z = z0 + rnd() * d;
        const yaw = rnd() * Math.PI * 2;
        const scale = sc.scaleMin + (sc.scaleMax - sc.scaleMin) * rnd();
        const gap = nearestWallGap(corridors, x, z, proj);
        if (gap < sc.near || gap > sc.far || gap < SCATTER_CLEAR + PREFABS[sc.prefab].foot * scale) continue;
        if (segDist(x, z, g0.ax, g0.az, g0.bx, g0.bz) < START_CLEAR) continue;
        out.push({ prefab: sc.prefab, x, y: standY(track, x, z), z, yaw, sx: scale, sy: scale, sz: scale });
        break;
      }
    }
  }
  placeChevrons(track, out);
  return out;
}

/** Half the diagonal (m) of the box `p` is drawn in, from above. */
const spanOf = (p: Placed): number => hypot2(PREFABS[p.prefab].size[0] * p.sx, PREFABS[p.prefab].size[2] * p.sz) / 2;

/** The road samples a wall is down beside: the road's middle, the way out through the gap (unit) and how far (m) from the middle a car that leaves there may get. */
function openEdges(corridors: readonly TrackPath[]): { x: number; z: number; outX: number; outZ: number; reach: number }[] {
  const out: { x: number; z: number; outX: number; outZ: number; reach: number }[] = [];
  for (const path of corridors) {
    for (let i = 0; i < path.count; i++) {
      for (const [wall, run, side] of [[path.wallL, path.runL, 1], [path.wallR, path.runR, -1]] as const) {
        if (openNear(path, wall, i)) out.push({ x: path.x[i]!, z: path.z[i]!, outX: path.tz[i]! * side, outZ: -path.tx[i]! * side, reach: path.half[i]! + run[i]! + VERGE_REACH });
      }
    }
  }
  return out;
}

/** The course's `drawn` scatter: props with no collider in the band round every road's wall line, out of the course's `noGen` places and of reach of a car that leaves the road where a wall is down, clear of every other prop (`standing`) and `apart` m from every other of their kind. */
function placeWoods(track: Track, standing: readonly Placed[]): Placed[] {
  const out: Placed[] = [];
  const woods = track.json.scatter.filter((scatter) => scatter.drawn);
  if (woods.length === 0) return out;
  const proj = blankProjection();
  const corridors = track.paths();
  const open = openEdges(corridors);
  const blocked = noGenOf(track);
  const { minX, maxX, minZ, maxZ } = track.bounds;
  for (const { prefab, count, near, far, seed, scaleMin, scaleMax, apart } of woods) {
    const random = mulberry32(seed);
    const span = (hypot2(PREFABS[prefab].size[0], PREFABS[prefab].size[2]) / 2) * scaleMax;
    const spots = standing.map((p) => ({ x: p.x, z: p.z, clear: p.prefab === prefab ? apart : spanOf(p) + span }));
    for (let tries = count * SCATTER_TRIES, left = count; tries > 0 && left > 0; tries--) {
      const x = minX - far + random() * (maxX - minX + 2 * far);
      const z = minZ - far + random() * (maxZ - minZ + 2 * far);
      if (blocked(x, z)) continue;
      if (spots.some((spot) => hypot2(spot.x - x, spot.z - z) < spot.clear)) continue;
      if (open.some((edge) => (x - edge.x) * edge.outX + (z - edge.z) * edge.outZ > 0 && hypot2(x - edge.x, z - edge.z) < edge.reach)) continue;
      const gap = nearestWallGap(corridors, x, z, proj);
      if (gap < near || gap > far) continue;
      const scale = scaleMin + (scaleMax - scaleMin) * random();
      spots.push({ x, z, clear: apart });
      out.push({ prefab, x, y: standY(track, x, z), z, yaw: random() * Math.PI * 2, sx: scale, sy: scale, sz: scale, wood: true });
      left--;
    }
  }
  return out;
}

/** The last `placeCourse`, for the bench card (`dressing`): written once a call, read by the bench alone. The lists are the call's own. */
export const lastDressing: { course: string; placeMs: number; authored: number; placed: readonly Placed[]; drawn: readonly Placed[] } = { course: "", placeMs: 0, authored: 0, placed: [], drawn: [] };

/**
 * Every prop of the course in index order: the authored props (`placeAuthored`), then the scenery service's solid ones (`placeScenery`:
 * a car can reach them, so they have colliders and go last, behind the chevrons, and no authored index moves), and apart from them
 * the drawn-only scenery and the course's own `drawn` scatter, which have no index and no collider. `arm` is the bench's scenery A/B (`SCENERY_ARM`): `off` places the authored props alone, `draw0` the
 * authored and solid props as `on` does (the same colliders, so the same sim) and no drawn-only scenery. `far`: the far clusters of the drawn list are laid, for the one caller whose art draws them.
 */
export function placeCourse(track: Track, arm: SceneryArm = SCENERY_ARM.on, far = false): { placed: Placed[]; drawn: Placed[] } {
  const start = performance.now();
  const placed = placeAuthored(track);
  const authored = placed.length;
  const { solid, drawn } = arm === SCENERY_ARM.off ? { solid: [], drawn: [] } : placeScenery(track, placed, far && arm === SCENERY_ARM.on);
  for (const p of solid) placed.push(p);
  const drawnKept = arm === SCENERY_ARM.on ? [...drawn, ...placeWoods(track, [...placed, ...drawn.filter((p) => !p.far)])] : [];
  Object.assign(lastDressing, { course: track.id, placeMs: performance.now() - start, authored, placed, drawn: drawnKept });
  return { placed, drawn: drawnKept };
}

/** `placeCourse`'s props with colliders and indices under the bench's scenery `arm`: the list the sim, the AI's sight, the crash camera and the dummies' world read. */
export function placeProps(track: Track, arm: SceneryArm = SCENERY_ARM.on): Placed[] {
  return placeCourse(track, arm).placed;
}

/** A circle collider whose placement's x and z scales differ by more than this share of the larger is an ellipse (`ellipseCircles`). */
const ELLIPSE_FROM = 0.01;
/** How far (m) the circles of an ellipse may fall inside its curve between two neighbours (the scallop), before the test's own measure of it (`collider-drawn.test.ts`, 0.15 m). */
const ELLIPSE_SCALLOP = 0.12;

/**
 * An ellipse of semi-axes `semiX` (local x) and `semiZ` as circles, triples of the offset of the middle along x, along z and the radius: along the long axis, each the largest circle that fits the ellipse about its middle
 * (radius b sqrt(1 - x^2 / (a^2 - b^2)), a and b the long and short semi-axes, on the axis between its two centres of curvature), spaced so the scallop between two neighbours is `ELLIPSE_SCALLOP`. Each touches the curve from inside
 * and none leaves it: no wall stands where nothing is drawn. The prism has circles and boxes only, and a circle takes the contact code's smooth normals along the whole edge.
 */
function ellipseCircles(semiX: number, semiZ: number): number[] {
  const alongX = semiX >= semiZ;
  const a = Math.max(semiX, semiZ);
  const b = Math.min(semiX, semiZ);
  const reach = a - (b * b) / a;
  const radius = (u: number): number => b * Math.sqrt(Math.max(0, 1 - (u * u) / (a * a - b * b)));
  const out: number[] = [];
  let u = -reach;
  for (;;) {
    out.push(alongX ? u : 0, alongX ? 0 : u, radius(u));
    if (u >= reach) break;
    const r = Math.max(radius(u), 1e-6);
    const next = Math.min(reach, u + 2 * Math.sqrt(2 * Math.min(r, radius(Math.min(reach, u + 2 * Math.sqrt(2 * r * ELLIPSE_SCALLOP)))) * ELLIPSE_SCALLOP));
    u = Math.max(next, u + ELLIPSE_SCALLOP);
  }
  return out;
}

/** How far (m) the point (x, z) lies outside collider `c` (0 on or inside it). */
export function colliderGap(c: PropCollider, x: number, z: number): number {
  const dx = x - c.x;
  const dz = z - c.z;
  if (c.kind === "circle") return Math.max(0, hypot2(dx, dz) - c.r);
  const lx = dx * detCos(c.yaw) - dz * detSin(c.yaw);
  const lz = dx * detSin(c.yaw) + dz * detCos(c.yaw);
  return hypot2(Math.max(0, Math.abs(lx) - c.hx), Math.max(0, Math.abs(lz) - c.hz));
}

/**
 * Colliders of the solid / knock placements, scaled by each placement's sx / sy / sz: one per piece of the prefab's `collider`
 * union, all with the placement's `index` (a knock prop is knocked as one), each piece's offset turned by the placement's yaw
 * (a box also by its own; a circle stretched unevenly is an ellipse of circles).
 */
export function propColliders(placed: readonly Placed[]): PropCollider[] {
  const out: PropCollider[] = [];
  for (const [index, p] of placed.entries()) {
    const spec = PREFABS[p.prefab];
    if (spec.body === "none") continue;
    const post = postOf(p.prefab, p.style);
    const cos = detCos(p.yaw);
    const sin = detSin(p.yaw);
    for (const c of streetTrunk(p.style, p.sx) ?? spec.collider) {
      const ox = (c.x ?? 0) * p.sx;
      const oz = (c.z ?? 0) * p.sz;
      if (c.kind === "circle" && Math.abs(p.sx - p.sz) > ELLIPSE_FROM * Math.max(p.sx, p.sz)) {
        // A circle stretched unevenly is an ellipse (the Mall's basin, drawn 320 x 96 m): a prism has circle or box only, so its footprint is circles along its long axis.
        const circles = ellipseCircles(c.r * p.sx, c.r * p.sz);
        for (let k = 0; k < circles.length; k += 3) {
          const px = ox + circles[k]!;
          const pz = oz + circles[k + 1]!;
          out.push({
            index,
            prefab: p.prefab,
            body: spec.body,
            x: p.x + px * cos + pz * sin,
            z: p.z - px * sin + pz * cos,
            yaw: p.yaw,
            kind: "circle",
            r: circles[k + 2]!,
            hx: circles[k + 2]!,
            hz: circles[k + 2]!,
            mass: spec.mass * p.sx * p.sy * p.sz,
            base: p.y + (c.y0 ?? 0) * p.sy,
            top: p.y + (c.y1 ?? spec.size[1]) * p.sy,
            ends: 3,
            hardness: spec.hardness,
            knockSpeed: spec.knockSpeed,
          });
        }
        continue;
      }
      const hx = c.kind === "circle" ? c.r * Math.max(p.sx, p.sz) : c.hx * p.sx;
      const hz = c.kind === "circle" ? hx : c.hz * p.sz;
      out.push({
        index,
        prefab: p.prefab,
        body: spec.body,
        x: p.x + ox * cos + oz * sin,
        z: p.z - ox * sin + oz * cos,
        yaw: p.yaw + (c.kind === "box" ? (c.yaw ?? 0) : 0),
        kind: c.kind,
        r: c.kind === "circle" ? hx : Math.sqrt(hx * hx + hz * hz),
        hx,
        hz,
        mass: post === undefined ? spec.mass * p.sx * p.sy * p.sz : post.massKg,
        base: p.y + (c.y0 ?? 0) * p.sy,
        top: p.y + (c.y1 ?? spec.size[1]) * p.sy,
        ends: 3,
        hardness: spec.hardness,
        knockSpeed: spec.knockSpeed,
        post,
      });
    }
  }
  return out;
}

/**
 * Collider `c` as a prism of `solids` in the given role (`PROP`, `WALL`, `KNOCK`): the one builder every static solid goes
 * through, whatever made the collider (a placed prop, a wall piece, a rig's plate, the Lab's room). Returns its patch index.
 */
function addCollider(solids: Surface, c: PropCollider, role: number, moves = false): number {
  return solids.addPrism({ x: c.x, z: c.z, yaw: c.yaw, hx: c.hx, hz: c.hz, circle: c.kind === "circle", base: c.base, top: c.top, ends: c.ends, hardness: c.hardness, knockSpeed: c.knockSpeed, mass: c.mass, id: c.index, role, moves, material: c.prefab === null ? undefined : PREFABS[c.prefab].material });
}

/**
 * A scene's solids as one sealed surface (`armSolids` makes the scene's point queries read it, `propContact` the cars'
 * footprints): the course's wall pieces first, so patch `i` is wall piece `i`, then its props.
 */
export function solidsOf(walls: readonly PropCollider[], props: readonly PropCollider[]): Surface {
  const solids = new Surface();
  for (const c of walls) addCollider(solids, c, WALL);
  const posts: ConstructorParameters<typeof PostField>[0][number][] = [];
  for (const c of props) {
    const prism = addCollider(solids, c, c.body === "knock" ? KNOCK : PROP);
    if (c.post === undefined) continue;
    const last = posts.at(-1);
    if (last?.prop === c.index) {
      last.prisms++;
      last.foot = Math.min(last.foot, c.base);
      last.top = Math.max(last.top, c.top);
    } else posts.push({ prop: c.index, strength: c.post, firstPrism: prism, prisms: 1, foot: c.base, top: c.top });
  }
  if (posts.length > 0) solids.posts = new PostField(posts);
  solids.seal();
  return solids;
}
