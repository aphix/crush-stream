import * as THREE from "three";
import { abs, attribute, clamp, Discard, Fn, float, floor, If, instanceIndex, mix, positionGeometry, positionWorld, reference, smoothstep, step, texture, uniform, varying, vec2, vec3, vec4 } from "three/tsl";
import { NodeMaterial, type Node } from "three/webgpu";
import { SNOW_TRODDEN } from "../vehicle/material-class-nodes.ts";
import { carLookOf } from "../vehicle/car-look-stack.ts";
import { STREET } from "../vehicle/street-node.ts";
import { puddleNodes } from "./puddle-nodes.ts";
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
/** Reads the mark map's texel at world xz, zero outside the window. */
function markReader(): () => Node<"vec4"> {
  const map = texture(markMapUniforms.uMarkMap.value);
  const rect = uniform(new THREE.Vector4());
  // The map is replaced when the tier or the course changes and the window moves every frame: both are read as they stand.
  rect.onFrameUpdate(() => {
    rect.value.copy(markMapUniforms.uMarkRect.value);
    map.value = markMapUniforms.uMarkMap.value;
  });
  return () => {
    const world = positionWorld.xz;
    const inside = world.sub(rect.xy).mul(rect.zw);
    const within = step(0, inside.x).mul(step(inside.x, 1)).mul(step(0, inside.y)).mul(step(inside.y, 1));
    return map.sample(world.mul(rect.zw)).mul(within);
  };
}

/** The ground darkened by the map: rubber, ruts and torn turf over the colour, and the specular and diffuse the lights give killed where the ink is. */
function markMapNodes(node: NodeMaterial, source: THREE.Material): void {
  node.envNode = STREET.onRoad;
  puddleNodes(node, source);
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const marks = markReader()();
  SNOW_TRODDEN.set(node, () => marks.a);
  look.add(look.mapColours, rank, (colour) => {
    const rubbered = mix(colour, vec3(...INK.rubber), marks.r.mul(INK.rubberShare));
    return mix(rubbered.mul(float(1).sub(marks.g.mul(INK.rutShare))), vec3(...INK.turf), marks.b.mul(INK.turfShare));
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
  const rect = reference("value", "vec4", source.uniforms.uRect);
  const ink = varying(attribute(MARK_INK_ATTRIBUTE, "vec4"));
  const edge = varying(positionGeometry.z);
  const inside = varying(positionGeometry.xy.sub(rect.xy).mul(rect.zw));
  const period = floor(rect.xy.mul(rect.zw)).add(vec2(float(instanceIndex.bitAnd(1)), float(instanceIndex.shiftRight(1))));
  const material = withDrawState(new NodeMaterial(), source);
  const clip = positionGeometry.xy.mul(rect.zw).sub(period).mul(2).sub(1);
  material.vertexNode = vec4(clip.x, clip.y.negate(), 0, 1);
  material.fragmentNode = Fn(() => {
    If(inside.x.lessThan(0).or(inside.y.lessThan(0)).or(inside.x.greaterThanEqual(1)).or(inside.y.greaterThanEqual(1)), () => {
      Discard();
    });
    return ink.mul(float(1).sub(smoothstep(EDGE_FROM, 1, abs(edge))));
  })();
  return material;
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
  SNOW_TRACKS_NODE_PATCH.provide((node) => {
    const read = markReader();
    SNOW_TRODDEN.set(node, () => read().a);
  });
  MARK_STAMP_PORT.provide(stampMaterial);
  MARK_FADE_PORT.provide((source) => coverMaterial(source, reference("value", "vec4", source.uniforms.uFade)));
  MARK_WIPE_PORT.provide((source) => coverMaterial(source, vec4(1)));
}
