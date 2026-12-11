import { clamp, diffuseColor, dot, float, floor, fract, fwidth, materialEmissive, mix, positionWorld, pow, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { MeshStandardNodeMaterial, type Node, type NodeMaterial } from "three/webgpu";
import { followNumber } from "./lattice-nodes.ts";
import { BASE_SHARE, FADE_FROM, FADE_TO, LOOK, NOISE_CONTRAST, SPEC_BRIGHT, SPEC_MAX, SPEC_POP, SPEED, TILE_M, WATER_AMT, WATER_BLUE, WATER_NODE_PATCH } from "./water-look.ts";

/** The hash's multiplier, and the offset its dot product adds, of the GLSL `wHash`. */
const HASH_SCALE = 0.1031;
const HASH_OFFSET = 33.33;
/** The caustic's own scrolls and warps, the export's rates (times `SPEED`): base scroll, caustic scroll, glint drift. */
const BASE_SCROLL = [-0.071, 0.068] as const;
const CAUSTIC_SCROLL = [-0.166, -0.17] as const;
const GLINT_DRIFT = [0.0375, 0.0467] as const;
const SHALLOW = [0.1, 0.62, 0.95] as const;
const DEEP = [0, 0.3, 0.75] as const;
const GLINT_LENGTH_SCALE = 1.73;
const DISPLACE_SCALE = 0.21;
const GLINT_SCALE = 0.706;
const SPARKLE_SCALE = 0.25;
/** A texture lattice is read three cells to a unit of the export's uv. */
const LATTICE_SCALE = 3;
const SRGB_TO_LINEAR = 2.2;

/** The water clock (s), as the GLSL's `uWaterTime` set from the wall clock each draw. */
const waterClock = uniform(0);
waterClock.onFrameUpdate(() => {
  waterClock.value = performance.now() * 0.001;
});
const cartoonLook = followNumber(LOOK);

/** `wHash` of the GLSL. */
function waterHash(p: Node<"vec2">): Node<"float"> {
  const q = fract(vec3(p.x, p.y, p.x).mul(HASH_SCALE));
  const spread = q.add(dot(q, q.yzx.add(HASH_OFFSET)));
  return fract(spread.x.add(spread.y).mul(spread.z));
}

/** `wNoise` of the GLSL: value noise on the integer lattice, its contrast about 0.5 lowered. */
function waterNoise(p: Node<"vec2">): Node<"float"> {
  const cell = floor(p);
  const local = fract(p);
  const f = local.mul(local).mul(float(3).sub(local.mul(2)));
  const value = mix(mix(waterHash(cell), waterHash(cell.add(vec2(1, 0))), f.x), mix(waterHash(cell.add(vec2(0, 1))), waterHash(cell.add(vec2(1, 1))), f.x), f.y);
  return value.sub(0.5).mul(NOISE_CONTRAST).add(0.5);
}

/** The cartoon base colour and the emissive glints at a ground point, the GLSL's `CARTOON` block. */
function cartoon() {
  const uvw = positionWorld.xz.div(TILE_M);
  const scroll = (rate: readonly [number, number]): Node<"vec2"> => vec2(...rate).mul(waterClock.mul(SPEED));
  const cellPx = fwidth(uvw.x);
  const displacement = waterNoise(uvw.mul(LATTICE_SCALE).add(scroll(BASE_SCROLL)));
  const settled = float(1).sub(smoothstep(FADE_FROM, FADE_TO, cellPx.mul(6)));
  const caustic = mix(float(0.5), waterNoise(uvw.mul(2).add(displacement.mul(DISPLACE_SCALE)).mul(LATTICE_SCALE).add(scroll(CAUSTIC_SCROLL))), settled);
  const base = mix(mix(vec3(...DEEP), vec3(...SHALLOW), smoothstep(0.42, 0.58, caustic)), vec3(...WATER_BLUE), WATER_AMT);
  const sparkle = uvw.mul(GLINT_SCALE * LATTICE_SCALE);
  const drift = scroll(GLINT_DRIFT);
  const product = waterNoise(sparkle.add(drift)).mul(waterNoise(sparkle.sub(drift)));
  const length = product.mul(GLINT_LENGTH_SCALE);
  const cut = length.greaterThan(SPEC_MAX).and(length.lessThan(SPEC_POP)).select(float(0), float(1));
  const darken = clamp(waterNoise(uvw.mul(SPARKLE_SCALE * LATTICE_SCALE).sub(drift.mul(0.5))).mul(3).sub(1), 0, 1);
  const glint = vec3(product.mul(SPEC_BRIGHT).mul(cut).mul(darken).mul(float(1).sub(smoothstep(FADE_FROM, FADE_TO, cellPx.mul(2.1)))));
  return { base: pow(base, vec3(SRGB_TO_LINEAR)), glint };
}

/**
 * The pools' cartoon water: the caustic colour replaces the vertex colour by `BASE_SHARE` and the glints add to the emissive, both only where the tier draws the look (a uniform, so
 * the noise is taken and scaled to nothing on the plain tiers: a branch would put the derivatives in non-uniform flow).
 */
function waterNodes(node: NodeMaterial): void {
  if (!(node instanceof MeshStandardNodeMaterial)) return;
  const { base, glint } = cartoon();
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    diffuseColor.rgb.assign(mix(diffuseColor.rgb, base, cartoonLook.mul(BASE_SHARE)));
  };
  node.emissiveNode = materialEmissive.add(glint.mul(cartoonLook));
}

/** Gives the water patch its node graph; called when the WebGPU path boots. */
export function provideWaterNodes(): void {
  WATER_NODE_PATCH.provide(waterNodes);
}
