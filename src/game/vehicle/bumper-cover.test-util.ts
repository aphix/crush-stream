import * as THREE from "three";
import { drawnStyle, type BodyStyle } from "./car-variants.ts";
import { makeBumperGeometry } from "./car-mesh.ts";
import { freshGeometry } from "./car-templates.ts";
import { FITTING_ATTRIBUTE, FITTING_TONE } from "./constants.ts";
import { bootPivot } from "./hinge-spec.ts";

/** A pixel's side (m), how far behind the first surface the cover still counts as covered over (m), and how far in from its own outline a pixel must lie (pixels: 15 mm). */
const PIXEL = 0.005;
const BEHIND = 0.06;
const INSIDE = 3;
/** Half the width (cm) the cover's top edge is read over, and how far (m) under it a surface must lie to be coming through the cover: a lid or panel over the edge overhangs it from above, as on a real car. */
const SPAN = 150;
const EDGE = 0.003;
/** An inlay's rows stand within this far (m) of its band's heights: the middle's crown and the inlay's own lift. */
const BAND_SLACK = 0.03;
/** The outside views: degrees round from the end's own axis, and degrees up. */
const AZIMUTHS = [-90, -65, -40, -20, 0, 20, 40, 65, 90] as const;
const ELEVATIONS = [-10, 0, 15, 30] as const;

/** Triangles, 9 world numbers each. */
type Triangles = readonly number[];

/** `geo` under `matrix` as triangles; `keep` picks by a triangle's first vertex. */
export function trianglesOf(geo: THREE.BufferGeometry, matrix: THREE.Matrix4, keep: (vertex: number) => boolean = () => true): number[] {
  const pos = geo.getAttribute("position");
  const index = geo.getIndex()!;
  const v = new THREE.Vector3();
  const out: number[] = [];
  for (let t = 0; t < index.count; t += 3) {
    if (!keep(index.getX(t))) continue;
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(pos, index.getX(t + k)).applyMatrix4(matrix);
      out.push(v.x, v.y, v.z);
    }
  }
  return out;
}

const lifted = (y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(0, y, z);

/** One view's pixels over the cover: axes across and up the picture, and its window's corner. */
interface View {
  right: THREE.Vector3;
  up: THREE.Vector3;
  toEye: THREE.Vector3;
  left: number;
  bottom: number;
  width: number;
  height: number;
}

function viewOf(cover: Triangles, toEye: THREE.Vector3): View {
  const right = new THREE.Vector3(0, 1, 0).cross(toEye).normalize();
  const up = toEye.clone().cross(right);
  const p = new THREE.Vector3();
  const [lo, hi] = [new THREE.Vector2(Infinity, Infinity), new THREE.Vector2(-Infinity, -Infinity)];
  for (let i = 0; i < cover.length; i += 3) {
    p.fromArray(cover, i);
    const at = new THREE.Vector2(p.dot(right), p.dot(up));
    lo.min(at);
    hi.max(at);
  }
  return { right, up, toEye, left: lo.x - PIXEL, bottom: lo.y - PIXEL, width: Math.ceil((hi.x - lo.x) / PIXEL) + 3, height: Math.ceil((hi.y - lo.y) / PIXEL) + 3 };
}

/** The nearest depth toward the eye of `tris` at every pixel of `view` (-Infinity: none); `outer` leaves out triangles that face away. */
function depthOf(tris: Triangles, view: View, outer: boolean): Float64Array {
  const { width, height } = view;
  const depth = new Float64Array(width * height).fill(-Infinity);
  const p = new THREE.Vector3();
  const c = new Float64Array(9);
  for (let t = 0; t < tris.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      p.fromArray(tris, t + k * 3);
      c[k * 3] = (p.dot(view.right) - view.left) / PIXEL;
      c[k * 3 + 1] = (p.dot(view.up) - view.bottom) / PIXEL;
      c[k * 3 + 2] = p.dot(view.toEye);
    }
    const area = (c[3]! - c[0]!) * (c[7]! - c[1]!) - (c[6]! - c[0]!) * (c[4]! - c[1]!);
    if (Math.abs(area) < 1e-9 || (outer && area < 0)) continue;
    fillTriangle(c, area, depth, width, height);
  }
  return depth;
}

/** One projected triangle `c` (pixel x, pixel y, depth a corner) into `depth`. */
function fillTriangle(c: Float64Array, area: number, depth: Float64Array, width: number, height: number): void {
  const [x0, x1] = [Math.max(0, Math.ceil(Math.min(c[0]!, c[3]!, c[6]!))), Math.min(width - 1, Math.floor(Math.max(c[0]!, c[3]!, c[6]!)))];
  const [y0, y1] = [Math.max(0, Math.ceil(Math.min(c[1]!, c[4]!, c[7]!))), Math.min(height - 1, Math.floor(Math.max(c[1]!, c[4]!, c[7]!)))];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const b = ((x - c[0]!) * (c[7]! - c[1]!) - (c[6]! - c[0]!) * (y - c[1]!)) / area;
      const g = ((c[3]! - c[0]!) * (y - c[1]!) - (x - c[0]!) * (c[4]! - c[1]!)) / area;
      if (b < 0 || g < 0 || b + g > 1) continue;
      const at = y * width + x;
      depth[at] = Math.max(depth[at]!, c[2]! + b * (c[5]! - c[2]!) + g * (c[8]! - c[2]!));
    }
  }
}

/** Whether every pixel within `inside` of (x, y) shows the cover: the pixel lies well inside its outline. */
function wellInside(cover: Float64Array, width: number, height: number, x: number, y: number, inside: number): boolean {
  if (x < inside || y < inside || x >= width - inside || y >= height - inside) return false;
  for (let j = -inside; j <= inside; j++) for (let i = -inside; i <= inside; i++) if (cover[(y + j) * width + x + i] === -Infinity) return false;
  return true;
}

/** The height of the cover's top edge at each centimetre across the car. */
function topEdge(cover: Triangles): (x: number) => number {
  const tops = new Float64Array(2 * SPAN + 1).fill(-Infinity);
  for (let t = 0; t < cover.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      const [i, j] = [t + k * 3, t + ((k + 1) % 3) * 3];
      const [x0, x1] = [cover[i]! * 100 + SPAN, cover[j]! * 100 + SPAN];
      for (let x = Math.ceil(Math.min(x0, x1)); x <= Math.max(x0, x1); x++) tops[x] = Math.max(tops[x]!, THREE.MathUtils.lerp(cover[i + 1]!, cover[j + 1]!, x1 === x0 ? 0 : (x - x0) / (x1 - x0)));
    }
  }
  return (x) => tops[Math.round(x * 100) + SPAN] ?? -Infinity;
}

const placeName = (p: THREE.Vector3): string => p.toArray().map((v) => v.toFixed(3)).join(",");

/** The area (cm²) and first place where `over` is met before `cover` though `cover` lies close behind it, at least `inside` pixels in from its own outline, seen along `toEye`. `overTop`: what stands over the cover's top edge counts too. */
export function hiddenIn(cover: Triangles, over: Triangles, toEye: THREE.Vector3, { overTop = false, inside = INSIDE } = {}): { cm2: number; at: THREE.Vector3 | null } {
  const view = viewOf(cover, toEye);
  const [own, front] = [depthOf(cover, view, true), depthOf(over, view, false)];
  const top = topEdge(cover);
  const met = new THREE.Vector3();
  let pixels = 0;
  let at: THREE.Vector3 | null = null;
  for (let y = 0; y < view.height; y++) {
    for (let x = 0; x < view.width; x++) {
      const i = y * view.width + x;
      const gap = front[i]! - own[i]!;
      if (!(gap >= 0 && gap <= BEHIND) || !wellInside(own, view.width, view.height, x, y, inside)) continue;
      met.copy(view.right).multiplyScalar(view.left + x * PIXEL).addScaledVector(view.up, view.bottom + y * PIXEL).addScaledVector(toEye, front[i]!);
      if (!overTop && met.y > top(met.x) - EDGE) continue;
      pixels++;
      at ??= met.clone();
    }
  }
  return { cm2: pixels * PIXEL * PIXEL * 1e4, at };
}

/** What one end hides of itself in its worst outside view: `skin` the cover under the body's or a lid's skin, `inlay` its dark band under its own cover (cm²), and where. */
interface Hidden {
  skin: number;
  inlay: number;
  view: string;
  at: string;
  inlayAt: string;
}

export interface CoverReading extends Hidden {
  /** The furthest (mm) a point of the cover stands from both the skin and the bumper it was styled on: a fin. */
  stray: number;
  strayAt: string;
  /** The sharpest inward fold (degrees) between two faces side by side along the cover, whose plan only ever turns outward: a lump. */
  dent: number;
}

/** The cover's faces (not its push bar's) as triangles; its rim's returns run inward and are told by their normals. */
function faces(cover: Triangles): THREE.Triangle[] {
  const out: THREE.Triangle[] = [];
  for (let t = 0; t < cover.length; t += 9) out.push(new THREE.Triangle(new THREE.Vector3().fromArray(cover, t), new THREE.Vector3().fromArray(cover, t + 3), new THREE.Vector3().fromArray(cover, t + 6)));
  return out;
}

/** A triangle under this area (m²) is collapsed: its neighbours hold all of it. */
const COLLAPSED = 1e-9;

/** `tris` as faces to measure a distance to, the collapsed ones left out: with two corners at one place `closestPointToPoint` divides 0 by 0, and one NaN hides every other face's distance. */
export function solidFaces(tris: Triangles): THREE.Triangle[] {
  return faces(tris).filter((tri) => tri.getArea() >= COLLAPSED);
}

/** How far (m) `p` stands from the nearest of `skin` (`solidFaces`). */
export function gapToSkin(skin: readonly THREE.Triangle[], p: THREE.Vector3): number {
  const q = new THREE.Vector3();
  let least = Infinity;
  for (const tri of skin) least = Math.min(least, tri.closestPointToPoint(p, q).distanceTo(p));
  return least;
}

function strayOf(cover: Triangles, against: Triangles): { stray: number; strayAt: string } {
  const box = new THREE.Box3().setFromArray([...cover]).expandByScalar(0.2);
  const near = solidFaces(against).filter((tri) => box.intersectsTriangle(tri));
  const seen = new Set<string>();
  const p = new THREE.Vector3();
  let worst = 0;
  let strayAt = "";
  for (let i = 0; i < cover.length; i += 3) {
    p.fromArray(cover, i);
    const key = p.toArray().map((v) => v.toFixed(5)).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const least = gapToSkin(near, p);
    // A reading that is no number is returned as it is, so the row fails on it.
    if (Number.isNaN(least)) return { stray: NaN, strayAt: placeName(p) };
    if (least <= worst) continue;
    worst = least;
    strayAt = placeName(p);
  }
  return { stray: worst * 1000, strayAt };
}

function dentOf(cover: Triangles): number {
  const edges = new Map<string, THREE.Triangle>();
  const key = (v: THREE.Vector3): string => v.toArray().map((c) => c.toFixed(5)).join();
  const [n, m, along] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let worst = 0;
  for (const tri of faces(cover)) {
    if (tri.getArea() < 1e-6) continue;
    for (const [a, b] of [[tri.a, tri.b], [tri.b, tri.c], [tri.c, tri.a]] as const) {
      const other = edges.get(key(b) + key(a));
      edges.set(key(a) + key(b), tri);
      if (!other || Math.abs(along.subVectors(b, a).normalize().y) < 0.7) continue;
      const turn = THREE.MathUtils.radToDeg(tri.getNormal(n).angleTo(other.getNormal(m)));
      // Folded inward: the other face's middle stands in front of this one. A rim's return is a fold of its own.
      const inward = n.dot(other.getMidpoint(along).sub(a)) > 0;
      if (inward && turn < 60) worst = Math.max(worst, turn);
    }
  }
  return worst;
}

/** One end's drawn triangles in the car's frame: its bumper's own cover and black inlay (push bar, pipes and hitch left out), and the skin round it. */
export interface End {
  cover: Triangles;
  inlay: Triangles;
  skin: Triangles;
}

/** The bumper mesh `bumper` of `style`'s `front` or rear, under `matrix`, as its cover and its inlay. */
export function coverOf(bumper: THREE.BufferGeometry, matrix: THREE.Matrix4, style: BodyStyle, front: boolean): Omit<End, "skin"> {
  const { seat, band } = style.bumpers[front ? "front" : "rear"];
  const tone = bumper.hasAttribute(FITTING_ATTRIBUTE) ? bumper.getAttribute(FITTING_ATTRIBUTE) : null;
  const barFrom = (bumper.userData.bar as { from: number } | undefined)?.from ?? Infinity;
  const pos = bumper.getAttribute("position");
  // A pipe's black throat and the hitch's receiver are no inlay: they stand in a part of their own, off the band's heights.
  const banded = (v: number): boolean => band !== undefined && pos.getY(v) + seat.y > band[0] - BAND_SLACK && pos.getY(v) + seat.y < band[1] + BAND_SLACK;
  return {
    cover: trianglesOf(bumper, matrix, (v) => (tone?.getX(v) ?? 0) === 0 && v < barFrom),
    inlay: trianglesOf(bumper, matrix, (v) => tone?.getX(v) === FITTING_TONE.black && banded(v)),
  };
}

/** What `end` hides of itself, read from every outside view of the car's `front` or rear. */
export function hiddenOf({ cover, inlay, skin }: End, front: boolean): Hidden {
  const s = front ? 1 : -1;
  const reading: Hidden = { skin: 0, inlay: 0, view: "", at: "", inlayAt: "" };
  for (const azimuth of AZIMUTHS) {
    for (const elevation of ELEVATIONS) {
      const [a, e] = [THREE.MathUtils.degToRad(azimuth), THREE.MathUtils.degToRad(elevation)];
      const toEye = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), s * Math.cos(a) * Math.cos(e));
      const { cm2, at: met } = hiddenIn(cover, skin, toEye);
      if (cm2 > reading.skin) Object.assign(reading, { skin: cm2, view: `${azimuth}/${elevation}`, at: placeName(met!) });
      const banded = inlay.length > 0 ? hiddenIn(inlay, cover, toEye) : null;
      if (banded !== null && banded.cm2 > reading.inlay) Object.assign(reading, { inlay: banded.cm2, inlayAt: `${azimuth}/${elevation} ${placeName(banded.at!)}` });
    }
  }
  return reading;
}

/** `style`'s `front` or rear bumper as its car draws it at rest. */
export function coverReading(style: BodyStyle, front: boolean): CoverReading {
  const drawn = drawnStyle(style);
  const { seat } = style.bumpers[front ? "front" : "rear"];
  const seated = lifted(seat.y, front ? seat.z : -seat.z);
  const skin = [...trianglesOf(freshGeometry(style, "body"), lifted(0, 0)), ...trianglesOf(freshGeometry(style, "hood"), lifted(...drawn.hood.origin)), ...trianglesOf(freshGeometry(style, "trunkLid"), lifted(...bootPivot(drawn.boot)))];
  const end: End = { ...coverOf(freshGeometry(style, front ? "bumperFront" : "bumperRear"), seated, style, front), skin };
  const styled = trianglesOf(makeBumperGeometry(front, style), seated);
  return { ...hiddenOf(end, front), ...strayOf(end.cover, [...skin, ...styled]), dent: dentOf(end.cover) };
}
