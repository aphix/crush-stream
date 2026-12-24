import * as THREE from "three";
import { blankNearest, type Faces, type Triangles } from "../kernel/surface-faces.test-util.ts";
import { comesThrough, drawnIn, type Drawn, insideOf, PANEL_GRAIN, type Shown, shownIn, type ThroughRule, type View, viewOver } from "../kernel/surface-view.test-util.ts";
import type { SurfaceName } from "./fit-table.test-util.ts";

/** What is built to stand inside the shell (a crash bar, the engine bay) shows when it is before the shell at all, however far out of it: up to 0.4 m, past which it is seen before another part of the car. */
const INSIDE_RULE: ThroughRule = { least: 0.002, most: 0.4, inside: 0, facing: 0, beside: Infinity };
/** An opening is read this many pixels in from the outline of what fills it: a part set a few mm aside bares no more than an edge. */
const EDGE_PIXELS = 3;
const AHEAD = new THREE.Vector3(0, 0, 1);
/** An opening is looked into from straight ahead and from a standing man's height a few metres off. */
const INTO: readonly THREE.Vector3[] = [AHEAD, new THREE.Vector3(0, Math.sin(THREE.MathUtils.degToRad(15)), Math.cos(THREE.MathUtils.degToRad(15)))];

/** How much of `inner` is seen, from the unit `toEye`, before the `shell` that is there to hide it. */
export function standsBefore(inner: Triangles, shell: Triangles, toEye: THREE.Vector3): Shown {
  const view = viewOver(inner, toEye, PANEL_GRAIN, PANEL_GRAIN);
  const [own, hides] = [drawnIn(inner, view, true), drawnIn(shell, view, true)];
  return shownIn(view, (pixel) => own.depth[pixel]!, (pixel) => comesThrough(hides, own, pixel, INSIDE_RULE), null, (pixel) => own.depth[pixel]! - hides.depth[pixel]!);
}

/** A spot of the skin a part covered as built: its face, by its place in its surface's triangles, and the weights of that face's corners. */
export interface Spot {
  name: SurfaceName;
  face: number;
  weights: THREE.Vector3;
}

/** `drawn` with the gaps between its bars filled: a pixel between two drawn ones, along its row and along its column, is within its outline. */
function outlineOf({ depth }: Drawn, { width, height }: View): Drawn {
  const [filled, rows] = [new Float64Array(depth.length).fill(-Infinity), new Uint8Array(depth.length)];
  const between = (from: number, step: number, count: number, mark: (pixel: number) => void): void => {
    let [first, last] = [-1, -1];
    for (let k = 0; k < count; k++) {
      if (depth[from + k * step] === -Infinity) continue;
      if (first < 0) first = k;
      last = k;
    }
    for (let k = first; first >= 0 && k <= last; k++) mark(from + k * step);
  };
  for (let y = 0; y < height; y++) between(y * width, 1, width, (pixel) => { rows[pixel] = 1; });
  for (let x = 0; x < width; x++) between(x, width, height, (pixel) => { if (rows[pixel] === 1) filled[pixel] = 0; });
  return { depth: filled, facing: new Float32Array(depth.length) };
}

/** The spots of `skins` that `part` covers as built, one a pixel: the opening it fills. */
export function openingUnder(part: Triangles, skins: readonly Faces[]): Spot[] {
  const view = viewOver(part, AHEAD, PANEL_GRAIN, PANEL_GRAIN);
  const own = drawnIn(part, view, false);
  const within = insideOf(outlineOf(own, view), view, EDGE_PIXELS);
  const met = own.depth.filter((depth) => depth > -Infinity);
  const middle = met.reduce((sum, depth) => sum + depth, 0) / met.length;
  const [at, tri] = [new THREE.Vector3(), new THREE.Triangle()];
  const spots: Spot[] = [];
  for (let pixel = 0; pixel < within.length; pixel++) {
    if (within[pixel] === 0) continue;
    at.copy(view.right).multiplyScalar(view.left + (pixel % view.width) * view.grain).addScaledVector(view.up, view.bottom + Math.floor(pixel / view.width) * view.grain).addScaledVector(AHEAD, middle);
    const { faces, near } = skins.map((faces) => ({ faces, near: faces.nearest(at, blankNearest()) })).reduce((least, one) => (one.near.gap < least.near.gap ? one : least));
    if (near.face < 0) continue;
    tri.setFromPointsAndIndices(cornersOf(faces.triangles, near.face), 0, 1, 2);
    const weights = tri.getBarycoord(near.at, new THREE.Vector3());
    if (weights !== null) spots.push({ name: faces.name as SurfaceName, face: near.face, weights });
  }
  return spots;
}

const cornersOf = (triangles: Triangles, face: number): THREE.Vector3[] => [0, 3, 6].map((k) => new THREE.Vector3().fromArray(triangles, face * 9 + k));

/** What of an opening is bare, and the eye that sees the most of it. */
export interface Bare {
  now: Shown;
  toEye: THREE.Vector3;
}

/** How much of the opening `spots` the `part` leaves bare, by the skin's size as built, from its worst eye. `skins`: each surface's triangles now, numbered as built. */
export function bareOf(part: Triangles, spots: readonly Spot[], skins: ReadonlyMap<SurfaceName, Triangles>): Bare {
  const places = spots.map(({ name, face, weights }) => {
    const [a, b, c] = cornersOf(skins.get(name)!, face);
    return a!.multiplyScalar(weights.x).addScaledVector(b!, weights.y).addScaledVector(c!, weights.z);
  });
  const seen = INTO.map((toEye): Bare => {
    const view = viewOver(part, toEye, PANEL_GRAIN, PANEL_GRAIN);
    const { depth } = outlineOf(drawnIn(part, view, false), view);
    const bare = places.filter((p) => {
      const [x, y] = [Math.round((p.dot(view.right) - view.left) / view.grain), Math.round((p.dot(view.up) - view.bottom) / view.grain)];
      return x < 0 || y < 0 || x >= view.width || y >= view.height || depth[y * view.width + x] === -Infinity;
    });
    return { now: { cm2: bare.length * PANEL_GRAIN * PANEL_GRAIN * 1e4, at: bare[bare.length >> 1] ?? null, by: 0 }, toEye };
  });
  return seen.reduce((most, one) => (one.now.cm2 > most.now.cm2 ? one : most));
}
