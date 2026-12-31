import * as THREE from "three";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { FITTING_ATTRIBUTE } from "../vehicle/constants.ts";
import { ensureRestFrame, REST_FRAME_ATTRIBUTES } from "../vehicle/car-detail-map.ts";
import { asFinishOf, finishOn, perturbedNormalGlsl } from "../vehicle/car-finish.ts";
import { DEPTH_STEP, HIT_BYTES, HIT_REACH, HIT_STEP, HOLED, RADIUS_STEP } from "../vehicle/paint-hits.ts";
import { FACE_BITS, FACE_MASK, FACE_METRES, FACE_WIDTH, SCRAPE_MAX, SEVERITY, STROKE_BYTES, U0, U1, V0, V1, WIDTH_STEP } from "../vehicle/paint-scrapes.ts";
import { CAR_SPRAY, SPRAY_FACE, sprayPlace } from "../vehicle/spray-box.ts";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { COUNT, countPart } from "../kernel/frame-parts.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { SPATTER_ROUGHNESS } from "../vehicle/bare-metal.ts";
import { SURFACE_IDS, SURFACES } from "../world/catalog.ts";
import type { SkidMarks } from "./engine-marks.ts";
import { onDisposed } from "./let-go.ts";
import { clearDents, clearRect, DENT_FLOOR, DentPicture, type DentShell, dentShells, FACES, noRects, SIDE, TEXEL } from "./paint-dents.ts";
import { declareSprayFace, sprayFaceUniforms } from "./spray.ts";

/** The FX tier's share of the paint wear, shared by every car's paint: 0 at `off`, 1 the flat wear (scratches, dent darkening and dulling) at `minimal` and `low`, 2 with the dents' relief where the finish draws (`high`, `ultra`). */
export const SCRATCH_TIER = { value: 1 };

/** What a car with no strokes samples: no wear. Filtered as a mask is (`WearMask`): a WebGPU shader built around it keeps its way of reading. Shared, never disposed. */
const BARE_SCRATCH = new THREE.DataTexture(new Uint8Array(4), 1, 1);
BARE_SCRATCH.magFilter = THREE.LinearFilter;
BARE_SCRATCH.minFilter = THREE.LinearFilter;
BARE_SCRATCH.needsUpdate = true;
/** The `CAR_SPRAY` face mapping the strokes are made in: a paint with no spray of its own has no other, and unset it maps every fragment to texel (0, 0). Every car layout's normalized faces are these. */
const FACE_UNIFORMS = sprayFaceUniforms(CAR_SPRAY);

/** A stroke's least radius, in its face's coarser texel: a hairline narrower than a texel still covers one under linear filtering. */
const MIN_RADIUS_TEXELS = 0.75;

/** Row pitch (m) across the slide: each 6 mm row holds at most one scratch line, set off its middle by up to `JITTER` of the row, so lines stand apart at uneven spacing with paint between them. */
const PITCH = 0.006;
const JITTER = 0.6;
/** A line's half width as a share of its row, hashed per line between these (0.5-1.2 mm wide): a scratch, never a band. */
const LINE_MIN = 0.04;
const LINE_MAX = 0.1;
/** Rows that carry a line per unit severity: a light brush strikes a few, a hard shove most; deeper is more lines, not wider ones. */
const DENSITY = 0.85;
/** A line's dash length (m) along the slide, hashed per line between these shares of it, and the share of dashes it skips at the lightest wear (`DASH_GAP_DEEP` at full): grit lifts off and bites again. */
const DASH = 0.06;
const DASH_SHORT = 0.4;
const DASH_LONG = 1.8;
const DASH_GAP = 0.55;
const DASH_GAP_DEEP = 0.2;
/** Up to this share of a dash's length frays off each of its ends, hashed per dash: lines start and stop at their own places. */
const DASH_FRAY = 0.35;
/** The share of lines cut through to steel at full severity (the rest abrade the clear coat and paint to a whitish streak), and of gouges among them: twice as wide, twice as long, always steel. */
const STEEL_SHARE = 0.18;
const GOUGE_SHARE = 0.06;
const GOUGE_WIDEN = 2;
/** The least screen pitch (px) between the rows a line may stand on: farther off, only every 2^k-th row keeps its line, at least a pixel wide, so a scratched panel reads as a few distinct streaks, not as their faded mean. */
const SPARSE_PX = 4;
/** A bundle's sway (rows) across the slide, and its two wavelengths (m) along it: the lines ride the panel's bulges together, so a zone's edges are wavy. */
const WAVE_ROWS = 2.5;
const WAVE_LONG = 0.9;
const WAVE_SHORT = 0.35;
/** How much of a zone's line density comes and goes along the slide (0 none): the striker bites harder in places. */
const DENSITY_SWAY = 0.45;
/** Past this severity paint flakes off to the primer in crisp patches (`FLAKE_CELL` m across, a finer `FLAKE_FINE` m edge), up to `FLAKE_SHARE` of the zone at full. */
const FLAKE_FROM = 0.6;
const FLAKE_SHARE = 0.4;
const FLAKE_CELL = 0.035;
const FLAKE_FINE = 0.012;

/** Seconds between two rebuilds of one car's dents while its skin keeps moving: a crush plays out over a few tenths. */
export const DENT_REBUILD_S = 0.25;
/**
 * Seconds after a car's last contact by which its crush has played out (`DeformHit.quietTime`; a resting face is no contact): one
 * dent draw after that is its last until it is touched again. The drawn skin keeps moving on a wreck at rest (the tyre hold, the sag),
 * and redrawing for that ran a 5-car fleet's dents 11-19 times a second at 5 ms each.
 */
export const DENT_SETTLE_S = 1.5;
/** The work (`DentPicture`, about a blur tap a unit) a frame of play gives to dents: a hard crush is drawn over some five frames, a light one in its own. The roof's face alone may cost half as much again. */
export const DENT_WORK = 1_000_000;
/** The longest wait (s) that counts for a car whose dents are due: one never drawn has waited this long. */
const DENT_WAIT_MOST = 4;
/** The depth (m) a full crease sinks the paint by: the light catches its shoulders, its trough is in shade. */
const DENT_CREASE = 0.05;

const f = (x: number): string => (Number.isInteger(x) ? `${x}.0` : `${x}`);

/** The mask's rows: the faces' `SIDE`, one left clear so none of the next is blended into them, and the one the car's small dents and holes are listed in (`PaintHits.list`): their count, then two texels each. */
const ROWS = SIDE + 2;
const HIT_ROW = SIDE + 1;
/** A bullet hole's radius (m), and that of the metal bared round it. */
const HOLE = 0.0045;
const BARED = 0.0095;
/** What is seen through a hole. */
const HOLE_DARK = 0.006;

/** Seconds between two spatter stamps of one car (all four wheels at once): the cars take turns, about one a frame. */
const SPATTER_EVERY = 0.25;
/** Wheel speed (m/s) at which it throws its surface's full spatter; its slip (0..1) adds on, so a spinning rear throws more. */
const FLING_FULL = 20;
/** Rest heights (m) the dots land between, the low ones most: sills, arches, lower doors. */
const SPATTER_LOW = 0.05;
const SPATTER_HIGH = 0.75;
/** How far (m) along the flank a wheel's dots land ahead of it and behind it: the tread throws back. */
const SPATTER_AHEAD = 0.35;
const SPATTER_BEHIND = 0.9;
/** The share of a rear wheel's dots on the tail (the rear bumper), and how wide (m) round the wheel's track they spread there. */
const TAIL_SHARE = 0.3;
const TAIL_SPREAD = 0.6;
/** A dot's largest radius (texels, about 2 cm each): blobs of 2 to 10 cm. */
const DOT_RADIUS_MAX = 2;
/** Each surface's spatter colour (linear), by `SURFACE_IDS` index: what mask A names. */
const SPATTER_COLOURS = SURFACE_IDS.map((id) => new THREE.Color(SURFACES[id].spatter?.color ?? 0));
const SPATTER_TINT = SPATTER_COLOURS.map((c) => `vec3(${f(c.r)}, ${f(c.g)}, ${f(c.b)})`);

/** The figures of the wear shader that its node graph is made from too (`present/paint-scratch-nodes.ts`). */
export const SCRATCH = {
  side: SIDE,
  pitch: PITCH,
  jitter: JITTER,
  lineMin: LINE_MIN,
  lineMax: LINE_MAX,
  density: DENSITY,
  dash: DASH,
  dashShort: DASH_SHORT,
  dashLong: DASH_LONG,
  dashGap: DASH_GAP,
  dashGapDeep: DASH_GAP_DEEP,
  dashFray: DASH_FRAY,
  steelShare: STEEL_SHARE,
  gougeShare: GOUGE_SHARE,
  gougeWiden: GOUGE_WIDEN,
  sparsePx: SPARSE_PX,
  waveRows: WAVE_ROWS,
  waveLong: WAVE_LONG,
  waveShort: WAVE_SHORT,
  densitySway: DENSITY_SWAY,
  flakeFrom: FLAKE_FROM,
  flakeShare: FLAKE_SHARE,
  flakeCell: FLAKE_CELL,
  flakeFine: FLAKE_FINE,
  dentFloor: DENT_FLOOR,
  dentCrease: DENT_CREASE,
  spatterColours: SPATTER_COLOURS,
  rows: ROWS,
  hitRow: HIT_ROW,
  hitReach: HIT_REACH,
  hitStep: HIT_STEP,
  hitRadiusStep: RADIUS_STEP,
  hitDepthStep: DEPTH_STEP,
  holed: HOLED,
  hole: HOLE,
  bared: BARED,
  holeDark: HOLE_DARK,
} as const;

/**
 * `paintWear(lines, spatter)` (the seam in `vehicle/bare-metal.ts`): one fetch of the wear mask, four more where G is up. R draws `lines`: thin dashed lines along the
 * slide, in wavy bundles whose density comes and goes along it, mostly abraded paint, some cut to steel, and past `FLAKE_FROM` primer
 * flakes: the shares (abraded, primer, steel). It returns G read as the dent's dulled share (full at `DENT_FLOOR`) and its crease
 * (G past the floor); `spatter` is B's cover in A's surface colour. `paintScratch(spatter)` (a bumper trim's seam) is the lines and spatter.
 */
const SCRATCH_GLSL = /* glsl */ `
#define PAINT_SCRATCH
uniform sampler2D wearMap;
uniform float scratchTier;
const vec3 SPATTER_TINT[${SPATTER_TINT.length}] = vec3[${SPATTER_TINT.length}](${SPATTER_TINT.join(", ")});
float scratchHash(float x) { return fract(sin(x * 127.1) * 43758.5453); }
float scratchNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  float n = i.x + i.y * 57.0;
  return mix(mix(scratchHash(n), scratchHash(n + 1.0), u.x), mix(scratchHash(n + 57.0), scratchHash(n + 58.0), u.x), u.y);
}
vec3 scratchLines(float s) {
  vec3 a = abs(vSprayN);
  bool top = a.y > a.x && a.y > a.z;
  float m = !top && a.z > a.x ? vSprayP.x : vSprayP.z;
  float row = (top ? vSprayP.x : vSprayP.y) / ${f(PITCH)};
  row += ${f(WAVE_ROWS)} * (sin(m * ${f((2 * Math.PI) / WAVE_LONG)} + row * 0.09) + 0.5 * sin(m * ${f((2 * Math.PI) / WAVE_SHORT)} - row * 0.05));
  float aa = fwidth(row);
  // Rows thinner than \`SPARSE_PX\` px: keep the lines of every \`span\`-th row only, where they are, each at least a pixel wide.
  float span = exp2(max(0.0, ceil(log2(aa * ${f(SPARSE_PX)}))));
  float cell = row / span;
  float id = floor(cell) * span;
  float pick = scratchHash(id);
  float gouge = step(1.0 - ${f(GOUGE_SHARE)} * s, scratchHash(id + 0.53));
  float hw = mix(${f(LINE_MIN)}, ${f(LINE_MAX)}, scratchHash(id + 0.37)) * (1.0 + ${f(GOUGE_WIDEN - 1)} * gouge);
  float centre = 0.5 + ${f(JITTER)} * (scratchHash(id + 0.13) - 0.5);
  float ac = aa / span;
  float hc = max(hw / span, 0.5 * ac);
  float line = 1.0 - smoothstep(hc - ac, hc + ac, abs(fract(cell) - centre / span));
  float len = ${f(DASH)} * span * mix(${f(DASH_SHORT)}, ${f(DASH_LONG)}, scratchHash(id + 0.29)) * (1.0 + gouge);
  float along = m / len + pick * 7.0;
  float dashCell = floor(along) + id * 0.01;
  float t = fract(along);
  float dash = step(mix(${f(DASH_GAP)}, ${f(DASH_GAP_DEEP)}, s), scratchHash(dashCell))
    * step(${f(DASH_FRAY)} * scratchHash(dashCell + 0.41), t) * step(t, 1.0 - ${f(DASH_FRAY)} * scratchHash(dashCell + 0.83));
  float sway = 0.5 + 0.5 * sin(m * 4.1 + row * 0.03) * sin(m * 9.7 + 1.3);
  // A kept row stands for its \`span\` rows: it carries a line where any of them would.
  float hair = line * dash * step(pick, 1.0 - pow(1.0 - min(1.0, s * ${f(DENSITY)} * (1.0 - ${f(DENSITY_SWAY)} * sway)), span));
  float steel = hair * max(gouge, step(scratchHash(id + 0.71), ${f(STEEL_SHARE)} * s));
  vec2 q = vec2(m, row * ${f(PITCH)});
  float flaky = 0.65 * scratchNoise(q / ${f(FLAKE_CELL)}) + 0.35 * scratchNoise(q / ${f(FLAKE_FINE)} + 31.0);
  float flake = step(1.0 - ${f(FLAKE_SHARE)} * smoothstep(${f(FLAKE_FROM)}, 1.0, s), flaky) * (1.0 - steel);
  return vec3((hair - steel) * (1.0 - flake), flake, steel);
}
vec4 spatterAt(vec2 st, float cover) {
  if (cover == 0.0) return vec4(0.0);
  // A is a surface's index: read at the texel, never blended between two.
  ivec2 at = min(ivec2(st * ${f(SIDE)}), ivec2(${SIDE - 1}));
  return vec4(SPATTER_TINT[int(texelFetch(wearMap, at, 0).a * 255.0 + 0.5)], cover);
}
// The small dents and holes of the car's list, by rest distance: how deep the paint is pressed in here as a share of a full crease, how much of a hole this is, and of the metal bared round one.
vec3 hitsAt(float px) {
  vec3 sum = vec3(0.0);
  int count = int(texelFetch(wearMap, ivec2(0, ${HIT_ROW}), 0).r * 255.0 + 0.5);
  for (int i = 0; i < count; i++) {
    vec4 a = floor(texelFetch(wearMap, ivec2(2 * i + 1, ${HIT_ROW}), 0) * 255.0 + 0.5);
    vec4 b = floor(texelFetch(wearMap, ivec2(2 * i + 2, ${HIT_ROW}), 0) * 255.0 + 0.5);
    float d = distance(vSprayP, vec3(a.x + 256.0 * a.y, a.z + 256.0 * a.w, b.x + 256.0 * b.y) * ${f(HIT_STEP)} - ${f(HIT_REACH)});
    float share = d / (b.z * ${f(RADIUS_STEP)});
    float bowl = max(0.0, 1.0 - share * share);
    float holed = step(${f(HOLED - 0.5)}, b.w);
    sum.x += (b.w - ${f(HOLED)} * holed) * ${f(DEPTH_STEP / DENT_CREASE)} * bowl * bowl;
    // Farther off than its size, a hole still darkens its pixel.
    sum.y = max(sum.y, holed * (1.0 - smoothstep(${f(HOLE)} - 0.5 * px, ${f(HOLE)} + 0.5 * px, d)));
    sum.z = max(sum.z, holed * (1.0 - smoothstep(${f(BARED)} - px, ${f(BARED)} + px, d + 0.0025 * sin(d * 900.0 + vSprayP.y * 1400.0 + vSprayP.z * 1100.0))));
  }
  return sum;
}
void holeIn(vec3 hits, inout vec3 lines, inout vec4 spatter) {
  lines.z = max(lines.z, hits.z);
  spatter = vec4(mix(spatter.rgb, vec3(${f(HOLE_DARK)}), hits.y), max(spatter.a * (1.0 - hits.z), hits.y));
}
vec3 paintScratch(out vec4 spatter) {
  spatter = vec4(0.0);
  float px = length(fwidth(vSprayP));
  if (scratchTier == 0.0) return vec3(0.0);
  vec4 face = sprayFaceAt();
  if (face.x < 0.0) return vec3(0.0);
  vec4 w = texture2D(wearMap, face.xy * vec2(1.0, ${f(SIDE / ROWS)}));
  spatter = spatterAt(face.xy, w.b);
  vec3 lines = w.r == 0.0 ? vec3(0.0) : scratchLines(w.r);
  holeIn(hitsAt(px), lines, spatter);
  return lines;
}
vec2 paintWear(out vec3 lines, out vec4 spatter) {
  lines = vec3(0.0);
  spatter = vec4(0.0);
  float px = length(fwidth(vSprayP));
  if (scratchTier == 0.0) return vec2(0.0);
  vec4 face = sprayFaceAt();
  if (face.x < 0.0) return vec2(0.0);
  vec4 w = texture2D(wearMap, face.xy * vec2(1.0, ${f(SIDE / ROWS)}));
  if (w.r > 0.0) lines = scratchLines(w.r);
  spatter = spatterAt(face.xy, w.b);
  vec3 hits = hitsAt(px);
  holeIn(hits, lines, spatter);
  float dint = min(1.0, hits.x);
  if (w.g == 0.0) return vec2(0.0, dint);
  // Read again as a cubic B-spline (4 bilinear fetches): bilinear G kinks at every texel, which the relief's slope draws as blocky steps.
  vec2 t = face.xy * ${f(SIDE)} - 0.5;
  vec2 i = floor(t);
  vec2 u = t - i;
  vec2 v = 1.0 - u;
  vec2 w0 = v * v * v / 6.0;
  vec2 w1 = (4.0 - 6.0 * u * u + 3.0 * u * u * u) / 6.0;
  vec2 w3 = u * u * u / 6.0;
  vec2 lo = w0 + w1;
  vec2 at0 = (i - 0.5 + w1 / lo) / vec2(${f(SIDE)}, ${f(ROWS)});
  vec2 at1 = (i + 1.5 + w3 / (1.0 - lo)) / vec2(${f(SIDE)}, ${f(ROWS)});
  float g = lo.y * (lo.x * texture2D(wearMap, at0).g + (1.0 - lo.x) * texture2D(wearMap, vec2(at1.x, at0.y)).g)
    + (1.0 - lo.y) * (lo.x * texture2D(wearMap, vec2(at0.x, at1.y)).g + (1.0 - lo.x) * texture2D(wearMap, at1).g);
  return vec2(min(1.0, g / ${f(DENT_FLOOR)}), min(1.0, smoothstep(${f(DENT_FLOOR)}, 1.0, g) + dint));
}
${perturbedNormalGlsl("dentPerturbedNormal")}`;

/** After the clear coat's normal is declared: where the relief draws, the paint and coat normals tilt into each crease's trough. */
const DENT_NORMALS = /* glsl */ `
if (scratchTier > 1.5) {
  vec2 dentSlope = -${f(DENT_CREASE)} * vec2(dFdx(creaseW), dFdy(creaseW));
  normal = dentPerturbedNormal(normal, dentSlope, faceDirection);
#ifdef USE_CLEARCOAT
  clearcoatNormal = dentPerturbedNormal(clearcoatNormal, dentSlope, faceDirection);
#endif
}`;

/**
 * A car's wear: the uniforms every paint of it samples, its mask while it has strokes or dents, the list the mask was drawn from, its
 * bumpers with the own materials they draw it in once it has strokes, and its painted shells' skins and the dents drawn from them.
 */
type Wear = {
  readonly uniforms: Record<string, THREE.IUniform> & { wearMap: THREE.IUniform<THREE.Texture>; scratchTier: typeof SCRATCH_TIER };
  mask: WearMask | null;
  owner: PaintScratches | null;
  version: number;
  count: number;
  readonly list: Uint8Array;
  /** The version of the car's small dents and holes (`PaintHits`) the mask was last given, and how many it holds. */
  hitVersion: number;
  hits: number;
  /** The car, its bumpers and their own trims, the painted shells (body, hood, trunk, door skins), and the attributes their skin is written to. */
  readonly car: DeformableCar;
  readonly bumpers: readonly THREE.Mesh[];
  readonly bumperOwn: (THREE.MeshStandardMaterial | null)[];
  readonly shells: readonly DentShell[];
  readonly positions: readonly THREE.BufferAttribute[];
  /** The shells' position versions summed when the dents were last drawn: a skin write moves it. */
  skin: number;
  /** Per shell, what its dents were last drawn from: its `unheldSerial`, else minus one less its drawn skin's version; NaN before the first draw. */
  readonly keys: Float64Array;
  /** `PaintScratches`' clock (s) when the dents were last drawn. */
  dentAt: number;
  /** The car's `quietTime` at the last frame, and `PaintScratches`' clock when it was last touched (its quiet went down). */
  quiet: number;
  touchedAt: number;
  /** Whether mask B holds spatter: the mask stays taken until a repair clears it (`unspatter`). */
  spattered: boolean;
  /** Per face: the texel rect (x0, y0, x1, y1) G is up in; x1 < x0 is none. */
  readonly dents: Int32Array;
  dented: boolean;
  /** Whether the dents were last drawn with their creases (`SCRATCH_TIER` 2, the relief's tiers): a tier that crosses into the relief redraws them. */
  creased: boolean;
};

const wears = new WeakMap<DeformableCar, Wear>();
const patched = new WeakSet<THREE.Material>();

/**
 * Car `car`'s paints (body, lids, doors) draw its scratches and dents: each samples the car's wear mask in the `CAR_SPRAY` layout. Once
 * per material, and before `applySpray` on every paint of a car, so every car paint compiles to the same program key. Its bumpers' shared
 * trims learn to draw the scratches too (sampling no wear until the car has strokes: `PaintScratches.frame` gives it its own).
 */
export function applyScratch(car: DeformableCar): void {
  let wear = wears.get(car);
  const m = car.lookMeshes();
  const shells = [m.body, m.hood, m.trunk, ...m.doors];
  if (!wear) {
    const own: Wear = {
      uniforms: { ...FACE_UNIFORMS, wearMap: { value: BARE_SCRATCH }, scratchTier: SCRATCH_TIER },
      mask: null,
      owner: null,
      version: -1,
      count: 0,
      list: new Uint8Array(SCRAPE_MAX * STROKE_BYTES),
      hitVersion: 0,
      hits: 0,
      car,
      bumpers: m.bumpers,
      bumperOwn: m.bumpers.map(() => null),
      shells: dentShells(car),
      positions: shells.map((mesh) => mesh.geometry.getAttribute("position")).filter((attr) => attr instanceof THREE.BufferAttribute),
      skin: -1,
      keys: new Float64Array(shells.length).fill(NaN),
      dentAt: -Infinity,
      quiet: Infinity,
      touchedAt: -Infinity,
      spattered: false,
      dents: noRects(),
      dented: false,
      creased: false,
    };
    wears.set(car, (wear = own));
    // A discarded car (every path frees its body paint) hands its mask back and frees its bumpers' own trims.
    onDisposed(m.bodyPaint, () => {
      own.owner?.release(own);
      for (const trim of own.bumperOwn) trim?.dispose();
    });
  }
  for (const mesh of shells) patchPaint(mesh.material as THREE.Material, wear.uniforms);
  for (const mesh of m.bumpers) patchTrim(mesh.material as THREE.MeshStandardMaterial);
}

/**
 * How each bumper finish scuffs: the colour its abraded lines and flakes turn, how far over the trim (0..1), the colour its deep
 * lines cut to, and the scuff's roughness. Paint as the body's; black plastic whitens grey; chrome scratches bright.
 */
const TRIM_SCUFF: ReadonlyMap<MaterialId, { scuff: readonly number[]; lift: number; deep: readonly number[]; rough: number }> = new Map([
  [MAT.BUMPER_PAINTED, { scuff: [0.78, 0.78, 0.76], lift: 0.7, deep: [0.62, 0.63, 0.65], rough: 0.85 }],
  [MAT.BUMPER_SATIN, { scuff: [0.78, 0.78, 0.76], lift: 0.7, deep: [0.62, 0.63, 0.65], rough: 0.85 }],
  [MAT.BUMPER_BLACK, { scuff: [0.42, 0.42, 0.41], lift: 0.8, deep: [0.6, 0.6, 0.58], rough: 0.9 }],
  [MAT.BUMPER_CHROME, { scuff: [0.95, 0.95, 0.95], lift: 0.85, deep: [1, 1, 1], rough: 0.5 }],
]);

/** What a patched material's scratches read of it, per material: the finish's scuff of a trim (the colours its abraded lines and flakes turn). */
type ScuffUniforms = { scratchScuff: THREE.IUniform<THREE.Vector3>; scratchLift: THREE.IUniform<number>; scratchDeep: THREE.IUniform<THREE.Vector3>; scratchRough: THREE.IUniform<number> };
type ScratchState = { readonly wearMap: THREE.IUniform<THREE.Texture>; readonly scuff: ScuffUniforms | null };

const scratchStates = new WeakMap<THREE.Material, ScratchState>();

/** The wear `material` draws (`patchPaint`, `patchTrim`, `ownTrim`), which a WebGPU graph shared between materials reads per material. */
export function scratchStateOf(material: THREE.Material | null): ScratchState | undefined {
  return material === null ? undefined : scratchStates.get(material);
}

/** The WebGPU half of the three scratch patches: a car's paint, a shared bumper trim, and the car's own copy of a trim (`present/paint-scratch-nodes.ts`). */
export const SCRATCH_NODE_PATCHES = { paint: new NodePatch("paint-scratch"), trim: new NodePatch("trim-scratch"), ownTrim: new NodePatch("own-trim-scratch") } as const;

/** Each patched trim's scuff uniforms: a car's own copy draws with them over its own wear. */
const trimScuff = new WeakMap<THREE.Material, ScuffUniforms>();
const BARE_TRIM_WEAR = { wearMap: { value: BARE_SCRATCH }, scratchTier: SCRATCH_TIER };

/** Shared trim `material` draws scratches (its finish's scuff, `TRIM_SCUFF`) from the wear its uniforms bind; a fitting drawn in it shows none. One program for every finish. */
function patchTrim(material: THREE.MeshStandardMaterial): void {
  // A car dressed again (`applyScratch` on a reused car) still wears its own copies: they compile the scratch already, and patching one
  // again compiles it twice (`redefinition`: the program fails to link, and three recompiles it every frame).
  if (patched.has(material) || material.userData.sharedTrim) return;
  patched.add(material);
  const look = TRIM_SCUFF.get(material.userData.materialId as MaterialId) ?? TRIM_SCUFF.get(MAT.BUMPER_SATIN)!;
  const scuff = { scratchScuff: { value: new THREE.Vector3().fromArray(look.scuff) }, scratchLift: { value: look.lift }, scratchDeep: { value: new THREE.Vector3().fromArray(look.deep) }, scratchRough: { value: look.rough } };
  trimScuff.set(material, scuff);
  scratchStates.set(material, { wearMap: BARE_TRIM_WEAR.wearMap, scuff });
  patchMaterial(material, {
    glsl: (shader) => {
      Object.assign(shader.uniforms, FACE_UNIFORMS, scuff);
      declareSprayFace(shader, REST_FRAME_ATTRIBUTES);
      shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvSprayP = sprayPos;\nvSprayN = sprayNrm;");
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${SCRATCH_GLSL}\nuniform vec3 scratchScuff;\nuniform float scratchLift;\nuniform vec3 scratchDeep;\nuniform float scratchRough;\nvoid main() {`)
        .replace("#include <color_fragment>", "#include <color_fragment>\nvec4 trimSpatter;\nvec3 trimScratch = paintScratch(trimSpatter);\ndiffuseColor.rgb = mix(diffuseColor.rgb, scratchScuff, max(trimScratch.x, trimScratch.y) * scratchLift);\ndiffuseColor.rgb = mix(diffuseColor.rgb, scratchDeep, trimScratch.z);\ndiffuseColor.rgb = mix(diffuseColor.rgb, trimSpatter.rgb, trimSpatter.a);")
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, scratchRough, max(trimScratch.x, max(trimScratch.y, trimScratch.z)));\nroughnessFactor = mix(roughnessFactor, ${f(SPATTER_ROUGHNESS)}, trimSpatter.a);`)
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - trimSpatter.a;");
      Object.assign(shader.uniforms, BARE_TRIM_WEAR);
    },
    key: (previous) => `${previous()}|scratch`,
    node: SCRATCH_NODE_PATCHES.trim,
  });
  material.needsUpdate = true;
}

/** `wear`'s car's bumpers each draw in a copy of their trim of their own that samples the car's mask (one program with the shared trim's), made the first time it is needed: a bumper's rest frame with it. */
function wearBumpers(wear: Wear): void {
  // The copy is made in `ownTrim`: a closure built in this loop's body would give each pass a block context, garbage every frame until V8 optimizes it out.
  for (let i = 0; i < wear.bumpers.length; i++) if (wear.bumpers[i]!.material !== wear.bumperOwn[i]) ownTrim(wear, i);
}

/** Gives one bumper of each make among `cars` (its trim's shader and its geometry's attributes) the own trim its first scrape would, for a warm-up to see: on WebGPU that is another shader. */
export function scrapeOneOfEach(cars: readonly DeformableCar[]): void {
  const makes = new Set<string>();
  for (const car of cars) {
    const wear = wears.get(car);
    if (!wear) continue;
    for (let i = 0; i < wear.bumpers.length; i++) {
      const { geometry, material } = wear.bumpers[i]!;
      const make = `${geometry.hasAttribute(FITTING_ATTRIBUTE)} ${(material as THREE.Material).customProgramCacheKey()}`;
      if (makes.has(make)) continue;
      makes.add(make);
      if (material !== wear.bumperOwn[i]) ownTrim(wear, i);
    }
  }
}

/** `wear`'s bumper `i` drawn in a new own copy of its trim. */
function ownTrim(wear: Wear, i: number): void {
  const mesh = wear.bumpers[i]!;
  // A bumper re-skinned (a new wear on the same car) wears an earlier own copy: copy the shared trim it came from, never the copy (that
  // compiles the scratch twice: `redefinition`, and the program fails to link).
  const worn = mesh.material as THREE.MeshStandardMaterial;
  const trim = (worn.userData.sharedTrim as THREE.MeshStandardMaterial | undefined) ?? worn;
  patchTrim(trim);
  ensureRestFrame(mesh, wear.car.group);
  const own = trim.clone();
  own.userData.shared = false;
  own.userData.sharedTrim = trim;
  const scuff = trimScuff.get(trim)!;
  const uniforms = { ...scuff, ...wear.uniforms };
  // The clone starts with the shared trim's finish state, which nothing switches once every bumper wears its own copy: the bumper's state now is the tier's. A trim with no finish (chrome) keeps none.
  if (own.userData.carFinish !== undefined) own.userData.carFinish = { on: finishOn(worn) };
  scratchStates.set(own, { wearMap: wear.uniforms.wearMap, scuff });
  patchMaterial(own, {
    glsl: (shader, renderer) => {
      asFinishOf(own, trim, () => trim.onBeforeCompile.call(trim, shader, renderer));
      Object.assign(shader.uniforms, uniforms);
    },
    key: () => asFinishOf(own, trim, () => trim.customProgramCacheKey()),
    node: SCRATCH_NODE_PATCHES.ownTrim,
  });
  wear.bumperOwn[i]?.dispose();
  wear.bumperOwn[i] = own;
  mesh.material = own;
}

function patchPaint(material: THREE.Material, uniforms: Wear["uniforms"]): void {
  if (patched.has(material)) return;
  patched.add(material);
  scratchStates.set(material, { wearMap: uniforms.wearMap, scuff: null });
  patchMaterial(material, {
    glsl: (shader) => {
      Object.assign(shader.uniforms, uniforms);
      declareSprayFace(shader, REST_FRAME_ATTRIBUTES);
      shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvSprayP = sprayPos;\nvSprayN = sprayNrm;");
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${SCRATCH_GLSL}\nvoid main() {`)
        .replace("#include <clearcoat_normal_fragment_maps>", `#include <clearcoat_normal_fragment_maps>\n${DENT_NORMALS}`);
    },
    key: (previous) => `${previous()}|scratch`,
    node: SCRATCH_NODE_PATCHES.paint,
  });
  material.needsUpdate = true;
}

/** The GL object three keeps for a texture once it has uploaded it (`renderer.properties`). */
type TextureProperties = { __webglTexture?: WebGLTexture };

/** One car's RGBA8 wear mask (`TEXEL`) and the rows of it the GPU has not seen: only texels that differ from what was last sent go up. */
class WearMask {
  readonly data = new Uint8Array(SIDE * ROWS * TEXEL);
  readonly texture = new THREE.DataTexture(this.data, SIDE, ROWS);
  private readonly words = new Uint32Array(this.data.buffer);
  /** `words` as the GPU holds them once `flush` has run. */
  private readonly sent = new Uint32Array(SIDE * ROWS);
  /** Per row: the first and last texel that differs from `sent` (first > last: none), and how many rows have one. */
  private readonly first = new Int16Array(ROWS).fill(SIDE);
  private readonly last = new Int16Array(ROWS).fill(-1);
  private dirty = 0;
  /** Three sends the whole mask at its next draw: it has sent none yet (a partial upload to an unallocated texture makes Firefox clear it first), or `touchAll`. */
  private whole = true;

  constructor() {
    const t = this.texture;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    t.onUpdate = () => this.sentWhole();
  }

  private sentWhole(): void {
    this.sent.set(this.words);
    this.first.fill(SIDE);
    this.last.fill(-1);
    this.dirty = 0;
    this.whole = false;
  }

  /** Bitmap texels x0..x1 of rows y0..y1 were written: the ones that differ from `sent` wait for `flush`. */
  touch(x0: number, y0: number, x1: number, y1: number): void {
    if (this.whole) return;
    const { words, sent, first, last } = this;
    for (let y = y0; y <= y1; y++) {
      let lo = first[y]!;
      let hi = last[y]!;
      const clean = lo > hi;
      for (let i = y * SIDE + x0, x = x0; x <= x1; x++, i++) {
        if (words[i] === sent[i]) continue;
        sent[i] = words[i]!;
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      if (clean && lo <= hi) this.dirty++;
      first[y] = lo;
      last[y] = hi;
    }
  }

  /** Under WebGPU there are no partial texture uploads: whatever changed goes up whole at the next draw, and the mask counts it as sent. */
  private sendWholeToWebGpu(): void {
    if (this.dirty === 0 && !this.whole) return;
    this.texture.needsUpdate = true;
    countPart(COUNT.wearUploads, 1);
    countPart(COUNT.wearUploadBytes, SIDE * ROWS * TEXEL);
    this.sentWhole();
  }

  /** The whole mask uploads at the next draw. */
  touchAll(): void {
    this.whole = true;
    this.texture.needsUpdate = true;
    countPart(COUNT.wearUploads, 1);
    countPart(COUNT.wearUploadBytes, SIDE * ROWS * TEXEL);
  }

  /** Every run of adjacent changed rows goes up in one `texSubImage2D` over the columns the run spans. `glRenderer`: null under WebGPU, where the whole mask is sent instead. */
  flush(glRenderer: THREE.WebGLRenderer | null): void {
    if (glRenderer === null) {
      this.sendWholeToWebGpu();
      return;
    }
    if (this.dirty === 0 || this.whole) return;
    const gl = glRenderer.getContext() as WebGL2RenderingContext;
    const handle = (glRenderer.properties.get(this.texture) as TextureProperties).__webglTexture;
    if (handle === undefined) {
      this.touchAll();
      return;
    }
    const { state } = glRenderer;
    state.bindTexture(gl.TEXTURE_2D, handle);
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, this.texture.unpackAlignment);
    state.pixelStorei(gl.UNPACK_ROW_LENGTH, SIDE);
    for (let y = 0; y < ROWS; y++) {
      if (this.first[y]! > this.last[y]!) continue;
      y = this.sendRun(gl, y);
    }
    state.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    this.dirty = 0;
  }

  /** The run of changed rows from `y0` sent, cleared; its last row. */
  private sendRun(gl: WebGL2RenderingContext, y0: number): number {
    const { first, last } = this;
    let x0 = SIDE;
    let x1 = -1;
    let y = y0;
    for (; y < ROWS && first[y]! <= last[y]!; y++) {
      x0 = Math.min(x0, first[y]!);
      x1 = Math.max(x1, last[y]!);
      first[y] = SIDE;
      last[y] = -1;
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, x1 - x0 + 1, y - y0, gl.RGBA, gl.UNSIGNED_BYTE, this.data, (y0 * SIDE + x0) * TEXEL);
    countPart(COUNT.wearUploads, 1);
    countPart(COUNT.wearUploadBytes, (x1 - x0 + 1) * (y - y0) * TEXEL);
    return y - 1;
  }
}

/**
 * Draws each car's wear mask: R from its stroke list (`car.scratches`) whenever the list's version moves, so every viewer draws the
 * same texels from the same bytes (only the strokes that changed are redrawn: their face rects are cleared and every stroke crossing
 * them stamped again, so R is always exactly a function of the list); G from its skin's dents, before the drawn tyre hold (`dent`).
 */
export class PaintScratches {
  private readonly free: WearMask[] = [];
  private readonly made: WearMask[] = [];
  /** Per face: the texel rect (x0, y0, x1, y1) a draw clears and restamps; x1 < x0 is none. */
  private readonly rects = new Int32Array(FACES * 4);
  /** The work a frame may give to dents (`DENT_WORK` in play); without a limit each draw is whole in its frame. */
  work: number;
  /** The dent draw under way and whose it is; null between draws. */
  private readonly picture = new DentPicture();
  private drawing: Wear | null = null;
  /** Seconds of `frame` time: what spaces a car's dent draws. */
  private clock = 0;
  /** The car whose spatter stamp is next, the clock that spaces the stamps, and the dots' random state. */
  private spatterTurn = 0;
  private spatterClock = 0;
  private readonly seed = Uint32Array.of(0x9e3779b9);
  /** Per face: the texel rect (x0, y0, x1, y1) a spatter stamp touched; x1 < x0 is none. */
  private readonly spatterRects = new Int32Array(FACES * 4);

  constructor(work = Infinity) {
    this.work = work;
  }

  /** Once a frame (`dt` s since the last), every built car that draws (live, podium, showcase; a replay's cars are the live ones), seen from `eye`, which follows `followed`. */
  frame(cars: readonly DeformableCar[], dt: number, eye: { readonly x: number; readonly z: number } | null = null, followed: DeformableCar | null = null): void {
    this.clock += dt;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      const wear = wears.get(car);
      if (wear === undefined) continue;
      // A scratched or spattered car's bumpers draw in trims of its own; a look that swapped one for a shared trim gets a new own copy.
      if (car.scratches.count > 0 || car.hits.count > 0 || wear.spattered) wearBumpers(wear);
      if (wear.hitVersion !== car.hits.version) {
        wear.hitVersion = car.hits.version;
        this.listHits(wear, car.hits.list, car.hits.count);
      }
      if (wear.version !== car.scratches.version) {
        wear.version = car.scratches.version;
        // A list emptied is a repaired car (`resetVisual`, a peer's or a reel's empty list): its spatter goes with its scratches.
        if (car.scratches.count === 0) this.unspatter(wear);
        this.draw(wear, car.scratches.list, car.scratches.count, car.scratches.cover);
      }
      // An undamaged car's skin is its rest: a repaired one's dents go at once.
      if (!car.panelsFollow) this.undent(wear);
      const quiet = car.deform.quietTime();
      if (quiet < wear.quiet || quiet === 0) wear.touchedAt = this.clock;
      wear.quiet = quiet;
    }
    // At most one draw is begun a frame, and none while one is under way: a pile-up's crushes spread over frames.
    if (this.drawing === null) {
      const next = this.nextDents(cars, eye, followed);
      if (next !== null) this.beginDents(next);
    }
    if (this.drawing !== null) this.drawDents(this.drawing);
  }

  /** The car whose dents are drawn next: `followed` whenever it is due (a draw a `DENT_REBUILD_S`, so the others keep their turns), else of those due the nearest `eye` for how long it has waited, so none is passed over for good. */
  private nextDents(cars: readonly DeformableCar[], eye: { readonly x: number; readonly z: number } | null, followed: DeformableCar | null): Wear | null {
    let next: Wear | null = null;
    let least = Infinity;
    for (let i = 0; i < cars.length; i++) {
      const wear = wears.get(cars[i]!);
      if (wear === undefined || !this.dentDue(wear)) continue;
      if (cars[i] === followed) return wear;
      const { position } = cars[i]!.group;
      const away = eye === null ? 1 : 1 + hypot2(position.x - eye.x, position.z - eye.z);
      const waited = Math.min(DENT_WAIT_MOST, this.clock - wear.dentAt);
      const rank = away / (waited * waited);
      if (next !== null && rank >= least) continue;
      next = wear;
      least = rank;
    }
    return next;
  }

  /**
   * Live play, once a frame (`dt` sim s): what each grounded wheel's surface throws (`Surface.spatter`) onto its car's lower body, the cars
   * of `cars` (whose wheels `SkidMarks` reads, car × 4 + wheel) taking turns, each every `SPATTER_EVERY` s. It builds up until the car is repaired.
   */
  spatter(cars: readonly DeformableCar[], wheels: SkidMarks["wheels"], dt: number): void {
    const n = Math.min(cars.length, wheels.surface.length >> 2);
    if (n === 0) return;
    const each = SPATTER_EVERY / n;
    // At most one round of turns a frame, however long the frame.
    this.spatterClock = Math.min(this.spatterClock + dt, SPATTER_EVERY);
    for (; this.spatterClock >= each; this.spatterClock -= each) {
      const c = (this.spatterTurn = (this.spatterTurn + 1) % n);
      const car = cars[c]!;
      const wear = wears.get(car);
      if (wear === undefined) continue;
      countPart(COUNT.spatterStamps, 1);
      const rects = this.spatterRects;
      for (let face = 0; face < FACES; face++) clearRect(rects, face * 4);
      for (let k = 0; k < 4; k++) this.wheelThrow(wear, car, k, wheels, c * 4 + k);
      // One touch per face for the four wheels, not one per stamp.
      for (let face = 0; face < FACES; face++) {
        const o = face * 4;
        if (rects[o + 2]! < rects[o]!) continue;
        const fx = CAR_SPRAY.faces[face]![0];
        const fy = CAR_SPRAY.faces[face]![1];
        wear.mask!.touch(fx + rects[o]!, fy + rects[o + 1]!, fx + rects[o + 2]!, fy + rects[o + 3]!);
      }
    }
  }

  /** Wheel `k` of `wear`'s car (slot `s` of `wheels`) throws dots of its surface, as many as its speed and slip fling, onto its flank and, a rear one, the tail; `spatterRects` grow over them. */
  private wheelThrow(wear: Wear, car: DeformableCar, k: number, wheels: SkidMarks["wheels"], s: number): void {
    const surface = wheels.surface[s]!;
    const id = SURFACE_IDS[surface];
    const row = id === undefined ? undefined : SURFACES[id].spatter;
    if (row === undefined) return;
    const vx = wheels.vx[s]!;
    const vz = wheels.vz[s]!;
    const fling = Math.min(1, Math.sqrt(vx * vx + vz * vz) / FLING_FULL + wheels.slip[s]!);
    const dots = Math.floor(row.density * fling + this.rand());
    if (dots === 0) return;
    if (wear.mask === null) this.take(wear);
    wear.spattered = true;
    const mask = wear.mask!;
    const rects = this.spatterRects;
    const wheel = car.wheels[k]!.position;
    const flank = wheel.x < 0 ? SPRAY_FACE.left : SPRAY_FACE.right;
    const add = Math.max(1, Math.round(255 * row.rate));
    const cap = Math.round(255 * row.opacity);
    // Fields, not `set` or a double-argument helper: an uninlined call boxes each double argument, garbage every stamp.
    for (let i = 0; i < dots; i++) {
      const tail = k >= 2 && this.rand() < TAIL_SHARE;
      const r = this.rand();
      _spatterP.y = SPATTER_LOW + (SPATTER_HIGH - SPATTER_LOW) * r * r;
      _spatterP.x = tail ? wheel.x + (this.rand() - 0.5) * TAIL_SPREAD : wheel.x;
      _spatterP.z = tail ? CAR_SPRAY.min[2] : wheel.z + SPATTER_AHEAD - (SPATTER_AHEAD + SPATTER_BEHIND) * this.rand();
      const face = tail ? SPRAY_FACE.back : flank;
      sprayPlace(CAR_SPRAY, face, _spatterP, _uv);
      const rect = CAR_SPRAY.faces[face]!;
      dot(mask.data, rects, face, (_uv[0]! * rect[2]) | 0, (_uv[1]! * rect[3]) | 0, (this.rand() * (DOT_RADIUS_MAX + 1)) | 0, add, cap, surface);
    }
  }

  /** `wear`'s spatter cleared (mask B and A): its car was repaired. */
  private unspatter(wear: Wear): void {
    if (!wear.spattered) return;
    wear.spattered = false;
    const mask = wear.mask!;
    for (let i = 2; i < SIDE * SIDE * TEXEL; i += TEXEL) {
      mask.data[i] = 0;
      mask.data[i + 1] = 0;
    }
    mask.touchAll();
  }

  /** 0..1 from a 32-bit LCG: the dots' places, cheap and allocation-free. */
  private rand(): number {
    const seed = this.seed;
    seed[0] = Math.imul(seed[0]!, 1664525) + 1013904223;
    return seed[0]! / 4294967296;
  }

  /**
   * Whether `wear`'s dents are due: its car is crashed or load-crushed, its skin moved since the last draw began, `DENT_REBUILD_S` ago at least,
   * and its crush has not settled behind a draw begun since (`DENT_SETTLE_S` after its last touch). A draw under way when it is hit again is of the skin before that hit, which is then due like any other.
   */
  private dentDue(wear: Wear): boolean {
    if (!wear.car.panelsFollow) return false;
    if (tierMoved(wear)) return true;
    if (wear.dentAt > wear.touchedAt + DENT_SETTLE_S) return false;
    return skinVersion(wear) !== wear.skin && this.clock >= wear.dentAt + DENT_REBUILD_S;
  }

  /** Takes `wear`'s skins as they stand now for a new draw, unless they are the ones it is drawn from. */
  private beginDents(wear: Wear): void {
    wear.skin = skinVersion(wear);
    wear.dentAt = this.clock;
    // A tyre hold's lift moves the drawn skin's version, never the skin the dents read (`unheldSkin`): the same skin draws the same dents.
    let same = wear.dented && wear.mask !== null && !tierMoved(wear);
    for (let k = 0; k < wear.keys.length; k++) {
      const serial = wear.car.unheldSerial(k);
      const key = serial >= 0 ? serial : -1 - (wear.positions[k]?.version ?? 0);
      if (key !== wear.keys[k]) same = false;
      wear.keys[k] = key;
    }
    if (same) return;
    countPart(COUNT.dentRedraws, 1);
    this.drawing = wear;
    // Its car may go before the first face takes a mask: the draw is then this one's to drop (`release`).
    wear.owner = this;
    this.picture.start(wear.car, wear.shells, SCRATCH_TIER.value > 1.5);
  }

  /** A frame's work on `wear`'s draw: triangles laid, then faces shown, each whole. */
  private drawDents(wear: Wear): void {
    const { picture } = this;
    const left = picture.lay(this.work);
    if (picture.laying) return;
    const from = picture.face;
    picture.blurFaces(left, left === this.work);
    for (let face = from; face < picture.face; face++) this.showFace(wear, face);
    if (picture.face < FACES) return;
    this.endDraw();
    wear.creased = picture.creased;
    wear.dented = false;
    for (let face = 0; face < FACES; face++) wear.dented ||= wear.dents[face * 4 + 2]! >= wear.dents[face * 4]!;
    this.giveIfBare(wear);
  }

  private endDraw(): void {
    this.drawing = null;
    this.picture.stop();
  }

  /** `face`'s dents as the draw under way has them, in place of those `wear`'s mask held there. R is never touched. */
  private showFace(wear: Wear, face: number): void {
    const { rects } = this.picture;
    const { dents } = wear;
    const o = face * 4;
    const up = rects[o + 2]! >= rects[o]!;
    if (up && wear.mask === null) this.take(wear);
    const { mask } = wear;
    if (mask === null) return;
    clearDents(mask.data, dents, face);
    this.picture.shade(mask.data, face);
    const x0 = Math.min(dents[o]!, rects[o]!);
    const y0 = Math.min(dents[o + 1]!, rects[o + 1]!);
    const x1 = Math.max(dents[o + 2]!, rects[o + 2]!);
    const y1 = Math.max(dents[o + 3]!, rects[o + 3]!);
    for (let k = o; k < o + 4; k++) dents[k] = rects[k]!;
    wear.dented ||= up;
    if (x1 < x0) return;
    const box = CAR_SPRAY.faces[face]!;
    mask.touch(box[0] + x0, box[1] + y0, box[0] + x1, box[1] + y1);
  }

  /** `wear`'s dents gone at once, a draw of them under way with them: its car is repaired. */
  private undent(wear: Wear): void {
    if (this.drawing === wear) this.endDraw();
    if (!wear.dented) return;
    wear.dented = false;
    const { mask, dents } = wear;
    if (mask === null) return;
    for (let face = 0; face < FACES; face++) {
      const o = face * 4;
      if (dents[o + 2]! < dents[o]!) continue;
      clearDents(mask.data, dents, face);
      const box = CAR_SPRAY.faces[face]!;
      mask.touch(box[0] + dents[o]!, box[1] + dents[o + 1]!, box[0] + dents[o + 2]!, box[1] + dents[o + 3]!);
      clearRect(dents, o);
    }
    this.giveIfBare(wear);
  }

  /** `wear`'s small dents and holes: `count` of `list` in the mask's last row, where the paint reads them. */
  private listHits(wear: Wear, list: Uint8Array, count: number): void {
    if (count > 0 && wear.mask === null) this.take(wear);
    const { mask } = wear;
    if (mask === null) return;
    const row = HIT_ROW * SIDE * TEXEL;
    mask.data[row] = count;
    const n = Math.max(count, wear.hits) * HIT_BYTES;
    for (let i = 0; i < n; i++) mask.data[row + TEXEL + i] = i < count * HIT_BYTES ? list[i]! : 0;
    wear.hits = count;
    mask.touch(0, HIT_ROW, n / TEXEL, HIT_ROW);
    this.giveIfBare(wear);
  }

  /** `wear`'s mask back in the pool when nothing is drawn on it. */
  private giveIfBare(wear: Wear): void {
    if (wear.mask !== null && !wear.dented && wear.count === 0 && wear.hits === 0 && !wear.spattered) this.give(wear);
  }

  /** `wear`'s mask handed back, its strokes and dents cleared: its car is gone. */
  release(wear: Wear): void {
    this.unspatter(wear);
    this.listHits(wear, wear.car.hits.list, 0);
    this.draw(wear, wear.list, 0);
    this.undent(wear);
  }

  /** `wear` drawn to `count` strokes of `list` over the style's paint cover `cover` (`paintCover`: recess per texel); a car that has none hands its mask back and samples `BARE_SCRATCH`. */
  draw(wear: Wear, list: Uint8Array, count: number, cover: Uint8Array | null = null): void {
    if (count > 0 && wear.mask === null) this.take(wear);
    const mask = wear.mask;
    const rects = this.rects;
    for (let face = 0; face < FACES; face++) {
      rects[face * 4] = SIDE;
      rects[face * 4 + 1] = SIDE;
      rects[face * 4 + 2] = -1;
      rects[face * 4 + 3] = -1;
    }
    const n = Math.max(count, wear.count);
    for (let k = 0; k < n; k++) {
      const s = k * STROKE_BYTES;
      const was = k < wear.count;
      const is = k < count;
      if (was && is && sameStroke(wear.list, list, s)) continue;
      if (was) growRect(rects, wear.list, s);
      if (is) growRect(rects, list, s);
    }
    for (let i = 0; i < count * STROKE_BYTES; i++) wear.list[i] = list[i]!;
    wear.list.fill(0, count * STROKE_BYTES);
    wear.count = count;
    if (mask === null) return;
    for (let face = 0; face < FACES; face++) {
      const o = face * 4;
      if (rects[o + 2]! < rects[o]!) continue;
      countPart(COUNT.wearRedraws, 1);
      const fx = CAR_SPRAY.faces[face]![0];
      const fy = CAR_SPRAY.faces[face]![1];
      for (let y = rects[o + 1]!; y <= rects[o + 3]!; y++) {
        for (let x = rects[o]!; x <= rects[o + 2]!; x++) mask.data[((fy + y) * SIDE + fx + x) * TEXEL] = 0;
      }
      for (let k = 0; k < count; k++) {
        if ((list[k * STROKE_BYTES + FACE_WIDTH]! & FACE_MASK) === face) stamp(mask.data, list, k * STROKE_BYTES, rects, o, cover);
      }
      mask.touch(fx + rects[o]!, fy + rects[o + 1]!, fx + rects[o + 2]!, fy + rects[o + 3]!);
    }
    this.giveIfBare(wear);
  }

  private take(wear: Wear): void {
    const mask = this.free.pop() ?? this.make();
    wear.mask = mask;
    wear.owner = this;
    wear.uniforms.wearMap.value = mask.texture;
  }

  private give(wear: Wear): void {
    this.free.push(wear.mask!);
    wear.mask = null;
    wear.uniforms.wearMap.value = BARE_SCRATCH;
  }

  private make(): WearMask {
    const mask = new WearMask();
    this.made.push(mask);
    return mask;
  }

  /** Before a draw: every mask's changed rows to the GPU (`WearMask.flush`). */
  flush(glRenderer: THREE.WebGLRenderer | null): void {
    for (let i = 0; i < this.made.length; i++) this.made[i]!.flush(glRenderer);
  }

  dispose(): void {
    for (const mask of this.made) mask.texture.dispose();
  }
}

/** The shells' position versions summed: a skin write moves it. */
function skinVersion(wear: Wear): number {
  let skin = 0;
  for (let k = 0; k < wear.positions.length; k++) skin += wear.positions[k]!.version;
  return skin;
}

/** Whether `wear`'s dents were drawn for the other side of the relief's tiers. */
function tierMoved(wear: Wear): boolean {
  return wear.dented && wear.creased !== SCRATCH_TIER.value > 1.5;
}

function sameStroke(a: Uint8Array, b: Uint8Array, s: number): boolean {
  for (let i = s; i < s + STROKE_BYTES; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** A stroke's radius (m) by its face and width byte: half its width, at least `MIN_RADIUS_TEXELS` of its face's coarser texel. A table: handed back by a call, it was boxed for each stroke drawn (534 B a frame) in a run that did not inline it. */
const RADIUS = Float64Array.from({ length: 256 }, (_, byte) => {
  const face = byte & FACE_MASK;
  return Math.max((((byte >> FACE_BITS) + 1) * WIDTH_STEP) / 2, MIN_RADIUS_TEXELS * Math.max(FACE_METRES[2 * face]!, FACE_METRES[2 * face + 1]!));
});

/** Face `face`'s rect in `rects` grown to cover the texels the stroke at `s` of `list` stamps. */
function growRect(rects: Int32Array, list: Uint8Array, s: number): void {
  const face = list[s + FACE_WIDTH]! & FACE_MASK;
  const fw = CAR_SPRAY.faces[face]![2];
  const fh = CAR_SPRAY.faces[face]![3];
  const r = RADIUS[list[s + FACE_WIDTH]!]!;
  const ru = r / FACE_METRES[2 * face]!;
  const rv = r / FACE_METRES[2 * face + 1]!;
  const o = face * 4;
  rects[o] = Math.min(rects[o]!, Math.max(0, Math.ceil(Math.min(list[s + U0]!, list[s + U1]!) - ru)));
  rects[o + 1] = Math.min(rects[o + 1]!, Math.max(0, Math.ceil(Math.min(list[s + V0]!, list[s + V1]!) - rv)));
  rects[o + 2] = Math.max(rects[o + 2]!, Math.min(fw - 1, Math.floor(Math.max(list[s + U0]!, list[s + U1]!) + ru)));
  rects[o + 3] = Math.max(rects[o + 3]!, Math.min(fh - 1, Math.floor(Math.max(list[s + V0]!, list[s + V1]!) + rv)));
}

/**
 * The stroke at `s` of `list` into R of `data`, inside face rect `o` of `rects`: a capsule, severity × (1 − (d/r)²) at distance d, the
 * higher of it and what is there; on a texel recessed in `cover` past the stroke's reach (`proudShare`), less.
 */
function stamp(data: Uint8Array, list: Uint8Array, s: number, rects: Int32Array, o: number, cover: Uint8Array | null): void {
  const face = list[s + FACE_WIDTH]! & FACE_MASK;
  const fx = CAR_SPRAY.faces[face]![0];
  const fy = CAR_SPRAY.faces[face]![1];
  const mu = FACE_METRES[2 * face]!;
  const mv = FACE_METRES[2 * face + 1]!;
  const r = RADIUS[list[s + FACE_WIDTH]!]!;
  const u0 = list[s + U0]!;
  const v0 = list[s + V0]!;
  const bx = (list[s + U1]! - u0) * mu;
  const by = (list[s + V1]! - v0) * mv;
  const ll = bx * bx + by * by;
  const severity = list[s + SEVERITY]!;
  const x0 = Math.max(rects[o]!, Math.ceil(Math.min(u0, list[s + U1]!) - r / mu));
  const x1 = Math.min(rects[o + 2]!, Math.floor(Math.max(u0, list[s + U1]!) + r / mu));
  const y0 = Math.max(rects[o + 1]!, Math.ceil(Math.min(v0, list[s + V1]!) - r / mv));
  const y1 = Math.min(rects[o + 3]!, Math.floor(Math.max(v0, list[s + V1]!) + r / mv));
  for (let y = y0; y <= y1; y++) {
    const py = (y - v0) * mv;
    for (let x = x0; x <= x1; x++) {
      const px = (x - u0) * mu;
      const k = ll === 0 ? 0 : Math.min(1, Math.max(0, (px * bx + py * by) / ll));
      const ex = px - k * bx;
      const ey = py - k * by;
      const q = (ex * ex + ey * ey) / (r * r);
      if (q >= 1) continue;
      const i = ((fy + y) * SIDE + fx + x) * TEXEL;
      const recess = cover === null ? 0 : Math.max(0, cover[(fy + y) * SIDE + fx + x]! - 1);
      data[i] = Math.max(data[i]!, Math.round(severity * (1 - q) * proudShare(recess, severity)));
    }
  }
}

/**
 * A spatter dot of radius `r` texels at texel (`u`, `v`) of `face` into `data`: each texel's B up by `add`, to `cap` at most (a
 * heavier coat already there stays), and A the dot's `surface`; the face's rect in `rects` grown over it.
 */
function dot(data: Uint8Array, rects: Int32Array, face: number, u: number, v: number, r: number, add: number, cap: number, surface: number): void {
  const rect = CAR_SPRAY.faces[face]!;
  const cx = Math.min(rect[2] - 1, u);
  const cy = Math.min(rect[3] - 1, v);
  const x0 = Math.max(0, cx - r);
  const x1 = Math.min(rect[2] - 1, cx + r);
  const y0 = Math.max(0, cy - r);
  const y1 = Math.min(rect[3] - 1, cy + r);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r * r + r) continue;
      const i = ((rect[1] + y) * SIDE + rect[0] + x) * TEXEL;
      data[i + 2] = Math.max(data[i + 2]!, Math.min(cap, data[i + 2]! + add));
      data[i + 3] = surface;
    }
  }
  const o = face * 4;
  rects[o] = Math.min(rects[o]!, x0);
  rects[o + 1] = Math.min(rects[o + 1]!, y0);
  rects[o + 2] = Math.max(rects[o + 2]!, x1);
  rects[o + 3] = Math.max(rects[o + 3]!, y1);
}

/** A striker meets the outermost paint first: it reaches this far (mm) behind it at the lightest stroke and at the hardest, and fades out over `PROUD_FADE` past that. */
const PROUD_REACH_LIGHT = 6;
const PROUD_REACH_HARD = 40;
const PROUD_FADE = 12;

/** The share of a stroke of `severity` (0..255) a texel `recess` mm behind the outermost paint near it shows: the high places first, deeper ones as the stroke gets harder. */
function proudShare(recess: number, severity: number): number {
  const reach = PROUD_REACH_LIGHT + ((PROUD_REACH_HARD - PROUD_REACH_LIGHT) * severity) / 255;
  return Math.min(1, Math.max(0, 1 - (recess - reach) / PROUD_FADE));
}

const _uv = new Float64Array(2);
const _spatterP = new THREE.Vector3();
