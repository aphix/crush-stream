import * as THREE from "three";
import { skinShape } from "./car-tyre-skin-edges.ts";
import type { BodyStyle } from "./car-variants.ts";

/** Skin this far (m) behind a panel, or nearer, is what the panel hides; deeper is a bay, a cabin or a well. */
const BEHIND = 0.07;
/** The body's skin that hugs a panel faces its way by at least this (cosine); what is behind it may face anywhere. */
const FACING = 0.3;
/** At rest a point may stand this far (m) on the wrong side of the face over it and still be under it: rounding, and seams built level. Further out, the skin laps over the panel by design (a cowl). */
const LEVEL = 0.001;
/** Over a dent a hidden point stands this far (m) under its panel's face, or as near as it rested. */
const STAND = 0.003;
/** A skin vertex is hidden when its panel also covers the skin this far (m) round it: nearer the panel's edge than that, it shows. */
const RIM = 0.006;
/** Two surfaces cross where an edge of one passes through the other: edges are held at points this far apart (m) at most. */
const SPACING = 0.05;
/** A held point none of whose skin's corners carry this share of it cannot be sunk by them. */
const MIN_SHARE = 0.15;
/** The side (m) of the cells faces are looked up in. */
const CELL = 0.1;
/** A lid within this far (m) of the skin it lies on moves with that skin; from there to `FADE` (m) it goes over to its own cage's shape. */
const RIDE = 0.03;
const FADE = 0.3;
/** A gate's frame and spoiler dent with its glass (`userData.surround`): the panel under them keeps to the cage this near (m) to them. */
const FRAME_FADE = 0.15;

/** A panel as it is built: its mesh, its rest positions in the mesh's own frame, the car-frame place of that frame, and whether its rim rides the skin (a panel skinned as the body is needs none). */
export interface PanelBuild {
  geometry: THREE.BufferGeometry;
  rest: Float32Array;
  origin: THREE.Vector3;
  rides: boolean;
}

/**
 * What one panel keeps of the body's skin under it, a row a point: the point is `weights` of the skin's vertices `verts` (offsets, three a row; a crease's copies as their first),
 * and stands at least `gap` (m) under the panel's `face` (offsets, three a row). `sinks`: bit k, its corner k is hidden and may be sunk; `share`: one over the weight those carry.
 */
export interface SinkRows {
  verts: Int32Array;
  weights: Float32Array;
  face: Int32Array;
  gap: Float32Array;
  sinks: Uint8Array;
  share: Float32Array;
}

/** A lid's rim on the skin it is shut on: vertex `verts[i]` (an offset) stands at `keep[i]` of its cage's place, plus `weights` of the skin's vertices `skin` (offsets, three each), plus `add` (three each). */
export interface RimRide {
  verts: Int32Array;
  keep: Float32Array;
  skin: Int32Array;
  weights: Float32Array;
  add: Float32Array;
}

/** A style's panels on its body's skin. `copies`: per skin vertex the offset of its place's first vertex; `nextCopy`: the next vertex at the same place, -1 after the last. */
export interface PanelTies {
  rows: readonly SinkRows[];
  rims: readonly (RimRide | null)[];
  copies: Int32Array;
  nextCopy: Int32Array;
  /** The most skin vertices the panels can sink at once. */
  hidden: number;
}

/** One triangle in the car's frame: its corners' offsets, itself and its unit normal. */
interface Face {
  corners: readonly [number, number, number];
  tri: THREE.Triangle;
  normal: THREE.Vector3;
}

const TIES = new WeakMap<BodyStyle, PanelTies>();

/** The triangles of `index` over `position`, seated at `origin`, that meet `box`; `first`: the offset standing for each vertex. */
function facesIn(index: ArrayLike<number>, position: Float32Array, origin: THREE.Vector3, box: THREE.Box3 | null, first: Int32Array | null): Face[] {
  const own = new THREE.Box3();
  const out: Face[] = [];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(position, index[t + k]! * 3).add(origin)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    if (box !== null && !box.intersectsBox(own.setFromPoints([a, b, c]))) continue;
    const tri = new THREE.Triangle(a, b, c);
    if (tri.getArea() < 1e-9) continue;
    const offset = (k: number): number => (first === null ? index[t + k]! * 3 : first[index[t + k]!]!);
    out.push({ corners: [offset(0), offset(1), offset(2)], tri, normal: tri.getNormal(new THREE.Vector3()) });
  }
  return out;
}

const cellOf = (v: number): number => Math.floor(v / CELL);
const cellKey = (x: number, y: number, z: number): number => ((x + 512) * 1024 + (y + 512)) * 1024 + z + 512;

/** Faces found by place: the ones whose box, grown by `BEHIND`, meets a point's cell. */
class FaceCells {
  private readonly cells = new Map<number, Face[]>();
  private readonly foot = new THREE.Vector3();

  constructor(faces: Iterable<Face>) {
    const box = new THREE.Box3();
    for (const face of faces) {
      box.setFromPoints([face.tri.a, face.tri.b, face.tri.c]).expandByScalar(BEHIND);
      for (let x = cellOf(box.min.x); x <= cellOf(box.max.x); x++) {
        for (let y = cellOf(box.min.y); y <= cellOf(box.max.y); y++) {
          for (let z = cellOf(box.min.z); z <= cellOf(box.max.z); z++) {
            const key = cellKey(x, y, z);
            const held = this.cells.get(key);
            if (held) held.push(face);
            else this.cells.set(key, [face]);
          }
        }
      }
    }
  }

  /** The nearest face `p` lies behind (`side` -1) or before (1), at most `BEHIND` off it and turned as `way` is (null: any way); how far off is in `off`. */
  nearest(p: THREE.Vector3, side: 1 | -1, way: THREE.Vector3 | null, off: { m: number }): Face | null {
    let best: Face | null = null;
    off.m = BEHIND;
    for (const face of this.cells.get(cellKey(cellOf(p.x), cellOf(p.y), cellOf(p.z))) ?? []) {
      const d = side * face.normal.dot(this.foot.subVectors(p, face.tri.a));
      if (d < -LEVEL || d >= off.m || (way !== null && face.normal.dot(way) < FACING) || !face.tri.containsPoint(p)) continue;
      off.m = d;
      best = face;
    }
    return best;
  }
}

/** The points along the edges of `faces` at most `SPACING` apart, each once, with the face it was read on and its place between that face's corners `i` and `i + 1`; `visit` answers whether it is done with. */
function alongEdges(faces: Iterable<Face>, visit: (p: THREE.Vector3, face: Face, i: number, share: number) => boolean): void {
  const done = new Set<string>();
  const p = new THREE.Vector3();
  for (const face of faces) {
    const ends = [face.tri.a, face.tri.b, face.tri.c];
    for (let i = 0; i < 3; i++) {
      const [from, to] = [face.corners[i]!, face.corners[(i + 1) % 3]!];
      const [a, b] = [ends[i]!, ends[(i + 1) % 3]!];
      const steps = Math.max(1, Math.ceil(a.distanceTo(b) / SPACING));
      for (let k = 0; k < steps; k++) {
        const name = k === 0 ? `${from}` : from < to ? `${from} ${to} ${k}` : `${to} ${from} ${steps - k}`;
        if (!done.has(name) && visit(p.lerpVectors(a, b, k / steps), face, i, k / steps)) done.add(name);
      }
    }
  }
}

/** The rows of a panel under construction. */
class RowBuild {
  private readonly verts: number[] = [];
  private readonly weights: number[] = [];
  private readonly face: number[] = [];
  private readonly gap: number[] = [];
  private readonly sinks: number[] = [];
  private readonly share: number[] = [];
  private readonly hidden: ReadonlySet<number>;

  constructor(hidden: ReadonlySet<number>) {
    this.hidden = hidden;
  }

  /** The point `weights` of `verts`, held under `face`, which it rests `depth` (m) under; none where its hidden corners carry too little of it. */
  add(verts: readonly number[], weights: readonly number[], face: Face, depth: number): void {
    const bits = verts.map((v, k) => (this.hidden.has(v) && weights[k]! > 0 ? 1 << k : 0));
    const carried = weights.reduce((sum, w, k) => sum + (bits[k]! > 0 ? w : 0), 0);
    if (carried < MIN_SHARE) return;
    this.verts.push(...verts);
    this.weights.push(...weights);
    this.face.push(...face.corners);
    this.gap.push(Math.min(STAND, depth));
    this.sinks.push(bits[0]! | bits[1]! | bits[2]!);
    this.share.push(1 / carried);
  }

  done(): SinkRows {
    return { verts: Int32Array.from(this.verts), weights: Float32Array.from(this.weights), face: Int32Array.from(this.face), gap: Float32Array.from(this.gap), sinks: Uint8Array.from(this.sinks), share: Float32Array.from(this.share) };
  }
}

/** Whether the panel's `cells` cover the skin all round `p`, `RIM` off it along the face over it. */
function coveredRound(p: THREE.Vector3, face: Face, cells: FaceCells): boolean {
  const along = face.tri.b.clone().sub(face.tri.a).normalize();
  const across = along.clone().cross(face.normal);
  const [q, off] = [new THREE.Vector3(), { m: 0 }];
  return [along, across].every((way) => [RIM, -RIM].every((by) => cells.nearest(q.copy(p).addScaledVector(way, by), -1, null, off) !== null));
}

/** One panel's rows over the body's faces `beside` it, the skin places it hides added to `hidden`, and the skin's faces it lies on. */
function rowsOf(panel: readonly Face[], beside: readonly Face[], hidden: Set<number>): { rows: SinkRows; under: ReadonlySet<Face> } {
  const all = new FaceCells(panel);
  const off = { m: 0 };
  // The panel's outside is where skin turned its way lies behind it: a skirt or an inner pan has none.
  const outside = new Set<Face>();
  const under = new Set<Face>();
  const edges: { corners: readonly [number, number]; share: number; over: Face; depth: number }[] = [];
  alongEdges(beside, (p, face, i, share) => {
    const over = all.nearest(p, -1, face.normal, off);
    if (over === null) return false;
    outside.add(over);
    under.add(face);
    if (share > 0) edges.push({ corners: [face.corners[i]!, face.corners[(i + 1) % 3]!], share, over, depth: off.m });
    return true;
  });
  const shown = new FaceCells(outside);
  const own = new Set<number>();
  const vertices: { at: number; over: Face; depth: number }[] = [];
  for (const { corners, tri } of beside) {
    for (const [k, p] of [tri.a, tri.b, tri.c].entries()) {
      const at = corners[k]!;
      if (own.has(at)) continue;
      const over = shown.nearest(p, -1, null, off);
      const depth = off.m;
      if (over === null || !coveredRound(p, over, shown)) continue;
      own.add(at);
      hidden.add(at);
      vertices.push({ at, over, depth });
    }
  }
  const rows = new RowBuild(own);
  for (const { at, over, depth } of vertices) rows.add([at, at, at], [1, 0, 0], over, depth);
  const skin = new FaceCells(under);
  const [bary, foot, d] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  alongEdges(outside, (p, face) => {
    const below = skin.nearest(p, 1, face.normal, off);
    if (below === null) return false;
    below.tri.getBarycoord(p, bary);
    foot.set(0, 0, 0).addScaledVector(below.tri.a, bary.x).addScaledVector(below.tri.b, bary.y).addScaledVector(below.tri.c, bary.z);
    rows.add(below.corners, bary.toArray(), face, Math.max(-LEVEL, face.normal.dot(d.subVectors(p, foot))));
    return true;
  });
  for (const { corners, share, over, depth } of edges) rows.add([corners[0], corners[1], corners[0]], [1 - share, share, 0], over, depth);
  return { rows: rows.done(), under };
}

const eased = (from: number, to: number, at: number): number => {
  const u = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return u * u * (3 - 2 * u);
};

/** `panel`'s rim on the skin's faces `under` it: each vertex by the nearest point of them, less of it the further off. */
function rimOf({ geometry, rest, origin }: PanelBuild, under: ReadonlySet<Face>): RimRide {
  const surround = (geometry.userData.surround as number | undefined) ?? rest.length / 3;
  const out = { verts: [] as number[], keep: [] as number[], skin: [] as number[], weights: [] as number[], add: [] as number[] };
  const [p, q, near, bary] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let v = 0; v < surround; v++) {
    p.fromArray(rest, v * 3).add(origin);
    let best: Face | null = null;
    let nearest = FADE;
    for (const face of under) {
      const d = face.tri.closestPointToPoint(p, q).distanceTo(p);
      if (d >= nearest) continue;
      nearest = d;
      best = face;
      near.copy(q);
    }
    if (best === null) continue;
    let frame = FRAME_FADE;
    for (let s = surround * 3; s < rest.length; s += 3) frame = Math.min(frame, Math.sqrt((rest[s]! - rest[v * 3]!) ** 2 + (rest[s + 1]! - rest[v * 3 + 1]!) ** 2 + (rest[s + 2]! - rest[v * 3 + 2]!) ** 2));
    const rides = (1 - eased(RIDE, FADE, nearest)) * eased(0, FRAME_FADE, frame);
    if (rides <= 0) continue;
    best.tri.getBarycoord(near, bary);
    out.verts.push(v * 3);
    out.keep.push(1 - rides);
    out.skin.push(...best.corners);
    out.weights.push(...bary.toArray().map((w) => w * rides));
    // From the skin's place to its own at rest, in the panel's frame.
    p.sub(origin).sub(near);
    out.add.push(p.x * rides, p.y * rides, p.z * rides);
  }
  return { verts: Int32Array.from(out.verts), keep: Float32Array.from(out.keep), skin: Int32Array.from(out.skin), weights: Float32Array.from(out.weights), add: Float32Array.from(out.add) };
}

/** `style`'s panels, at rest, on its body's rest skin: built by the style's first car. */
export function panelTiesOf(style: BodyStyle, panels: readonly PanelBuild[], body: THREE.BufferGeometry, skin: Float32Array): PanelTies {
  const known = TIES.get(style);
  if (known) return known;
  const { edges, neighbours } = skinShape(skin, body);
  const copies = Int32Array.from(edges.weld, (place) => neighbours.rep[place]! * 3);
  const nextCopy = new Int32Array(copies.length).fill(-1);
  const last = new Map<number, number>();
  const count = new Map<number, number>();
  for (const [v, at] of copies.entries()) {
    const before = last.get(at);
    if (before !== undefined) nextCopy[before] = v;
    last.set(at, v);
    count.set(at, (count.get(at) ?? 0) + 1);
  }
  const hidden = new Set<number>();
  const index = body.getIndex()!.array;
  const zero = new THREE.Vector3();
  const made = panels.map((panel) => {
    const box = new THREE.Box3().setFromArray(panel.rest).translate(panel.origin).expandByScalar(BEHIND);
    const { rows, under } = rowsOf(facesIn(panel.geometry.getIndex()!.array, panel.rest, panel.origin, null, null), facesIn(index, skin, zero, box, copies), hidden);
    return { rows, rim: panel.rides ? rimOf(panel, under) : null };
  });
  const ties: PanelTies = { rows: made.map((m) => m.rows), rims: made.map((m) => m.rim), copies, nextCopy, hidden: [...hidden].reduce((sum, at) => sum + count.get(at)!, 0) };
  TIES.set(style, ties);
  return ties;
}
