import * as THREE from "three";
import { hypot3 } from "../kernel/physics-core.js";
import { skinShape } from "./car-tyre-skin-edges.ts";
import type { BodyStyle } from "./car-variants.ts";
import { coverIndex } from "./bumper-lamps.ts";
import { LAMP_LAYER } from "./part-variants.ts";

/** Skin this far (m) behind a panel, or nearer, is what the panel hides; deeper is a bay, a cabin or a well. */
const HIDES_M = 0.07;
/** The body's skin that hugs a panel faces its way by at least this (cosine); what is behind it may face anywhere. */
const HUGS_COS = 0.3;
/** At rest a point may stand this far (m) on the wrong side of the face over it and still be under it: rounding, and seams built level. Further out, the skin laps over the panel by design (a cowl). */
const LEVEL_M = 0.001;
/** Over a dent a hidden point stands this far (m) under its panel's face, or as near as it rested. */
const UNDER_M = 0.003;
/** A skin vertex is hidden when its panel also covers the skin this far (m) from it every way: nearer the panel's edge than that, it shows. */
const EDGE_M = 0.006;
/**
 * Places a door hides, each within this far (m) of the next one at rest and facing much the same way (cosine), go in as far as each other and the same way; a chain of them may be wider (4 cm on the
 * pickup). The corners of its shut line stand 3 mm apart: asked a few mm unalike, the slivers between turned past what `SkinSink` lets skin in view turn, and all of the skin there came back out (29 cm² of it before a coupe's far door).
 */
const IN_STEP_M = 0.02;
const IN_STEP_COS = 0.5;
/** Skin with a corner in view is held under the panel's edge at points this far apart (m) at most: two surfaces cross where an edge of one passes through the other. */
const HELD_EVERY_M = 0.06;
/** Where a panel's face is asked for skin behind it, by its weights of the face's second and third corners: its middle, and two thirds of the way from there to each corner. */
const READ_AT = [[1 / 3, 1 / 3], [1 / 9, 1 / 9], [7 / 9, 1 / 9], [1 / 9, 7 / 9]] as const;
/**
 * A boot lid's or gate's faces are asked at points this far apart (m) at most: its end is cut into slivers that only just reach over the skin, and unread the monster's gate let 104 cm² of
 * tail through. Read so, a hood's turned-in edge counts as its outside too, and the skin beside it is sunk the wrong way (the wagon's let 76 cm² through).
 */
const READ_EVERY_M = 0.03;
/** A part's many small faces hold the skin at one point in each cell this wide (m), the one lying nearest it: the skin's own triangles are larger. A lamp's cells are finer: at 2 cm the pickup's nose came through between two of them. */
const PART_HELD_EVERY_M = 0.02;
const LAMP_HELD_EVERY_M = 0.015;
/** A flat part hides skin by the faces that look its way at least this squarely (cosine): the skin behind a grille's rim lies nearer the rim's sides, and would be pushed along the nose, not in. */
const PART_FACES_COS = 0.7;
/** A held point whose hidden corners carry less than this share of it is not sunk by them: they would go far to move it little. Beside a grille or a plate those a lamp hides then help, and under a lamp on the body all its corners always do (`RowBuild.beside`). */
const CARRIED_MIN = 0.25;
/** A skin triangle under this (m²) at rest is no face anyone sees turn. */
const EDGE_FACE_MIN_M2 = 5e-5;
/** The side (m) of the cells faces are looked up in. */
const CELL_M = 0.1;
/** A lid within this far (m) of the skin moves with that skin; from there to `CAGE_FROM_M` it goes over to its own cage's shape. */
const RIDES_TO_M = 0.03;
const CAGE_FROM_M = 0.3;
/** A gate's frame and spoiler dent with its glass (`userData.surround`): the panel under them keeps to the cage this near (m) to them. */
const FRAME_FADE_M = 0.15;

/** A panel as it is built: its mesh, its rest positions in the mesh's own frame, the car-frame place of that frame, whether its rim rides the skin (a panel skinned as the body is needs none), whether its end is cut into slivers (`READ_EVERY_M`), and whether the skin it hides goes in in step (`IN_STEP_M`). */
interface PanelBuild {
  geometry: THREE.BufferGeometry;
  rest: Float32Array;
  origin: THREE.Vector3;
  rides: boolean;
  slivers: boolean;
  inStep: boolean;
}

/** A part that sits on the body: what is drawn of it, the seat that places it, and the panel it hangs on, by its place among the panels (-1: the body's own skin). */
export interface SkinPart {
  geometry: THREE.BufferGeometry;
  seat: THREE.Object3D;
  on: number;
  /** The pose it stands on while its panel is on the car, however that hangs (`PartSeat.standOn`); null for one that goes with its panel, or has none. */
  stands: THREE.Matrix4 | null;
}

/** A part's vertices as built, in the car's frame, and the way from there back into its seat's own. */
interface PartAsBuilt {
  at: Float32Array;
  toSeat: THREE.Matrix4;
}

/**
 * What one panel or part keeps of the body's skin under it. It sinks the skin's places `hidden` (offsets of each one's first vertex), each along `ways` (unit, out of the panel, in its
 * frame): it hides the first `own` of them, the rest stand in view beside a lamp or, of a grille or a plate, hidden by one. A row holds one point: `weights` of the skin's vertices `verts` (offsets, three a row), at least `gap` (m) under the panel's `face` (offsets, three a row);
 * `corners`: which of `hidden` its vertices are (-1: none, it stays), and `share`: how far each goes to sink the point by one. `lead`: of each of its own places, the first of those it goes in step with (`IN_STEP_M`); null where each goes its own way. `reads`: `verts`, each once.
 */
export interface SinkRows {
  hidden: Int32Array;
  own: number;
  lead: Int32Array | null;
  ways: Float32Array;
  verts: Int32Array;
  reads: Int32Array;
  weights: Float32Array;
  corners: Int32Array;
  share: Float32Array;
  face: Int32Array;
  gap: Float32Array;
}

/** A lid's rim on the skin it is shut on: vertex `verts[i]` (an offset) stands at `keep[i]` of its cage's place, plus `weights` of the skin's vertices `skin` (offsets, three each), plus `add` (three each). */
export interface RimRide {
  verts: Int32Array;
  keep: Float32Array;
  skin: Int32Array;
  weights: Float32Array;
  add: Float32Array;
}

/**
 * A style's panels, then the parts that sit on it (`parts`), on its body's skin. `places`: every place some panel hides, once (offsets of its first vertex); `nextCopy`: the next vertex at the same place as each skin vertex, -1 after the last;
 * `most`: the vertices at all of them. `edges`: the skin's triangles (offsets, three each) with a hidden corner that no one panel hides whole: what is seen of them must keep its face.
 */
export interface PanelTies {
  rows: readonly SinkRows[];
  rims: readonly (RimRide | null)[];
  parts: readonly PartAsBuilt[];
  places: Int32Array;
  nextCopy: Int32Array;
  most: number;
  edges: Int32Array;
}

const TIES = new WeakMap<BodyStyle, PanelTies>();

/** Numbers of a face in `Faces.at`: its first corner, its two sides from there, its unit normal, and what its barycentric weights are read by (the sides' products, one over their determinant). */
const FACE = 16;
const SIDE_B = 3;
const SIDE_C = 6;
const NORMAL = 9;
const BB = 12;
const BC = 13;
const CC = 14;
const OVER_DET = 15;

const cellOf = (v: number): number => Math.floor(v / CELL_M);
const cellKey = (x: number, y: number, z: number): number => ((x + 512) * 1024 + (y + 512)) * 1024 + z + 512;

/** A mesh's triangles in the car's frame, found by place. */
class Faces {
  /** Three vertex offsets a face, and its numbers (`FACE`). */
  readonly corners: number[] = [];
  readonly at: number[] = [];
  /** How far (m) off the last found face (`nearest`) the point was, and its weights of that face's second and third corners. */
  off = 0;
  v = 0;
  w = 0;
  private readonly cells = new Map<number, number[]>();

  /** The triangles of `index` over `position` seated at `origin`, only those that meet `box`; `first`: the offset standing for each vertex. */
  constructor(index: ArrayLike<number>, position: Float32Array, origin: THREE.Vector3, box: THREE.Box3 | null, first: Int32Array | null) {
    const o = [origin.x, origin.y, origin.z];
    const low = box === null ? null : [box.min.x, box.min.y, box.min.z];
    const high = box === null ? null : [box.max.x, box.max.y, box.max.z];
    const lowest = [0, 0, 0];
    const highest = [0, 0, 0];
    for (let t = 0; t < index.length; t += 3) {
      const [i, j, k] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
      let meets = true;
      for (let c = 0; c < 3; c++) {
        lowest[c] = Math.min(position[i + c]!, position[j + c]!, position[k + c]!) + o[c]!;
        highest[c] = Math.max(position[i + c]!, position[j + c]!, position[k + c]!) + o[c]!;
        if (low !== null && (highest[c]! < low[c]! || lowest[c]! > high![c]!)) meets = false;
      }
      if (!meets) continue;
      const [ax, ay, az] = [position[i]! + o[0]!, position[i + 1]! + o[1]!, position[i + 2]! + o[2]!];
      const [bx, by, bz] = [position[j]! + o[0]! - ax, position[j + 1]! + o[1]! - ay, position[j + 2]! + o[2]! - az];
      const [cx, cy, cz] = [position[k]! + o[0]! - ax, position[k + 1]! + o[1]! - ay, position[k + 2]! + o[2]! - az];
      const [nx, ny, nz] = [by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx];
      const twice = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (twice < 2e-9) continue;
      const [bb, bc, cc] = [bx * bx + by * by + bz * bz, bx * cx + by * cy + bz * cz, cx * cx + cy * cy + cz * cz];
      const face = this.corners.length / 3;
      this.corners.push(first === null ? i : first[i / 3]!, first === null ? j : first[j / 3]!, first === null ? k : first[k / 3]!);
      this.at.push(ax, ay, az, bx, by, bz, cx, cy, cz, nx / twice, ny / twice, nz / twice, bb, bc, cc, 1 / (bb * cc - bc * bc));
      this.shelve(face, lowest, highest);
    }
  }

  get count(): number {
    return this.corners.length / 3;
  }

  /** Notes `face` in every cell its box, grown by `HIDES_M`, meets. */
  private shelve(face: number, low: readonly number[], high: readonly number[]): void {
    for (let x = cellOf(low[0]! - HIDES_M); x <= cellOf(high[0]! + HIDES_M); x++) {
      for (let y = cellOf(low[1]! - HIDES_M); y <= cellOf(high[1]! + HIDES_M); y++) {
        for (let z = cellOf(low[2]! - HIDES_M); z <= cellOf(high[2]! + HIDES_M); z++) {
          const key = cellKey(x, y, z);
          const held = this.cells.get(key);
          if (held) held.push(face);
          else this.cells.set(key, [face]);
        }
      }
    }
  }

  /** The faces about a place. */
  near(x: number, y: number, z: number): readonly number[] | undefined {
    return this.cells.get(cellKey(cellOf(x), cellOf(y), cellOf(z)));
  }

  /**
   * The nearest face (x, y, z) lies behind (`side` -1) or before (1) within its outline, at most `HIDES_M` off it; -1 for none. `way`: numbers whose three from `from` are the
   * normal it must be turned as (null: any way); `only`: 1 for the faces that count (null: all).
   */
  nearest(x: number, y: number, z: number, side: 1 | -1, way: readonly number[] | null, from: number, only: Uint8Array | null): number {
    const near = this.near(x, y, z);
    let best = -1;
    this.off = HIDES_M;
    if (near === undefined) return best;
    const { at } = this;
    for (let k = 0; k < near.length; k++) {
      const face = near[k]!;
      if (only !== null && only[face] === 0) continue;
      const f = face * FACE;
      if (way !== null && at[f + NORMAL]! * way[from]! + at[f + NORMAL + 1]! * way[from + 1]! + at[f + NORMAL + 2]! * way[from + 2]! < HUGS_COS) continue;
      const d = this.behind(face, x, y, z, side);
      if (d < this.off) {
        this.off = d;
        best = face;
      }
    }
    if (best >= 0) this.behind(best, x, y, z, side);
    return best;
  }

  /** How far (m) behind (`side` -1) or before (1) `face` (x, y, z) lies, and into `v` and `w` its weights there; Infinity outside the face's outline or on its other side by more than `LEVEL_M`. */
  behind(face: number, x: number, y: number, z: number, side: 1 | -1): number {
    const { at } = this;
    const f = face * FACE;
    const px = x - at[f]!;
    const py = y - at[f + 1]!;
    const pz = z - at[f + 2]!;
    const d = side * (at[f + NORMAL]! * px + at[f + NORMAL + 1]! * py + at[f + NORMAL + 2]! * pz);
    if (d < -LEVEL_M) return Infinity;
    const b = px * at[f + SIDE_B]! + py * at[f + SIDE_B + 1]! + pz * at[f + SIDE_B + 2]!;
    const c = px * at[f + SIDE_C]! + py * at[f + SIDE_C + 1]! + pz * at[f + SIDE_C + 2]!;
    this.v = (at[f + CC]! * b - at[f + BC]! * c) * at[f + OVER_DET]!;
    this.w = (at[f + BB]! * c - at[f + BC]! * b) * at[f + OVER_DET]!;
    return this.v < 0 || this.w < 0 || this.v + this.w > 1 ? Infinity : d;
  }

  /** Runs along the edges of the faces `only` marks (null: all), at points at most `HELD_EVERY_M` apart, each once: `visit` is told the point, its face, which of that face's edges it is on and its share of the way along it, and answers whether it is done with. */
  along(only: Uint8Array | null, visit: (x: number, y: number, z: number, face: number, edge: number, share: number) => boolean): void {
    const done = new Set<number>();
    for (let face = 0; face < this.count; face++) {
      if (only !== null && only[face] === 0) continue;
      const f = face * FACE;
      const cornerAt = (k: number, c: number): number => this.at[f + c]! + (k === 0 ? 0 : this.at[f + k * 3 + c]!);
      for (let e = 0; e < 3; e++) {
        const g = (e + 1) % 3;
        const [i, j] = [this.corners[face * 3 + e]! / 3, this.corners[face * 3 + g]! / 3];
        const [ax, ay, az] = [cornerAt(e, 0), cornerAt(e, 1), cornerAt(e, 2)];
        const [bx, by, bz] = [cornerAt(g, 0) - ax, cornerAt(g, 1) - ay, cornerAt(g, 2) - az];
        const steps = Math.max(1, Math.ceil(Math.sqrt(bx * bx + by * by + bz * bz) / HELD_EVERY_M));
        for (let k = 0; k < steps; k++) {
          const name = k === 0 ? i : ((Math.min(i, j) + 1) * 65536 + Math.max(i, j)) * 64 + (i < j ? k : steps - k);
          const s = k / steps;
          if (!done.has(name) && visit(ax + bx * s, ay + by * s, az + bz * s, face, e, s)) done.add(name);
        }
      }
    }
  }
}

/** Whether the faces of `panel` that `shown` marks also cover the skin `EDGE_M` along both sides of its triangle `c` lies in, from that corner (x, y, z) of it: along the skin, for a panel folded over the skin's own edge covers it on both sides of the fold and has nothing straight above it. */
function coversSides(panel: Faces, shown: Uint8Array, beside: Faces, c: number, x: number, y: number, z: number): boolean {
  const f = Math.floor(c / 3) * FACE;
  const cornerAt = (k: number, a: number): number => beside.at[f + a]! + (k === 0 ? 0 : beside.at[f + k * 3 + a]!);
  for (let turn = 1; turn < 3; turn++) {
    const k = (c + turn) % 3;
    const [dx, dy, dz] = [cornerAt(k, 0) - x, cornerAt(k, 1) - y, cornerAt(k, 2) - z];
    const on = Math.min(1, EDGE_M / Math.sqrt(dx * dx + dy * dy + dz * dz));
    if (panel.nearest(x + dx * on, y + dy * on, z + dz * on, -1, null, 0, shown) < 0) return false;
  }
  return true;
}

/** Into `way` the way out of `panel` at (x, y, z), `depth` (m) behind the nearest face it lies under: that face's normal, or midway where another stands as near (a fold). */
function wayOut(panel: Faces, shown: Uint8Array, x: number, y: number, z: number, depth: number, way: THREE.Vector3): void {
  way.set(0, 0, 0);
  for (const face of panel.near(x, y, z) ?? []) {
    if (shown[face] === 0 || Math.abs(panel.behind(face, x, y, z, -1) - depth) > LEVEL_M) continue;
    way.x += panel.at[face * FACE + NORMAL]!;
    way.y += panel.at[face * FACE + NORMAL + 1]!;
    way.z += panel.at[face * FACE + NORMAL + 2]!;
  }
  way.normalize();
}

/** The rows of a panel under construction: the skin's places it hides, by their offsets, and the points held. */
class RowBuild {
  readonly hidden = new Map<number, number>();
  /**
   * Places in view beside a lamp that skin under it hangs on: a pickup's flat nose is a fan from the car's middle to a ring 2 cm outside the lens, with no corner under it, and stood 9 mm through the
   * dented lens over 86 cm². Of a grille or a plate: places a lamp hides, which no one sees go in.
   */
  private readonly beside = new Map<number, number>();
  private readonly lamp: boolean;
  private readonly lamped: ReadonlySet<number>;
  readonly ways: number[] = [];
  private readonly verts: number[] = [];
  private readonly weights: number[] = [];
  private readonly corners: number[] = [];
  private readonly share: number[] = [];
  private readonly face: number[] = [];
  private readonly gap: number[] = [];

  constructor(lamp: boolean, lamped: ReadonlySet<number>) {
    this.lamp = lamp;
    this.lamped = lamped;
  }

  /** The point `weights` of the skin's `verts`, held under `face` of `panel`, which it rests `depth` (m) under: by its hidden corners alone, all as far, or under a lamp on the body by all three, each as far as it carries the point: a corner sent in for its neighbours' share too opens a gap behind the rigid lens. */
  add(verts: readonly number[], weights: readonly number[], panel: Faces, face: number, depth: number): void {
    const carriedBy = (sinks: (v: number) => boolean): number => weights.reduce((sum, w, k) => sum + (w > 0 && sinks(verts[k]!) ? w : 0), 0);
    const own = this.lamp ? 0 : carriedBy((v) => this.hidden.has(v));
    if (own >= CARRIED_MIN) {
      this.corners.push(...verts.map((v, k) => (weights[k]! > 0 ? (this.hidden.get(v) ?? -1) : -1)));
      this.share.push(...weights.map(() => 1 / own));
    } else {
      const sinks = (v: number): boolean => this.lamp || this.hidden.has(v) || this.lamped.has(v);
      if (carriedBy(sinks) < CARRIED_MIN) return;
      const square = weights.reduce((sum, w, k) => sum + (sinks(verts[k]!) ? w * w : 0), 0);
      this.corners.push(...verts.map((v, k) => (weights[k]! > 0 && sinks(v) ? this.sunkBeside(v, weights[k]!, panel, face) : -1)));
      this.share.push(...weights.map((w) => w / square));
    }
    this.verts.push(...verts);
    this.weights.push(...weights);
    this.face.push(panel.corners[face * 3]!, panel.corners[face * 3 + 1]!, panel.corners[face * 3 + 2]!);
    this.gap.push(Math.min(UNDER_M, Math.max(-LEVEL_M, depth)));
  }

  /** The place of the skin's vertex `v` among those sunk, a new one beside the panel or part where it is not hidden: its way is the mean of the faces over the points it carries, by how much of each. */
  private sunkBeside(v: number, weight: number, panel: Faces, face: number): number {
    const own = this.hidden.get(v);
    if (own !== undefined) return own;
    const place = this.beside.get(v) ?? this.hidden.size + this.beside.size;
    this.beside.set(v, place);
    for (let a = 0; a < 3; a++) this.ways[place * 3 + a] = (this.ways[place * 3 + a] ?? 0) + panel.at[face * FACE + NORMAL + a]! * weight;
    return place;
  }

  /** Whether every corner of the skin's `verts` is hidden: the panel holds them, and no edge of it lies over them. */
  wholly(verts: readonly number[]): boolean {
    return verts.every((v) => this.hidden.has(v));
  }

  /** Of each hidden place the first it goes in step with, by where they stand on the rest `skin`; all of such a group are given the mean of their ways. */
  private inStep(skin: Float32Array): Int32Array {
    const at = Array.from(this.hidden.keys(), (o) => new THREE.Vector3().fromArray(skin, o));
    const way = at.map((_, place) => new THREE.Vector3().fromArray(this.ways, place * 3));
    const lead = Int32Array.from(at.keys());
    for (let i = 0; i < at.length; i++) {
      for (let j = 0; j < i; j++) {
        if (lead[i] === lead[j] || at[i]!.distanceTo(at[j]!) > IN_STEP_M || way[i]!.dot(way[j]!) < IN_STEP_COS) continue;
        const [to, from] = [Math.min(lead[i]!, lead[j]!), Math.max(lead[i]!, lead[j]!)];
        for (let k = 0; k <= i; k++) if (lead[k] === from) lead[k] = to;
      }
    }
    const mean = way.map((_, place) => way.reduce((sum, one, k) => (lead[k] === place ? sum.add(one) : sum), new THREE.Vector3()).normalize());
    for (const [place, first] of lead.entries()) {
      const { x, y, z } = mean[first]!;
      this.ways.splice(place * 3, 3, x, y, z);
    }
    return lead;
  }

  /** `skin`: the rest skin its places go in step by; null for a panel or part whose places do not. */
  done(skin: Float32Array | null): SinkRows {
    const lead = skin === null ? null : this.inStep(skin);
    for (let at = this.hidden.size * 3; at < this.ways.length; at += 3) {
      const long = hypot3(this.ways[at]!, this.ways[at + 1]!, this.ways[at + 2]!);
      for (let a = at; a < at + 3; a++) this.ways[a] = this.ways[a]! / long;
    }
    return {
      hidden: Int32Array.from([...this.hidden.keys(), ...this.beside.keys()]),
      own: this.hidden.size,
      lead,
      ways: Float32Array.from(this.ways),
      verts: Int32Array.from(this.verts),
      reads: Int32Array.from(new Set(this.verts)),
      weights: Float32Array.from(this.weights),
      corners: Int32Array.from(this.corners),
      share: Float32Array.from(this.share),
      face: Int32Array.from(this.face),
      gap: Float32Array.from(this.gap),
    };
  }
}

/** Which of `panel`'s faces are its outside: skin turned their way lies behind them at a point read. A skirt or an inner pan has none. `slivers`: read every `READ_EVERY_M`, not at `READ_AT`. */
function outsideOf(panel: Faces, beside: Faces, slivers: boolean): Uint8Array {
  const { at } = panel;
  return Uint8Array.from({ length: panel.count }, (_, face) => {
    const f = face * FACE;
    const steps = Math.ceil(Math.sqrt(Math.max(at[f + BB]!, at[f + CC]!)) / READ_EVERY_M);
    const reads = slivers ? Array.from({ length: steps * steps }, (_v, k) => [((k % steps) + 1 / 3) / steps, (Math.floor(k / steps) + 1 / 3) / steps] as const) : READ_AT;
    const on = (a: number, v: number, w: number): number => at[f + a]! + at[f + SIDE_B + a]! * v + at[f + SIDE_C + a]! * w;
    return reads.some(([v, w]) => v + w <= 1 && beside.nearest(on(0, v, w), on(1, v, w), on(2, v, w), 1, at, f + NORMAL, null) >= 0) ? 1 : 0;
  });
}

/** A point of a panel or part held over the skin's `verts`, `depth` (m) off it. */
interface HeldPoint {
  at: readonly [number, number, number];
  verts: readonly number[];
  weights: readonly number[];
  face: number;
  depth: number;
}

/** Of `points` the one nearest the skin in each cell `every` m wide. */
function nearestSkinOf(points: readonly HeldPoint[], every: number): HeldPoint[] {
  const taken = new Set<string>();
  return [...points].sort((a, b) => a.depth - b.depth).filter(({ at }) => {
    const cell = at.map((c) => Math.floor(c / every)).join();
    if (taken.has(cell)) return false;
    taken.add(cell);
    return true;
  });
}

/** One panel's rows over the body's faces `beside` it; `inStepOn`: the rest skin its places go in step by, or null; `part`: it is a part on that skin (`nearestSkinOf`), or a `lamp` on it, which sinks the skin's corners beside it too; `lamped`: the places a lamp hides that it may sink too. */
function rowsOf(panel: Faces, beside: Faces, slivers: boolean, inStepOn: Float32Array | null, part: "part" | "lamp" | null, lamped: ReadonlySet<number>): SinkRows {
  const shown = outsideOf(panel, beside, slivers);
  const edges: { verts: readonly [number, number, number]; share: number; face: number; depth: number }[] = [];
  beside.along(null, (x, y, z, face, edge, share) => {
    const over = panel.nearest(x, y, z, -1, beside.at, face * FACE + NORMAL, shown);
    if (over < 0) return false;
    const [i, j] = [beside.corners[face * 3 + edge]!, beside.corners[face * 3 + ((edge + 1) % 3)]!];
    if (share > 0) edges.push({ verts: [i, j, i], share, face: over, depth: panel.off });
    return true;
  });
  const rows = new RowBuild(part === "lamp", lamped);
  /** Every triangle's corner at each of the skin's places. */
  const around = new Map<number, number[]>();
  for (const [c, at] of beside.corners.entries()) {
    const held = around.get(at);
    if (held) held.push(c);
    else around.set(at, [c]);
  }
  const way = new THREE.Vector3();
  for (const [at, corners] of around) {
    const f = Math.floor(corners[0]! / 3) * FACE;
    const k = corners[0]! % 3;
    const [x, y, z] = [0, 1, 2].map((a) => beside.at[f + a]! + (k === 0 ? 0 : beside.at[f + k * 3 + a]!)) as [number, number, number];
    const over = panel.nearest(x, y, z, -1, null, 0, shown);
    const depth = panel.off;
    if (over < 0 || !corners.every((c) => coversSides(panel, shown, beside, c, x, y, z))) continue;
    rows.hidden.set(at, rows.hidden.size);
    wayOut(panel, shown, x, y, z, depth, way);
    rows.ways.push(way.x, way.y, way.z);
    rows.add([at, at, at], [1, 0, 0], panel, over, depth);
  }
  // Skin with a corner in view and one hidden runs out under the panel's edge: it is held there, on the panel's edges and on its own.
  const held: HeldPoint[] = [];
  panel.along(shown, (x, y, z, face) => {
    const under = beside.nearest(x, y, z, 1, panel.at, face * FACE + NORMAL, null);
    if (under < 0) return false;
    const verts = beside.corners.slice(under * 3, under * 3 + 3);
    // A grille's rim holds its corners 9 mm before its backing: only points between them keep the skin behind that.
    if (part === null && rows.wholly(verts)) return true;
    const [v, w, u] = [beside.v, beside.w, under * FACE];
    const [p, n] = [[x, y, z], face * FACE + NORMAL];
    const depth = p.reduce((sum, c, a) => sum + (c - beside.at[u + a]! - beside.at[u + SIDE_B + a]! * v - beside.at[u + SIDE_C + a]! * w) * panel.at[n + a]!, 0);
    held.push({ at: [x, y, z], verts, weights: [1 - v - w, v, w], face, depth });
    return true;
  });
  for (const { verts, weights, face, depth } of part === null ? held : nearestSkinOf(held, part === "lamp" ? LAMP_HELD_EVERY_M : PART_HELD_EVERY_M)) rows.add(verts, weights, panel, face, depth);
  for (const { verts, share, face, depth } of edges) if (part !== null || !rows.wholly(verts)) rows.add(verts, [1 - share, share, 0], panel, face, depth);
  return rows.done(inStepOn);
}

const eased = (from: number, to: number, at: number): number => {
  const u = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return u * u * (3 - 2 * u);
};

/** The point of the skin's faces `beside` nearest `p`, at most `CAGE_FROM_M` off: the vertices and weights it is made of (none: no skin so near), into `on` its place, and how far off it is. */
function nearestSkin(p: THREE.Vector3, beside: Faces, on: THREE.Vector3): { verts: readonly number[]; weights: readonly number[]; far: number } {
  const [tri, q, bary] = [new THREE.Triangle(), new THREE.Vector3(), new THREE.Vector3()];
  const { at } = beside;
  let far = CAGE_FROM_M;
  let nearest = -1;
  for (let face = 0; face < beside.count; face++) {
    const f = face * FACE;
    tri.a.fromArray(at, f);
    // No point of a face is further from its first corner than its longer side from there.
    if (tri.a.distanceTo(p) - Math.sqrt(Math.max(at[f + BB]!, at[f + CC]!)) >= far) continue;
    tri.b.fromArray(at, f + SIDE_B).add(tri.a);
    tri.c.fromArray(at, f + SIDE_C).add(tri.a);
    const d = tri.closestPointToPoint(p, q).distanceTo(p);
    if (d >= far) continue;
    far = d;
    nearest = face;
    on.copy(q);
    tri.getBarycoord(q, bary);
  }
  return { verts: nearest < 0 ? [] : beside.corners.slice(nearest * 3, nearest * 3 + 3), weights: nearest < 0 ? [] : [bary.x, bary.y, bary.z], far };
}

/** The panel's rim on the skin's faces `beside` it: each vertex by the nearest point of them, less of it the further off. */
function rimOf({ geometry, rest, origin }: PanelBuild, beside: Faces): RimRide {
  const surround = (geometry.userData.surround as number | undefined) ?? rest.length / 3;
  const { edges } = skinShape(rest, geometry);
  const known = new Map<number, ReturnType<typeof nearestSkin> & { on: THREE.Vector3; rides: number }>();
  const out = { verts: [] as number[], keep: [] as number[], skin: [] as number[], weights: [] as number[], add: [] as number[] };
  const p = new THREE.Vector3();
  for (let v = 0; v < surround; v++) {
    p.fromArray(rest, v * 3).add(origin);
    let tie = known.get(edges.weld[v]!);
    if (tie === undefined) {
      const on = new THREE.Vector3();
      const near = nearestSkin(p, beside, on);
      let frame = FRAME_FADE_M;
      for (let s = surround * 3; s < rest.length; s += 3) frame = Math.min(frame, Math.sqrt((rest[s]! - rest[v * 3]!) ** 2 + (rest[s + 1]! - rest[v * 3 + 1]!) ** 2 + (rest[s + 2]! - rest[v * 3 + 2]!) ** 2));
      tie = { ...near, on, rides: (1 - eased(RIDES_TO_M, CAGE_FROM_M, near.far)) * eased(0, FRAME_FADE_M, frame) };
      known.set(edges.weld[v]!, tie);
    }
    const { verts, weights, on, rides } = tie;
    if (rides <= 0) continue;
    out.verts.push(v * 3);
    out.keep.push(1 - rides);
    out.skin.push(...verts);
    out.weights.push(...weights.map((w) => w * rides));
    // From the skin's place to its own at rest, in the panel's frame.
    p.sub(origin).sub(on);
    out.add.push(p.x * rides, p.y * rides, p.z * rides);
  }
  return { verts: Int32Array.from(out.verts), keep: Float32Array.from(out.keep), skin: Int32Array.from(out.skin), weights: Float32Array.from(out.weights), add: Float32Array.from(out.add) };
}

/** The bit of `by` for a place sunk beside a lamp or a panel, and not hidden by it. */
const BESIDE = 1 << 31;

/** The skin's triangles with a corner that is sunk and that no one panel hides whole (`by`: a bit a panel at each place, or `BESIDE`). */
function edgesOf(index: ArrayLike<number>, skin: Float32Array, first: Int32Array, by: Uint32Array): Int32Array {
  const edges: number[] = [];
  const [tri, corners, places] = [new THREE.Triangle(), [0, 0, 0], new THREE.BufferAttribute(skin, 3)];
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) corners[k] = first[index[t + k]!]!;
    const [a, b, c] = corners.map((at) => by[at / 3]!) as [number, number, number];
    if ((a | b | c) === 0 || (a & b & c & ~BESIDE) !== 0) continue;
    tri.setFromAttributeAndIndices(places, corners[0]! / 3, corners[1]! / 3, corners[2]! / 3);
    if (tri.getArea() >= EDGE_FACE_MIN_M2) edges.push(...corners);
  }
  return Int32Array.from(edges);
}

/** `part` as built, hanging on the panel whose frame stands at `origin` in the car's. */
function asBuilt({ geometry, seat }: SkinPart, origin: THREE.Vector3): PartAsBuilt {
  const pose = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z).multiply(seat.matrix);
  const position = geometry.getAttribute("position");
  const at = new Float32Array(position.count * 3);
  const p = new THREE.Vector3();
  for (let v = 0; v < position.count; v++) {
    p.fromBufferAttribute(position, v).applyMatrix4(pose);
    at[v * 3] = p.x;
    at[v * 3 + 1] = p.y;
    at[v * 3 + 2] = p.z;
  }
  return { at, toSeat: pose.invert() };
}

/** The indices of the faces a part's `geometry` hides skin by: a flat one's that look along its seat; a lamp's lens and all on it, but not its bezel, whose inner wall leans over skin in view 3 cm beside the lamp. */
function overSkin(geometry: THREE.BufferGeometry): ArrayLike<number> {
  const index = geometry.getIndex()!.array;
  const layers = geometry.userData.lampLayers as ArrayLike<number> | undefined;
  const position = geometry.getAttribute("position");
  const [tri, normal] = [new THREE.Triangle(), new THREE.Vector3()];
  const hides = (t: number): boolean => {
    if (layers !== undefined) return layers[index[t]!]! < LAMP_LAYER.bezel;
    tri.setFromAttributeAndIndices(position, index[t]!, index[t + 1]!, index[t + 2]!);
    return Math.abs(tri.getNormal(normal).z) >= PART_FACES_COS;
  };
  const faces: number[] = [];
  for (let t = 0; t < index.length; t += 3) if (hides(t)) faces.push(index[t]!, index[t + 1]!, index[t + 2]!);
  return faces;
}

/** `style`'s panels and the parts on its body, at rest, on its body's rest skin: built by the style's first car. */
export function panelTiesOf(style: BodyStyle, panels: readonly PanelBuild[], parts: readonly SkinPart[], body: THREE.BufferGeometry, skin: Float32Array): PanelTies {
  const known = TIES.get(style);
  if (known) return known;
  const { edges, neighbours } = skinShape(skin, body);
  const first = Int32Array.from(edges.weld, (place) => neighbours.rep[place]! * 3);
  const nextCopy = new Int32Array(first.length).fill(-1);
  const last = new Int32Array(first.length).fill(-1);
  const copies = new Int32Array(first.length);
  for (let v = 0; v < first.length; v++) {
    const place = first[v]! / 3;
    if (last[place]! >= 0) nextCopy[last[place]!] = v;
    last[place] = v;
    copies[place] = copies[place]! + 1;
  }
  const index = body.getIndex()!.array;
  const zero = new THREE.Vector3();
  /** Which panels and parts hide each vertex's place, a bit each, and `BESIDE`. */
  const by = new Uint32Array(first.length);
  const besideOf = (at: Float32Array, origin: THREE.Vector3): Faces => new Faces(index, skin, zero, new THREE.Box3().setFromArray(at).translate(origin).expandByScalar(HIDES_M), first);
  const noted = (rows: SinkRows, k: number): SinkRows => {
    for (const [place, at] of rows.hidden.entries()) by[at / 3] = by[at / 3]! | (place < rows.own ? 1 << k : BESIDE);
    return rows;
  };
  const lamped = new Set<number>();
  const seatedAt = (part: SkinPart, k: number): { rows: SinkRows; built: PartAsBuilt } => {
    const built = asBuilt(part, part.on < 0 ? zero : panels[part.on]!.origin);
    return { rows: noted(rowsOf(new Faces(overSkin(part.geometry), built.at, zero, null, null), besideOf(built.at, zero), false, null, part.on < 0 ? "lamp" : "part", lamped), panels.length + k), built };
  };
  // The lamps first: what they hide, a grille or a plate beside them may sink too. Not a cover: it won 8 cm² of skin and opened 212 of gap behind the lenses.
  const lamps = parts.map((part, k) => (part.on < 0 ? seatedAt(part, k) : null));
  for (const lamp of lamps) if (lamp !== null) for (const place of lamp.rows.hidden.subarray(0, lamp.rows.own)) lamped.add(place);
  const made = panels.map((panel, k) => {
    const beside = besideOf(panel.rest, panel.origin);
    const rows = noted(rowsOf(new Faces(coverIndex(panel.geometry), panel.rest, panel.origin, null, null), beside, panel.slivers, panel.inStep ? skin : null, null, new Set()), k);
    return { rows, rim: panel.rides ? rimOf(panel, beside) : null };
  });
  const seated = parts.map((part, k) => lamps[k] ?? seatedAt(part, k));
  const places: number[] = [];
  let most = 0;
  for (let v = 0; v < by.length; v++) {
    if (by[v] === 0) continue;
    places.push(v * 3);
    most += copies[v]!;
  }
  const ties: PanelTies = { rows: [...made, ...seated].map((m) => m.rows), rims: made.map((m) => m.rim), parts: seated.map((m) => m.built), places: Int32Array.from(places), nextCopy, most, edges: edgesOf(index, skin, first, by) };
  TIES.set(style, ties);
  return ties;
}
