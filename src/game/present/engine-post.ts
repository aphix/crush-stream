import * as THREE from "three";
import { lapPart, PART } from "../kernel/frame-parts.ts";
import { BLUE_NOISE } from "./blue-noise.ts";
import { BOOST_ZOOM_CAP, BOOST_ZOOM_FULL_RADIUS } from "./boost-zoom.ts";
import { GlErrors } from "./gl-errors.ts";
import { glRendererOf, type GameRenderer } from "./game-renderer.ts";
import { notYetOnWebGpu } from "../kernel/renderer-kind.ts";
import { NO_MOTION } from "../vehicle/seat-motion.ts";
import type { GpuFrame, PostKind } from "./gpu-frame.ts";
import { SENSES_PALE, SENSES_REACH, SENSES_TAPS, SENSES_TURN } from "./senses-look.ts";

/**
 * Cinematic FX quality, cheapest first. `off` and `minimal` render straight to the canvas (no post chain);
 * `minimal` keeps the director's camera moves, tyre marks and smoke, `off` drops those too; `low` / `high`
 * add the post chain. `ultra` runs the `high` chain over the Ultra scene look (`present/ultra/`): a manual pick only, never Auto's.
 */
export type FxTier = "off" | "minimal" | "low" | "high" | "ultra";
export const FX_TIERS: readonly FxTier[] = ["off", "minimal", "low", "high", "ultra"];
type PostTier = Exclude<FxTier, "off" | "minimal">;

/** The WebGPU post chain a tier runs: the plain tiers none, low its own, high and ultra the high chain. */
function postKindOf(tier: FxTier): PostKind {
  if (tier === "off" || tier === "minimal") return "none";
  return tier === "low" ? "low" : "high";
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Dual-filter (Kawase) downsample; the first pass also keeps only what is brighter than the soft threshold. */
const DOWN = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
vec3 tap(vec2 uv) {
  vec3 c = min(texture2D(tSrc, uv).rgb, vec3(24.0));
#ifdef PREFILTER
  float br = max(c.r, max(c.g, c.b));
  // Narrow knee: nothing under 1.44 blooms, so capped car paint (≤ 1.1, car-mesh.ts) never feeds it.
  float knee = uThreshold * 0.1;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  c *= max(soft, br - uThreshold) / max(br, 1e-4);
#endif
  return c;
}
void main() {
  vec2 o = uTexel;
  vec3 s = tap(vUv) * 4.0;
  s += tap(vUv - o);
  s += tap(vUv + o);
  s += tap(vUv + vec2(o.x, -o.y));
  s += tap(vUv - vec2(o.x, -o.y));
  gl_FragColor = vec4(s * 0.125, 1.0);
}`;

/** Dual-filter tent upsample, added onto the next larger mip. */
const UP = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uScatter;
varying vec2 vUv;
void main() {
  vec2 o = uTexel;
  vec3 s = texture2D(tSrc, vUv + vec2(-2.0 * o.x, 0.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(2.0 * o.x, 0.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(0.0, -2.0 * o.y)).rgb;
  s += texture2D(tSrc, vUv + vec2(0.0, 2.0 * o.y)).rgb;
  s += texture2D(tSrc, vUv + vec2(-o.x, o.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(o.x, o.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(o.x, -o.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(-o.x, -o.y)).rgb * 2.0;
  gl_FragColor = vec4(s * (uScatter / 12.0), 1.0);
}`;

/** The halftone's hex screen pitch in drawing-buffer px: the smallest that still reads as dots at 1280x720 (starting value, tuned from shots). */
const DOT_PITCH = 6;
/** The halftone dot's radius at black, in screen cells: past the hex cell's corner (1/√3) by the dot's half-pixel edge, so black prints solid. */
const DOT_BLACK_RADIUS = 1 / Math.sqrt(3) + 0.5 / DOT_PITCH;
/** The cross-hatch's line pitch in drawing-buffer px (starting value, tuned from shots). */
const HATCH_PITCH = 5;
/** The print looks' paper, display space (starting value, tuned from shots). */
const PAPER = [0.96, 0.94, 0.9];
/** The cross-hatch's pencil ink, display space (starting value, tuned from shots). */
const INK = [0.09, 0.09, 0.11];

/**
 * One full-screen pass: radial blur (boost), chromatic punch (impacts), bloom, flash, the renderer's own
 * tone mapping, a light split-tone grade, vignette, then sRGB and display-space grain.
 */
const COMPOSITE = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uFlash;
uniform float uPunch;
uniform float uRadial;
uniform float uSenses;
uniform vec2 uCenter;
uniform float uGrain;
uniform float uPhase;
uniform sampler2D tNoise;
uniform float uVignette;
uniform float uSat;
uniform float uContrast;
uniform float uGrade;
uniform float uLetterbox;
uniform float uCel;
uniform float uDots;
uniform float uHatch;
varying vec2 vUv;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float DOT_PITCH = ${DOT_PITCH.toFixed(1)};
const float DOT_BLACK_RADIUS = ${DOT_BLACK_RADIUS.toFixed(4)};
const float HATCH_PITCH = ${HATCH_PITCH.toFixed(1)};
const vec3 PAPER = vec3(${PAPER.map((v) => v.toFixed(3)).join(", ")});
const vec3 INK = vec3(${INK.map((v) => v.toFixed(3)).join(", ")});
const float ZOOM_FULL_RADIUS = ${BOOST_ZOOM_FULL_RADIUS.toFixed(4)};
float celL(vec2 p) {
  float l = dot(texture2D(tScene, p).rgb, vec3(0.2126, 0.7152, 0.0722));
  return l / (1.0 + l);
}
// Hex lattice (pointy-top, unit spacing) and box-filtered stripes after shader-skills (MIT).
vec4 hexGrid(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec2 a = mod(p, s) - 0.5 * s;
  vec2 b = mod(p - 0.5 * s, s) - 0.5 * s;
  vec2 l = dot(a, a) < dot(b, b) ? a : b;
  return vec4(l, p - l);
}
float filteredStripes(float x, float w) {
  w = max(w, 1e-4);
  float a = x + 0.5 * w, b = x - 0.5 * w;
  return ((floor(a) * 0.5 + max(fract(a) - 0.5, 0.0)) - (floor(b) * 0.5 + max(fract(b) - 0.5, 0.0))) / w;
}
void main() {
  vec2 uv = vUv;
  // Blue-noise dither / grain: the shared 64x64 table, rotated by the golden ratio each frame so it stays blue in space and decorrelates in time.
  float n = fract(texelFetch(tNoise, ivec2(gl_FragCoord.xy) & 63, 0).r + 0.5 / 255.0 + uPhase);
  vec3 c = texture2D(tScene, uv).rgb;
#ifdef RADIAL
  if (uRadial > 0.0) {
    // Boost zoom: ZOOM_TAPS samples toward the centre, the blur's length rising from 0 there to uRadial (the cap) at ZOOM_FULL_RADIUS; the noise offsets the taps so a few of them read as a smear, not ghosts.
    vec2 d = uv - uCenter;
    float r = length(d);
    vec2 tap = d * (uRadial * smoothstep(0.0, ZOOM_FULL_RADIUS, r) / (max(r, 1e-4) * float(ZOOM_TAPS)));
    for (int i = 1; i < ZOOM_TAPS; i++) c += texture2D(tScene, uv - tap * (float(i) - n)).rgb;
    c /= float(ZOOM_TAPS);
  }
  if (uSenses > 0.0) {
    // The senses' softness: a few samples on a disc round the pixel, the disc turned by the noise so they read as a haze, not ghosts.
    vec2 size = vec2(textureSize(tScene, 0));
    vec2 reach = vec2(size.y / size.x, 1.0) * (uSenses * ${SENSES_REACH.toFixed(4)});
    for (int i = 0; i < ${SENSES_TAPS}; i++) {
      float turn = n * 6.2831853 + float(i) * ${SENSES_TURN.toFixed(6)};
      c += texture2D(tScene, uv + reach * sqrt((float(i) + 0.5) / ${SENSES_TAPS.toFixed(1)}) * vec2(cos(turn), sin(turn))).rgb;
    }
    c /= ${(SENSES_TAPS + 1).toFixed(1)};
  }
#endif
  if (uPunch > 0.001) {
    vec2 o = (uv - 0.5) * uPunch * 0.02;
    c.r = texture2D(tScene, uv + o).r;
    c.b = texture2D(tScene, uv - o).b;
  }
#ifdef BLOOM
  c += texture2D(tBloom, uv).rgb * uBloom;
#endif
  gl_FragColor = vec4(c * (1.0 + uFlash), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Grade in display space: saturation, warm highlights / cool shadows, an end-preserving S-curve.
  vec3 g = gl_FragColor.rgb;
  float l = dot(g, vec3(0.2126, 0.7152, 0.0722));
  g = mix(vec3(l), g, uSat);
  g *= mix(vec3(1.0), mix(vec3(0.96, 0.99, 1.05), vec3(1.04, 1.0, 0.95), smoothstep(0.15, 0.7, l)), uGrade);
  g = clamp(g, 0.0, 1.0);
  g = mix(g, g * g * (3.0 - 2.0 * g), uContrast);
  if (uCel > 0.001) {
    // Scene-switch cel look: lit bands of the display colour plus dark Sobel outlines on the scene's luminance.
    vec2 px = 1.0 / vec2(textureSize(tScene, 0));
    float tl = celL(uv + px * vec2(-1.0, 1.0)), tm = celL(uv + px * vec2(0.0, 1.0)), tr = celL(uv + px);
    float ml = celL(uv + px * vec2(-1.0, 0.0)), mr = celL(uv + px * vec2(1.0, 0.0));
    float bl = celL(uv - px), bm = celL(uv - px * vec2(0.0, 1.0)), br = celL(uv + px * vec2(1.0, -1.0));
    float edge = smoothstep(0.09, 0.3, length(vec2(tr + 2.0 * mr + br - tl - 2.0 * ml - bl, tl + 2.0 * tm + tr - bl - 2.0 * bm - br)));
    float lc = dot(g, vec3(0.2126, 0.7152, 0.0722));
    vec3 cel = clamp(g * (floor(lc * 5.0 + 0.5) / 5.0 / max(lc, 0.02)), 0.0, 1.0);
    cel = mix(vec3(dot(cel, vec3(0.2126, 0.7152, 0.0722))), cel, 1.25) * (1.0 - 0.9 * edge);
    g = mix(g, cel, uCel);
  }
  if (uDots > 0.001) {
    vec4 hex = hexGrid(gl_FragCoord.xy / DOT_PITCH);
    float lum = dot(g, LUMA);
    float ink = clamp(0.5 - (length(hex.xy) - (1.0 - lum) * DOT_BLACK_RADIUS) * DOT_PITCH, 0.0, 1.0);
    g = mix(g, mix(PAPER, g, ink), uDots);
  }
  if (uHatch > 0.001) {
    vec2 p = gl_FragCoord.xy / HATCH_PITCH;
    float w = 1.0 / HATCH_PITCH;
    float lum = dot(g, LUMA);
    float ink = filteredStripes((p.x + p.y) * 0.7071, w) * (1.0 - smoothstep(0.55, 0.78, lum));
    ink = max(ink, filteredStripes((p.x - p.y) * 0.7071, w) * (1.0 - smoothstep(0.3, 0.5, lum)));
    ink = max(ink, filteredStripes(p.y, w) * (1.0 - smoothstep(0.08, 0.28, lum)));
    g = mix(g, mix(PAPER * (0.55 + 0.45 * lum), INK, ink), uHatch);
  }
  vec2 q = uv - 0.5;
  g *= clamp(1.0 - dot(q, q) * (uVignette + uPunch * 0.9), 0.0, 1.0);
  g *= 1.0 - step(0.5 - uLetterbox * 0.128, abs(q.y));
  gl_FragColor.rgb = g + (n - 0.5) * uGrain;
}`;

/**
 * Bloom runs over `mips` targets of the shared chain starting at `mip0` (the chain halves from ½ canvas res).
 * `grain` is the blue-noise amplitude (display units, peak to peak): one 8-bit step dithers away banding, the high tier adds visible film grain.
 */
type TierSpec = { mip0: number; mips: number; zoomTaps: number; grain: number };
const DITHER = 1 / 255;
/** The per-frame step of the noise's phase: the golden ratio's fraction, which never repeats and spreads the offsets evenly. */
const GOLDEN = 0.6180339887;
/** `zoomTaps`: the boost zoom's samples per pixel while it blurs (0: the tier has none: the phone-class low tier pays no extra fetches). */
const TIER: Record<PostTier, TierSpec> = {
  low: { mip0: 1, mips: 3, zoomTaps: 0, grain: DITHER },
  high: { mip0: 0, mips: 5, zoomTaps: 12, grain: 0.03 },
  ultra: { mip0: 0, mips: 5, zoomTaps: 12, grain: 0.03 },
};
/** Length of the shared bloom chain: ½, ¼, ⅛, 1/16, 1/32 of the canvas. */
const CHAIN = 5;

/** Rate (1/s of wall) at which a tier switch's strengths ease in: 95 % in 0.3 s. */
const FADE_RATE = 10;

/** `fade` (0..1) one frame of `dt` s later, easing toward 1 at `FADE_RATE`; 1 once within a hundredth, so a settled chain is exactly the tier's. */
export function easeFade(fade: number, dt: number): number {
  const k = fade + (1 - fade) * (1 - Math.exp(-dt * FADE_RATE));
  return k > 0.99 ? 1 : k;
}

/** What a tier runs, for the bench page's card: the passes of `PostFX.render` and the numbers from `TIER`. */
export function describePost(tier: FxTier): string {
  if (tier === "off" || tier === "minimal") return "none: the scene draws straight to the canvas (no HDR target, bloom, grade, vignette or grain)";
  const s = TIER[tier];
  const radial = s.zoomTaps > 0 ? ", radial blur" : "";
  const grain = s.grain >= DITHER * 2 ? `, grain ${s.grain} (blue noise)` : ", blue-noise dither";
  const chain = `HDR half-float scene target, bloom (${s.mips} mips from 1/${2 ** (s.mip0 + 1)} res, threshold ${GRADE.threshold}, ${GRADE.bloom} strength), one composite pass: tone map, grade, vignette${radial}${grain}`;
  return tier === "ultra" ? `${chain}; ultra look: HDRI daylight lighting, soft sun shadows, PBR ground textures` : chain;
}

/** Look shared by both post tiers (tuned against the studio env at exposure 1.45). `contrast` is the S-curve mix. */
const GRADE = { bloom: 0.45, threshold: 1.6, scatter: 0.8, vignette: 0.55, saturation: 1.12, contrast: 0.22 };
/** The share of its colour the picture keeps while time runs fast. */
const WASHED = 0.75;

/**
 * What the WebGPU post chain (`post-nodes.ts`, `bloom-nodes.ts`) takes from the GLSL one: the bloom's soft-knee threshold, its scatter and its pictures (`mip0` and `mips` of the shared chain),
 * and the boost zoom's taps (a tier with none has no zoom).
 */
export const POST_LOOK = { threshold: GRADE.threshold, scatter: GRADE.scatter, bloom: { low: TIER.low, high: TIER.high }, zoomTaps: { low: TIER.low.zoomTaps, high: TIER.high.zoomTaps } } as const;

const _size = new THREE.Vector2();

/** One clip-space triangle covering the screen (three's `FullScreenQuad`, kept as a plain mesh so it can be precompiled). */
function fullScreenTriangle(): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  const mesh = new THREE.Mesh(geo);
  mesh.frustumCulled = false;
  return mesh;
}
const QUAD_CAMERA = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/**
 * MSAA samples of the HDR scene target per FX tier, [on a device whose pixel ratio is 1 or less, above it]: the desktop tiers (high,
 * ultra) always; low only at a pixel ratio of 1, where a CSS pixel is one drawn pixel and its edges stair the most (as the canvas's
 * MSAA gave it before). The plain tiers have no scene target: they draw straight to the canvas and take its MSAA, which a ratio-1
 * device's has (`makeRenderer`), so at a ratio of 1 every tier's edges are antialiased, as before, and above it high and ultra's are.
 */
const SCENE_SAMPLES: Readonly<Record<FxTier, readonly [number, number]>> = { off: [0, 0], minimal: [0, 0], low: [4, 0], high: [4, 4], ultra: [4, 4] };

/** The scene target's MSAA samples at `tier` on a device of pixel ratio `deviceRatio` (`SCENE_SAMPLES`). */
export function sceneSamples(tier: FxTier, deviceRatio: number, phone: boolean): number {
  if (phone) return 0;
  return SCENE_SAMPLES[tier][deviceRatio <= 1 ? 0 : 1];
}

/** The MSAA samples a WebGL canvas made with `antialias` has in the desktop browsers. */
const CANVAS_SAMPLES = 4;

/** The samples WebGPU's scene pass has at native size, as WebGL's frame does: its scene target's, and on the plain tiers, which WebGL draws straight to the canvas, the canvas's (`makeRenderer`). */
function nativeSamples(kind: PostKind, deviceRatio: number, phone: boolean): number {
  if (kind !== "none") return sceneSamples(kind, deviceRatio, phone);
  return !phone && deviceRatio <= 1 ? CANVAS_SAMPLES : 0;
}

/**
 * Post chain behind one `render(scene, camera)` call. The scene renders linear HDR into a half-float target
 * (MSAA at the tiers and device pixel ratios `sceneSamples` gives it), bloom is a dual-filter mip chain, and one composite pass writes the canvas.
 * `flash` / `punch` / `radial` are per-frame drive values the director (`engine-cine.ts`) sets.
 * Targets are allocated once and only resized with the canvas, and each tier has its own composite, so a tier
 * switch compiles nothing; a switch into or out of the MSAA tiers reallocates the scene target's storage once.
 */
export class PostFX {
  /** 0–1+: exposure lift for a hit flash. */
  flash = 0;
  /** 0–1: chromatic split and vignette squeeze. */
  punch = 0;
  /** 0–1: the boost zoom's strength (`boostZoomStrength`); the composite's blur is this × `BOOST_ZOOM_CAP` at the screen corner (tiers with `zoomTaps` only). */
  radial = 0;
  /** 0–1: how far the open world's senses are up: the picture is paler, and on the tiers with `zoomTaps` softer. */
  senses = 0;
  readonly center = new THREE.Vector2(0.5, 0.5);
  /** How fast what the picture follows goes (m/s); 0 while the game stands. WebGPU's motion blur alone reads it. */
  pace = 0;
  /** 0–1: 2.39:1 letterbox bars for the crash cam. */
  letterbox = 0;
  /** 0–1: scene-switch cel look (posterized bands, Sobel outlines), low / high tiers only (`scene-fade.ts`). */
  cel = 0;
  /** 0–1: halftone dots, a hex screen whose dot radius follows the pixel's darkness, low / high tiers only. */
  dots = 0;
  /** 0–1: cross-hatch, pencil stripes that layer in as the luminance drops, low / high tiers only. */
  hatch = 0;
  private tierNow: FxTier = "off";
  /** 0–1: the share of the post chain's grade, bloom, vignette and radial blur in the frame; eases up after a switch from a plain tier (`easeFade`). */
  private fade = 0;
  /** The grain amplitude now: eases to the tier's (`TIER`) after a switch. */
  private grain = DITHER;
  private readonly renderer: GameRenderer;
  /** The WebGPU frame, set when the page draws with WebGPU: the render is then scene, upscale, canvas, and none of the GLSL chain below runs. */
  private readonly frame: GpuFrame | null;

  /** The WebGL renderer the GLSL chain draws with, resolved once; null under WebGPU, where it is never asked for. */
  private readonly glRenderer: THREE.WebGLRenderer | null;

  private get gl(): THREE.WebGLRenderer {
    if (this.glRenderer === null) throw new Error("the GLSL post chain ran under WebGPU");
    return this.glRenderer;
  }
  /** The device's pixel ratio (`window.devicePixelRatio`, not the Render scale): low draws with MSAA only at 1 (`sceneSamples`). */
  private readonly deviceRatio: number;
  /** A phone draws the scene with no MSAA at any tier; set by the engine before the first tier. */
  phone = false;
  /** Read when a submission is sent (`GlErrors`): a switch's passes and paint programs set flags that stay until then. */
  readonly glErrors = new GlErrors();
  /** The low / high tiers' HDR scene target (the warm-up draws into it once). */
  readonly sceneRT: THREE.WebGLRenderTarget;
  private readonly mips: THREE.WebGLRenderTarget[] = [];
  private readonly quad = fullScreenTriangle();
  private readonly down: THREE.ShaderMaterial;
  private readonly downPre: THREE.ShaderMaterial;
  private readonly up: THREE.ShaderMaterial;
  private readonly composites: Record<PostTier, THREE.ShaderMaterial>;
  private width = 1;
  private height = 1;

  constructor(renderer: GameRenderer, deviceRatio: number, frame: GpuFrame | null = null) {
    this.renderer = renderer;
    this.glRenderer = glRendererOf(renderer);
    this.frame = frame;
    this.deviceRatio = deviceRatio;
    if (frame !== null) {
      frame.samplesOf = (kind) => nativeSamples(kind, deviceRatio, this.phone);
      frame.upscalerAtOnce = () => !this.phone;
    }
    const blit = (frag: string, extra: Record<string, THREE.IUniform>, defines: Record<string, string> = {}) =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: frag,
        uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, ...extra },
        defines,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
    this.down = blit(DOWN, { uThreshold: { value: GRADE.threshold } });
    this.downPre = blit(DOWN, { uThreshold: { value: GRADE.threshold } }, { PREFILTER: "" });
    this.up = blit(UP, { uScatter: { value: GRADE.scatter } });
    this.up.blending = THREE.AdditiveBlending;
    this.up.transparent = true;
    const composite = (spec: TierSpec) =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: COMPOSITE,
        uniforms: {
          tScene: { value: null },
          tBloom: { value: null },
          uBloom: { value: GRADE.bloom },
          uFlash: { value: 0 },
          uPunch: { value: 0 },
          uRadial: { value: 0 },
          uSenses: { value: 0 },
          uCenter: { value: this.center },
          uGrain: { value: spec.grain },
          uPhase: { value: 0 },
          tNoise: { value: BLUE_NOISE },
          uVignette: { value: GRADE.vignette },
          uSat: { value: GRADE.saturation },
          uContrast: { value: GRADE.contrast },
          uGrade: { value: 1 },
          uLetterbox: { value: 0 },
          uCel: { value: 0 },
          uDots: { value: 0 },
          uHatch: { value: 0 },
        },
        defines: spec.zoomTaps > 0 ? { BLOOM: "", RADIAL: "", ZOOM_TAPS: String(spec.zoomTaps) } : { BLOOM: "" },
        depthTest: false,
        depthWrite: false,
      });
    // Ultra's chain is the high chain: one material, so no extra program.
    const high = composite(TIER.high);
    this.composites = { low: composite(TIER.low), high, ultra: high };
    // The tier is `off` until the engine sets one (`setTier` gives the target its samples). Nothing reads the scene's depth after the
    // draw: skip the per-frame MSAA depth resolve.
    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: sceneSamples("off", deviceRatio, false), depthBuffer: true, stencilBuffer: false, resolveDepthBuffer: false });
    for (let i = 0; i < CHAIN; i++) {
      this.mips.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false }));
    }
  }

  get tier(): FxTier {
    return this.tierNow;
  }

  /** The MSAA samples of the pass WebGPU draws the scene in; null on WebGL. */
  get gpuSamples(): number | null {
    return this.frame?.samples ?? null;
  }

  /**
   * A tier with no post chain (`off`, `minimal`) leaves the strengths at nothing, so the next post tier fades in from the plain frame; a
   * switch between post tiers keeps them and eases the grain. The scene target takes the tier's MSAA samples on this device
   * (`sceneSamples`): three rebuilds a disposed target's storage, at its size, on its next draw. No `getError` here: it drains the GPU
   * queue, and at a switch the queue holds the warm-up's links and draws (seconds on the bench; Firefox's watchdog killed the page).
   */
  setTier(tier: FxTier): void {
    if (tier === "off" || tier === "minimal") {
      this.fade = 0;
      this.grain = DITHER;
    }
    const samples = sceneSamples(tier, this.deviceRatio, this.phone);
    if (this.sceneRT.samples !== samples) {
      this.sceneRT.samples = samples;
      this.sceneRT.dispose();
    }
    this.tierNow = tier;
  }

  /** Less colour while time runs fast (`PlayerQuality.setHurried`). */
  isWashed = false;

  /** On the WebGPU frame: whether the scene is drawn at `fraction` of the canvas per side and upscaled to it; the WebGL path has no upscaler and ignores it. A switch only picks the pipeline that draws. */
  setRender(upscaled: boolean, fraction: number): void {
    this.frame?.setRender(upscaled, fraction);
  }

  /** On the WebGPU frame: the scale asked for is not the one drawn yet (`GpuFrame.preparing`). */
  get preparing(): boolean {
    return this.frame?.preparing ?? false;
  }

  /** The number of the upscaled WebGPU frame being drawn (`GpuFrame.motionFrame`); `NO_MOTION` on WebGL. */
  get motionFrame(): number {
    return this.frame?.motionFrame ?? NO_MOTION;
  }

  /** On the WebGPU frame: puts the renderer's target and outputs back to the canvas's before anything else draws this frame (see `GpuFrame.clean`). */
  clean(): void {
    this.frame?.clean();
  }

  /** Follow the renderer's drawing-buffer size (canvas size × pixel ratio). */
  setSize(): void {
    this.renderer.getDrawingBufferSize(_size);
    this.width = Math.max(1, _size.x);
    this.height = Math.max(1, _size.y);
    this.sceneRT.setSize(this.width, this.height);
    let w = this.width;
    let h = this.height;
    for (const m of this.mips) {
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
      m.setSize(w, h);
    }
  }

  /**
   * Link every program the chain can draw (async where the driver allows) so a tier switch never compiles:
   * `scene` for both outputs (this HDR target at low / high, the canvas at off), each pass, each tier's
   * composite. `offscreen` scenes draw into other render targets (the mark map), which share the HDR programs.
   */
  warm(scene: THREE.Scene, camera: THREE.Camera, offscreen: readonly (readonly [THREE.Object3D, THREE.Camera])[]): Promise<unknown> {
    const r = this.gl;
    const prev = r.getRenderTarget();
    const jobs: Promise<unknown>[] = [];
    r.setRenderTarget(this.sceneRT);
    jobs.push(r.compileAsync(scene, camera));
    for (const [root, cam] of offscreen) jobs.push(r.compileAsync(root, cam));
    for (const m of [this.down, this.downPre, this.up]) jobs.push(this.compilePass(m));
    r.setRenderTarget(null);
    jobs.push(r.compileAsync(scene, camera));
    for (const m of Object.values(this.composites)) jobs.push(this.compilePass(m));
    r.setRenderTarget(prev);
    return Promise.all(jobs);
  }

  /** Link `root` for this HDR target alone, lit as `scene` lights it: for what draws only at the post tiers (the car finish), whose canvas twin never draws. */
  warmHdr(root: THREE.Object3D, camera: THREE.Camera, scene: THREE.Scene): Promise<unknown> {
    return this.compileFor(this.sceneRT, root, camera, scene);
  }

  /** Link `root` for both outputs, lit as `scene` lights it. */
  warmOutputs(root: THREE.Object3D, camera: THREE.Camera, scene: THREE.Scene): Promise<unknown> {
    return Promise.all([this.compileFor(this.sceneRT, root, camera, scene), this.compileFor(null, root, camera, scene)]);
  }

  private compileFor(target: THREE.WebGLRenderTarget | null, root: THREE.Object3D, camera: THREE.Camera, scene: THREE.Scene): Promise<unknown> {
    const r = this.gl;
    const prev = r.getRenderTarget();
    r.setRenderTarget(target);
    const job = r.compileAsync(root, camera, scene);
    r.setRenderTarget(prev);
    return job;
  }

  /**
   * Draws every pass of the chain once, to nothing (the caller holds a zero scissor on the canvas): each bloom target gets its storage and each
   * pass its first-draw link check and uniform lookup here, under the boot veil, not in the frame a tier with the chain is first picked
   * (measured in a browser on a software GL: that frame took 330-690 ms to draw at Low and High, a hundred ms of it the passes' first draw).
   */
  prime(): void {
    const source = this.sceneRT.texture;
    for (const pass of [this.downPre, this.down, this.up]) {
      pass.uniforms.tSrc!.value = source;
      (pass.uniforms.uTexel!.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
    }
    for (let i = 0; i < this.mips.length; i++) this.blit(i === 0 ? this.downPre : this.down, this.mips[i]!);
    this.blit(this.up, this.mips[0]!);
    for (const composite of Object.values(this.composites)) {
      composite.uniforms.tScene!.value = source;
      composite.uniforms.tBloom!.value = this.mips[0]!.texture;
      this.blit(composite, null);
    }
  }

  /** `dt`: the frame's wall seconds, for the strengths' ease after a tier switch. */
  render(scene: THREE.Scene, camera: THREE.Camera, dt: number): void {
    if (this.frame !== null) {
      this.drawOnWebGpu(this.frame, scene, camera, dt);
      lapPart(PART.main);
      return;
    }
    const r = this.gl;
    if (this.tierNow === "off" || this.tierNow === "minimal") {
      r.render(scene, camera);
      lapPart(PART.main);
      return;
    }
    const spec = TIER[this.tierNow];
    r.setRenderTarget(this.sceneRT);
    r.render(scene, camera);
    lapPart(PART.main);

    const mips = this.mips;
    const end = spec.mip0 + spec.mips;
    let src: THREE.Texture = this.sceneRT.texture;
    let sw = this.width;
    let sh = this.height;
    for (let i = spec.mip0; i < end; i++) {
      const m = i === spec.mip0 ? this.downPre : this.down;
      m.uniforms.tSrc!.value = src;
      (m.uniforms.uTexel!.value as THREE.Vector2).set(1 / sw, 1 / sh);
      this.blit(m, mips[i]!);
      src = mips[i]!.texture;
      sw = mips[i]!.width;
      sh = mips[i]!.height;
    }
    const ac = r.autoClear;
    r.autoClear = false;
    for (let i = end - 1; i > spec.mip0; i--) {
      this.up.uniforms.tSrc!.value = mips[i]!.texture;
      (this.up.uniforms.uTexel!.value as THREE.Vector2).set(1 / mips[i]!.width, 1 / mips[i]!.height);
      this.blit(this.up, mips[i - 1]!);
    }
    r.autoClear = ac;

    const composite = this.composites[this.tierNow];
    // A tier switch eases the chain's strengths in (`FADE_RATE`), never a cut: no second scene target, so a phone pays nothing.
    this.fade = easeFade(this.fade, dt);
    this.grain += (spec.grain - this.grain) * (1 - Math.exp(-dt * FADE_RATE));
    const k = this.fade;
    const u = composite.uniforms;
    u.tScene!.value = this.sceneRT.texture;
    u.tBloom!.value = mips[spec.mip0]!.texture;
    u.uBloom!.value = GRADE.bloom * k;
    u.uVignette!.value = GRADE.vignette * k;
    u.uSat!.value = this.saturationNow(k);
    u.uContrast!.value = GRADE.contrast * k;
    u.uGrade!.value = k;
    u.uGrain!.value = this.grain;
    u.uFlash!.value = this.flash;
    u.uPunch!.value = this.punch;
    u.uRadial!.value = Math.min(1, Math.max(0, this.radial)) * k * BOOST_ZOOM_CAP;
    u.uSenses!.value = this.senses;
    u.uLetterbox!.value = this.letterbox;
    u.uCel!.value = this.cel;
    u.uDots!.value = this.dots;
    u.uHatch!.value = this.hatch;
    u.uPhase!.value = (u.uPhase!.value as number + GOLDEN) % 1;
    this.blit(composite, null);
    lapPart(PART.post);
  }

  /** The grade's saturation while the chain is `fade` (0 to 1) of the way in, less what the senses and a hurried city take of it. */
  private saturationNow(fade: number): number {
    return (1 + (GRADE.saturation - 1) * fade) * (1 - SENSES_PALE * this.senses) * (this.isWashed ? WASHED : 1);
  }

  /**
   * The WebGPU frame: the post tiers' strengths ease and drive the composite exactly as the GLSL composite's uniforms do (`render`), and the pipeline draws scene, upscale, bloom and composite
   * in one go. The cel, halftone and hatch looks have no node form yet.
   */
  private drawOnWebGpu(frame: GpuFrame, scene: THREE.Scene, camera: THREE.Camera, dt: number): void {
    const kind = postKindOf(this.tierNow);
    frame.setPost(kind);
    if (kind !== "none") {
      const spec = kind === "low" ? TIER.low : TIER.high;
      this.fade = easeFade(this.fade, dt);
      this.grain += (spec.grain - this.grain) * (1 - Math.exp(-dt * FADE_RATE));
      const k = this.fade;
      const drive = frame.drive;
      drive.bloom = GRADE.bloom * k;
      drive.vignette = GRADE.vignette * k;
      drive.saturation = this.saturationNow(k);
      drive.contrast = GRADE.contrast * k;
      drive.grade = k;
      drive.grain = this.grain;
      drive.flash = this.flash;
      drive.punch = this.punch;
      drive.radial = Math.min(1, Math.max(0, this.radial)) * k * BOOST_ZOOM_CAP;
      drive.senses = this.senses;
      drive.letterbox = this.letterbox;
      drive.frameSeconds = dt;
      drive.pace = this.pace;
      drive.center.copy(this.center);
      drive.phase = (drive.phase + GOLDEN) % 1;
      if (this.cel > 0.001 || this.dots > 0.001 || this.hatch > 0.001) notYetOnWebGpu("the cel, halftone and hatch looks");
    }
    frame.draw(scene, camera);
  }

  dispose(): void {
    this.sceneRT.dispose();
    for (const m of this.mips) m.dispose();
    this.quad.geometry.dispose();
    this.down.dispose();
    this.downPre.dispose();
    this.up.dispose();
    this.composites.low.dispose();
    this.composites.high.dispose();
  }

  private compilePass(material: THREE.ShaderMaterial): Promise<unknown> {
    this.quad.material = material;
    return this.gl.compileAsync(this.quad, QUAD_CAMERA);
  }

  private blit(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.gl.setRenderTarget(target);
    this.gl.render(this.quad, QUAD_CAMERA);
  }
}
