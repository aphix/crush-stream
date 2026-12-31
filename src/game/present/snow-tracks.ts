import * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import { uploadRange } from "../vehicle/buffer-store.ts";
import { activeGround } from "../world/ground.ts";
import { portShader, ShaderPort } from "./shader-port.ts";
import { CORNER, SIZE_FLOATS, SnowPast } from "./snow-past.ts";

/**
 * What presses the snow near the shot, in shape: a small fine window of the ground beside the mark map's wide coarse one, which it hides wherever it has drawn.
 * R how far the snow is pressed away, G the rim pushed up beside it, B where this map knows better than the coarse one. The later of two prints does not fill the earlier.
 */

/** Edge (texels) and texel (m) of the window by relief (`SNOW_RELIEF`): 1 (High) sees 20 m, 2 (Ultra) 31. */
export const SNOW_WINDOWS = { 1: { size: 1024, texel: 0.02 }, 2: { size: 2048, texel: 0.015 } } as const;
/** The window moves in steps of this fraction of its size, wiping the band each step enters. */
const SNOW_WINDOW_STEPS = 8;
/** Over this far (m) from the window's edge inward the wide map's prints turn into the fine ones: no line shows where it ends. */
export const SNOW_EDGE = 2;
/** The window is never further ahead of the lens than round ground this far off (m): past it a print is a few pixels. */
const FURTHEST = 60;
/** Quads a draw into the window holds; what is remembered beyond them goes in a second one. */
export const FINE_QUADS = 8192;

/** The strip of a tyre 22 cm wide, a sedan's; another's is as many times it, lugs and rims with it (`roll`): half the tyre (m), half of what is drawn with its rims, how long a lug and its gap are and how far they lean back to the shoulder, and how deep the gaps are pressed (a lug: 1). */
export const TREAD = { half: 0.11, reach: 0.21, pitch: 0.11, lean: 4.5, gap: 0.74, /** Past the tyre's edge (m): its wall is climbed, the rim's crest, where the rim starts to fall. */ wall: 0.012, crest: 0.025, brow: 0.035 } as const;
/** A shoe's print (m, from the back of the heel, x out from the other foot): what is drawn round it, and its heel's and ball's middles and half sizes. */
export const SHOE = { reach: 0.21, behind: 0.14, ahead: 0.43, /** Half its footprint, how far its middle is ahead of the heel, and the ankle. */ wide: 0.125, long: 0.17, middle: 0.13, ankle: 0.03, heel: [0, 0.05, 0.034, 0.048], ball: [-0.006, 0.21, 0.049, 0.095], waist: [0.009, 0.115, 0.022, 0.06], arch: 0.6, bar: 0.045 } as const;

/** A paw's print in shares of its half length: its pad and each of its toes (middle, half sizes; the toes mirrored), and how far round it is drawn. */
export const PAW = { reach: 1.7, pad: [0, -0.35, 0.52, 0.42], inner: [0.27, 0.62, 0.2, 0.32], outer: [0.68, 0.22, 0.2, 0.3], rim: 0.35 } as const;
/** A plain shape (m): how round a box's corners are and how soft its walls, as shares of its lesser half, neither past `soft`; and the rim beside it, its crest and its foot. */
export const PLAIN = { corner: 0.35, wall: 0.5, soft: 0.03, crest: 0.02, brow: 0.03, foot: 0.08 } as const;

/**
 * What a thin part's edge scratches: its outline wanders by these shares of its half width, its floor is pressed between `shallow` and `deep` in grooves this far (m) apart, and the crumbs beside it
 * stand up in places. By the ground's own place, so one stretch of a trough goes on into the next.
 */
export const SCRAPE = { inmost: 0.45, wander: 0.9, coarse: 11, fine: 31, soft: 0.022, groove: 0.052, shallow: 0.3, deep: 0.85, rim: 0.8 } as const;

/** Largest texel (m) of the wide map (`SkidMarks`): the narrowest tyre's stamp (a hatchback's, 18 cm) is wider than its diagonal (14 cm), so a stamp covers a texel centre in every row it crosses (no dots). */
export const MARK_TEXEL = 0.1;
/** The least half width (m) the wide map draws a print at: smaller would miss its texels. A shorter one is as much shallower. */
export const LEAST_HALF = 0.125;
/** How far (m) from its middle a print of half size `half` is drawn here: over all the wide map draws of it and a texel round that, so nothing of the wide print shows beside the fine one. */
const covering = (half: number): number => Math.max(LEAST_HALF, half) + MARK_TEXEL;

/** What presses: its middle, the way it points, its half width and length (m), how much of the snow it presses away (0 to 1) and, of a shoe, which (1 right, -1 left). Slots, so no double is boxed to cross a call. */
export const FP = { x: 0, z: 1, dirX: 2, dirZ: 3, wide: 4, long: 5, deep: 6, side: 7 } as const;
export const FP_FLOATS = 8;
export const FOOTPRINT = new Float64Array(FP_FLOATS);

const vec2 = (x: number, y: number): string => `vec2(${x.toFixed(4)}, ${y.toFixed(4)})`;
const pad = ([x, z, halfX, halfZ]: readonly [number, number, number, number], on: string): string => `(length((${on} - ${vec2(x, z)}) / ${vec2(halfX, halfZ)}) - 1.0)`;
const n = (value: number): string => value.toFixed(4);

const blankMap = new THREE.DataTexture(new Uint8Array(4), 1, 1);
blankMap.minFilter = THREE.LinearFilter;
blankMap.magFilter = THREE.LinearFilter;
blankMap.needsUpdate = true;

/** Shared by every ground that shows tracks: the map, its window (minX, minZ, 1/size, 1/size; size 0: none) and its texel (m). */
export const SNOW_MAP_UNIFORMS = {
  uSnowMap: { value: blankMap as THREE.Texture },
  uSnowRect: { value: new THREE.Vector4(0, 0, 0, 0) },
  snowTexel: { value: 0.1 },
};

/** `snowTouched` looks this many texels round a point. */
export const TOUCH_TEXELS = 16;

/** `snowTread`: what is pressed (x) and pushed up (y) at a point of the ground, by the fine map where it has drawn, else, and more and more toward its window's edge, by the coarse. Needs `snowTrodden`'s uniforms. */
export const SNOW_TREAD_GLSL = /* glsl */ `
uniform sampler2D uSnowMap;
uniform vec4 uSnowRect;
uniform float snowTexel;
float snowWithin(vec2 at) { return step(0.0, at.x) * step(at.x, 1.0) * step(0.0, at.y) * step(at.y, 1.0) * step(1e-6, uSnowRect.z); }
vec2 snowTread(vec2 world, vec2 dx, vec2 dy) {
  vec4 fine = textureGrad(uSnowMap, world * uSnowRect.zw, dx * uSnowRect.zw, dy * uSnowRect.zw);
  vec2 off = (world - uSnowRect.xy) * uSnowRect.zw;
  off = min(off, 1.0 - off);
  float known = smoothstep(0.0, max(1e-6, ${n(SNOW_EDGE)} * uSnowRect.z), min(off.x, off.y));
  vec2 within = (world - uMarkRect.xy) * uMarkRect.zw;
  float coarse = textureGrad(uMarkMap, world * uMarkRect.zw, dx * uMarkRect.zw, dy * uMarkRect.zw).a * (step(0.0, within.x) * step(within.x, 1.0) * step(0.0, within.y) * step(within.y, 1.0));
  return vec2(mix(coarse, max(fine.x, coarse * (1.0 - fine.z)), known), fine.y * known);
}
/** Whether the fine map has anything within a few steps of \`world\`. */
bool snowTouched(vec2 world) { return textureGrad(uSnowMap, world * uSnowRect.zw, vec2(snowTexel * ${n(TOUCH_TEXELS)} * uSnowRect.z, 0.0), vec2(0.0, snowTexel * ${n(TOUCH_TEXELS)} * uSnowRect.w)).z * snowWithin((world - uSnowRect.xy) * uSnowRect.zw) > 0.0; }`;

export const SNOW_STAMP_PORT = new ShaderPort("snow-stamp");

/** Where on a tyre's strip or a print a corner is (m across and along), and which of them it is (`KIND`). */
export const SNOW_ON_ATTRIBUTE = "aOn";
/** Its half width and length (m), how deep it presses and how much of that has filled up since (0 to 1). */
export const SNOW_SIZE_ATTRIBUTE = "aSize";

const STAMP_VERT = /* glsl */ `
attribute vec3 ${SNOW_ON_ATTRIBUTE};
attribute vec4 ${SNOW_SIZE_ATTRIBUTE};
uniform vec4 uRect;
varying vec3 vOn;
varying vec4 vSize;
varying vec2 vIn;
varying vec2 vGround;
void main() {
  vGround = position.xz;
  vOn = ${SNOW_ON_ATTRIBUTE};
  vSize = ${SNOW_SIZE_ATTRIBUTE};
  vIn = (position.xz - uRect.xy) * uRect.zw;
  vec2 period = floor(uRect.xy * uRect.zw) + vec2(gl_InstanceID % 2, gl_InstanceID / 2);
  gl_Position = vec4((position.xz * uRect.zw - period) * 2.0 - 1.0, 0.0, 1.0);
}`;

/** `treadAt`, `shoeAt`, `pawAt`, `plainAt`, `scrapeAt`: pressed (x) and pushed up (y) at a point of a strip (m across it, m along it) and of a print. */
const STAMP_SHAPES_GLSL = /* glsl */ `
vec2 treadAt(vec2 on, float lugged) {
  float side = abs(on.x);
  float row = fract(on.y / ${n(TREAD.pitch)} + side * ${n(TREAD.lean)});
  float lug = smoothstep(0.0, 0.14, row) * (1.0 - smoothstep(0.56, 0.7, row)) * smoothstep(0.008, 0.02, side);
  float under = 1.0 - smoothstep(${n(TREAD.half - 0.01)}, ${n(TREAD.half + TREAD.wall)}, side);
  float crumbs = 0.7 + 0.3 * sin(on.y * 23.0 + 2.0 * sin(on.y * 9.1) + step(0.0, on.x) * 2.4);
  return vec2(under * mix(${n(TREAD.gap)}, 1.0, lug * lugged), smoothstep(${n(TREAD.half)}, ${n(TREAD.half + TREAD.crest)}, side) * (1.0 - smoothstep(${n(TREAD.half + TREAD.brow)}, ${n(TREAD.reach - 0.01)}, side)) * crumbs);
}
vec2 shoeAt(vec2 on) {
  float heel = length((on - ${vec2(SHOE.heel[0], SHOE.heel[1])}) / ${vec2(SHOE.heel[2], SHOE.heel[3])}) - 1.0;
  float ball = length((on - ${vec2(SHOE.ball[0], SHOE.ball[1])}) / ${vec2(SHOE.ball[2], SHOE.ball[3])}) - 1.0;
  vec2 waist = abs(on - ${vec2(SHOE.waist[0], SHOE.waist[1])}) - ${vec2(SHOE.waist[2], SHOE.waist[3])};
  float bars = 0.8 + 0.2 * smoothstep(0.1, 0.3, abs(fract(on.y / ${n(SHOE.bar)}) - 0.5) * 2.0);
  float sole = max(1.0 - smoothstep(-0.15, 0.2, heel), (1.0 - smoothstep(-0.12, 0.12, ball)) * bars);
  sole = max(sole, ${n(SHOE.arch)} * (1.0 - smoothstep(-0.006, 0.006, max(waist.x, waist.y))));
  float off = min(min(heel * ${n(SHOE.heel[2])}, ball * ${n(SHOE.ball[2])}), max(waist.x, waist.y));
  return vec2(sole, smoothstep(0.002, 0.014, off) * (1.0 - smoothstep(0.02, 0.06, off)) * (0.55 + 0.45 * smoothstep(0.1, 0.3, on.y)));
}
vec2 pawAt(vec2 on) {
  vec2 toe = vec2(abs(on.x), on.y);
  float off = min(${pad(PAW.pad, "on")}, min(${[PAW.inner, PAW.outer].map((at) => pad(at, "toe")).join(", ")}));
  return vec2(1.0 - smoothstep(-0.2, 0.25, off), smoothstep(0.1, 0.4, off) * (1.0 - smoothstep(0.5, 1.2, off)) * ${n(PAW.rim)});
}
vec2 plainAt(vec2 on, vec2 size, float round_) {
  float least = min(size.x, size.y);
  float corner = min(${n(PLAIN.corner)} * least, ${n(PLAIN.soft)});
  vec2 past = abs(on) - size + corner;
  float box = length(max(past, 0.0)) + min(max(past.x, past.y), 0.0) - corner;
  float off = mix(box, (length(on / max(size, 1e-4)) - 1.0) * least, round_);
  float under = 1.0 - smoothstep(-min(${n(PLAIN.wall)} * least, ${n(PLAIN.soft)}), 0.01, off);
  return vec2(under, smoothstep(0.0, ${n(PLAIN.crest)}, off) * (1.0 - smoothstep(${n(PLAIN.brow)}, ${n(PLAIN.foot)}, off)));
}
float scrapeHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float scrapeNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 t = fract(p);
  t = t * t * (3.0 - 2.0 * t);
  return mix(mix(scrapeHash(i), scrapeHash(i + vec2(1.0, 0.0)), t.x), mix(scrapeHash(i + vec2(0.0, 1.0)), scrapeHash(i + 1.0), t.x), t.y);
}
vec2 scrapeAt(vec2 on, vec2 size, vec2 ground) {
  float coarse = scrapeNoise(ground * ${n(SCRAPE.coarse)});
  float ragged = 0.65 * coarse + 0.35 * scrapeNoise(ground * ${n(SCRAPE.fine)});
  float off = max(abs(on.x) - size.x * (${n(SCRAPE.inmost)} + ${n(SCRAPE.wander)} * ragged), abs(on.y) - size.y);
  float groove = 0.5 + 0.5 * sin(on.x * ${n((2 * Math.PI) / SCRAPE.groove)} + 4.0 * coarse);
  float under = (1.0 - smoothstep(-${n(SCRAPE.soft)}, 0.01, off)) * mix(${n(SCRAPE.shallow)}, ${n(SCRAPE.deep)}, groove * (0.4 + 0.6 * ragged));
  return vec2(under, ${n(SCRAPE.rim)} * ragged * smoothstep(0.0, ${n(PLAIN.crest)}, off) * (1.0 - smoothstep(${n(PLAIN.brow)}, ${n(PLAIN.foot)}, off)));
}`;

const STAMP_FRAG = /* glsl */ `
varying vec3 vOn;
varying vec4 vSize;
varying vec2 vIn;
varying vec2 vGround;
${STAMP_SHAPES_GLSL}
void main() {
  if (min(vIn.x, vIn.y) < 0.0 || max(vIn.x, vIn.y) >= 1.0) discard;
  vec2 print = vOn.z > 5.5 ? scrapeAt(vOn.xy, vSize.xy, vGround) : vOn.z > 3.5 ? plainAt(vOn.xy, vSize.xy, step(4.5, vOn.z)) : vOn.z > 2.5 ? pawAt(vOn.xy) : vOn.z > 1.5 ? shoeAt(vOn.xy) : treadAt(vOn.xy, vOn.z);
  gl_FragColor = vec4(max(print * vSize.z - vSize.w, 0.0), 1.0, 0.0);
}`;

/** An empty window's map, `size` texels wide. */
function mapOf(size: number): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(size, size, {
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  rt.texture.anisotropy = 8;
  return rt;
}

/** What a quad of the stamp is: a tyre that another follows in its track, a tyre whose tread stays, a shoe, a paw, what has no pattern, a box or a round thing, and what a thin edge scratches. */
export const KIND = { tyre: 0, tread: 1, shoe: 2, paw: 3, box: 4, round: 5, scrape: 6 } as const;
/** Floats of a quad's corners: x, z a corner (y unused), and across, along, kind; and its size's. */
const QUAD = 4 * CORNER;
const QUAD_SIZE = 4 * SIZE_FLOATS;
/** `along` starts over after this many lugs, so it keeps its precision. */
const LUG_LAP = 64;

const _way = new THREE.Vector3();
const LOW = new Float64Array(2);

/** Where a window `reach` m wide that is to be round `middle` starts on one axis: on the grid of its steps, or where it `was` (NaN: nowhere) while that is within a step of it, so a look about moves it seldom. */
function startOf(middle: number, reach: number, was: number): number {
  const step = reach / SNOW_WINDOW_STEPS;
  return Math.abs(middle - was - reach / 2) <= step ? was : (Math.round(middle / step) - SNOW_WINDOW_STEPS / 2) * step;
}

/** The fine window's stamps and its draw; `SkidMarks` says when and where, and draws, wipes and fades it with its own map. */
export class SnowTracks {
  readonly stamp: THREE.Mesh;
  rt: THREE.WebGLRenderTarget | null = null;
  /** The window has moved, or holds nothing yet: all of it is wiped before the next draw. */
  needsClear = true;
  quads = 0;
  private readonly cap: number;
  private readonly at: Float32Array;
  private readonly on: Float32Array;
  private readonly size: Float32Array;
  private readonly buffers: { at: Float32Array; on: Float32Array; size: Float32Array };
  /** Made with the first print: a tier or a town without the window's snow holds none. */
  private past: SnowPast | null = null;
  private readonly geo = new THREE.InstancedBufferGeometry();
  /** Per wheel slot: the end edge of its last strip (left x, z, right x, z), how far along its tread it is (m), and whether the next one joins it. */
  private readonly edge: Float64Array;
  private readonly rolled: Float64Array;
  private readonly joins: Uint8Array;

  constructor(slots: number, cap: number, additive: THREE.ShaderMaterialParameters) {
    this.cap = cap;
    this.edge = new Float64Array(slots * 4);
    this.rolled = new Float64Array(slots);
    this.joins = new Uint8Array(slots);
    this.at = new Float32Array(cap * QUAD);
    this.on = new Float32Array(cap * QUAD);
    this.size = new Float32Array(cap * QUAD_SIZE);
    this.buffers = { at: this.at, on: this.on, size: this.size };
    const index = new Uint16Array(cap * 6);
    for (let i = 0; i < cap; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    this.geo.setIndex(new THREE.BufferAttribute(index, 1));
    // The window's two map periods per axis: one instance draws each.
    this.geo.instanceCount = 4;
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.at, CORNER).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute(SNOW_ON_ATTRIBUTE, new THREE.BufferAttribute(this.on, CORNER).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute(SNOW_SIZE_ATTRIBUTE, new THREE.BufferAttribute(this.size, SIZE_FLOATS).setUsage(THREE.DynamicDrawUsage));
    this.stamp = new THREE.Mesh(
      this.geo,
      portShader(new THREE.ShaderMaterial({ ...additive, vertexShader: STAMP_VERT, fragmentShader: STAMP_FRAG, uniforms: { uRect: SNOW_MAP_UNIFORMS.uSnowRect }, blendEquation: THREE.MaxEquation }), SNOW_STAMP_PORT),
    );
    this.stamp.frustumCulled = false;
    // Before the fade that shares its draw, so a print that waited for it is as deep as `SnowPast` has it.
    this.stamp.renderOrder = -1;
  }

  /** The next strip of wheel slot `slot` starts afresh. */
  lift(slot: number): void {
    this.joins[slot] = 0;
  }

  wipe(): void {
    this.needsClear = true;
    this.quads = 0;
    this.joins.fill(0);
  }

  /** None of what was pressed comes back: it is other snow, or another town. */
  forget(): void {
    this.wipe();
    this.past?.forget();
  }

  /** The maps have lost a step of depth. */
  fade(): void {
    if (this.past !== null) this.past.faded++;
  }

  private remember(quad: number): void {
    this.past ??= new SnowPast();
    this.past.keep(this.buffers, quad);
  }

  /** What was pressed of old into the ground the window has just taken in waits to be drawn, from number `from` on; the number to go on from once these are, -1: that was all. */
  recall(from: number): number {
    const { past } = this;
    if (past === null) return -1;
    if (this.needsClear) this.was.fill(NaN);
    LOW[0] = SNOW_MAP_UNIFORMS.uSnowRect.value.x;
    LOW[1] = SNOW_MAP_UNIFORMS.uSnowRect.value.y;
    const size = 1 / SNOW_MAP_UNIFORMS.uSnowRect.value.z;
    let quad = past.next(from, LOW, this.was, size);
    while (quad >= 0 && this.quads < this.cap) {
      past.lay(quad, this.buffers, this.quads++);
      quad = past.next(quad + 1, LOW, this.was, size);
    }
    return quad;
  }

  /** Wheel slot `slot`, `times` as wide as `TREAD`, rolled from (x0, z0) to (x1, z1) through snow; `last`: no wheel of its car follows in its track, so its tread stays. */
  roll(slot: number, x0: number, z0: number, x1: number, z1: number, last: boolean, times: number): void {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const length = hypot2(dx, dz);
    if (length < 1e-4 || this.quads >= this.cap) {
      this.joins[slot] = 0;
      return;
    }
    const nx = (-dz / length) * TREAD.reach * times;
    const nz = (dx / length) * TREAD.reach * times;
    const e = this.edge;
    const o = slot * 4;
    if (this.joins[slot] === 0 || (e[o + 2]! - e[o]!) * nx + (e[o + 3]! - e[o + 1]!) * nz <= 0) {
      e[o] = x0 - nx;
      e[o + 1] = z0 - nz;
      e[o + 2] = x0 + nx;
      e[o + 3] = z0 + nz;
    }
    const from = this.rolled[slot]!;
    const to = from + length / times;
    const kind = last ? KIND.tread : KIND.tyre;
    const quad = this.quads++;
    const q = quad * QUAD;
    this.corner(q, e[o]!, e[o + 1]!, -TREAD.reach, from, kind);
    this.corner(q + CORNER, e[o + 2]!, e[o + 3]!, TREAD.reach, from, kind);
    this.corner(q + 2 * CORNER, x1 + nx, z1 + nz, TREAD.reach, to, kind);
    this.corner(q + 3 * CORNER, x1 - nx, z1 - nz, -TREAD.reach, to, kind);
    this.sized(quad, 0, 0, 1);
    this.remember(quad);
    e[o] = x1 - nx;
    e[o + 1] = z1 - nz;
    e[o + 2] = x1 + nx;
    e[o + 3] = z1 + nz;
    this.joins[slot] = 1;
    this.rolled[slot] = to % (LUG_LAP * TREAD.pitch);
  }

  /** What `FOOTPRINT` holds, as a `kind`, is pressed into the snow; the deeper of two prints stays. */
  print(kind: number): void {
    if (this.quads >= this.cap) return;
    const quad = this.quads++;
    const q = quad * QUAD;
    const f = FOOTPRINT;
    const dirX = f[FP.dirX]!;
    const dirZ = f[FP.dirZ]!;
    // Facing +z the right hand is -x.
    const outX = -dirZ * f[FP.side]!;
    const outZ = dirX * f[FP.side]!;
    const isShoe = kind === KIND.shoe;
    const unit = isShoe ? f[FP.long]! / SHOE.long : kind === KIND.paw ? f[FP.long]! : 1;
    const middle = isShoe ? SHOE.middle : 0;
    const pawReach = Math.max(PAW.reach, covering(f[FP.long]!) / unit);
    const wide = isShoe ? SHOE.reach : kind === KIND.paw ? pawReach : covering(f[FP.wide]!);
    const behind = isShoe ? SHOE.behind : kind === KIND.paw ? pawReach : covering(f[FP.long]!);
    const ahead = isShoe ? SHOE.ahead : behind;
    for (let corner = 0; corner < 4; corner++) {
      const across = corner === 0 || corner === 3 ? -wide : wide;
      const along = corner < 2 ? -behind : ahead;
      const on = (along - middle) * unit;
      this.corner(q + corner * CORNER, f[FP.x]! + outX * across * unit + dirX * on, f[FP.z]! + outZ * across * unit + dirZ * on, across, along, kind);
    }
    this.sized(quad, f[FP.wide]!, f[FP.long]!, f[FP.deep]!);
    this.remember(quad);
  }

  private sized(quad: number, wide: number, long: number, deep: number): void {
    for (let at = quad * QUAD_SIZE; at < (quad + 1) * QUAD_SIZE; at += SIZE_FLOATS) {
      this.size[at] = wide;
      this.size[at + 1] = long;
      this.size[at + 2] = deep;
      this.size[at + 3] = 0;
    }
  }

  private corner(at: number, x: number, z: number, across: number, along: number, kind: number): void {
    this.at[at] = x;
    this.at[at + 2] = z;
    this.on[at] = across;
    this.on[at + 1] = along;
    this.on[at + 2] = kind;
  }

  /** What the window is to be round (x, z). */
  readonly round = new Float64Array(2);
  /** Where its low corner was before the last `place` (x, z). */
  readonly was = new Float64Array(2).fill(NaN);

  /**
   * The window is to be round the ground `lens` shows: it begins at the nearest of it, behind which no texel is seen, and reaches ahead from there, though its middle goes no further than the
   * view's own meets the ground. Where the lens shows no ground it stays.
   */
  look(lens: THREE.Camera, relief: number): void {
    lens.getWorldDirection(_way);
    const eye = lens.matrixWorld.elements;
    const level = hypot2(_way.x, _way.z);
    const over = Math.max(0, eye[13]! - activeGround().heightAt(eye[12]!, eye[14]!));
    // The view's lower edge: its middle, leaned by half its height.
    const lean = 1 / lens.projectionMatrix.elements[5]!;
    const lowY = _way.y - eye[5]! * lean;
    if (lowY >= 0) return;
    const lowAhead = level - ((eye[4]! * _way.x + eye[6]! * _way.z) / Math.max(1e-6, level)) * lean;
    const nearest = Math.min(FURTHEST, Math.max(0, (over * lowAhead) / -lowY));
    const { size, texel } = SNOW_WINDOWS[relief === 1 ? 1 : 2];
    const reaches = size * texel * (0.5 - 1 / SNOW_WINDOW_STEPS) - SNOW_EDGE;
    const middle = _way.y < 0 ? (over * level) / -_way.y : Infinity;
    const ahead = Math.min(middle, nearest + reaches) / Math.max(1e-6, level);
    this.round[0] = eye[12]! + _way.x * ahead;
    this.round[1] = eye[14]! + _way.z * ahead;
  }

  /** The window round `round` as `SNOW_RELIEF` has it now, its map made on the first ask; whether it is another than it was. 0: there is none. */
  place(relief: number): boolean {
    const rect = SNOW_MAP_UNIFORMS.uSnowRect.value;
    if (relief === 0) {
      if (rect.z > 0) {
        rect.set(0, 0, 0, 0);
        this.forget();
      }
      return false;
    }
    const { size, texel } = SNOW_WINDOWS[relief === 1 ? 1 : 2];
    if (this.rt === null) this.rt = mapOf(size);
    else if (this.rt.width !== size) {
      this.rt.setSize(size, size);
      this.wipe();
    }
    SNOW_MAP_UNIFORMS.uSnowMap.value = this.rt.texture;
    // Written on a change alone: each write boxes the number.
    if (SNOW_MAP_UNIFORMS.snowTexel.value !== texel) SNOW_MAP_UNIFORMS.snowTexel.value = texel;
    const reach = size * texel;
    const isSame = rect.z === 1 / reach;
    this.was[0] = isSame ? rect.x : NaN;
    this.was[1] = isSame ? rect.y : NaN;
    const fromX = startOf(this.round[0]!, reach, this.was[0]);
    const fromZ = startOf(this.round[1]!, reach, this.was[1]);
    if (rect.x === fromX && rect.y === fromZ && rect.z === 1 / reach) return this.needsClear;
    rect.set(fromX, fromZ, 1 / reach, 1 / reach);
    return true;
  }

  /** The waiting quads go to the GPU, for the draw of `stamp` that follows; how many. */
  upload(): number {
    const { quads } = this;
    this.quads = 0;
    this.stamp.visible = quads > 0;
    this.geo.setDrawRange(0, quads * 6);
    if (quads > 0) {
      uploadRange(this.geo.attributes.position as THREE.BufferAttribute, 0, quads * QUAD);
      uploadRange(this.geo.getAttribute(SNOW_ON_ATTRIBUTE) as THREE.BufferAttribute, 0, quads * QUAD);
      uploadRange(this.geo.getAttribute(SNOW_SIZE_ATTRIBUTE) as THREE.BufferAttribute, 0, quads * QUAD_SIZE);
    }
    return quads;
  }

  dispose(): void {
    this.rt?.dispose();
    this.rt = null;
    SNOW_MAP_UNIFORMS.uSnowMap.value = blankMap;
    SNOW_MAP_UNIFORMS.uSnowRect.value.set(0, 0, 0, 0);
    this.geo.dispose();
    (this.stamp.material as THREE.Material).dispose();
  }
}
