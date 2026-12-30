import * as THREE from "three";
import type { FxTier } from "./engine-post.ts";
import { MAT } from "../kernel/material-ids.ts";
import { MATERIAL_ATTRIBUTE } from "../vehicle/material-class.ts";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";

/** The WebGPU halves of the nature material, the leaf material and the leaf shadow depth (`present/nature-nodes.ts`). */
export const NATURE_NODE_PATCH = new NodePatch("nature-material");
export const LEAF_NODE_PATCH = new NodePatch("leaf-material");
export const LEAF_DEPTH_NODE_PATCH = new NodePatch("leaf-shadow-depth");

/**
 * The one material of rocks and bushes, and what every tree's leaf material is built on: the flat-shaded vertex-colour look of `plain` plus a shader chunk that keeps a few reused meshes from reading as copies. Per pixel, from the world
 * position (no textures): a noise tint (fine grain, and a patch-wide warm or cool shift so a clump agrees with itself), dust or moss on the upward faces, and a darkening toward the foot.
 */

/** Fine grain cell (m) and patch cell (m) of the tint noise, and its swing (about 1) in brightness and in warm/cool. */
export const GRAIN_CELL = 1.6;
export const PATCH_CELL = 38;
export const GRAIN_BRIGHT = 0.18;
export const PATCH_HUE = 0.16;
/** Dust (pale, sun-bleached) and moss (green) on a face turned up by `COVER_FROM` to `COVER_TO` of the normal's y, the most of the colour it takes on grey stone and on what has a colour of its own, and the noise's share in the edge. Leaves and a bed's bare soil take none, by their class: pale dust doubles a dark green's brightness. */
export const DUST = [0.66, 0.58, 0.44] as const;
export const MOSS = [0.3, 0.42, 0.18] as const;
export const COVER_FROM = 0.55;
export const COVER_TO = 0.9;
export const COVER_STONE = 0.6;
export const COVER_LEAF = 0.18;
export const COVER_BREAKUP = 0.5;
/** Object-space height (m) over which the foot darkens: from `AO_FROM` (a rock's buried base) to `AO_TO`, down to this share of the colour. */
export const AO_FROM = -0.25;
export const AO_TO = 1.4;
export const AO_FLOOR = 0.6;

/** 1 where the tier draws the detail (the tint noise and the cover), 0 for the plain look: Low and under skip the noise and cover and add only the foot's shade. */
export const NATURE_LOOK = { value: 1 };

export function setNatureTier(tier: FxTier): void {
  NATURE_LOOK.value = tier === "high" || tier === "ultra" ? 1 : 0;
}

const vec3 = (rgb: readonly number[]): string => `vec3(${rgb.map((n) => n.toFixed(3)).join(", ")})`;

const NATURE_VERTEX = /* glsl */ `
#ifdef USE_INSTANCING
vec4 natureAt = instanceMatrix * vec4(transformed, 1.0);
#else
vec4 natureAt = vec4(transformed, 1.0);
#endif
vNatureWorld = (modelMatrix * natureAt).xyz;
vNatureHeight = transformed.y;`;

const NATURE_FRAGMENT = /* glsl */ `
float natureShade = mix(${AO_FLOOR.toFixed(2)}, 1.0, smoothstep(${AO_FROM.toFixed(2)}, ${AO_TO.toFixed(2)}, vNatureHeight));
if (uNatureLook > 0.5) {
  vec3 natureUp = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  vec3 natureAxis = pow(abs(natureUp), vec3(4.0));
  natureAxis /= natureAxis.x + natureAxis.y + natureAxis.z;
  float natureGrain = natureAxis.x * natureNoise(vNatureWorld.zy / ${GRAIN_CELL.toFixed(2)}) + natureAxis.y * natureNoise(vNatureWorld.xz / ${GRAIN_CELL.toFixed(2)}) + natureAxis.z * natureNoise(vNatureWorld.xy / ${GRAIN_CELL.toFixed(2)});
  float naturePatch = natureNoise(vNatureWorld.xz / ${PATCH_CELL.toFixed(1)});
  diffuseColor.rgb *= (1.0 + ${GRAIN_BRIGHT.toFixed(2)} * (natureGrain - 0.5)) * vec3(1.0 + ${PATCH_HUE.toFixed(2)} * (naturePatch - 0.5), 1.0, 1.0 - ${PATCH_HUE.toFixed(2)} * (naturePatch - 0.5));
  float natureChroma = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b);
  float natureCover = smoothstep(${COVER_FROM.toFixed(2)}, ${COVER_TO.toFixed(2)}, natureUp.y + ${COVER_BREAKUP.toFixed(2)} * (natureGrain - 0.5)) * mix(${COVER_STONE.toFixed(2)}, ${COVER_LEAF.toFixed(2)}, smoothstep(0.04, 0.16, natureChroma));
  if (int(vMaterialAttribute + 0.5) == ${MAT.CONIFER_FOLIAGE} || int(vMaterialAttribute + 0.5) == ${MAT.HAY}) natureCover = 0.0;
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(${vec3(DUST)}, ${vec3(MOSS)}, smoothstep(0.4, 0.6, naturePatch)) * (0.7 + 0.6 * natureGrain), natureCover);
}
diffuseColor.rgb *= natureShade;`;

/** The second multiplier of the nature hash, not the ground hashes' (`0xc2b2ae35`): another one is another pattern, and dust lies where moss did. */
export const NATURE_HASH_SECOND = 3266489917;

const NATURE_NOISE = /* glsl */ `
float natureHash(ivec2 p) {
  uint x = uint(p.x * 7919 + p.y) ^ 2654435769u;
  x *= 2246822507u;
  x ^= x >> 13u;
  x *= ${NATURE_HASH_SECOND}u;
  x ^= x >> 16u;
  return float(x) / 4294967296.0;
}
float natureNoise(vec2 p) {
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  ivec2 i = ivec2(floor(p));
  return mix(mix(natureHash(i), natureHash(i + ivec2(1, 0)), f.x), mix(natureHash(i + ivec2(0, 1)), natureHash(i + ivec2(1, 1)), f.x), f.y);
}`;

/** Rocks and bushes in this one class so a `clone()` (the track art's per-draw-kind copies) keeps the patch: the hook is installed by the constructor, which `copy` does not touch. */
export class NatureMaterial extends THREE.MeshStandardMaterial {
  constructor() {
    super({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0.05 });
    patchMaterial(this, {
      glsl: (shader) => {
        shader.uniforms.uNatureLook = NATURE_LOOK;
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vNatureWorld;\nvarying float vNatureHeight;")
          .replace("#include <begin_vertex>", `#include <begin_vertex>${NATURE_VERTEX}`);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", `#include <common>\nvarying vec3 vNatureWorld;\nvarying float vNatureHeight;\nuniform float uNatureLook;${NATURE_NOISE}`)
          .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>${NATURE_FRAGMENT}`);
      },
      key: () => "nature-look",
      node: NATURE_NODE_PATCH,
    });
  }
}

/** Leaves (a vertex class of `MAT.CONIFER_FOLIAGE`) clump in cells this size (m), darkest to brightest by these shares. */
export const LEAF_CELL = 0.42;
export const LEAF_DARK = 0.7;
export const LEAF_BRIGHT = 1.15;
/** Bark flakes: patches this wide and tall (m), their edge over this band of the noise (0 to 1), and what the bark's colour is multiplied by inside one and between them. */
export const BARK_FLAKE = { across: 0.2, tall: 0.42, from: 0.42, to: 0.58, dark: [0.66, 0.7, 0.62], light: [1.14, 1.12, 1.1] } as const;
/** A leaf card's atlas cuts it at this alpha. */
export const LEAF_ALPHA_TEST = 0.45;

/** The leaf clump pattern and the bark's flakes at a world point (0-1), each value noise over two planes; the flakes' two stand upright and cross, so one of them runs round every side of a trunk. Needs `natureNoise`. */
const LEAF_FUNCTIONS = /* glsl */ `
float leafClumpAt(vec3 world) {
  vec3 p = world / ${LEAF_CELL.toFixed(2)};
  return 0.5 * natureNoise(p.xz + 0.71 * p.y) + 0.5 * natureNoise(1.9 * p.zy + 3.1);
}
float barkFlakeAt(vec3 world) {
  vec3 p = world / vec3(${BARK_FLAKE.across.toFixed(2)}, ${BARK_FLAKE.tall.toFixed(2)}, ${BARK_FLAKE.across.toFixed(2)});
  return 0.5 * natureNoise(vec2(p.x + p.z, p.y)) + 0.5 * natureNoise(vec2(p.x - p.z, 1.9 * p.y + 3.1));
}`;

/** Leaf fragments: clumps of light and dark leaves; bark fragments, where the tier draws the detail: flakes. Before the normal's chunks, which lay the snow over them. */
const LEAF_FRAGMENT = /* glsl */ `if (int(vMaterialAttribute + 0.5) == ${MAT.CONIFER_FOLIAGE}) {
  diffuseColor.rgb *= mix(${LEAF_DARK.toFixed(2)}, ${LEAF_BRIGHT.toFixed(2)}, leafClumpAt(vNatureWorld));
} else if (uNatureLook > 0.5 && int(vMaterialAttribute + 0.5) == ${MAT.TREE_BARK}) {
  diffuseColor.rgb *= mix(${vec3(BARK_FLAKE.dark)}, ${vec3(BARK_FLAKE.light)}, smoothstep(${BARK_FLAKE.from.toFixed(2)}, ${BARK_FLAKE.to.toFixed(2)}, barkFlakeAt(vNatureWorld)));
}`;
/** The leaf atlas cuts leaf fragments only: bark, soil and the pit keep full alpha whatever their uv. */
const LEAF_MAP = /* glsl */ `#ifdef USE_MAP
if (int(vMaterialAttribute + 0.5) == ${MAT.CONIFER_FOLIAGE}) diffuseColor *= texture2D(map, vMapUv);
#endif`;
/** A leaf card's bent normal is the same on both faces: only other fragments flip to face the eye. */
const LEAF_NORMAL = THREE.ShaderChunk.normal_fragment_begin.replace("normal *= faceDirection;", `if (int(vMaterialAttribute + 0.5) != ${MAT.CONIFER_FOLIAGE}) normal *= faceDirection;`);

/**
 * The trees' one material, a street's, a course's and the palms': the nature look, smooth-shaded, two-sided, its leaves in clumps of light and dark and cut by the leaf atlas's alpha, so sky and limbs show through.
 * Its shadow is cut the same way (`leafDepth`). Needs the surface tag (`tagMaterial`): the leaf class comes from it.
 */
export class LeafMaterial extends NatureMaterial {
  constructor(map: THREE.Texture | null = null) {
    super();
    this.flatShading = false;
    this.side = THREE.DoubleSide;
    this.map = map;
    this.alphaTest = LEAF_ALPHA_TEST;
    this.alphaToCoverage = true;
    patchMaterial(this, {
      glsl: (shader) => {
        shader.fragmentShader = shader.fragmentShader
          .replace("void main() {", `${LEAF_FUNCTIONS}\nvoid main() {`)
          .replace("#include <map_fragment>", LEAF_MAP)
          .replace("#include <normal_fragment_begin>", `${LEAF_FRAGMENT}\n${LEAF_NORMAL}`);
      },
      key: () => "leaf-look",
      node: LEAF_NODE_PATCH,
    });
  }
}

/** The sun's shadow depth for leaf crowns: the leaf atlas's alpha cuts leaf-class fragments only, so the street's shade is dappled as the crown is. */
const LEAF_DEPTH = new THREE.MeshDepthMaterial();
LEAF_DEPTH.side = THREE.DoubleSide;
LEAF_DEPTH.alphaTest = LEAF_ALPHA_TEST;
patchMaterial(LEAF_DEPTH, {
  glsl: (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nattribute float ${MATERIAL_ATTRIBUTE};\nflat varying float vLeafClass;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvLeafClass = ${MATERIAL_ATTRIBUTE};`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nflat varying float vLeafClass;")
      .replace("#include <map_fragment>", `#ifdef USE_MAP\nif (int(vLeafClass + 0.5) == ${MAT.CONIFER_FOLIAGE}) diffuseColor *= texture2D(map, vMapUv);\n#endif`);
  },
  key: () => "leaf-depth",
  node: LEAF_DEPTH_NODE_PATCH,
});

/** `material`'s sun shadow depth material when it draws leaf crowns (a `LeafMaterial` or a copy of one), else null. */
export function leafDepth(material: THREE.Material): THREE.MeshDepthMaterial | null {
  if (!(material instanceof LeafMaterial)) return null;
  LEAF_DEPTH.map = material.map;
  return LEAF_DEPTH;
}
