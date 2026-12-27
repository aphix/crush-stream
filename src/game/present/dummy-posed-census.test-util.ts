import { hypot3 } from "../kernel/physics-core.js";
import { meshCensus, weldIds } from "../kernel/mesh-census.test-util.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { crossDepth, TriangleGrid, triangleFacts } from "./dummy-posed-geometry.test-util.ts";
import type { Figure, Posed } from "./dummy-posed.test-util.ts";
import { BONES_ATTRIBUTE, HEAD, LEFT_ARM, LEFT_FOOT, LEFT_LEG, RIGHT_ARM, RIGHT_FOOT, RIGHT_LEG, ROW_TEXELS, TORSO } from "./dummy-rig.ts";
import { PARTS } from "./ragdoll-body.ts";
import { STOOP_SEAT_OUT } from "../world/openworld/interior-kinds.ts";
import { STOOP, stoopStepRange } from "../world/openworld/openworld-facade-solids.ts";

/** What posing a dressed figure does to the mesh the game draws: cracks at seams, folded, collapsed and crossing triangles at each joint, and where a hem stands against the skin. */

const XYZ = 3;
const VEC4 = 4;
/** Vertices within this far (m) at rest are one point. */
const WELD_M = 1e-5;
/** Welded vertices that stand this far (m) apart once posed are a crack. */
const CRACK_M = 1e-4;
/** A triangle under this share of its rest area is collapsed; one under this area (m²) that was not at rest has no area. */
const COLLAPSE_SHARE = 0.1;
const ZERO_AREA_M2 = 5e-8;
/** Triangles smaller than this (m²) at rest are not judged for folding or collapse: slivers of the lofts turn freely. */
const JUDGED_AREA_M2 = 1e-5;
/** A fold is a normal turned past a right angle from where its bones carry it. */
const FOLDED_DOT = 0;
/** Edges shorter than this (m) at rest are not read for stretch. */
const STRETCHED_EDGE_M = 1e-3;
/** Two skin triangles crossing deeper than this (m) are interpenetrating. */
const CROSSING_M = 1e-4;
/** A garment vertex this far (m) inside the skin is sunk into it, the skin poking through the cloth: the shells are tucked 2 mm under the skin on purpose. */
const SUNK_M = 0.004;
/** How far (m) from a garment vertex the skin is looked for, and (at rest) how far to tell a vertex that stood inside the body already: a pole tucked in the neck is deeper than the first. */
const GARMENT_REACH_M = 0.04;
const INSIDE_REACH_M = 0.2;
/** The grid's cell (m): about a body triangle's span. */
const CELL_M = 0.05;
/** How far (m) from a hem the skin is looked for. */
const HEM_REACH_M = 0.04;
/** A posed hem with no skin this near (m) is read as standing this far off it. */
const HEM_LOST_M = 0.12;
/** A hem that moves this far (m) off or into the skin, from where it stood at rest, is counted. */
const HEM_MISS_M = 0.003;
const MM = 1000;

export const JOINT_NAMES = ["neck", "shoulder", "elbow", "hip", "knee", "ankle", "crotch", "elsewhere"] as const;
export type JointName = (typeof JOINT_NAMES)[number];

/** The bone pairs (lower index first, as the body blends them) each joint sits between. */
const JOINT_BONES: Record<Exclude<JointName, "elsewhere">, readonly (readonly [number, number])[]> = {
  neck: [[TORSO, HEAD]],
  shoulder: [[TORSO, LEFT_ARM], [TORSO, RIGHT_ARM]],
  elbow: [[LEFT_ARM, LEFT_ARM + 1], [RIGHT_ARM, RIGHT_ARM + 1]],
  hip: [[TORSO, LEFT_LEG], [TORSO, RIGHT_LEG]],
  knee: [[LEFT_LEG, LEFT_LEG + 1], [RIGHT_LEG, RIGHT_LEG + 1]],
  ankle: [[LEFT_LEG + 1, LEFT_FOOT], [RIGHT_LEG + 1, RIGHT_FOOT]],
  crotch: [[LEFT_LEG, RIGHT_LEG]],
};

/** The joint a bone pair (either order) is between, or "elsewhere". */
function jointOfBones(a: number, b: number): JointName {
  const [low, high] = [Math.min(a, b), Math.max(a, b)];
  for (const [name, pairs] of Object.entries(JOINT_BONES)) if (pairs.some(([x, y]) => x === low && y === high)) return name as JointName;
  return "elsewhere";
}

/** What posing did to the triangles that touch one joint's blend (crossings: the body's skin crossing itself there); `at` is the middle of the worst triangle seen (the deepest crossing, else the first folded or flattened one), null for none. */
export type JointReading = { triangles: number; folded: number; collapsed: number; zeroArea: number; stretch: number; squash: number; crossings: number; deepestMm: number; at: readonly number[] | null; sunk: number; sunkMm: number; sunkAt: readonly number[] | null; sunkVertex: number };

/** Hem vertices (the open edge of a garment) measured against the skin: the most one moved off it and into it (mm) against where it stood at rest, how many moved over `HEM_MISS_M`, and where the worst two are (vertex). */
export type HemReading = { measured: number; liftMm: number; sinkMm: number; over: number; liftAt: number; sinkAt: number; liftSkin: number; sinkSkin: number };

/** The skin crossing itself between two body parts (named by `BONE_NAMES`, sorted, joined by `~`): how many triangle pairs cross, the deepest (mm) and the middle of that triangle. */
export type PairReading = { crossings: number; deepestMm: number; at: readonly number[] };

/** The part each bone drives, by its index in `PARTS`. */
export const BONE_NAMES = ["torso", "head", "upperArmL", "forearmL", "upperArmR", "forearmR", "thighL", "shinL", "thighR", "shinR", "footL", "footR"] as const;

export type PoseCensus = {
  triangles: number;
  open: number;
  nonManifold: number;
  flipped: number;
  degenerate: number;
  /** Groups of vertices welded at rest that stand apart once posed, the widest (mm) and its two vertices (-1: none). */
  cracks: number;
  widestCrackMm: number;
  widestCrack: readonly [number, number];
  joints: Record<JointName, JointReading>;
  /** The skin crossing itself, by the pair of parts that cross. */
  pairs: Record<string, PairReading>;
  hems: HemReading;
};

const blankJoint = (): JointReading => ({ triangles: 0, folded: 0, collapsed: 0, zeroArea: 0, stretch: 1, squash: 1, crossings: 0, deepestMm: 0, at: null, sunk: 0, sunkMm: 0, sunkAt: null, sunkVertex: -1 });

/** The middle of triangle (`a`, `b`, `c`) of `position`. */
function middleOf(position: Float32Array, a: number, b: number, c: number): number[] {
  return [0, 1, 2].map((axis) => (position[a * XYZ + axis]! + position[b * XYZ + axis]! + position[c * XYZ + axis]!) / 3);
}

const _restNormal = new Float64Array(3);
const _poseNormal = new Float64Array(3);
const _carried = new Float64Array(3);
const _turned = new Float64Array(3);
const _cross = new Float64Array(3);

/** Each part's turn (x, y, z, w) from the pose rows of `figure`'s slot: what its bone does to a direction. */
function boneTurns({ mesh, slot }: Figure): Float64Array {
  const rows = mesh["rows"] as Float32Array;
  const turns = new Float64Array(PARTS.length * VEC4);
  for (let bone = 0; bone < PARTS.length; bone++) for (let k = 0; k < VEC4; k++) turns[bone * VEC4 + k] = rows[(slot * ROW_TEXELS + 2 * bone) * VEC4 + VEC4 + k]!;
  return turns;
}

/** `weight` of direction `n` turned by part `bone`'s rotation added onto `_carried`. */
function addTurned(turns: Float64Array, bone: number, n: Float64Array, weight: number): void {
  const [qx, qy, qz, qw] = [turns[bone * VEC4]!, turns[bone * VEC4 + 1]!, turns[bone * VEC4 + 2]!, turns[bone * VEC4 + 3]!];
  _cross[0] = qy * n[2]! - qz * n[1]!;
  _cross[1] = qz * n[0]! - qx * n[2]!;
  _cross[2] = qx * n[1]! - qy * n[0]!;
  _turned[0] = n[0]! + 2 * (qw * _cross[0]! + qy * _cross[2]! - qz * _cross[1]!);
  _turned[1] = n[1]! + 2 * (qw * _cross[1]! + qz * _cross[0]! - qx * _cross[2]!);
  _turned[2] = n[2]! + 2 * (qw * _cross[2]! + qx * _cross[1]! - qy * _cross[0]!);
  for (let axis = 0; axis < XYZ; axis++) _carried[axis] = _carried[axis]! + weight * _turned[axis]!;
}

/** Where the bones carry triangle (`a`, `b`, `c`)'s rest normal: each corner's two bones' turns of it, blended by the corner's weight, summed into `_carried`. */
function carriedNormal(turns: Float64Array, bones: Float32Array, a: number, b: number, c: number): void {
  _carried.fill(0);
  for (const v of [a, b, c]) {
    const w = bones[v * VEC4 + 2]!;
    addTurned(turns, bones[v * VEC4]!, _restNormal, 1 - w);
    if (w > 0) addTurned(turns, bones[v * VEC4 + 1]!, _restNormal, w);
  }
}

/** The primary bone of vertex `v` (the one with the larger share). */
function primaryBone(bones: Float32Array, v: number): number {
  return bones[v * VEC4 + 2]! < 0.5 ? bones[v * VEC4]! : bones[v * VEC4 + 1]!;
}

/** The joint a triangle is in: the one whose blend any of its corners carries, else "elsewhere". */
function jointOfTriangle(bones: Float32Array, a: number, b: number, c: number): JointName {
  for (const v of [a, b, c]) {
    const w = bones[v * VEC4 + 2]!;
    if (w > 0 && w < 1) return jointOfBones(bones[v * VEC4]!, bones[v * VEC4 + 1]!);
  }
  return "elsewhere";
}

/** The joint two crossing triangles bend about, from the primary bones of their corners: one pair of bones is a joint, any other mix is elsewhere. */
function jointOfCrossing(bones: Float32Array, first: readonly number[], second: readonly number[]): JointName {
  const set = new Set([...first, ...second].map((v) => primaryBone(bones, v)));
  if (set.size !== 2) return "elsewhere";
  const [a, b] = [...set];
  return jointOfBones(a!, b!);
}

const weldCache = new WeakMap<Float32Array, Int32Array>();

/** Each vertex's welded id at rest (`WELD_M`), made once for a rest shape. */
function restWelds(rest: Posed): Int32Array {
  let ids = weldCache.get(rest.hung);
  if (ids === undefined) weldCache.set(rest.hung, (ids = weldIds(rest.hung, WELD_M)));
  return ids;
}

/** The welded groups at rest, of the vertices the triangles of `rest` use, with more than one member, as lists of vertices. */
function weldedGroups(rest: Posed): number[][] {
  const ids = restWelds(rest);
  const used = new Uint8Array(ids.length);
  for (const v of rest.index) used[v] = 1;
  const groups = new Map<number, number[]>();
  for (let v = 0; v < ids.length; v++) {
    if (used[v] === 0) continue;
    const members = groups.get(ids[v]!);
    if (members === undefined) groups.set(ids[v]!, [v]);
    else members.push(v);
  }
  return [...groups.values()].filter((members) => members.length > 1);
}

/** Edge between welded ids as one number. */
const edgeKey = (from: number, to: number, count: number): number => (from < to ? from * count + to : to * count + from);

/** The vertices on the open edges of the garments (the triangles with a corner past the body), welded at rest. */
function hemVertices(rest: Posed): number[] {
  const ids = restWelds(rest);
  const uses = new Map<number, number>();
  const ends = new Map<number, readonly [number, number]>();
  for (let t = 0; t < rest.index.length; t += 3) {
    const corners = [rest.index[t]!, rest.index[t + 1]!, rest.index[t + 2]!];
    if (corners.every((v) => v < BODY_VERTICES)) continue;
    for (let k = 0; k < 3; k++) {
      const [from, to] = [corners[k]!, corners[(k + 1) % 3]!];
      if (ids[from] === ids[to]) continue;
      const key = edgeKey(ids[from]!, ids[to]!, ids.length);
      uses.set(key, (uses.get(key) ?? 0) + 1);
      ends.set(key, [from, to]);
    }
  }
  const hem = new Set<number>();
  for (const [key, count] of uses) if (count === 1) for (const v of ends.get(key)!) hem.add(v);
  return [...hem].filter((v) => v >= BODY_VERTICES);
}

/** Cracks: welded groups of `rest` whose vertices stand apart in `posed`. */
function cracksOf(rest: Posed, posed: Posed): { cracks: number; widestMm: number; widest: readonly [number, number] } {
  let [cracks, widest] = [0, 0];
  let widestPair: readonly [number, number] = [-1, -1];
  for (const members of weldedGroups(rest)) {
    const first = members[0]!;
    let apart = 0;
    for (const v of members.slice(1)) {
      const gap = hypot3(posed.position[v * XYZ]! - posed.position[first * XYZ]!, posed.position[v * XYZ + 1]! - posed.position[first * XYZ + 1]!, posed.position[v * XYZ + 2]! - posed.position[first * XYZ + 2]!);
      if (gap > apart) [apart, widestPair] = [gap, gap > widest ? [first, v] : widestPair];
    }
    if (apart <= CRACK_M) continue;
    cracks++;
    widest = Math.max(widest, apart);
  }
  return { cracks, widestMm: widest * MM, widest: widestPair };
}

/** How each drawn triangle turned, collapsed or stretched from `rest` to `posed`, added to the reading of the joint it is in. */
function readTriangles(rest: Posed, posed: Posed, bones: Float32Array, turns: Float64Array, joints: Record<JointName, JointReading>): void {
  for (let t = 0; t < rest.index.length; t += 3) {
    const [a, b, c] = [rest.index[t]!, rest.index[t + 1]!, rest.index[t + 2]!];
    const reading = joints[jointOfTriangle(bones, a, b, c)];
    reading.triangles++;
    const restArea = triangleFacts(rest.position, a, b, c, _restNormal);
    const poseArea = triangleFacts(posed.position, a, b, c, _poseNormal);
    const before = [reading.zeroArea, reading.collapsed, reading.folded];
    if (restArea >= ZERO_AREA_M2 && poseArea < ZERO_AREA_M2) reading.zeroArea++;
    if (restArea >= JUDGED_AREA_M2) {
      if (poseArea < COLLAPSE_SHARE * restArea) reading.collapsed++;
      carriedNormal(turns, bones, a, b, c);
      if (_carried[0]! * _poseNormal[0]! + _carried[1]! * _poseNormal[1]! + _carried[2]! * _poseNormal[2]! < FOLDED_DOT) reading.folded++;
    }
    if (reading.at === null && (reading.zeroArea !== before[0] || reading.collapsed !== before[1] || reading.folded !== before[2])) reading.at = middleOf(posed.position, a, b, c);
    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
      const length = (position: Float32Array): number => hypot3(position[to * XYZ]! - position[from * XYZ]!, position[to * XYZ + 1]! - position[from * XYZ + 1]!, position[to * XYZ + 2]! - position[from * XYZ + 2]!);
      const before = length(rest.position);
      if (before < STRETCHED_EDGE_M) continue;
      const ratio = length(posed.position) / before;
      reading.stretch = Math.max(reading.stretch, ratio);
      reading.squash = Math.min(reading.squash, ratio);
    }
  }
}

/** The pair of parts a crossing is between, from the primary bone of each triangle's first corner. */
function pairOfCrossing(bones: Float32Array, first: number, second: number): string {
  return [BONE_NAMES[primaryBone(bones, first)]!, BONE_NAMES[primaryBone(bones, second)]!].sort().join("~");
}

/** The skin's triangles crossing each other (not neighbours: no welded vertex in common), added to the joint their bones bend about and to the pair of parts they are between. */
function readCrossings(rest: Posed, posed: Posed, bones: Float32Array, joints: Record<JointName, JointReading>, pairs: Record<string, PairReading>): void {
  const ids = restWelds(rest);
  const grid = skinGrid(posed);
  grid.pairs((first, second) => {
    const [a, b] = [grid.cornersOf(first), grid.cornersOf(second)];
    if (a.some((u) => b.some((v) => ids[u] === ids[v]))) return;
    const depth = crossDepth(posed.position, a[0], a[1], a[2], b[0], b[1], b[2]);
    if (depth <= CROSSING_M) return;
    const reading = joints[jointOfCrossing(bones, a, b)];
    reading.crossings++;
    const middle = middleOf(posed.position, a[0], a[1], a[2]);
    if (depth * MM > reading.deepestMm) [reading.deepestMm, reading.at] = [depth * MM, middle];
    const pair = (pairs[pairOfCrossing(bones, a[0], b[0])] ??= { crossings: 0, deepestMm: 0, at: middle });
    pair.crossings++;
    if (depth * MM > pair.deepestMm) [pair.deepestMm, pair.at] = [depth * MM, middle];
  });
}

/** A figure standing on a surface: the height (m) of what is under (`x`, `z`). */
export type Surface = (x: number, z: number) => number;

/** The treads' height under a sitter at the origin facing +z on a stoop's third step (the facade is `STOOP_SEAT_OUT` behind her): the sill behind the landing, each step's top, the street past the foot. */
export function stoopSurface(_x: number, z: number): number {
  const out = STOOP_SEAT_OUT + z;
  if (out < 0) return STOOP.sill;
  for (let step = 1; step <= STOOP.steps; step++) {
    const range = stoopStepRange(step);
    if (out >= range.near && out < range.far) return range.top;
  }
  return 0;
}

/** Where a pose stands on its surface: the lowest drawn point of each foot over the surface under it, how deep anything drawn sinks into it, and how far the lowest torso or thigh vertex over the highest surface a thigh lies over (the seat) is over it (mm; negative: inside). */
export type ContactReading = { footGapLowMm: number; footGapHighMm: number; sunkMm: number; sunkAt: readonly number[]; seatGapMm: number };

const FEET = [10, 11] as const;
const SEAT_BONES = [0, 6, 8] as const;
const THIGH_BONES = [6, 8] as const;

/** The reading of how `posed` stands on `surface`: bones named by `BONE_NAMES`; every drawn vertex counts, clothes and shoes included. */
export function surfaceContact(figure: Figure, posed: Posed, surface: Surface): ContactReading {
  const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE).array as Float32Array;
  const feet = [Infinity, Infinity];
  const thighHeights = Array.from({ length: posed.drawn.length }, (_, v) => (posed.drawn[v] === 1 && THIGH_BONES.includes(primaryBone(bones, v) as 6 | 8) ? surface(posed.position[v * XYZ]!, posed.position[v * XYZ + 2]!) : -Infinity));
  const seatTop = Math.max(...thighHeights);
  let [sunk, seat] = [0, Infinity];
  let sunkAt: readonly number[] = [0, 0, 0];
  for (let v = 0; v < posed.drawn.length; v++) {
    if (posed.drawn[v] === 0) continue;
    const [x, y, z] = [posed.position[v * XYZ]!, posed.position[v * XYZ + 1]!, posed.position[v * XYZ + 2]!];
    const over = y - surface(x, z);
    if (-over > sunk) [sunk, sunkAt] = [-over, [x, y, z]];
    const bone = primaryBone(bones, v);
    const foot = FEET.indexOf(bone as (typeof FEET)[number]);
    if (foot >= 0) feet[foot] = Math.min(feet[foot]!, over);
    if (SEAT_BONES.includes(bone as (typeof SEAT_BONES)[number]) && surface(x, z) === seatTop) seat = Math.min(seat, over);
  }
  return { footGapLowMm: Math.min(...feet) * MM, footGapHighMm: Math.max(...feet) * MM, sunkMm: sunk * MM, sunkAt, seatGapMm: seat * MM };
}

/** One foot: its lowest drawn point (m), how far that foot's lowest vertex stands over the surface under it (mm; negative: inside), and the lowest and highest surface under any of its vertices (m). */
export type FootReading = { lowY: number; gapMm: number; lowerTop: number; upperTop: number };

/** The two feet of `figure`, as `posed` draws them over `surface`: left then right. */
export function footReadings(figure: Figure, posed: Posed, surface: Surface): readonly [FootReading, FootReading] {
  const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE).array as Float32Array;
  const feet = FEET.map(() => ({ lowY: Infinity, gapMm: Infinity, lowerTop: Infinity, upperTop: -Infinity }));
  for (let v = 0; v < posed.drawn.length; v++) {
    if (posed.drawn[v] === 0) continue;
    const foot = FEET.indexOf(primaryBone(bones, v) as (typeof FEET)[number]);
    if (foot < 0) continue;
    const [x, y, z] = [posed.position[v * XYZ]!, posed.position[v * XYZ + 1]!, posed.position[v * XYZ + 2]!];
    const under = surface(x, z);
    const reading = feet[foot]!;
    reading.lowY = Math.min(reading.lowY, y);
    reading.gapMm = Math.min(reading.gapMm, (y - under) * MM);
    reading.lowerTop = Math.min(reading.lowerTop, under);
    reading.upperTop = Math.max(reading.upperTop, under);
  }
  return [feet[0]!, feet[1]!];
}

/** A foot whose lowest point moved no more than this (mm) since the frame before is planted; one that moved more is in transit between treads. */
const PLANTED_MM = 3;

/** What is wrong with `foot` (whose lowest point was `lowYBefore` m a frame ago), or null: a planted foot stands on its tread within `soleMm`; a foot in transit lies between the lowest tread under it and the highest of that and the seat's tread (`seatTop` m: where the foot comes from or goes to), never below the lowest. */
export function footBreaks(foot: FootReading, lowYBefore: number, soleMm: number, seatTop: number): string | null {
  const planted = Math.abs(foot.lowY - lowYBefore) * MM <= PLANTED_MM;
  if (planted && foot.gapMm < -soleMm) return `planted foot ${-foot.gapMm.toFixed(0)} mm inside its tread`;
  if (planted && foot.gapMm > soleMm) return `planted foot ${foot.gapMm.toFixed(0)} mm over its tread`;
  if (!planted && foot.lowY * MM < foot.lowerTop * MM - soleMm) return `foot in transit ${(foot.lowerTop * MM - foot.lowY * MM).toFixed(0)} mm below the lowest tread under it`;
  if (!planted && foot.lowY * MM > Math.max(foot.upperTop, seatTop) * MM + soleMm) return `foot in transit ${(foot.lowY * MM - Math.max(foot.upperTop, seatTop) * MM).toFixed(0)} mm over the highest tread it moves between`;
  return null;
}

/** The garment vertices the triangles of `rest` use. */
function garmentVertices(rest: Posed): number[] {
  return [...new Set(rest.index.filter((v) => v >= BODY_VERTICES))];
}

/** Garment vertices standing inside the skin by more than `SUNK_M` when posed and not at rest (nor inside the body at rest, nearest skin within `INSIDE_REACH_M`), added to the joint of the garment's bone and the skin's: the skin poking through the cloth. */
function readGarments(rest: Posed, posed: Posed, bones: Float32Array, joints: Record<JointName, JointReading>): void {
  const [restSkin, poseSkin] = [skinGrid(rest), skinGrid(posed)];
  for (const v of garmentVertices(rest)) {
    const [rx, ry, rz] = [rest.position[v * XYZ]!, rest.position[v * XYZ + 1]!, rest.position[v * XYZ + 2]!];
    const [px, py, pz] = [posed.position[v * XYZ]!, posed.position[v * XYZ + 1]!, posed.position[v * XYZ + 2]!];
    const skin = poseSkin.nearest(px, py, pz, GARMENT_REACH_M, () => true);
    if (skin < 0) continue;
    const after = poseSkin.signedDistanceTo(skin, px, py, pz);
    if (after >= -SUNK_M) continue;
    const near = restSkin.nearest(rx, ry, rz, INSIDE_REACH_M, () => true);
    if (near >= 0 && restSkin.signedDistanceTo(near, rx, ry, rz) < -SUNK_M) continue;
    const reading = joints[jointOfBones(primaryBone(bones, v), primaryBone(bones, poseSkin.cornersOf(skin)[0]))];
    reading.sunk++;
    if (-after * MM > reading.sunkMm) [reading.sunkMm, reading.sunkAt, reading.sunkVertex] = [-after * MM, [px, py, pz], v];
  }
}

/** The skin's triangles of `figure`'s drawn body, as a grid over `position`. */
function skinGrid(posed: Posed): TriangleGrid {
  const skin: number[] = [];
  for (let t = 0; t < posed.index.length; t += 3) if (posed.index[t]! < BODY_VERTICES && posed.index[t + 1]! < BODY_VERTICES && posed.index[t + 2]! < BODY_VERTICES) skin.push(posed.index[t]!, posed.index[t + 1]!, posed.index[t + 2]!);
  return new TriangleGrid(posed.position, skin, CELL_M);
}

/**
 * How far each hem vertex stands from the skin nearest it, posed against at rest (a hem within `HEM_REACH_M` of the skin at rest; posed, none within `HEM_LOST_M` reads as that far): the most one stood
 * off it more (lift) and the most one stood into it (sink). Read against whatever skin is nearest in each state, not one triangle followed, so a sleeve's cuff swinging past a thigh reads as nothing.
 */
function readHems(rest: Posed, posed: Posed): HemReading {
  const reading: HemReading = { measured: 0, liftMm: 0, sinkMm: 0, over: 0, liftAt: -1, sinkAt: -1, liftSkin: -1, sinkSkin: -1 };
  const [restSkin, poseSkin] = [skinGrid(rest), skinGrid(posed)];
  for (const v of hemVertices(rest)) {
    const at = (position: Float32Array): [number, number, number] => [position[v * XYZ]!, position[v * XYZ + 1]!, position[v * XYZ + 2]!];
    const skin = restSkin.nearest(...at(rest.position), HEM_REACH_M, () => true);
    if (skin < 0) continue;
    const before = restSkin.signedDistanceTo(skin, ...at(rest.position));
    const posedSkin = poseSkin.nearest(...at(posed.position), HEM_LOST_M, () => true);
    const after = posedSkin < 0 ? HEM_LOST_M : poseSkin.signedDistanceTo(posedSkin, ...at(posed.position));
    reading.measured++;
    const moved = after - before;
    if (Math.abs(moved) > HEM_MISS_M) reading.over++;
    const skinVertex = posedSkin < 0 ? restSkin.cornersOf(skin)[0] : poseSkin.cornersOf(posedSkin)[0];
    if (moved * MM > reading.liftMm) [reading.liftMm, reading.liftAt, reading.liftSkin] = [moved * MM, v, skinVertex];
    if (-moved * MM > reading.sinkMm) [reading.sinkMm, reading.sinkAt, reading.sinkSkin] = [-moved * MM, v, skinVertex];
  }
  return reading;
}

/** The deepest the skin crosses itself (mm) at `joint`, as `poseCensus` reads it, off the triangles of the parts the joint is between alone: for a row that reads many moments. */
export function jointCrossingMm(figure: Figure, rest: Posed, posed: Posed, joint: keyof typeof JOINT_BONES): number {
  const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE).array as Float32Array;
  const parts = JOINT_BONES[joint].flat();
  const index: number[] = [];
  for (let t = 0; t < posed.index.length; t += 3) {
    const corners = posed.index.slice(t, t + 3);
    if (corners.every((v) => parts.includes(primaryBone(bones, v)))) index.push(...corners);
  }
  const joints = Object.fromEntries(JOINT_NAMES.map((name) => [name, blankJoint()])) as Record<JointName, JointReading>;
  readCrossings(rest, { ...posed, index }, bones, joints, {});
  return joints[joint].deepestMm;
}

/** The census of `figure` as `posed` against the same figure standing (`rest`): the welded-edge census of what is drawn, then the cracks, the joints and the hems. */
export function poseCensus(figure: Figure, rest: Posed, posed: Posed): PoseCensus {
  const bones = figure.mesh.geometry.getAttribute(BONES_ATTRIBUTE).array as Float32Array;
  const welded = meshCensus(posed.position, posed.index, WELD_M);
  const joints = Object.fromEntries(JOINT_NAMES.map((name) => [name, blankJoint()])) as Record<JointName, JointReading>;
  readTriangles(rest, posed, bones, boneTurns(figure), joints);
  const pairs: Record<string, PairReading> = {};
  readCrossings(rest, posed, bones, joints, pairs);
  readGarments(rest, posed, bones, joints);
  const { cracks, widestMm, widest } = cracksOf(rest, posed);
  return { triangles: welded.triangles, open: welded.open, nonManifold: welded.nonManifold, flipped: welded.flipped, degenerate: welded.degenerate, cracks, widestCrackMm: widestMm, widestCrack: widest, joints, pairs, hems: readHems(rest, posed) };
}
