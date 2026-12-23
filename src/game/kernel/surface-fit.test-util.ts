import * as THREE from "three";
import { blankNearest, type Faces, type Triangles } from "./surface-faces.test-util.ts";

/** A part as drawn: its triangles, or bare points (x, y, z each). */
export type Part = Triangles | { points: ArrayLike<number> };

/** Samples stand this far apart (m) at most over a triangle, and two nearer than a tenth of a millimetre are one. */
const GRAIN_M = 0.02;
const SAME_M = 1e-4;
/** A point further than 60 degrees off the normal of its nearest face stands past that surface's edge, not over it; one this near (m) lies on it. */
const PAST_EDGE = 0.5;
const ON_IT_M = 1e-4;
/** A face within this far (m) before the one a part sits on, of the same surface or another, hides it. */
const HIDES_M = 0.1;
/** The least share of a part that must be read. */
const READ_LEAST = 0.5;
/** Of a part that only stands on its surface, what lies within this far (m) of its nearest point there is its foot. */
const FOOT_M = 0.03;
/** The calibration's step (m), how near to it (m) a sample must read, the least share that must, and the surface's lean to the step for a sample to tell. */
const STEP_M = 0.01;
const STEP_OFF_M = 0.001;
const STEP_SHARE = 0.5;
const STEP_LEAN = 0.5;

/** Where a reading was taken: how far (cm), the part's point, the surface and its triangle. */
export interface Spot {
  cm: number;
  at: readonly number[];
  surface: string;
  face: number;
}

/** The samples of a part: the triangle (or point) each lies in, its weights of that triangle's second and third corner, and the area it stands for. */
interface Samples {
  of: Int32Array;
  weights: Float64Array;
  area: Float64Array;
}

export interface Reading {
  /** The furthest out and in (under 0) any of it stands (0: none does), and how far its nearest point floats off the surface (cm, 0: it touches). */
  out: Spot;
  in: Spot;
  float: number;
  /** The most any sample has moved out or in (signed) since the reading it was compared with. */
  moved: Spot;
  /** Shares of the part: read, past the surface's edge, and over a surface that another one hides. */
  read: number;
  past: number;
  hidden: number;
  /** What hides it there; empty for nothing. */
  hiddenBy: string;
  /** Collapsed triangles left out, the part's and the surfaces'. */
  collapsed: number;
  samples: Samples;
  /** Per sample its height (m, NaN: not read) and the surface's normal under it. */
  heights: Float64Array;
  normals: Float64Array;
  /** Per sample the surface it stood over (empty: not read). */
  stood: string[];
}

interface FitOptions {
  /** Surfaces that may lie over the ones the part sits on. */
  over?: readonly Faces[];
  /** An earlier reading of the same part: its samples are read again, bar those whose surface is not given now. */
  since?: Reading;
  /** The least share that must be read. */
  least?: number;
  /** Read only what stood within `FOOT_M` of the surface. */
  foot?: boolean;
}

/** Thrown where too little of a part has a surface beside it to be read against: no figure is better than one of a corner of it. */
export class UnreadFit extends Error {}

const nowhere = (): Spot => ({ cm: 0, at: [], surface: "", face: -1 });

function samplesOver(part: Part): { samples: Samples; collapsed: number } {
  if ("points" in part) {
    const count = part.points.length / 3;
    return { samples: { of: Int32Array.from({ length: count }, (_, k) => k), weights: new Float64Array(count * 2), area: new Float64Array(count).fill(1) }, collapsed: 0 };
  }
  const [of, weights, area]: [number[], number[], number[]] = [[], [], []];
  const known = new Map<string, number>();
  const [p, corner] = [new THREE.Vector3(), new THREE.Vector3()];
  const tri = new THREE.Triangle();
  let collapsed = 0;
  for (let t = 0; t * 9 < part.length; t++) {
    tri.a.fromArray(part, t * 9);
    tri.b.fromArray(part, t * 9 + 3);
    tri.c.fromArray(part, t * 9 + 6);
    const whole = tri.getArea();
    if (!(whole > SAME_M * SAME_M)) {
      collapsed++;
      continue;
    }
    const steps = Math.ceil(Math.max(tri.a.distanceTo(tri.b), tri.b.distanceTo(tri.c), tri.c.distanceTo(tri.a)) / GRAIN_M);
    const share = (whole * 2) / ((steps + 1) * (steps + 2));
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; i + j <= steps; j++) {
        p.copy(tri.a).multiplyScalar(1 - (i + j) / steps).addScaledVector(tri.b, i / steps).addScaledVector(tri.c, j / steps);
        const key = corner.copy(p).divideScalar(SAME_M).round().toArray().join();
        const at = known.get(key);
        if (at !== undefined) {
          area[at]! += share;
          continue;
        }
        known.set(key, of.length);
        of.push(t);
        weights.push(i / steps, j / steps);
        area.push(share);
      }
    }
  }
  return { samples: { of: Int32Array.from(of), weights: Float64Array.from(weights), area: Float64Array.from(area) }, collapsed };
}

/** Sample `k` of `part` as it is drawn now. */
function placeOf(part: Part, { of, weights }: Samples, k: number, out: THREE.Vector3): THREE.Vector3 {
  if ("points" in part) return out.fromArray(part.points, of[k]! * 3);
  const from = of[k]! * 9;
  const [b, c] = [weights[k * 2]!, weights[k * 2 + 1]!];
  const mix = (axis: number): number => part[from + axis]! * (1 - b - c) + part[from + 3 + axis]! * b + part[from + 6 + axis]! * c;
  return out.set(mix(0), mix(1), mix(2));
}

/** One point over the surfaces: its height (m) over the outermost there, which one that is, and what it hides. */
interface Stand {
  height: number;
  surface: string;
  face: number;
  hiding: boolean;
  normal: THREE.Vector3;
}

/** How `p` stands over the nearest of `on`, or over what lies before it there; null past its edge. */
function standOf(p: THREE.Vector3, on: readonly Faces[], over: readonly Faces[]): Stand | null {
  let own = on[0]!;
  let near = own.nearest(p, blankNearest());
  for (const other of on.slice(1)) {
    const next = other.nearest(p, blankNearest());
    if (next.gap < near.gap) [own, near] = [other, next];
  }
  if (near.face < 0 || (near.gap > ON_IT_M && Math.abs(near.square) < PAST_EDGE)) return null;
  const stand: Stand = { height: near.square < 0 ? -near.gap : near.gap, surface: own.name, face: near.face, hiding: false, normal: near.normal };
  let before = 0;
  for (const other of [...on, ...over]) {
    const { face, gap } = other.furthest(near.at, near.normal, HIDES_M, true, other === own ? near.face : -1);
    if (gap <= Math.max(before, ON_IT_M)) continue;
    before = gap;
    Object.assign(stand, { surface: other.name, face, hiding: true });
  }
  stand.height -= before;
  return stand;
}

/** The samples of `reading` that stand on the surface: the rest of it is held up by them. */
function footOf(reading: Reading): Samples {
  const { heights, samples } = reading;
  const least = heights.reduce((low, height) => (Number.isNaN(height) ? low : Math.min(low, Math.abs(height))), Infinity);
  const kept = Array.from(heights.keys()).filter((k) => Math.abs(heights[k]!) <= least + FOOT_M);
  return { of: Int32Array.from(kept, (k) => samples.of[k]!), weights: Float64Array.from(kept.flatMap((k) => [samples.weights[k * 2]!, samples.weights[k * 2 + 1]!])), area: Float64Array.from(kept, (k) => samples.area[k]!) };
}

function readSamples(part: Part, samples: Samples, on: readonly Faces[], over: readonly Faces[], since: Reading | null): Reading {
  const count = samples.of.length;
  const reading: Reading = { out: nowhere(), in: nowhere(), float: Infinity, moved: nowhere(), read: 0, past: 0, hidden: 0, hiddenBy: "", collapsed: 0, samples, heights: new Float64Array(count).fill(NaN), normals: new Float64Array(count * 3), stood: new Array<string>(count).fill("") };
  const names = new Set([...on, ...over].map((faces) => faces.name));
  const hiders = new Map<string, number>();
  const p = new THREE.Vector3();
  let whole = 0;
  for (let k = 0; k < count; k++) {
    const area = samples.area[k]!;
    if (since !== null && since.stood[k] !== "" && !names.has(since.stood[k]!)) continue;
    whole += area;
    const stand = standOf(placeOf(part, samples, k, p), on, over);
    if (stand === null || Number.isNaN(stand.height)) {
      if (stand === null) reading.past += area;
      continue;
    }
    const cm = stand.height * 100;
    const spot: Spot = { cm, at: p.toArray(), surface: stand.surface, face: stand.face };
    reading.read += area;
    reading.heights[k] = stand.height;
    reading.stood[k] = stand.surface;
    stand.normal.toArray(reading.normals, k * 3);
    if (cm > reading.out.cm) reading.out = spot;
    if (cm < reading.in.cm) reading.in = spot;
    reading.float = Math.min(reading.float, Math.max(0, cm));
    const moved = since === null ? 0 : cm - since.heights[k]! * 100;
    if (Math.abs(moved) > Math.abs(reading.moved.cm)) reading.moved = { ...spot, cm: moved };
    if (stand.hiding) hiders.set(stand.surface, (hiders.get(stand.surface) ?? 0) + area);
  }
  reading.hiddenBy = [...hiders.keys()].join(" and ");
  for (const area of hiders.values()) reading.hidden += area / whole;
  reading.read /= whole;
  reading.past /= whole;
  return reading;
}

/** How `part` sits on the nearest of `on`, sampled over its triangles. Throws `UnreadFit` where too little of it can be read. */
export function readFit(part: Part, on: readonly Faces[], { over = [], since, least = READ_LEAST, foot = false }: FitOptions = {}): Reading {
  const laid = since === undefined ? samplesOver(part) : { samples: since.samples, collapsed: 0 };
  let reading = readSamples(part, laid.samples, on, over, since ?? null);
  if (foot && since === undefined) reading = readSamples(part, footOf(reading), on, over, null);
  reading.collapsed = laid.collapsed + [...on, ...over].reduce((sum, faces) => sum + faces.collapsed, 0);
  if (!(reading.read >= least)) {
    throw new UnreadFit(`${((reading.read || 0) * 100).toFixed(0)} % of ${laid.samples.of.length} samples read on ${on.map((faces) => faces.name).join(" and ")}: ${((reading.past || 0) * 100).toFixed(0)} % past its edge, ${reading.collapsed} triangles collapsed`);
  }
  return reading;
}

/** `part` moved by `metres` along `axis` (0 to 2). */
function shifted(part: Part, axis: number, metres: number): Part {
  const shift = (list: ArrayLike<number>): Float64Array => Float64Array.from(list, (value, k) => (k % 3 === axis ? value + metres : value));
  return "points" in part ? { points: shift(part.points) } : shift(part);
}

/** Moves `part` 1 cm out and 1 cm in and throws unless `read` reads that back, each sample by its surface's lean to the move. */
export function calibrate(part: Part, still: Reading, read: (part: Part, since: Reading) => Reading): void {
  const { heights, normals, samples } = still;
  const leans = [0, 1, 2].map((axis) => heights.reduce((sum, height, k) => (Number.isNaN(height) ? sum : sum + Math.abs(normals[k * 3 + axis]!) * samples.area[k]!), 0));
  const axis = leans.indexOf(Math.max(...leans));
  for (const metres of [STEP_M, -STEP_M]) {
    const after = read(shifted(part, axis, metres), still);
    let [asked, right] = [0, 0];
    for (let k = 0; k < heights.length; k++) {
      const lean = normals[k * 3 + axis]!;
      if (Number.isNaN(heights[k]!) || Math.abs(lean) < STEP_LEAN) continue;
      asked += samples.area[k]!;
      if (Math.abs(after.heights[k]! - heights[k]! - lean * metres) < STEP_OFF_M) right += samples.area[k]!;
    }
    if (!(right > asked * STEP_SHARE)) throw new Error(`the measure is out: moved ${metres * 100} cm, ${((right / asked || 0) * 100).toFixed(0)} % of the part reads it`);
  }
}
