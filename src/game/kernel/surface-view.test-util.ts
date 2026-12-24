import * as THREE from "three";
import type { Triangles } from "./surface-faces.test-util.ts";

/** A triangle under this area (square pixels) is edge-on or collapsed: it draws nothing. */
const EDGE_ON = 1e-9;

/** One eye's grid over a part: axes across and up the picture, its low corner, and its pixels of `grain` (m). */
export interface View {
  right: THREE.Vector3;
  up: THREE.Vector3;
  toEye: THREE.Vector3;
  left: number;
  bottom: number;
  width: number;
  height: number;
  grain: number;
}

/** Per pixel, how near the eye the nearest triangle stands (-Infinity: none) and how squarely it faces it (cosine). */
export interface Drawn {
  depth: Float64Array;
  facing: Float32Array;
}

/** When one surface counts as coming through another: it stands before it by `least` to `most` (m), the hidden one faces the eye by `facing` (cosine), and the two are no more than `beside` (m) apart along it. `inside`: pixels in from the hidden one's outline. */
export interface ThroughRule {
  least: number;
  most: number;
  inside: number;
  facing: number;
  beside: number;
}

/** Bodywork seen from a few metres: 5 mm pixels, what shows within 15 mm of an outline is an edge, and what stands over 6 cm before a part is another part of the car. */
export const PANEL_GRAIN = 0.005;
export const PANEL_RULE: ThroughRule = { least: 0, most: 0.06, inside: 3, facing: 0, beside: Infinity };

/** The grid of `grain` (m) over `triangles` as the unit `toEye` sees them, `margin` (m) wider each way. */
export function viewOver(triangles: Triangles, toEye: THREE.Vector3, grain: number, margin: number): View {
  const right = new THREE.Vector3(0, 1, 0).cross(toEye).normalize();
  // Straight up or down, the picture's right is the car's.
  if (right.lengthSq() === 0) right.set(1, 0, 0);
  const up = toEye.clone().cross(right);
  const box = new THREE.Box2();
  const [p, at] = [new THREE.Vector3(), new THREE.Vector2()];
  for (let k = 0; k < triangles.length; k += 3) {
    p.fromArray(triangles, k);
    box.expandByPoint(at.set(p.dot(right), p.dot(up)));
  }
  box.expandByScalar(margin);
  return { right, up, toEye, left: box.min.x, bottom: box.min.y, width: Math.ceil((box.max.x - box.min.x) / grain) + 1, height: Math.ceil((box.max.y - box.min.y) / grain) + 1, grain };
}

/** Fills the projected triangle `c` (pixel x, pixel y, depth a corner), each corner facing the eye by `lit`, into `drawn`. */
function fill(c: Float64Array, area: number, lit: Float64Array, { depth, facing }: Drawn, width: number, height: number): void {
  const [x0, x1] = [Math.max(0, Math.ceil(Math.min(c[0]!, c[3]!, c[6]!))), Math.min(width - 1, Math.floor(Math.max(c[0]!, c[3]!, c[6]!)))];
  const [y0, y1] = [Math.max(0, Math.ceil(Math.min(c[1]!, c[4]!, c[7]!))), Math.min(height - 1, Math.floor(Math.max(c[1]!, c[4]!, c[7]!)))];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const b = ((x - c[0]!) * (c[7]! - c[1]!) - (c[6]! - c[0]!) * (y - c[1]!)) / area;
      const g = ((c[3]! - c[0]!) * (y - c[1]!) - (x - c[0]!) * (c[4]! - c[1]!)) / area;
      if (b < 0 || g < 0 || b + g > 1) continue;
      const z = c[2]! + b * (c[5]! - c[2]!) + g * (c[8]! - c[2]!);
      const pixel = y * width + x;
      if (z <= depth[pixel]!) continue;
      depth[pixel] = z;
      facing[pixel] = lit[0]! + b * (lit[1]! - lit[0]!) + g * (lit[2]! - lit[0]!);
    }
  }
}

/** `triangles` drawn into `view`. `frontOnly`: those turned away are not drawn. `normals`: a normal a corner to tell facing by, not the triangle's own. */
export function drawnIn(triangles: Triangles, view: View, frontOnly: boolean, normals: Triangles | null = null): Drawn {
  const { right, up, toEye, left, bottom, width, height, grain } = view;
  const drawn: Drawn = { depth: new Float64Array(width * height).fill(-Infinity), facing: new Float32Array(width * height) };
  const p = new THREE.Vector3();
  const [c, lit] = [new Float64Array(9), new Float64Array(3)];
  for (let t = 0; t < triangles.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      p.fromArray(triangles, t + k * 3);
      c[k * 3] = (p.dot(right) - left) / grain;
      c[k * 3 + 1] = (p.dot(up) - bottom) / grain;
      c[k * 3 + 2] = p.dot(toEye);
    }
    const [x1, y1, x2, y2] = [c[3]! - c[0]!, c[4]! - c[1]!, c[6]! - c[0]!, c[7]! - c[1]!];
    const area = x1 * y2 - x2 * y1;
    if (!(Math.abs(area) >= EDGE_ON) || (frontOnly && area < 0)) continue;
    const [z1, z2] = [(c[5]! - c[2]!) / grain, (c[8]! - c[2]!) / grain];
    lit.fill(Math.abs(area) / Math.sqrt((y1 * z2 - z1 * y2) ** 2 + (z1 * x2 - x1 * z2) ** 2 + area * area));
    if (normals !== null) for (let k = 0; k < 3; k++) lit[k] = p.fromArray(normals, t + k * 3).normalize().dot(toEye);
    fill(c, area, lit, drawn, width, height);
  }
  return drawn;
}

/** The pixels at least `inset` in from the outline of what `drawn` holds. */
export function insideOf({ depth }: Drawn, { width, height }: View, inset: number): Uint8Array {
  // A square is whole when each of its rows is: runs along the rows first, then runs of those down the columns.
  const [rows, inside] = [new Uint8Array(depth.length), new Uint8Array(depth.length)];
  const whole = 2 * inset + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0, run = 0; x < width; x++) {
      run = depth[y * width + x] === -Infinity ? 0 : run + 1;
      if (run >= whole) rows[y * width + x - inset] = 1;
    }
  }
  for (let x = 0; x < width; x++) {
    for (let y = 0, run = 0; y < height; y++) {
      run = rows[y * width + x] === 0 ? 0 : run + 1;
      if (run >= whole) inside[(y - inset) * width + x] = 1;
    }
  }
  return inside;
}

/** Whether `over` stands before `under` at `pixel` as `rule` counts it. */
export function comesThrough(under: Drawn, over: Drawn, pixel: number, { least, most, facing, beside }: ThroughRule): boolean {
  const ahead = over.depth[pixel]! - under.depth[pixel]!;
  const square = under.facing[pixel]!;
  return ahead >= least && ahead <= most && square >= facing && ahead * Math.sqrt(Math.max(0, 1 - square * square)) < beside;
}

/** What shows: its area (cm²), the middle one of its pixels in reading order (null: none), and how far (cm) it stands before what it shows through, on average (0 where that was not asked). */
export interface Shown {
  cm2: number;
  at: THREE.Vector3 | null;
  by: number;
}

/** The pixels of `view` that `counts`, bar those whose place (`depthAt` there) is one of `unless`. `aheadAt`: how far (m) what shows at a pixel stands before the part. */
export function shownIn(view: View, depthAt: (pixel: number) => number, counts: (pixel: number) => boolean, unless: ((met: THREE.Vector3) => boolean) | null = null, aheadAt: (pixel: number) => number = () => 0): Shown {
  const met = new THREE.Vector3();
  const place = (pixel: number): THREE.Vector3 =>
    met.copy(view.right).multiplyScalar(view.left + (pixel % view.width) * view.grain).addScaledVector(view.up, view.bottom + Math.floor(pixel / view.width) * view.grain).addScaledVector(view.toEye, depthAt(pixel));
  const pixels: number[] = [];
  for (let pixel = 0; pixel < view.width * view.height; pixel++) if (counts(pixel) && !(unless !== null && unless(place(pixel)))) pixels.push(pixel);
  return { cm2: pixels.length * view.grain * view.grain * 1e4, at: pixels.length === 0 ? null : place(pixels[pixels.length >> 1]!).clone(), by: pixels.length === 0 ? 0 : (pixels.reduce((sum, pixel) => sum + aheadAt(pixel), 0) / pixels.length) * 100 };
}

/** A back this near (m) before what is drawn lies on it: the two sides of one sheet. */
const ONE_SHEET = 0.002;
/** Holes are read this many pixels in from their edge: one narrower than 15 mm at `PANEL_GRAIN` is an outline. */
const HOLE_INSET = 1;

/** The area where the first of `part` that the unit `toEye` meets is turned away and so is not drawn, with nothing of `drawn` (the triangles drawn there, the part's own among them) at it or before it: the part is seen through. `of`: the area (cm²) the part covers. */
export function hollowIn(part: Triangles, drawn: Triangles, toEye: THREE.Vector3, grain = PANEL_GRAIN): Shown & { of: number } {
  const view = viewOver(part, toEye, grain, 2 * grain);
  const [all, front] = [drawnIn(part, view, false), drawnIn(drawn, view, true)];
  // Where the part is not at all this is no number, and no hole.
  const hidden: Drawn = { depth: all.depth.map((depth, pixel) => (depth - front.depth[pixel]! > ONE_SHEET ? depth : -Infinity)), facing: all.facing };
  const inside = insideOf(hidden, view, HOLE_INSET);
  const covered = all.depth.reduce((count, depth) => count + (depth === -Infinity ? 0 : 1), 0);
  return { ...shownIn(view, (pixel) => all.depth[pixel]!, (pixel) => inside[pixel] === 1), of: covered * grain * grain * 1e4 };
}

/** The area where `over` is seen before `part` though the part lies close behind it, from the unit `toEye`. `unless`: places that do not count. `sheet`: the part is drawn from both sides. */
export function shownThrough(part: Triangles, over: Triangles, toEye: THREE.Vector3, { rule = PANEL_RULE, grain = PANEL_GRAIN, unless = null, sheet = false }: { rule?: ThroughRule; grain?: number; unless?: ((met: THREE.Vector3) => boolean) | null; sheet?: boolean } = {}): Shown {
  const view = viewOver(part, toEye, grain, grain);
  const [own, front] = [drawnIn(part, view, !sheet), drawnIn(over, view, false)];
  const inside = insideOf(own, view, rule.inside);
  return shownIn(view, (pixel) => front.depth[pixel]!, (pixel) => inside[pixel] === 1 && comesThrough(own, front, pixel, rule), unless, (pixel) => front.depth[pixel]! - own.depth[pixel]!);
}
