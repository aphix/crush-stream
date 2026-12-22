import * as THREE from "three";
import { bookTierWork, tierWorkStart } from "../kernel/tier-work.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { ensureRestFrame, REST_NORMAL, REST_POSITION } from "../vehicle/car-detail-map.ts";
import { CAR_SPRAY, SPRAY_FACE, sprayFace, sprayPlace } from "../vehicle/spray-box.ts";

/** The wear mask's side (texels), its faces, and its bytes a texel: R scratch severity, G dent height, B spatter cover, A the spatter's surface (`SURFACE_IDS` index). */
export const SIDE = CAR_SPRAY.w;
export const FACES = CAR_SPRAY.faces.length;
export const TEXEL = 4;

/** A skin vertex moved less than this (m) along its rest normal, in or out, is not dented: a 50 km/h wall hit's untouched rear settles up to 2.7 cm (p99) with the masses. */
const DENT_MIN = 0.03;
/** The move (m) past `DENT_MIN` at which a dent's paint is fully dulled: a 50 km/h wall hit's crumpled hood folds about this far. */
const DENT_FULL = 0.08;
/** Texels a triangle is grown by as it is laid on the mask: closes the seams between neighbours and across the box's edges. */
const DENT_GROW_TEXELS = 0.75;
/** A triangle facing a box face less than this (its unit normal's share on the face's axis) is not laid on it: edge-on, it would smear its far corners' sinks across the face. */
const DENT_FACING = 0.3;
/** The least depth (`sprayPlace`, 0..1, the face's own side 1) a triangle laid on a flank, the nose or the tail reaches: one in the box's far half (a crushed nose's inner walls facing back) is not that side's paint. The roof has none: up-facing paint stands at every height. */
const DENT_NEAR = 0.5;
/** Each `SPRAY_FACE`'s rest axis: x for the flanks, y the roof, z the nose and tail. */
const FACE_AXIS = [0, 0, 1, 2, 2] as const;
/** Gaussian σ (texels, 1.8-2.7 cm each) of the skin round a texel whose bend is read: a third of a crush lobe, so a crease is one smooth band, never a texel step. Exported for the rows. */
export const CREASE_NEAR = 1.5;
/** Gaussian σ (texels) of the wider skin that bend is weighed against: about a crush lobe's half, so one fold draws one broad crease, never a crinkle. Exported for the rows. */
export const CREASE_FAR = 4;
/** The bend (m: how far the skin round a texel sinks below the wider skin) at which a crease is full. */
const BEND_FULL = 0.025;
/** G's share (0..1) a fully dented texel off any crease takes: dulled paint, no fold; a crease takes the rest. */
export const DENT_FLOOR = 0.4;

/** What a dent draw's steps cost, counted in blur taps (about 1 ns each): a triangle looked at, one laid on a face, and a texel of a face drawn without its crease. */
const LOOK_WORK = 4;
const LAY_WORK = 120;
const PLAIN_WORK = 4;

const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _uv = new Float64Array(2);
/** A triangle's three corners on one face, in that face's texels (texel x's centre at x), and their depths (m past `DENT_MIN`). */
const _corners = new Float64Array(6);
const _cornerDepth = new Float64Array(3);

/** A shell's rest points and normals (`ensureRestFrame`), each vertex's face on the wear mask (`sprayFace`, -1 none) and its place on every face, in that face's texels (u, v) and its depth along the face's axis (`sprayPlace`). */
type RestPlaces = { readonly points: ArrayLike<number>; readonly normals: ArrayLike<number>; readonly face: Int8Array; readonly at: Float32Array };
/** Numbers `RestPlaces.at` keeps a vertex a face. */
const PLACE = 3;

/** Per index array, which every car of a style shares (`ownGeometry`), the places of the first car's shell. */
const placesByIndex = new WeakMap<ArrayLike<number>, RestPlaces>();

function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The `RestPlaces` of `geometry`, which has its rest frame: one for every car of the style whose rest frame is the same (a car first dressed already dented has its own). */
export function restPlacesOf(geometry: THREE.BufferGeometry): RestPlaces {
  const points = geometry.getAttribute(REST_POSITION).array;
  const normals = geometry.getAttribute(REST_NORMAL).array;
  const index = geometry.index?.array;
  const known = index === undefined ? undefined : placesByIndex.get(index);
  if (known !== undefined && sameNumbers(known.points, points) && sameNumbers(known.normals, normals)) return known;
  const places = restPlaces(points, normals);
  if (index !== undefined && known === undefined) placesByIndex.set(index, places);
  return places;
}

function restPlaces(points: ArrayLike<number>, normals: ArrayLike<number>): RestPlaces {
  const count = points.length / 3;
  const face = new Int8Array(count);
  const at = new Float32Array(count * FACES * PLACE);
  for (let v = 0; v < count; v++) {
    face[v] = sprayFace(CAR_SPRAY, _p.fromArray(points, v * 3), _n.fromArray(normals, v * 3), _uv);
    for (let f = 0; f < FACES; f++) {
      const o = (v * FACES + f) * PLACE;
      at[o + 2] = sprayPlace(CAR_SPRAY, f, _p, _uv);
      at[o] = _uv[0]! * CAR_SPRAY.faces[f]![2] - 0.5;
      at[o + 1] = _uv[1]! * CAR_SPRAY.faces[f]![3] - 0.5;
    }
  }
  return { points, normals, face, at };
}

/** Face rect `o` of `rects` (x0, y0, x1, y1 in the face's texels) set to none: x1 < x0. */
export function clearRect(rects: Int32Array, o: number): void {
  rects[o] = SIDE;
  rects[o + 1] = SIDE;
  rects[o + 2] = -1;
  rects[o + 3] = -1;
}

/** Rects for every face, all none. */
export function noRects(): Int32Array {
  const rects = new Int32Array(FACES * 4);
  for (let face = 0; face < FACES; face++) clearRect(rects, face * 4);
  return rects;
}

/** G of mask `data` back to 0 over `face`'s rect in `rects`. */
export function clearDents(data: Uint8Array, rects: Int32Array, face: number): void {
  const o = face * 4;
  const box = CAR_SPRAY.faces[face]!;
  for (let y = rects[o + 1]!; y <= rects[o + 3]!; y++) {
    for (let x = rects[o]!; x <= rects[o + 2]!; x++) data[((box[1] + y) * SIDE + box[0] + x) * TEXEL + 1] = 0;
  }
}

/** A painted shell its dents are drawn from: its mesh, its rest skin in the mesh's frame, and where it lies on the mask. */
export type DentShell = { readonly mesh: THREE.Mesh; readonly rest: Float32Array; readonly places: RestPlaces };
const NO_SHELLS: readonly DentShell[] = [];

/** `car`'s painted shells (body, hood, trunk, door skins), each given its rest frame if it has none: asked for before the car is dented. */
export function dentShells(car: DeformableCar): readonly DentShell[] {
  const { body, hood, trunk, doors } = car.lookMeshes();
  const rests = car.shellRests();
  const meshes = [body, hood, trunk, ...doors];
  for (const mesh of meshes) ensureRestFrame(mesh, car.group);
  return meshes.map((mesh, k) => ({ mesh, rest: rests[k]!, places: restPlacesOf(mesh.geometry) }));
}

/**
 * One car's dents on their way to its wear mask, in steps a frame can stop between: `start` takes the skins as they stand, `lay` lays each triangle with a vertex sunk past `DENT_MIN` along its rest normal
 * on every face its vertices map to as depth, the sink interpolated across it, `blurFaces` readies faces, and `shade` reads one face's G from its depth and its bend. Nothing after `start` reads the car's skin, so a
 * draw spread over frames is of one moment. The buffers are kept from draw to draw.
 */
export class DentPicture {
  /** Per face, the texel rect depth was laid in. */
  readonly rects = noRects();
  /** Whether this draw has its creases: only the relief reads them (`DENT_NORMALS`), and the blurs they need cost 11 % of a fleet frame on a phone. */
  creased = false;
  /** The next face to blur. */
  face = 0;
  /** Depth (m past `DENT_MIN`) per mask texel, zero off `rects`. */
  private readonly depths = new Float32Array(SIDE * SIDE);
  /** `depths` blurred at `CREASE_NEAR` and `CREASE_FAR` over its rects, and one blur's row pass. */
  private readonly blurs: Blurs = { near: new Float32Array(SIDE * SIDE), far: new Float32Array(SIDE * SIDE), pass: new Float32Array(SIDE * SIDE) };
  private shells: readonly DentShell[] = NO_SHELLS;
  /** Per shell, each vertex's sink (m) as `start` found it, and whether any is a dent. */
  private readonly sinks: Float32Array[] = [];
  private readonly sunk: boolean[] = [];
  /** The next triangle to lay: its shell and its first corner. */
  private shell = 0;
  private corner = 0;

  /** `car`, whose `shells` these are, as its skins stand before the drawn tyre hold (`unheldSkin`). */
  start(car: DeformableCar, shells: readonly DentShell[], creased: boolean): void {
    const { depths, rects } = this;
    for (let face = 0; face < FACES; face++) {
      const o = face * 4;
      const base = CAR_SPRAY.faces[face]![1] * SIDE + CAR_SPRAY.faces[face]![0];
      for (let y = rects[o + 1]!; y <= rects[o + 3]!; y++) for (let x = rects[o]!; x <= rects[o + 2]!; x++) depths[base + y * SIDE + x] = 0;
      clearRect(rects, o);
    }
    this.shells = shells;
    this.creased = creased;
    this.shell = 0;
    this.corner = 0;
    this.face = 0;
    for (let k = 0; k < shells.length; k++) this.readSkin(k, car.unheldSkin(k) ?? shells[k]!.mesh.geometry.getAttribute("position").array);
  }

  /** Shell `k`'s sinks from its skin `pos`. */
  private readSkin(k: number, pos: ArrayLike<number>): void {
    const { rest, places } = this.shells[k]!;
    const { normals } = places;
    const count = rest.length / 3;
    if ((this.sinks[k]?.length ?? 0) < count) this.sinks[k] = new Float32Array(count);
    const sinks = this.sinks[k]!;
    let any = false;
    for (let i = 0, j = 0; i < count; i++, j += 3) {
      const sink = Math.abs((rest[j]! - pos[j]!) * normals[j]! + (rest[j + 1]! - pos[j + 1]!) * normals[j + 1]! + (rest[j + 2]! - pos[j + 2]!) * normals[j + 2]!);
      sinks[i] = sink;
      if (sink > DENT_MIN) any = true;
    }
    this.sunk[k] = any;
  }

  /** The car is let go; `depths` waits for the next `start`. */
  stop(): void {
    this.shells = NO_SHELLS;
  }

  /** Whether triangles are left to lay. */
  get laying(): boolean {
    return this.shell < this.shells.length;
  }

  /** Lays triangles until none is left or `work` is spent; what is left of it (0 or less: spent). */
  lay(work: number): number {
    const { depths, rects } = this;
    let left = work;
    for (; this.shell < this.shells.length; this.shell++) {
      if (this.sunk[this.shell]) {
        const { mesh, places } = this.shells[this.shell]!;
        const sinks = this.sinks[this.shell]!;
        const index = mesh.geometry.index === null ? null : mesh.geometry.index.array;
        const corners = index === null ? places.face.length : index.length;
        let t = this.corner;
        for (; t < corners && left > 0; t += 3) {
          left -= LOOK_WORK;
          const a = index === null ? t : index[t]!;
          const b = index === null ? t + 1 : index[t + 1]!;
          const c = index === null ? t + 2 : index[t + 2]!;
          if (sinks[a]! <= DENT_MIN && sinks[b]! <= DENT_MIN && sinks[c]! <= DENT_MIN) continue;
          const fa = places.face[a]!;
          const fb = places.face[b]!;
          const fc = places.face[c]!;
          left -= LAY_WORK;
          if (fa >= 0) layTriangle(depths, rects, fa, places, a, b, c, sinks);
          if (fb >= 0 && fb !== fa) layTriangle(depths, rects, fb, places, a, b, c, sinks);
          if (fc >= 0 && fc !== fa && fc !== fb) layTriangle(depths, rects, fc, places, a, b, c, sinks);
        }
        this.corner = t;
        if (t < corners) return left;
      }
      this.corner = 0;
    }
    return left;
  }

  /** Readies the faces from `face` on that `work` covers, or one at least when `one`; `face` is then the first left. A face is never split: it is the least a viewer is shown. */
  blurFaces(work: number, one: boolean): void {
    const from = this.face;
    let left = work;
    while (this.face < FACES) {
      const cost = this.faceWork(this.face);
      if (cost > left && !(one && this.face === from)) break;
      left -= cost;
      this.face++;
    }
    if (!this.creased) return;
    // Run only on the relief's tiers: the governors read it as render, which a tier changes, not as sim (`bookTierWork`); one clock pair for every face.
    const t0 = tierWorkStart();
    for (let face = from; face < this.face; face++) blurCreases(this.blurs, this.depths, this.rects, face);
    bookTierWork(t0);
  }

  private faceWork(face: number): number {
    const { rects } = this;
    const o = face * 4;
    if (rects[o + 2]! < rects[o]!) return 0;
    return (rects[o + 2]! - rects[o]! + 1) * (rects[o + 3]! - rects[o + 1]! + 1) * (this.creased ? BLUR_WORK : PLAIN_WORK);
  }

  /** `face`'s G into mask `data`. */
  shade(data: Uint8Array, face: number): void {
    creaseFace(data, this.depths, this.blurs, this.rects, face, this.creased);
  }
}

/** Whether triangle a, b, c of rest points `rp` faces rest axis `axis` (0 x, 1 y, 2 z) at least `DENT_FACING`: its unit normal's share on it. */
function facesAxis(rp: ArrayLike<number>, a: number, b: number, c: number, axis: number): boolean {
  const ux = rp[3 * b]! - rp[3 * a]!;
  const uy = rp[3 * b + 1]! - rp[3 * a + 1]!;
  const uz = rp[3 * b + 2]! - rp[3 * a + 2]!;
  const vx = rp[3 * c]! - rp[3 * a]!;
  const vy = rp[3 * c + 1]! - rp[3 * a + 1]!;
  const vz = rp[3 * c + 2]! - rp[3 * a + 2]!;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  return Math.abs(axis === 0 ? nx : axis === 1 ? ny : nz) >= DENT_FACING * Math.sqrt(nx * nx + ny * ny + nz * nz);
}

/**
 * Triangle a, b, c of a shell (its rest `places`, its sinks `sinks`) laid on `face` in `depths`, unless it stands too edge-on
 * to it (`DENT_FACING`) or, off the roof, lies in the box's far half (`DENT_NEAR`): every texel centre within `DENT_GROW_TEXELS` of it
 * takes the sink interpolated there past `DENT_MIN`, the higher of it and what is there.
 */
function layTriangle(depths: Float32Array, rects: Int32Array, face: number, places: RestPlaces, a: number, b: number, c: number, sinks: Float32Array): void {
  if (!facesAxis(places.points, a, b, c, FACE_AXIS[face]!)) return;
  const { at } = places;
  const oa = (a * FACES + face) * PLACE;
  const ob = (b * FACES + face) * PLACE;
  const oc = (c * FACES + face) * PLACE;
  if (face !== SPRAY_FACE.top && Math.max(at[oa + 2]!, at[ob + 2]!, at[oc + 2]!) < DENT_NEAR) return;
  _corners[0] = at[oa]!;
  _corners[1] = at[oa + 1]!;
  _corners[2] = at[ob]!;
  _corners[3] = at[ob + 1]!;
  _corners[4] = at[oc]!;
  _corners[5] = at[oc + 1]!;
  _cornerDepth[0] = sinks[a]! - DENT_MIN;
  _cornerDepth[1] = sinks[b]! - DENT_MIN;
  _cornerDepth[2] = sinks[c]! - DENT_MIN;
  fillTriangle(depths, rects, face);
}

/** `_corners`' triangle on `face` (corner depths `_cornerDepth`) filled into `depths`, grown `DENT_GROW_TEXELS`, row by row over the span each row's grown edges leave. */
function fillTriangle(depths: Float32Array, rects: Int32Array, face: number): void {
  const ga = _cornerDepth[0]!;
  const gb = _cornerDepth[1]!;
  const gc = _cornerDepth[2]!;
  const x0 = _corners[0]!;
  const y0 = _corners[1]!;
  const x1 = _corners[2]!;
  const y1 = _corners[3]!;
  const x2 = _corners[4]!;
  const y2 = _corners[5]!;
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area) < 1e-6) return;
  const inv = 1 / area;
  // How far below 0 each corner's weight may go: the grow over the height on its opposite edge.
  const g0 = DENT_GROW_TEXELS * Math.sqrt((x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1)) * Math.abs(inv);
  const g1 = DENT_GROW_TEXELS * Math.sqrt((x0 - x2) * (x0 - x2) + (y0 - y2) * (y0 - y2)) * Math.abs(inv);
  const g2 = DENT_GROW_TEXELS * Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)) * Math.abs(inv);
  // Each weight, and so the depth, is linear along a row: w = A + B·x. Past the edges (the grow) it holds within its corners'.
  const b0 = (y1 - y2) * inv;
  const b1 = (y2 - y0) * inv;
  const b2 = -b0 - b1;
  const bg = b0 * ga + b1 * gb + b2 * gc;
  const gLow = Math.min(ga, gb, gc);
  const gHigh = Math.max(ga, gb, gc);
  const box = CAR_SPRAY.faces[face]!;
  const fw = box[2];
  const left = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - DENT_GROW_TEXELS));
  const right = Math.min(fw - 1, Math.floor(Math.max(x0, x1, x2) + DENT_GROW_TEXELS));
  const bottom = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - DENT_GROW_TEXELS));
  const top = Math.min(box[3] - 1, Math.floor(Math.max(y0, y1, y2) + DENT_GROW_TEXELS));
  const o = face * 4;
  for (let y = bottom; y <= top; y++) {
    const a0 = (x1 * (y2 - y) - x2 * (y1 - y)) * inv;
    const a1 = (x2 * (y0 - y) - x0 * (y2 - y)) * inv;
    const a2 = 1 - a0 - a1;
    const ag = a0 * ga + a1 * gb + a2 * gc;
    const from = Math.max(left, spanFrom(a0, b0, g0), spanFrom(a1, b1, g1), spanFrom(a2, b2, g2));
    const to = Math.min(right, spanTo(a0, b0, g0), spanTo(a1, b1, g1), spanTo(a2, b2, g2));
    const row = (box[1] + y) * SIDE + box[0];
    let first = SIDE;
    let last = -1;
    for (let x = from; x <= to; x++) {
      const d = Math.min(gHigh, Math.max(gLow, ag + bg * x));
      if (d <= 0) continue;
      depths[row + x] = Math.max(depths[row + x]!, d);
      first = Math.min(first, x);
      last = x;
    }
    if (last < 0) continue;
    rects[o] = Math.min(rects[o]!, first);
    rects[o + 1] = Math.min(rects[o + 1]!, y);
    rects[o + 2] = Math.max(rects[o + 2]!, last);
    rects[o + 3] = Math.max(rects[o + 3]!, y);
  }
}

/** The first texel x at which weight `a + b·x` is at least `-g` (none: past any row). */
function spanFrom(a: number, b: number, g: number): number {
  if (b > 0) return Math.ceil((-g - a) / b);
  return a + b * SIDE >= -g || a >= -g ? 0 : SIDE;
}

/** The last texel x at which weight `a + b·x` is at least `-g` (none: -1). */
function spanTo(a: number, b: number, g: number): number {
  if (b < 0) return Math.floor((-g - a) / b);
  return a + b * SIDE >= -g || a >= -g ? SIDE : -1;
}

type Blurs = { readonly near: Float32Array; readonly far: Float32Array; readonly pass: Float32Array };

/** Normalized Gaussian weights of σ `sigma` texels, out to 3σ either side. */
function gaussian(sigma: number): Float32Array {
  const r = Math.ceil(3 * sigma);
  const k = Float32Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  return k.map((w) => w / sum);
}
const NEAR_KERNEL = gaussian(CREASE_NEAR);
const FAR_KERNEL = gaussian(CREASE_FAR);
/** The most taps a texel's two blurs read: each kernel along its row, then its column. */
const BLUR_WORK = 2 * (NEAR_KERNEL.length + FAR_KERNEL.length);

/** `face`'s rect in `rects` of `depths` blurred at `CREASE_NEAR` and `CREASE_FAR` into `blurs`: what `creaseFace` reads a crease from. */
function blurCreases(blurs: Blurs, depths: Float32Array, rects: Int32Array, face: number): void {
  const o = face * 4;
  if (rects[o + 2]! < rects[o]!) return;
  const box = CAR_SPRAY.faces[face]!;
  blurFace(blurs.near, depths, blurs.pass, box, rects, o, NEAR_KERNEL);
  blurFace(blurs.far, depths, blurs.pass, box, rects, o, FAR_KERNEL);
}

/**
 * G of `data` over `face`'s rect in `rects`, from the laid `depths`: a texel that moved takes `DENT_FLOOR` (dulled paint) as it nears
 * `DENT_FULL` deep, and a crease over the rest as far as its skin blurred at `CREASE_NEAR` sinks below it blurred at `CREASE_FAR`:
 * a fold's trough, one smooth broad band per fold, never its crest too; paint that never moved stays 0.
 */
function creaseFace(data: Uint8Array, depths: Float32Array, blurs: Blurs, rects: Int32Array, face: number, creased: boolean): void {
  const o = face * 4;
  if (rects[o + 2]! < rects[o]!) return;
  const box = CAR_SPRAY.faces[face]!;
  const base = box[1] * SIDE + box[0];
  for (let y = rects[o + 1]!; y <= rects[o + 3]!; y++) {
    for (let x = rects[o]!; x <= rects[o + 2]!; x++) {
      const i = base + y * SIDE + x;
      const d = depths[i]!;
      if (d <= 0) continue;
      const crease = creased ? Math.min(1, Math.max(0, blurs.near[i]! - blurs.far[i]!) / BEND_FULL) : 0;
      data[i * TEXEL + 1] = Math.round(255 * Math.min(1, d / DENT_FULL) * (DENT_FLOOR + (1 - DENT_FLOOR) * crease));
    }
  }
}

/** Per column of the rect `blurFace` blurs, the first and last row of `src` above 0. */
const colFirst = new Int32Array(SIDE);
const colLast = new Int32Array(SIDE);
const NO_ROW = 1 << 20;

/**
 * `src` blurred by `kernel` (rows into `pass`, then columns) into `out` over `rects`' rect at `o` on face `box`, the face's edge texels
 * standing in past it: a blur never reads a neighbouring face's paint. `out` is written only where `src` is above 0 (all `creaseFace` reads).
 */
export function blurFace(out: Float32Array, src: Float32Array, pass: Float32Array, box: readonly number[], rects: Int32Array, o: number, kernel: Float32Array): void {
  const r = (kernel.length - 1) >> 1;
  const base = box[1]! * SIDE + box[0]!;
  const w = box[2]! - 1;
  const h = box[3]! - 1;
  const x0 = rects[o]!;
  const x1 = rects[o + 2]!;
  const y0 = rects[o + 1]!;
  const y1 = rects[o + 3]!;
  for (let x = x0; x <= x1; x++) {
    colFirst[x] = NO_ROW;
    colLast[x] = -NO_ROW;
  }
  for (let y = y0; y <= y1; y++) {
    const row = base + y * SIDE;
    for (let x = x0; x <= x1; x++) {
      if (src[row + x]! <= 0) continue;
      if (colFirst[x] === NO_ROW) colFirst[x] = y;
      colLast[x] = y;
    }
  }
  // `src` is never negative and 0 off the rect (`DentPicture.start` clears it, `fillTriangle` grows the rect): a tap off the rect adds an exact +0,
  // so each sum skips those (unless the face's edge, clamped, stands in) and the rows off the rect, which blur to 0, are never read.
  // The column pass reads a column's `pass` only within `r` rows of its texels above 0 (the edge rows stand in past it), so only those rows are blurred.
  for (let y = y0; y <= y1; y++) {
    const row = base + y * SIDE;
    for (let x = x0; x <= x1; x++) {
      if (y < colFirst[x]! - r || y > colLast[x]! + r) continue;
      const from = x0 === 0 ? -r : Math.max(-r, x0 - x);
      const to = x1 === w ? r : Math.min(r, x1 - x);
      let sum = 0;
      for (let k = from; k <= to; k++) sum += kernel[k + r]! * src[row + Math.min(w, Math.max(0, x + k))]!;
      pass[row + x] = sum;
    }
  }
  for (let y = y0; y <= y1; y++) {
    const from = y0 === 0 ? -r : Math.max(-r, y0 - y);
    const to = y1 === h ? r : Math.min(r, y1 - y);
    for (let x = x0; x <= x1; x++) {
      if (src[base + y * SIDE + x]! <= 0) continue;
      let sum = 0;
      for (let k = from; k <= to; k++) sum += kernel[k + r]! * pass[base + Math.min(h, Math.max(0, y + k)) * SIDE + x]!;
      out[base + y * SIDE + x] = sum;
    }
  }
}
