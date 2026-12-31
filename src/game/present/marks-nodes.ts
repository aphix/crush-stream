import * as THREE from "three";
import { abs, attribute, clamp, diffuseColor, Discard, Fn, float, floor, fract, If, instanceIndex, length, max, min, mix, positionGeometry, positionWorld, reference, select, sin, smoothstep, step, texture, uniform, varying, vec2, vec3, vec4, vertexColor } from "three/tsl";
import { NodeMaterial, type Node } from "three/webgpu";
import { layMapColour, SNOW_TRACKS } from "../vehicle/material-class-nodes.ts";
import type { SnowTracks } from "../vehicle/snow-relief-nodes.ts";
import { carLookOf } from "../vehicle/car-look-stack.ts";
import { STREET } from "../vehicle/street-node.ts";
import { puddleNodes } from "./puddle-nodes.ts";
import { KIND, PAW, PLAIN, SCRAPE, SHOE, SNOW_EDGE, SNOW_MAP_UNIFORMS, SNOW_ON_ATTRIBUTE, SNOW_SIZE_ATTRIBUTE, SNOW_STAMP_PORT, TOUCH_TEXELS, TREAD } from "./snow-tracks.ts";
import { MARK_FADE_PORT, MARK_INK_ATTRIBUTE, MARK_MAP_NODE_PATCH, MARK_STAMP_PORT, MARK_WIPE_PORT, markMapUniforms, SNOW_TRACKS_NODE_PATCH } from "./engine-marks.ts";

/**
 * The WebGPU graphs of the skid-mark map (`engine-marks.ts`): the ground's darkening by the map, and the stamp, fade and wipe draws that fill it.
 * The map is a render target: here its first row is at clip y 1 and is read at uv v 0, so what is read at v is written at clip y 1 - 2v, the other way up from WebGL's.
 */

/** What the marks do to the colour (`applyMarkMap`): rubber's black and its share, the rut's darkening, the torn turf's colour and share. */
const INK = { rubber: [0.004, 0.004, 0.005], rubberShare: 0.95, rutShare: 0.55, turf: [0.075, 0.05, 0.028], turfShare: 0.85 } as const;
/** How much the marks kill of the specular and the diffuse the environment gives: the weights of the channels, and the shares of each term. */
const DARKEN = { rubber: 0.92, rut: 0.5, turf: 0.4, direct: 0.8, diffuse: 0.5 } as const;
/** The stamp's edge fades out from this share of the strip's half width. */
const EDGE_FROM = 0.45;
/** 1 inside a window, 0 outside. */
function within(at: Node<"vec2">): Node<"float"> {
  return step(0, at.x).mul(step(at.x, 1)).mul(step(0, at.y)).mul(step(at.y, 1));
}

/** The wide map's texel at world xz, zero outside the window, and what of the snow it and the fine map (`snow-tracks.ts`) say is pressed. */
function markReader(): { marks: () => Node<"vec4">; tracks: SnowTracks } {
  const map = texture(markMapUniforms.uMarkMap.value);
  const fineMap = texture(SNOW_MAP_UNIFORMS.uSnowMap.value);
  const fineRect = uniform(new THREE.Vector4());
  const texel = uniform(0.1);
  const rect = uniform(new THREE.Vector4());
  // The map is replaced when the tier or the course changes and the window moves every frame: both are read as they stand.
  rect.onFrameUpdate(() => {
    rect.value.copy(markMapUniforms.uMarkRect.value);
    map.value = markMapUniforms.uMarkMap.value;
    fineRect.value.copy(SNOW_MAP_UNIFORMS.uSnowRect.value);
    fineMap.value = SNOW_MAP_UNIFORMS.uSnowMap.value;
    texel.value = SNOW_MAP_UNIFORMS.snowTexel.value;
  });
  const marks = () => map.sample(positionWorld.xz.mul(rect.zw)).mul(within(positionWorld.xz.sub(rect.xy).mul(rect.zw)));
  // A window of no size: there is no fine map.
  const inFine = (at: Node<"vec2">) => within(at.sub(fineRect.xy).mul(fineRect.zw)).mul(step(1e-6, fineRect.z));
  /** How far the fine map is to be gone by at a point: not at all at its window's edge, wholly `SNOW_EDGE` inside it. */
  const known = (at: Node<"vec2">) => {
    const from = at.sub(fineRect.xy).mul(fineRect.zw).toVar();
    const off = min(from, vec2(1).sub(from)).toVar();
    return smoothstep(0, max(1e-6, fineRect.z.mul(SNOW_EDGE)), min(off.x, off.y));
  };
  return {
    marks,
    tracks: {
      trodden: () => marks().a,
      tread: (at, dx, dy) => {
        const fine = fineMap.sample(at.mul(fineRect.zw)).grad(dx.mul(fineRect.zw), dy.mul(fineRect.zw)).toVar();
        const coarse = map.sample(at.mul(rect.zw)).grad(dx.mul(rect.zw), dy.mul(rect.zw)).a.mul(within(at.sub(rect.xy).mul(rect.zw))).toVar();
        const share = known(at).toVar();
        return vec2(mix(coarse, max(fine.x, coarse.mul(float(1).sub(fine.z))), share), fine.y.mul(share));
      },
      touched: (at) => fineMap.sample(at.mul(fineRect.zw)).grad(vec2(texel.mul(TOUCH_TEXELS).mul(fineRect.z), 0), vec2(0, texel.mul(TOUCH_TEXELS).mul(fineRect.w))).z.mul(inFine(at)).greaterThan(0),
      texel,
    },
  };
}

/** What is pressed into the snow, for a graph that is no ground's own. */
export const snowTracksOf = (): SnowTracks => markReader().tracks;

/** The ground darkened by the map: rubber, ruts and torn turf over the colour, and the specular and diffuse the lights give killed where the ink is. */
function markMapNodes(node: NodeMaterial, source: THREE.Material): void {
  node.envNode = STREET.onRoad;
  puddleNodes(node, source);
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const read = markReader();
  const marks = read.marks();
  SNOW_TRACKS.set(node, { ...read.tracks, trodden: () => marks.a });
  // The vertices' own colour lies over the ink, as in the GLSL.
  const coloured = node.vertexColors;
  node.vertexColors = false;
  layMapColour(node, () => {
    const rubbered = mix(diffuseColor.rgb, vec3(...INK.rubber), marks.r.mul(INK.rubberShare));
    const inked = mix(rubbered.mul(float(1).sub(marks.g.mul(INK.rutShare))), vec3(...INK.turf), marks.b.mul(INK.turfShare));
    diffuseColor.rgb.assign(coloured ? inked.mul(vertexColor().rgb) : inked);
  });
  look.add(look.lightsEnds, rank, (builder) => {
    const dark = clamp(marks.r.mul(DARKEN.rubber).add(marks.g.mul(DARKEN.rut)).add(marks.b.mul(DARKEN.turf)), 0, 1);
    const { reflectedLight } = builder.context;
    reflectedLight.indirectSpecular.mulAssign(float(1).sub(dark));
    reflectedLight.directSpecular.mulAssign(float(1).sub(dark.mul(DARKEN.direct)));
    reflectedLight.indirectDiffuse.mulAssign(float(1).sub(dark.mul(DARKEN.diffuse)));
  });
}

/** The draw state the GLSL material carries (additive or subtractive one-one blend, both sides, no depth): copied to the node material. */
function withDrawState(node: NodeMaterial, source: THREE.ShaderMaterial): NodeMaterial {
  node.blending = source.blending;
  node.blendEquation = source.blendEquation;
  node.blendSrc = source.blendSrc;
  node.blendDst = source.blendDst;
  node.blendEquationAlpha = source.blendEquationAlpha;
  node.side = source.side;
  node.depthTest = source.depthTest;
  node.depthWrite = source.depthWrite;
  node.transparent = source.transparent;
  node.forceSinglePass = source.forceSinglePass;
  return node;
}

/**
 * One short quad of ink per wheel stamp: its x z in the position's xy, its edge in z, the ink per vertex; the window spans at most two map periods per axis, and instance i draws period (i & 1, i >> 1) past the window's first.
 * A fragment outside the window is dropped.
 */
function stampMaterial(source: THREE.ShaderMaterial): NodeMaterial {
  const ink = varying(attribute(MARK_INK_ATTRIBUTE, "vec4"));
  const edge = varying(positionGeometry.z);
  return intoWindow(source, positionGeometry.xy, () => ink.mul(float(1).sub(smoothstep(EDGE_FROM, 1, abs(edge)))));
}

/** What `drawn` gives, drawn where the ground (x z) `ground` lies in the map's window. */
function intoWindow(source: THREE.ShaderMaterial, ground: Node<"vec2">, drawn: () => Node<"vec4">): NodeMaterial {
  const rect = reference("value", "vec4", source.uniforms.uRect);
  const inside = varying(ground.sub(rect.xy).mul(rect.zw));
  const period = floor(rect.xy.mul(rect.zw)).add(vec2(float(instanceIndex.bitAnd(1)), float(instanceIndex.shiftRight(1))));
  const material = withDrawState(new NodeMaterial(), source);
  const clip = ground.mul(rect.zw).sub(period).mul(2).sub(1);
  material.vertexNode = vec4(clip.x, clip.y.negate(), 0, 1);
  material.fragmentNode = Fn(() => {
    If(inside.x.lessThan(0).or(inside.y.lessThan(0)).or(inside.x.greaterThanEqual(1)).or(inside.y.greaterThanEqual(1)), () => {
      Discard();
    });
    return drawn();
  })();
  return material;
}

/** `treadAt` of `snow-tracks.ts`: a tyre's strip. */
function treadAt(on: Node<"vec2">, lugged: Node<"float">): Node<"vec2"> {
  const side = abs(on.x);
  const row = fract(on.y.div(TREAD.pitch).add(side.mul(TREAD.lean)));
  const lug = smoothstep(0, 0.14, row).mul(float(1).sub(smoothstep(0.56, 0.7, row))).mul(smoothstep(0.008, 0.02, side));
  const under = float(1).sub(smoothstep(TREAD.half - 0.01, TREAD.half + TREAD.wall, side));
  const crumbs = sin(on.y.mul(23).add(sin(on.y.mul(9.1)).mul(2)).add(step(0, on.x).mul(2.4))).mul(0.3).add(0.7);
  const rim = smoothstep(TREAD.half, TREAD.half + TREAD.crest, side).mul(float(1).sub(smoothstep(TREAD.half + TREAD.brow, TREAD.reach - 0.01, side)));
  return vec2(under.mul(mix(float(TREAD.gap), float(1), lug.mul(lugged))), rim.mul(crumbs));
}

/** How far `on` is out of an oval (its middle, its half sizes), in shares of it. */
function pad([x, z, halfX, halfZ]: readonly [number, number, number, number], on: Node<"vec2">): Node<"float"> {
  return length(on.sub(vec2(x, z)).div(vec2(halfX, halfZ))).sub(1);
}

/** `pawAt` of `snow-tracks.ts`. */
function pawAt(on: Node<"vec2">): Node<"vec2"> {
  const toe = vec2(abs(on.x), on.y);
  const off = min(pad(PAW.pad, on), min(pad(PAW.inner, toe), pad(PAW.outer, toe)));
  return vec2(float(1).sub(smoothstep(-0.2, 0.25, off)), smoothstep(0.1, 0.4, off).mul(float(1).sub(smoothstep(0.5, 1.2, off))).mul(PAW.rim));
}

/** `plainAt` of `snow-tracks.ts`: a box or a round thing. */
function plainAt(on: Node<"vec2">, size: Node<"vec2">, round: Node<"float">): Node<"vec2"> {
  const least = min(size.x, size.y);
  const corner = min(least.mul(PLAIN.corner), PLAIN.soft);
  const past = abs(on).sub(size).add(corner);
  const box = length(max(past, vec2(0))).add(min(max(past.x, past.y), 0)).sub(corner);
  const off = mix(box, length(on.div(max(size, vec2(1e-4)))).sub(1).mul(least), round);
  const under = float(1).sub(smoothstep(min(least.mul(PLAIN.wall), PLAIN.soft).negate(), 0.01, off));
  return vec2(under, smoothstep(0, PLAIN.crest, off).mul(float(1).sub(smoothstep(PLAIN.brow, PLAIN.foot, off))));
}

const scrapeHash = (p: Node<"vec2">): Node<"float"> => fract(sin(p.dot(vec2(12.9898, 78.233))).mul(43758.5453));

function scrapeNoise(p: Node<"vec2">): Node<"float"> {
  const i = floor(p).toVar();
  const t = fract(p);
  const eased = t.mul(t).mul(float(3).sub(t.mul(2))).toVar();
  return mix(mix(scrapeHash(i), scrapeHash(i.add(vec2(1, 0))), eased.x), mix(scrapeHash(i.add(vec2(0, 1))), scrapeHash(i.add(1)), eased.x), eased.y);
}

/** `scrapeAt` of `snow-tracks.ts`: what a thin part's edge scratches. */
function scrapeAt(on: Node<"vec2">, size: Node<"vec2">, ground: Node<"vec2">): Node<"vec2"> {
  const coarse = scrapeNoise(ground.mul(SCRAPE.coarse)).toVar();
  const ragged = coarse.mul(0.65).add(scrapeNoise(ground.mul(SCRAPE.fine)).mul(0.35)).toVar();
  const off = max(abs(on.x).sub(size.x.mul(ragged.mul(SCRAPE.wander).add(SCRAPE.inmost))), abs(on.y).sub(size.y)).toVar();
  const groove = sin(on.x.mul((2 * Math.PI) / SCRAPE.groove).add(coarse.mul(4))).mul(0.5).add(0.5);
  const under = float(1).sub(smoothstep(-SCRAPE.soft, 0.01, off)).mul(mix(float(SCRAPE.shallow), float(SCRAPE.deep), groove.mul(ragged.mul(0.6).add(0.4))));
  return vec2(under, ragged.mul(SCRAPE.rim).mul(smoothstep(0, PLAIN.crest, off)).mul(float(1).sub(smoothstep(PLAIN.brow, PLAIN.foot, off))));
}

/** `shoeAt` of `snow-tracks.ts`: a shoe's print. */
function shoeAt(on: Node<"vec2">): Node<"vec2"> {
  const heel = pad(SHOE.heel, on);
  const ball = pad(SHOE.ball, on);
  const [waistX, waistZ, waistHalfX, waistHalfZ] = SHOE.waist;
  const waist = abs(on.sub(vec2(waistX, waistZ))).sub(vec2(waistHalfX, waistHalfZ));
  const pastWaist = max(waist.x, waist.y);
  const bars = smoothstep(0.1, 0.3, abs(fract(on.y.div(SHOE.bar)).sub(0.5)).mul(2)).mul(0.2).add(0.8);
  const pads = max(float(1).sub(smoothstep(-0.15, 0.2, heel)), float(1).sub(smoothstep(-0.12, 0.12, ball)).mul(bars));
  const sole = max(pads, float(1).sub(smoothstep(-0.006, 0.006, pastWaist)).mul(SHOE.arch));
  const off = min(min(heel.mul(SHOE.heel[2]), ball.mul(SHOE.ball[2])), pastWaist);
  return vec2(sole, smoothstep(0.002, 0.014, off).mul(float(1).sub(smoothstep(0.02, 0.06, off))).mul(smoothstep(0.1, 0.3, on.y).mul(0.45).add(0.55)));
}

/** The fine window's stamp: a tyre's strip or a print, its x z in the position's x and z, where on it a corner is, what it is and its size. */
function snowStampMaterial(source: THREE.ShaderMaterial): NodeMaterial {
  const on = varying(attribute(SNOW_ON_ATTRIBUTE, "vec3"));
  const size = varying(attribute(SNOW_SIZE_ATTRIBUTE, "vec4"));
  const past = (kind: number) => on.z.greaterThan(kind + 0.5);
  const plain = () => plainAt(on.xy, size.xy, step(KIND.box + 0.5, on.z));
  const ground = varying(positionGeometry.xz);
  const patterned = () => select(past(KIND.shoe), pawAt(on.xy), select(past(KIND.tread), shoeAt(on.xy), treadAt(on.xy, on.z)));
  return intoWindow(source, positionGeometry.xz, () => vec4(select(past(KIND.round), scrapeAt(on.xy, size.xy, ground), select(past(KIND.paw), plain(), patterned())).mul(size.z).sub(size.w).max(0), 1, 0));
}

/** A triangle over the whole map (`position` is already in clip space) that draws `amount`: the fade's step, or a wipe's all of it. */
function coverMaterial(source: THREE.ShaderMaterial, amount: Node<"vec4">): NodeMaterial {
  const material = withDrawState(new NodeMaterial(), source);
  material.vertexNode = vec4(positionGeometry.xy, 0, 1);
  material.fragmentNode = amount;
  return material;
}

/** Gives the mark map's ground patch and its stamp, fade and wipe materials their node graphs; called when the WebGPU path boots. */
export function provideMarkNodes(): void {
  MARK_MAP_NODE_PATCH.provide(markMapNodes);
  SNOW_TRACKS_NODE_PATCH.provide((node) => void SNOW_TRACKS.set(node, markReader().tracks));
  MARK_STAMP_PORT.provide(stampMaterial);
  SNOW_STAMP_PORT.provide(snowStampMaterial);
  MARK_FADE_PORT.provide((source) => coverMaterial(source, reference("value", "vec4", source.uniforms.uFade)));
  MARK_WIPE_PORT.provide((source) => coverMaterial(source, vec4(1)));
}
