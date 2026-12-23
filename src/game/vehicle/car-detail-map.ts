import * as THREE from "three";
import { detSin, hypot2 } from "../kernel/physics-core.js";
import { clamp, clamp01 } from "../kernel/scalar.ts";
import { finishOn, glslFloat, MAP_ANISOTROPY } from "./car-finish.ts";
import { CLASS_LIFT } from "./constants.ts";
import { carFrame } from "./car-rig.ts";
import { lipPath } from "./car-well-mesh.ts";
import type { BodyStyle } from "./car-variants.ts";
import { NodePatch, patchMaterial } from "./material-seam.ts";

/**
 * Detail maps: a style's `details` (shut lines, creases, vents, grille bars) baked once into a height, cavity and slope atlas with one
 * tile per view, drawn on the paint as a bump and a darkening at each pixel's rest point in the car frame, so a detail rides a crushed panel.
 */

type Details = NonNullable<BodyStyle["details"]>;
type DetailLine = Details["lines"][number];
type DetailPatch = Details["patches"][number];
type DetailView = DetailLine["view"];
type Pattern = NonNullable<DetailPatch["pattern"]>;

/** Atlas texel edge (m): a 6 mm shut line spans 1.5 texels; a sedan's four tiles take about 1200 x 1000 texels. */
const DETAIL_TEXEL_M = 0.004;
/** Texels round each tile, so a mip or a clamped lookup past a tile's edge reads flat paint (past the car's middle, the tile's mirror image: `mirrorGutters`), not the next tile. */
const DETAIL_GUTTER_TEXELS = 8;
/** The format's height cap (m): ±6 mm stored in 8 bits about the middle byte, 0.047 mm a step. */
const DETAIL_HEIGHT_MAX_M = 0.006;
const HEIGHT_ZERO_BYTE = 128;
const HEIGHT_STEPS = 127;
const BYTE_MAX = 255;
/** Bytes a texel: height, cavity and the height's slope along the tile's two axes (RGBA8; an RGB8 texture is padded to four on the GPU anyway). */
const DETAIL_CHANNELS = 4;
/** The slope cap (m/m): heights within ±6 mm two texels apart differ by at most 12 mm over 8 mm. */
const DETAIL_SLOPE_MAX = (2 * DETAIL_HEIGHT_MAX_M) / (2 * DETAIL_TEXEL_M);
/** A step's proud side falls back to the surface over this many stroke widths, so the step has no second edge where its band ends. */
const STEP_SHOULDER_WIDTHS = 8;

/** Bump fetches fade over this view distance (m) and stop past its end: a 6 mm groove is under a pixel by 25 m. */
const DETAIL_BUMP_FADE_START_M = 15;
const DETAIL_BUMP_END_M = 25;
/** The cavity's darkening carries a gap the bump no longer resolves, fading out to 80 m; past it no texel is fetched. */
const DETAIL_CAVITY_FADE_START_M = 60;
const DETAIL_CAVITY_END_M = 80;

/** The views in their uniform slots: the shader reads side 0, top 1, front 2, rear 3, bottom 4. */
const VIEWS: readonly DetailView[] = ["side", "top", "front", "rear", "bottom"];

/** One view's tile: its view axes' origin (m), its size and its corner in the atlas (texels). */
type Tile = { a0: number; b0: number; width: number; height: number; x: number; y: number };

/** The rest frame's two attributes: each vertex and its normal in the car frame (`ensureRestFrame`), read by the spray and the detail map. */
export const REST_POSITION = "sprayPos";
export const REST_NORMAL = "sprayNrm";

/** The rest frame's attribute declarations: a compile hook adds them only where the shader lacks them, so chained hooks declare them once. */
export const REST_FRAME_ATTRIBUTES = `attribute vec3 ${REST_POSITION};\nattribute vec3 ${REST_NORMAL};`;

const _m = new THREE.Matrix4();
const _n = new THREE.Matrix3();
const _v = new THREE.Vector3();

/** `object`'s matrix into the car frame of the style tables (through its parents up to `group`, the class lift left out) into `out`. */
function restMatrix(object: THREE.Object3D, group: THREE.Object3D, out: THREE.Matrix4): THREE.Matrix4 {
  out.identity();
  for (let o: THREE.Object3D | null = object; o && o !== group; o = o.parent) {
    if (o.name === CLASS_LIFT) continue;
    // A seat posed by its matrix alone (a dented door's card) would go back to its built place.
    if (o.matrixAutoUpdate) o.updateMatrix();
    out.premultiply(o.matrix);
  }
  return out;
}

/** `geometry`'s vertices, drawn by `object`, in the car frame (`restMatrix`), read as they are now: xyz each. */
export function restPositions(object: THREE.Object3D, geometry: THREE.BufferGeometry, group: THREE.Object3D): Float32Array {
  restMatrix(object, group, _m);
  const pos = geometry.getAttribute("position");
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) _v.fromBufferAttribute(pos, i).applyMatrix4(_m).toArray(out, i * 3);
  return out;
}

/** `geometry`'s vertex normals, drawn by `object`, in the car frame (`restMatrix`), read as they are now: xyz each, unit. */
export function restNormals(object: THREE.Object3D, geometry: THREE.BufferGeometry, group: THREE.Object3D): Float32Array {
  _n.getNormalMatrix(restMatrix(object, group, _m));
  const nrm = geometry.getAttribute("normal");
  const out = new Float32Array(nrm.count * 3);
  for (let i = 0; i < nrm.count; i++) _v.fromBufferAttribute(nrm, i).applyMatrix3(_n).normalize().toArray(out, i * 3);
  return out;
}

/** The rest frame on `mesh`'s geometry unless it has one: each vertex and its normal in the car frame (`restMatrix`), read off the mesh as it is now. */
// ponytail: a car without details is read at its first look (`wearCarLook`); one already dented or with a lid open maps its spray off that shape.
export function ensureRestFrame(mesh: THREE.Mesh, group: THREE.Object3D): void {
  const geo = mesh.geometry;
  if (geo.hasAttribute(REST_POSITION)) return;
  geo.setAttribute(REST_POSITION, new THREE.BufferAttribute(restPositions(mesh, geo, group), 3));
  geo.setAttribute(REST_NORMAL, new THREE.BufferAttribute(restNormals(mesh, geo, group), 3));
}

// --- the bake ----------------------------------------------------------------------------------------------------------

/** The five tiles of a car of `dims` and the atlas they pack into: side and top along the length, front and rear side by side under them, the bottom along the length under those. */
function tileLayout(dims: BodyStyle["dims"]): { tiles: Tile[]; width: number; height: number } {
  const texels = (metres: number) => Math.ceil(metres / DETAIL_TEXEL_M);
  const zMin = -(dims.wheelbase / 2 + dims.overhang.rear);
  const along = texels(dims.wheelbase + dims.overhang.front + dims.overhang.rear);
  const up = texels(dims.height);
  const across = texels(dims.width / 2);
  const g = DETAIL_GUTTER_TEXELS;
  const tiles = [
    { a0: zMin, b0: 0, width: along, height: up, x: g, y: g },
    { a0: zMin, b0: 0, width: along, height: across, x: g, y: up + 3 * g },
    { a0: 0, b0: 0, width: across, height: up, x: g, y: up + across + 5 * g },
    { a0: 0, b0: 0, width: across, height: up, x: across + 3 * g, y: up + across + 5 * g },
    { a0: zMin, b0: 0, width: along, height: across, x: g, y: 2 * up + across + 7 * g },
  ];
  return { tiles, width: Math.max(along, 2 * across + 2 * g) + 2 * g, height: 2 * up + 2 * across + 8 * g };
}

/**
 * The floor pan every car shows on its roof, as bottom-view strokes from its dims: the tunnel, the floor rails and cross ribs, a
 * subframe at each axle, the tank ahead of the rear one, and the exhaust run (on its tip's line) with its silencer behind it.
 */
function panDetails(style: BodyStyle): Details {
  const axle = style.dims.wheelbase / 2;
  const tail = -(axle + style.dims.overhang.rear);
  const pipe = style.exhaust?.x ?? 0.4;
  const rail = 0.75 * (style.dims.width / 2);
  const ribs = Array.from({ length: Math.floor((2 * axle - 1.2) / 0.35) }, (_, k) => axle - 0.6 - 0.35 * k);
  const line = (points: [number, number][], width: number, depth: number, cavity: number): DetailLine => ({ view: "bottom", points, width, depth, profile: "u", cavity });
  const box = (z0: number, z1: number, x0: number, x1: number, depth: number, cavity: number): DetailPatch => ({ view: "bottom", points: [[z0, x0], [z1, x0], [z1, x1], [z0, x1]], depth, rim: 0.03, cavity });
  return {
    lines: [
      line([[axle - 0.1, rail], [-axle + 0.1, rail]], 0.07, 0.005, 0.3),
      ...ribs.map((z) => line([[z, 0.18], [z, rail - 0.06]], 0.03, -0.003, 0.35)),
      line([[axle, 0], [axle, rail + 0.1]], 0.09, 0.006, 0.45),
      line([[-axle, 0], [-axle, rail + 0.1]], 0.09, 0.006, 0.45),
      line([[axle - 0.35, 0.1], [0, pipe], [tail + 0.12, pipe]], 0.06, 0.006, 0.5),
    ],
    patches: [box(axle - 0.3, -axle + 0.6, 0, 0.13, 0.005, 0.15), box(-axle + 0.2, -axle + 0.8, 0.15, Math.max(0.3, pipe - 0.1), 0.005, 0.25), box(tail + 0.35, -axle - 0.15, pipe - 0.13, pipe + 0.13, 0.006, 0.3)],
  };
}

/** A bezel's three strokes along each arch lip, at these shares of the lip's width out from the opening's edge: the dark roll at the edge, a bright bead on the crown's face, a soft seam where the lip fairs into the skin. Cavity carries the dark edge to 80 m, where the bump has faded (25 m). */
const BEZEL_STROKES = [
  [0, 0.012, -0.003, 0.85],
  [0.35, 0.012, 0.005, 0],
  [0.9, 0.01, -0.002, 0.3],
] as const;
/** How dark a style's arch cladding (`arch.lip.cladding`) paints the band from the opening out past the lip. */
const CLADDING_DARKNESS = 0.7;

/** Every arch lip's bezel as side-view strokes on the lip's own path and section (`archLipGeometry`): the lip carries the shape, these carry the edges the shape alone leaves too soft to read. Empty for a style with no lip. */
function archBezels(style: BodyStyle): Details {
  const lip = style.arch.lip;
  if (!lip) return { lines: [], patches: [] };
  const cladWidth = lip.width + (lip.cladding ?? 0);
  const strokes = lip.cladding === undefined ? BEZEL_STROKES : [...BEZEL_STROKES, [cladWidth / 2 / lip.width, cladWidth, 0, CLADDING_DARKNESS] as const];
  const lines: DetailLine[] = [];
  for (const [wx, wy, wz] of carFrame(style).wheels) {
    if (wx < 0) continue;
    const path = lipPath(style, wy, wz, lip.square === true);
    for (const [share, width, depth, cavity] of strokes) {
      const out = share * lip.width - (lip.inset ?? 0);
      const points = path.map(([z, y, uz, uy]) => [z + uz * out, y + uy * out] as const);
      lines.push({ view: "side", points, width, depth, profile: "u", cavity });
    }
  }
  return { lines, patches: [] };
}

/** The bake's float heights (m) and cavities (0..1), one per atlas texel, and the atlas width. */
type Canvas = { heights: Float32Array; cavities: Float32Array; width: number };

/** Texel `at` takes the deeper or prouder of its height and `height`, and the darker cavity. */
function combine(canvas: Canvas, at: number, height: number, cavity: number): void {
  if (Math.abs(height) > Math.abs(canvas.heights[at]!)) canvas.heights[at] = height;
  if (cavity > canvas.cavities[at]!) canvas.cavities[at] = cavity;
}

/** Every texel of `tile` whose centre lies in the view box [aMin, aMax] x [bMin, bMax] (m), clipped to the tile, with its centre and atlas index. */
function forTexels(tile: Tile, aMin: number, aMax: number, bMin: number, bMax: number, atlasWidth: number, visit: (a: number, b: number, at: number) => void): void {
  const i0 = Math.max(0, Math.ceil((aMin - tile.a0) / DETAIL_TEXEL_M - 0.5));
  const i1 = Math.min(tile.width - 1, Math.floor((aMax - tile.a0) / DETAIL_TEXEL_M - 0.5));
  const j0 = Math.max(0, Math.ceil((bMin - tile.b0) / DETAIL_TEXEL_M - 0.5));
  const j1 = Math.min(tile.height - 1, Math.floor((bMax - tile.b0) / DETAIL_TEXEL_M - 0.5));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) visit(tile.a0 + (i + 0.5) * DETAIL_TEXEL_M, tile.b0 + (j + 0.5) * DETAIL_TEXEL_M, (tile.y + j) * atlasWidth + tile.x + i);
  }
}

/** The integral from 0 to `s` of a unit-peak even section of half-width `half`: a "v" (linear to 0) or, `rounded`, a "u" (raised cosine). */
function sectionIntegral(s: number, half: number, rounded: boolean): number {
  const a = Math.min(Math.abs(s), half);
  const area = rounded ? 0.5 * (a + (half / Math.PI) * detSin((Math.PI * a) / half)) : half / 2 - (half - a) ** 2 / (2 * half);
  return Math.sign(s) * area;
}

/** The section's mean over one texel centred `d` from the stroke: the analytic box filter, so a stroke narrower than two texels shows no stairs. */
function sectionOverTexel(d: number, half: number, rounded: boolean): number {
  const h = DETAIL_TEXEL_M / 2;
  return (sectionIntegral(d + h, half, rounded) - sectionIntegral(d - h, half, rounded)) / DETAIL_TEXEL_M;
}

/** A "step" at signed distance `s` (m, + on the left of travel): eases from 0 to 1 across the stroke, then eases back over the shoulder. Both ends are level (a smoothstep), so no kink in the slope draws a bead along the line. */
function stepSection(s: number, half: number): number {
  if (s <= -half) return 0;
  if (s < half) return THREE.MathUtils.smoothstep(s, -half, half);
  return 1 - THREE.MathUtils.smoothstep(s, half, half + STEP_SHOULDER_WIDTHS * 2 * half);
}

/** One stroke into `canvas`, segment by segment, each only over its own box grown by its reach. */
// ponytail: a step's segments are drawn apart, so a sharp bend notches its shoulder on the outside; join the segments if a bent character line shows it.
function drawLine(canvas: Canvas, tile: Tile, line: DetailLine): void {
  const half = line.width / 2;
  const step = line.profile === "step";
  const rounded = line.profile === "u";
  const reach = (step ? half + STEP_SHOULDER_WIDTHS * line.width : half) + DETAIL_TEXEL_M;
  const points = line.points;
  const segments = line.closed ? points.length : points.length - 1;
  for (let k = 0; k < segments; k++) {
    const [pa, pb] = points[k]!;
    const [qa, qb] = points[(k + 1) % points.length]!;
    const da = qa - pa;
    const db = qb - pb;
    const length = hypot2(da, db);
    forTexels(tile, Math.min(pa, qa) - reach, Math.max(pa, qa) + reach, Math.min(pb, qb) - reach, Math.max(pb, qb) + reach, canvas.width, (a, b, at) => {
      const ra = a - pa;
      const rb = b - pb;
      const t = length > 0 ? (ra * da + rb * db) / (length * length) : 0;
      if (step) {
        if (t < 0 || t > 1 || length === 0) return;
        const s = (da * rb - db * ra) / length;
        combine(canvas, at, line.depth * stepSection(s, half), line.cavity * sectionOverTexel(Math.abs(s), half, false));
        return;
      }
      const tc = clamp01(t);
      const unit = sectionOverTexel(hypot2(ra - tc * da, rb - tc * db), half, rounded);
      combine(canvas, at, line.depth * unit, line.cavity * unit);
    });
  }
}

/** `x` folded into [0, period). */
function wrap(x: number, period: number): number {
  return x - period * Math.floor(x / period);
}

const HEX_ROW = Math.sqrt(3);

/** Distance (m) from (u, v) to the nearest edge of a pointy-top hexagon mesh whose cells sit `pitch` apart. */
function hexEdgeDistance(u: number, v: number, pitch: number): number {
  const ra = wrap(u, pitch) - pitch / 2;
  const rb = wrap(v, pitch * HEX_ROW) - (pitch * HEX_ROW) / 2;
  const sa = wrap(u - pitch / 2, pitch) - pitch / 2;
  const sb = wrap(v - (pitch * HEX_ROW) / 2, pitch * HEX_ROW) - (pitch * HEX_ROW) / 2;
  const nearR = ra * ra + rb * rb < sa * sa + sb * sb;
  const x = nearR ? ra : sa;
  const y = nearR ? rb : sb;
  const norm = Math.max(Math.abs(x), Math.abs(0.5 * x + (HEX_ROW / 2) * y), Math.abs(-0.5 * x + (HEX_ROW / 2) * y));
  return Math.abs(pitch / 2 - norm);
}

/** How much of a texel at (u, v) from the patch's corner a bar or dot of `pattern` covers, 0..1 (an interval's overlap with the texel). */
function patternCover(pattern: Pattern, u: number, v: number): number {
  const p = pattern.pitch;
  const d =
    pattern.kind === "hslats"
      ? Math.abs(wrap(v, p) - p / 2)
      : pattern.kind === "vslats"
        ? Math.abs(wrap(u, p) - p / 2)
        : pattern.kind === "dots"
          ? hypot2(wrap(u, p) - p / 2, wrap(v, p) - p / 2)
          : hexEdgeDistance(u, v, p);
  return clamp(DETAIL_TEXEL_M / 2 + pattern.bar / 2 - d, 0, Math.min(DETAIL_TEXEL_M, pattern.bar)) / DETAIL_TEXEL_M;
}

/** Each view's mirrored axis in its points ([a, b] index): an outline edge lying on x = 0 is the car's middle, not the patch's edge. */
const MIRROR_AXIS: Readonly<Record<DetailView, 0 | 1 | null>> = { side: null, top: 1, bottom: 1, front: 0, rear: 0 };

/** Distance (m) from (a, b) to the outline of `points`, signed + inside (even-odd); edges on the `mirror` axis's zero are skipped. */
function signedPolygonDistance(points: DetailPatch["points"], a: number, b: number, mirror: 0 | 1 | null): number {
  let inside = false;
  let nearest = Infinity;
  for (let k = 0, m = points.length - 1; k < points.length; m = k++) {
    const [pa, pb] = points[k]!;
    const [qa, qb] = points[m]!;
    if (pb > b !== qb > b && a < ((qa - pa) * (b - pb)) / (qb - pb) + pa) inside = !inside;
    if (mirror !== null && points[k]![mirror] === 0 && points[m]![mirror] === 0) continue;
    const da = qa - pa;
    const db = qb - pb;
    const length2 = da * da + db * db;
    const t = length2 > 0 ? clamp01(((a - pa) * da + (b - pb) * db) / length2) : 0;
    nearest = Math.min(nearest, hypot2(a - pa - t * da, b - pb - t * db));
  }
  return inside ? nearest : -nearest;
}

/** One patch into `canvas`: its floor at `depth` ramped over `rim` inside the outline, its pattern's bars raised from the floor, its cavity on the floor. */
function drawPatch(canvas: Canvas, tile: Tile, patch: DetailPatch): void {
  let aMin = Infinity;
  let aMax = -Infinity;
  let bMin = Infinity;
  let bMax = -Infinity;
  for (const [a, b] of patch.points) {
    aMin = Math.min(aMin, a);
    aMax = Math.max(aMax, a);
    bMin = Math.min(bMin, b);
    bMax = Math.max(bMax, b);
  }
  const pattern = patch.pattern;
  const mirror = MIRROR_AXIS[patch.view];
  forTexels(tile, aMin - DETAIL_TEXEL_M, aMax + DETAIL_TEXEL_M, bMin - DETAIL_TEXEL_M, bMax + DETAIL_TEXEL_M, canvas.width, (a, b, at) => {
    const floor = clamp01((signedPolygonDistance(patch.points, a, b, mirror) + DETAIL_TEXEL_M / 2) / (patch.rim + DETAIL_TEXEL_M));
    if (floor === 0) return;
    const bars = pattern ? patternCover(pattern, a - aMin, b - bMin) : 0;
    combine(canvas, at, floor * (patch.depth + (pattern ? pattern.depth * bars : 0)), floor * patch.cavity * (1 - bars));
  });
}

/** The gutter past x = 0 of each tile mirrored there, filled with the tile's own image: flat paint in it is filtered into a pale line down the car's middle, across every detail that spans it. */
function mirrorGutters(canvas: Canvas, tiles: readonly Tile[]): void {
  for (let k = 0; k < VIEWS.length; k++) {
    const axis = MIRROR_AXIS[VIEWS[k]!];
    if (axis === null) continue;
    const { x, y, width, height } = tiles[k]!;
    const [across, along] = axis === 0 ? [1, canvas.width] : [canvas.width, 1];
    for (let n = 0; n < (axis === 0 ? height : width); n++) {
      const edge = y * canvas.width + x + n * along;
      for (let g = 0; g < DETAIL_GUTTER_TEXELS; g++) {
        canvas.heights[edge - (g + 1) * across] = canvas.heights[edge + g * across]!;
        canvas.cavities[edge - (g + 1) * across] = canvas.cavities[edge + g * across]!;
      }
    }
  }
}

/**
 * `style`'s details and its floor pan baked for its dims: an RGBA8 atlas (R height about the middle byte, G cavity, B and A the height's
 * slope along the tile's a and b axes from central differences of the float heights, square-root coded about the middle byte so a
 * broad, shallow stroke's slope steps finely), its tiles' lookups written into `tiles` / `bounds`.
 */
function bakeDetailAtlas(style: BodyStyle, details: Details, tiles: readonly THREE.Vector4[], bounds: readonly THREE.Vector4[]): THREE.DataTexture {
  const layout = tileLayout(style.dims);
  const { width, height } = layout;
  const canvas: Canvas = { heights: new Float32Array(width * height), cavities: new Float32Array(width * height), width };
  const pan = panDetails(style);
  const bezels = archBezels(style);
  for (const line of [...details.lines, ...pan.lines, ...bezels.lines]) drawLine(canvas, layout.tiles[VIEWS.indexOf(line.view)]!, line);
  for (const patch of [...details.patches, ...pan.patches]) drawPatch(canvas, layout.tiles[VIEWS.indexOf(patch.view)]!, patch);
  mirrorGutters(canvas, layout.tiles);
  const texels = new Uint8Array(width * height * DETAIL_CHANNELS);
  const h = canvas.heights;
  const slopeByte = (rise: number) => {
    const share = clamp(rise / (2 * DETAIL_TEXEL_M * DETAIL_SLOPE_MAX), -1, 1);
    return Math.round(HEIGHT_ZERO_BYTE + Math.sign(share) * Math.sqrt(Math.abs(share)) * HEIGHT_STEPS);
  };
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const at = j * width + i;
      const texel = DETAIL_CHANNELS * at;
      texels[texel] = Math.round(HEIGHT_ZERO_BYTE + clamp(h[at]! / DETAIL_HEIGHT_MAX_M, -1, 1) * HEIGHT_STEPS);
      texels[texel + 1] = Math.round(clamp01(canvas.cavities[at]!) * BYTE_MAX);
      texels[texel + 2] = slopeByte(h[j * width + Math.min(i + 1, width - 1)]! - h[j * width + Math.max(i - 1, 0)]!);
      texels[texel + 3] = slopeByte(h[Math.min(j + 1, height - 1) * width + i]! - h[Math.max(j - 1, 0) * width + i]!);
    }
  }
  const reach = DETAIL_GUTTER_TEXELS - 0.5;
  for (let k = 0; k < VIEWS.length; k++) {
    const t = layout.tiles[k]!;
    tiles[k]!.set((t.x - t.a0 / DETAIL_TEXEL_M) / width, (t.y - t.b0 / DETAIL_TEXEL_M) / height, 1 / (DETAIL_TEXEL_M * width), 1 / (DETAIL_TEXEL_M * height));
    bounds[k]!.set((t.x - reach) / width, (t.y - reach) / height, (t.x + t.width + reach) / width, (t.y + t.height + reach) / height);
  }
  const texture = new THREE.DataTexture(texels, width, height, THREE.RGBAFormat);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = MAP_ANISOTROPY;
  texture.needsUpdate = true;
  return texture;
}

// --- the shader --------------------------------------------------------------------------------------------------------

const DETAIL_PARS = /* glsl */ `
uniform sampler2D detailMap;
uniform vec4 detailTiles[5];
uniform vec4 detailBounds[5];
uniform vec2 detailEnds;
varying vec3 vDetailPos;
varying vec3 vDetailNormal;
// A tile's height and cavity at q (xy) and its height's slope one pixel right and down (zw), from the slope baked off the float heights:
// a screen derivative of the filtered height steps at every texel (a sawtooth), and differences of 8-bit heights hammer a broad stroke.
// The lookup's gradients are explicit, so a lookup a pixel off picks the pixel's own mip.
vec4 detailPlane(vec4 tile, vec4 bounds, vec2 q, vec2 qx, vec2 qy) {
  vec4 texel = textureGrad(detailMap, clamp(tile.xy + q * tile.zw, bounds.xy, bounds.zw), qx * tile.zw, qy * tile.zw);
  vec2 code = (texel.ba - ${glslFloat(HEIGHT_ZERO_BYTE / BYTE_MAX)}) * ${glslFloat(BYTE_MAX / HEIGHT_STEPS)};
  vec2 gradient = code * abs(code) * ${glslFloat(DETAIL_SLOPE_MAX)};
  return vec4(texel.r - ${glslFloat(HEIGHT_ZERO_BYTE / BYTE_MAX)}, texel.g, dot(gradient, qx), dot(gradient, qy));
}
// The view tiles at rest point p, whose steps one pixel right and down are px and py, blended by w (the rest normal's plane weights).
vec4 detailBlend(vec3 p, vec3 px, vec3 py, vec3 w, bool under, bool front) {
  float flip = p.x < 0.0 ? -1.0 : 1.0;
  vec2 top = vec2(p.z, abs(p.x));
  vec2 end = vec2(abs(p.x), p.y);
  return w.x * detailPlane(detailTiles[0], detailBounds[0], p.zy, px.zy, py.zy)
    + w.y * detailPlane(under ? detailTiles[4] : detailTiles[1], under ? detailBounds[4] : detailBounds[1], top, vec2(px.z, flip * px.x), vec2(py.z, flip * py.x))
    + w.z * detailPlane(front ? detailTiles[2] : detailTiles[3], front ? detailBounds[2] : detailBounds[3], end, vec2(flip * px.x, px.y), vec2(flip * py.x, py.y));
}`;

/**
 * After the clear coat's normal, inside FinishLod's draw gate (`finishMeshNear`, so only with the finish on): the three view tiles
 * the rest normal faces blended as the finish's planes (a down-facing one reads the bottom tile for the top's; the front tile only
 * ahead of the front axle, the rear only behind the rear axle), the cavity darkening the paint, and near enough the height's slope
 * (`detailPlane`'s baked slope) bending the base and coat normals. The bend and its change one pixel right and down go to spec-AA
 * (car-materials) as `detailBend` / `detailVariance`, per pixel where `dFdx` would take them per 2x2 quad.
 */
const DETAIL_SURFACE = /* glsl */ `
#define DETAIL_SPEC_AA
float detailCavity = 0.0;
vec3 detailBend = vec3(0.0);
vec3 detailCoatBend = vec3(0.0);
float detailVariance = 0.0;
float detailNear = finishMeshNear();
if (detailNear < ${glslFloat(DETAIL_CAVITY_END_M)}) {
  vec3 detailWeights = finishPlaneWeights(vDetailNormal);
  bool detailUnder = vDetailNormal.y < 0.0;
  bool detailFront = vDetailNormal.z >= 0.0;
  if (detailFront ? vDetailPos.z < detailEnds.x : vDetailPos.z > detailEnds.y) detailWeights.z = 0.0;
  vec3 detailStepX = dFdx(vDetailPos);
  vec3 detailStepY = dFdy(vDetailPos);
  vec4 detailTexel = detailBlend(vDetailPos, detailStepX, detailStepY, detailWeights, detailUnder, detailFront);
  float detailDistance = length(vViewPosition);
  detailCavity = detailTexel.g * (1.0 - smoothstep(${glslFloat(DETAIL_CAVITY_FADE_START_M)}, ${glslFloat(DETAIL_CAVITY_END_M)}, detailDistance));
  diffuseColor.rgb *= 1.0 - detailCavity;
  if (detailNear < ${glslFloat(DETAIL_BUMP_END_M)}) {
    float detailFade = 1.0 - smoothstep(${glslFloat(DETAIL_BUMP_FADE_START_M)}, ${glslFloat(DETAIL_BUMP_END_M)}, detailDistance);
    vec3 detailBase = normal;
    normal = finishPerturbedNormal(detailBase, detailTexel.zw * detailFade, faceDirection);
    detailBend = normal - detailBase;
    vec3 detailBendX = finishPerturbedNormal(detailBase, detailBlend(vDetailPos + detailStepX, detailStepX, detailStepY, detailWeights, detailUnder, detailFront).zw * detailFade, faceDirection) - normal;
    vec3 detailBendY = finishPerturbedNormal(detailBase, detailBlend(vDetailPos + detailStepY, detailStepX, detailStepY, detailWeights, detailUnder, detailFront).zw * detailFade, faceDirection) - normal;
    detailVariance = dot(detailBendX, detailBendX) + dot(detailBendY, detailBendY);
    #ifdef USE_CLEARCOAT
    vec3 detailCoatBase = clearcoatNormal;
    clearcoatNormal = finishPerturbedNormal(detailCoatBase, detailTexel.zw * detailFade, faceDirection);
    detailCoatBend = clearcoatNormal - detailCoatBase;
    #endif
  }
}`;

/** A gap's clear coat thins with its darkening, so the coat's sheen does not bridge it. */
const DETAIL_COAT = /* glsl */ `
#ifdef USE_CLEARCOAT
material.clearcoat *= 1.0 - detailCavity;
#endif`;

/** The figures of the detail shader that its node graph is made from too (`vehicle/car-finish-nodes.ts`). */
export const DETAIL = {
  heightZero: HEIGHT_ZERO_BYTE / BYTE_MAX,
  codeScale: BYTE_MAX / HEIGHT_STEPS,
  slopeMax: DETAIL_SLOPE_MAX,
  bumpFadeStart: DETAIL_BUMP_FADE_START_M,
  bumpEnd: DETAIL_BUMP_END_M,
  cavityFadeStart: DETAIL_CAVITY_FADE_START_M,
  cavityEnd: DETAIL_CAVITY_END_M,
} as const;

type DetailUniforms = {
  detailMap: THREE.IUniform<THREE.DataTexture | null>;
  detailTiles: THREE.IUniform<THREE.Vector4[]>;
  detailBounds: THREE.IUniform<THREE.Vector4[]>;
  /** The front and rear axles' z (m): the end tiles print only past them. */
  detailEnds: THREE.IUniform<THREE.Vector2>;
};

/** One set of uniforms per style, shared by every material of its cars; its atlas is baked when the style's first car is built (race setup, before the warm-up), so no draw or tier flip bakes; never disposed. */
const uniformsByStyle = new WeakMap<BodyStyle, DetailUniforms>();
const uniformsByMaterial = new WeakMap<THREE.Material, DetailUniforms>();

/** The detail uniforms `material` draws with (`applyDetailMap`), which a WebGPU graph shared between styles reads per material. */
export function detailUniformsOf(material: THREE.Material | null): DetailUniforms | undefined {
  return material === null ? undefined : uniformsByMaterial.get(material);
}

function detailUniforms(style: BodyStyle): DetailUniforms {
  let uniforms = uniformsByStyle.get(style);
  if (uniforms === undefined) {
    const axle = style.dims.wheelbase / 2;
    uniforms = {
      detailMap: { value: null },
      detailTiles: { value: VIEWS.map(() => new THREE.Vector4()) },
      detailBounds: { value: VIEWS.map(() => new THREE.Vector4()) },
      detailEnds: { value: new THREE.Vector2(axle, -axle) },
    };
    uniformsByStyle.set(style, uniforms);
  }
  return uniforms;
}

/** The WebGPU half of `applyDetailMap`: the atlas's grooves, vents and cavities on the paint's normal and colour (`vehicle/car-finish-nodes.ts`). */
export const DETAIL_NODE_PATCH = new NodePatch("car-detail-map");

/**
 * Patch paint `material` (one with `applyFinish`, a bumper's trim too) to draw `style`'s details while its finish is on: its program key gains `|detail`
 * and its shader samples the style's atlas at the rest frame, baked here whatever the tier so a flip to High finds it ready. A style
 * with no details leaves the material as it was. Chains the earlier compile hook, like `applyFinish`.
 */
export function applyDetailMap(material: THREE.MeshStandardMaterial, style: BodyStyle): void {
  const details = style.details;
  if (!details) return;
  const uniforms = detailUniforms(style);
  uniforms.detailMap.value ??= bakeDetailAtlas(style, details, uniforms.detailTiles.value, uniforms.detailBounds.value);
  uniformsByMaterial.set(material, uniforms);
  patchMaterial(material, {
    glsl: (shader) => {
      // Every compile carries the uniforms, as the finish's map does: three binds a material's latest uniforms to each program it returns to.
      Object.assign(shader.uniforms, uniforms);
      if (!finishOn(material)) return;
      const attributes = shader.vertexShader.includes(REST_FRAME_ATTRIBUTES) ? "" : REST_FRAME_ATTRIBUTES;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${attributes}\nvarying vec3 vDetailPos;\nvarying vec3 vDetailNormal;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\nvDetailPos = ${REST_POSITION};\nvDetailNormal = ${REST_NORMAL};`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${DETAIL_PARS}`)
        .replace("#include <clearcoat_normal_fragment_maps>", `#include <clearcoat_normal_fragment_maps>\n${DETAIL_SURFACE}`)
        .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>\n${DETAIL_COAT}`);
    },
    key: (previous) => (finishOn(material) ? `${previous()}|detail` : previous()),
    node: DETAIL_NODE_PATCH,
  });
}
