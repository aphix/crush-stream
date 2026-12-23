import * as THREE from "three";
import { blankNearest, type Faces, type Nearest, ON_IT_M, PAST_EDGE, type Triangles } from "./surface-faces.test-util.ts";

/** A part as drawn: its triangles, or bare points (x, y, z each). */
export type Part = Triangles | { points: ArrayLike<number> };

/** Samples stand this far apart (m) at most over a triangle, and two nearer than a tenth of a millimetre are one. */
const GRAIN_M = 0.02;
const SAME_M = 1e-4;
/** A face within this far (m) before the one a part sits on, of the same surface or another, hides it. */
const HIDES_M = 0.1;
/** The least share of a part that must be read. */
const READ_LEAST = 0.5;
/** Of a part that only stands on its surface, what lies within this far (m) of its nearest point there is its foot; of one let into it, what lies this near aside of its opening's edge. */
const FOOT_M = 0.03;
/** A part let into its surface looks the way all of it within this far (m) does: a bead's two slopes look where its crest does. */
const BEAD_M = 0.01;
/** The calibration's step (m), how near to it (a share of it) a sample must read, the least share of the part that must, and the surface's lean to the step for a sample to tell. */
const STEP_M = 0.01;
const STEP_OFF = 0.1;
const STEP_SHARE = 0.5;
const STEP_LEAN = 0.5;
/** Two faces whose normals agree by less than this (cosine) look different ways. */
const SAME_WAY = 0.9;

/** Where a reading was taken: how far (cm), the part's point, the surface and its triangle, and which way that looks. */
interface Spot {
  cm: number;
  at: readonly number[];
  surface: string;
  face: number;
  normal: readonly number[];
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
  /** The most any sample has moved out or in (signed) since the reading it was compared with: over what is nearest it now or over the face it stood on then, whichever tells less. A dent turns a face, or brings another before it: that is no travel. */
  moved: Spot;
  /** Shares of the part: read, past the surface's edge (or, read again, by no face like the one it stood by), and over a surface that another one hides. */
  read: number;
  past: number;
  hidden: number;
  /** What hides it there; empty for nothing. */
  hiddenBy: string;
  /** Collapsed triangles left out, the part's and the surfaces'. */
  collapsed: number;
  /** Read as let into its surface (`FitOptions.setIn`). */
  setIn: boolean;
  samples: Samples;
  /** Per sample its height (m, NaN: not read) and the surface's normal under it. */
  heights: Float64Array;
  normals: Float64Array;
  /** Per sample the surface it stood over (empty: not read), its face there, and the height (m) over that one face (NaN: past its edge). */
  stood: string[];
  faces: Int32Array;
  levels: Float64Array;
  /** Per sample the surface and the face it stood nearest to, which what it stood over may hide: `normals` is that face's. */
  nearOn: string[];
  nearFaces: Int32Array;
  /** Per sample of a part read as let in: the way it looks. */
  ways: Float64Array;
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
  /** The part (its triangles) is let into an opening of its surface, as a pane is: nearest it is the opening's own edge, which faces across it. It is read over the plane of the outermost face beside it that looks its way, which is away from this point, however its triangles are wound. A reading with `since` is read as that one was, each sample's way turned as the face it stood by has turned since. */
  setIn?: THREE.Vector3 | null;
  /** With `since`: a sample is read only by faces that look as the one it stood nearest to does now. A dent brings an inner wall nearer than the skin a part lies on: how far off that wall is tells nothing of the part. */
  alike?: boolean;
}

/** Thrown where too little of a part has a surface beside it to be read against: no figure is better than one of a corner of it. */
export class UnreadFit extends Error {}
/** Thrown where a part moved a known way is not read as moved so: its figures are not to be trusted. */
export class Uncalibrated extends Error {}

const nowhere = (): Spot => ({ cm: 0, at: [], surface: "", face: -1, normal: [] });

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

/** The way each sample of `part` looks, away from `middle` (3 numbers each); bare points look none. */
function waysOf(part: Part, samples: Samples, middle: THREE.Vector3): Float64Array {
  const count = samples.of.length;
  const [places, looks, ways] = [new Float64Array(count * 3), new Float64Array(count * 3), new Float64Array(count * 3)];
  if ("points" in part) return ways;
  const [p, n, tri] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Triangle()];
  for (let k = 0; k < count; k++) {
    placeOf(part, samples, k, p).toArray(places, k * 3);
    tri.a.fromArray(part, samples.of[k]! * 9);
    tri.b.fromArray(part, samples.of[k]! * 9 + 3);
    tri.c.fromArray(part, samples.of[k]! * 9 + 6);
    tri.getNormal(n);
    n.multiplyScalar(n.dot(p.sub(middle)) < 0 ? -samples.area[k]! : samples.area[k]!).toArray(looks, k * 3);
  }
  for (let k = 0; k < count; k++) {
    n.set(0, 0, 0);
    for (let j = 0; j < count * 3; j += 3) {
      if ((places[j]! - places[k * 3]!) ** 2 + (places[j + 1]! - places[k * 3 + 1]!) ** 2 + (places[j + 2]! - places[k * 3 + 2]!) ** 2 > BEAD_M ** 2) continue;
      n.x += looks[j]!;
      n.y += looks[j + 1]!;
      n.z += looks[j + 2]!;
    }
    n.normalize().toArray(ways, k * 3);
  }
  return ways;
}

/** One point over the surfaces: its height (m) over the outermost there, which one that is, and what it hides. */
interface Stand {
  height: number;
  surface: Faces;
  face: number;
  hiding: boolean;
  normal: THREE.Vector3;
  /** What `p` is nearest to, hidden or not. */
  nearOn: Faces;
  nearFace: number;
}

/** The nearest that `find` finds of `on`, and whose it is. */
function nearestOf(on: readonly Faces[], find: (faces: Faces) => Nearest): [Faces, Nearest] {
  return on.map((faces): [Faces, Nearest] => [faces, find(faces)]).reduce((least, one) => (one[1].gap < least[1].gap ? one : least));
}

/** How `p` stands over the nearest of `on`, or over what lies before it there; null past its edge. `way`: `p` is of a part let into the surface that looks so, and past its edge by design, up to `FOOT_M` aside. `like`: only by a face that looks alike to that, and null where the nearest such is another layer, over `HIDES_M` behind what is there. */
function standOf(p: THREE.Vector3, way: THREE.Vector3 | null, like: THREE.Vector3 | null, on: readonly Faces[], over: readonly Faces[]): Stand | null {
  const [own, near] = nearestOf(on, (faces) => (way === null ? faces.nearest(p, blankNearest(), like) : faces.beside(p, way, FOOT_M, HIDES_M, blankNearest())));
  if (like !== null && near.gap > nearestOf(on, (faces) => faces.nearest(p, blankNearest()))[1].gap + HIDES_M) return null;
  if (near.face < 0 || (way === null && near.gap > ON_IT_M && Math.abs(near.square) < PAST_EDGE)) return null;
  const stand: Stand = { height: way !== null ? near.gap * near.square : near.square < 0 ? -near.gap : near.gap, surface: own, face: near.face, hiding: false, normal: near.normal, nearOn: own, nearFace: near.face };
  let before = 0;
  for (const other of [...on, ...over]) {
    const { face, gap } = other.furthest(near.at, near.normal, HIDES_M, true, other === own ? near.face : -1);
    if (gap <= Math.max(before, ON_IT_M)) continue;
    before = gap;
    Object.assign(stand, { surface: other, face, hiding: true });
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

/** How far (cm) sample `k` at `p`, now `height` (m) over what is nearest it, has moved since `since`. */
function travelOf(p: THREE.Vector3, k: number, height: number, since: Reading, all: readonly Faces[]): number {
  if (since.stood[k] === "") return 0;
  const nearest = height - since.heights[k]!;
  const same = all.find(({ name }) => name === since.stood[k])!.levelOver(since.faces[k]!, p) - since.levels[k]!;
  // Off its old face's edge (NaN) only the nearest tells.
  return (Math.abs(same) < Math.abs(nearest) ? same : nearest) * 100;
}

function readSamples(part: Part, samples: Samples, on: readonly Faces[], over: readonly Faces[], since: Reading | null, setIn: THREE.Vector3 | null, alike: boolean): Reading {
  const count = samples.of.length;
  const reading: Reading = { out: nowhere(), in: nowhere(), float: Infinity, moved: nowhere(), read: 0, past: 0, hidden: 0, hiddenBy: "", collapsed: 0, setIn: since?.setIn ?? setIn !== null, samples, heights: new Float64Array(count).fill(NaN), normals: new Float64Array(count * 3), stood: new Array<string>(count).fill(""), faces: new Int32Array(count).fill(-1), levels: new Float64Array(count), nearOn: new Array<string>(count).fill(""), nearFaces: new Int32Array(count).fill(-1), ways: since?.ways ?? (setIn === null ? new Float64Array(0) : waysOf(part, samples, setIn)) };
  const all = [...on, ...over];
  const names = new Set(all.map((faces) => faces.name));
  const hiders = new Map<string, number>();
  const [p, way, was, is, turn] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Quaternion()];
  /** How the face sample `k` stood nearest to looks now; null for one that stood by none, or whose surface is gone. */
  const looksNow = (k: number): THREE.Vector3 | null => all.find(({ name }) => name === since?.nearOn[k])?.normalOf(since!.nearFaces[k]!, is) ?? null;
  const wayAt = (k: number): THREE.Vector3 => {
    way.fromArray(reading.ways, k * 3);
    const now = looksNow(k);
    return now === null ? way : way.applyQuaternion(turn.setFromUnitVectors(was.fromArray(since!.normals, k * 3), now));
  };
  let whole = 0;
  for (let k = 0; k < count; k++) {
    const area = samples.area[k]!;
    if (since !== null && since.stood[k] !== "" && !names.has(since.stood[k]!)) continue;
    whole += area;
    placeOf(part, samples, k, p);
    const stand = standOf(p, reading.setIn ? wayAt(k) : null, alike && !reading.setIn ? looksNow(k) : null, on, over);
    if (stand === null || Number.isNaN(stand.height)) {
      if (stand === null) reading.past += area;
      continue;
    }
    const cm = stand.height * 100;
    const spot: Spot = { cm, at: p.toArray(), surface: stand.surface.name, face: stand.face, normal: stand.normal.toArray() };
    reading.read += area;
    reading.heights[k] = stand.height;
    reading.stood[k] = stand.surface.name;
    reading.faces[k] = stand.face;
    reading.levels[k] = stand.surface.levelOver(stand.face, p);
    reading.nearOn[k] = stand.nearOn.name;
    reading.nearFaces[k] = stand.nearFace;
    stand.normal.toArray(reading.normals, k * 3);
    if (cm > reading.out.cm) reading.out = spot;
    if (cm < reading.in.cm) reading.in = spot;
    reading.float = Math.min(reading.float, Math.max(0, cm));
    const moved = since === null ? 0 : travelOf(p, k, stand.height, since, all);
    if (Math.abs(moved) > Math.abs(reading.moved.cm)) reading.moved = { ...spot, cm: moved };
    if (stand.hiding) hiders.set(stand.surface.name, (hiders.get(stand.surface.name) ?? 0) + area);
  }
  reading.hiddenBy = [...hiders.keys()].join(" and ");
  for (const area of hiders.values()) reading.hidden += area / whole;
  reading.read /= whole;
  reading.past /= whole;
  return reading;
}

/** How `part` sits on the nearest of `on`, sampled over its triangles. Throws `UnreadFit` where too little of it can be read. */
export function readFit(part: Part, on: readonly Faces[], { over = [], since, least = READ_LEAST, foot = false, setIn = null, alike = false }: FitOptions = {}): Reading {
  const laid = since === undefined ? samplesOver(part) : { samples: since.samples, collapsed: 0 };
  let reading = readSamples(part, laid.samples, on, over, since ?? null, setIn, alike);
  if (foot && since === undefined) reading = readSamples(part, footOf(reading), on, over, null, setIn, false);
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

/** What of a part moved by `metres` along `axis` reads it: the share that does, and why the rest does not. */
function readsBack(part: Part, still: Reading, axis: number, metres: number, read: (part: Part, since: Reading) => Reading): { share: number; why: string } {
  const { heights, normals, samples, stood } = still;
  const after = read(shifted(part, axis, metres), still);
  const why = { "past its edge": 0, "over another surface": 0, "nearer a face turned another way": 0, "off for no reason known": 0 };
  let [asked, right] = [0, 0];
  for (let k = 0; k < heights.length; k++) {
    const lean = normals[k * 3 + axis]!;
    if (Number.isNaN(heights[k]!) || Math.abs(lean) < STEP_LEAN) continue;
    const area = samples.area[k]!;
    asked += area;
    const turned = [0, 1, 2].reduce((sum, c) => sum + normals[k * 3 + c]! * after.normals[k * 3 + c]!, 0) < SAME_WAY;
    if (Math.abs(after.heights[k]! - heights[k]! - lean * metres) < Math.abs(metres) * STEP_OFF) right += area;
    else why[after.stood[k] === "" ? "past its edge" : after.stood[k] !== stood[k] ? "over another surface" : turned ? "nearer a face turned another way" : "off for no reason known"] += area;
  }
  return { share: right / asked || 0, why: Object.entries(why).filter(([, area]) => area > 0).map(([reason, area]) => `${((area / asked) * 100).toFixed(0)} % ${reason}`).join(", ") };
}

/** Moves `part` 1 cm out and 1 cm in and throws `Uncalibrated` unless `read` reads that back, each sample by its surface's lean to the move. */
export function calibrate(part: Part, still: Reading, read: (part: Part, since: Reading) => Reading): void {
  const { heights, normals, samples } = still;
  const leans = [0, 1, 2].map((axis) => heights.reduce((sum, height, k) => (Number.isNaN(height) ? sum : sum + Math.abs(normals[k * 3 + axis]!) * samples.area[k]!), 0));
  const axis = leans.indexOf(Math.max(...leans));
  for (const metres of [STEP_M, -STEP_M]) {
    const { share, why } = readsBack(part, still, axis, metres, read);
    if (share > STEP_SHARE) continue;
    const small = readsBack(part, still, axis, metres / 10, read);
    throw new Uncalibrated(`the measure is out: moved ${metres * 100} cm along ${"xyz"[axis]}, ${(share * 100).toFixed(0)} % of the part reads it (${why}); moved ${metres * 100} mm, ${(small.share * 100).toFixed(0)} % does`);
  }
}
