import type * as THREE from "three";
import { glslFloat, perturbedNormalGlsl } from "./car-finish.ts";
import { MATERIAL_SNOW } from "./material-class.ts";
import { NodePatch, patchMaterial } from "./material-seam.ts";
import { LATTICE_NOISE_GLSL, SNOW_LOOK, SNOW_TINT } from "./snow-relief.ts";

/** Snow on what stands in it, painted by how much of it has gathered there: no geometry. A car carries its own (`CarSnow`), a stoop what lies on the ground. */

/**
 * How it looks by how much stands there (0 to 1): from `cap[0]` a lumpy cap, whole at `cap[1]` and `high` m thick, its rim `edge` of a full lump wide; under that a film, blown into streaks along
 * a car, at most `dust.most` of it hidden. It lies on what faces the sky by `up` (the normal's up component, none to all).
 */
export const STANDING_SNOW = {
  up: [0.52, 0.86],
  cap: [0.3, 0.85],
  lumps: { broad: 1.9, fine: 6.3, fineShare: 0.35, take: 0.72 },
  edge: 0.14,
  high: 0.045,
  dust: { full: 0.28, across: 13, along: 1.3, from: 0.36, to: 0.82, most: 0.62 },
  /** On glass: what the wipers never reach, this far in from its sides and up from its foot (shares of the pane), and how much stands there. */
  rim: { wide: 0.1, foot: 0.13, holds: 0.8 },
} as const;

/** What the snow stands on: a car's paint, its glass, or the stone, wood and iron of a house. */
type Stands = "paint" | "glass" | "house";

/** The WebGPU halves (`standing-snow-nodes.ts`). */
export const STANDING_SNOW_NODE_PATCHES = { paint: new NodePatch("standing-snow-paint"), glass: new NodePatch("standing-snow-glass"), house: new NodePatch("standing-snow-house") } as const;

/** By this vertex attribute one mesh of many cars' parts has each car's snow (`carrySnow`), in place of the material's one number. */
export const CARRIED_SNOW_ATTRIBUTE = "carriedSnow";
/** Metres of a pane over its uv, about, along it and up it. */
export const PANE_METRES = [1.4, 0.7] as const;

const f = glslFloat;
const tone = (colour: readonly number[]): string => `vec3(${colour.map(f).join(", ")})`;
const { up, cap, lumps, edge, high, dust, rim } = STANDING_SNOW;

const STANDING_PARS = /* glsl */ `
uniform float standingSnow;
uniform float standingRim;
uniform float materialSnow;${LATTICE_NOISE_GLSL}
/** How much of a surface the snow on it hides (x), how thick it is (y, m) and how high among its lumps (z), by a point that goes with the surface (m, z along a car) and how much stands there. */
vec3 snowStanding(vec3 p, float level) {
  float lump = mix(materialNoise(p * ${f(lumps.broad)}), materialNoise(p * ${f(lumps.fine)}), ${f(lumps.fineShare)});
  float lies = smoothstep(${f(cap[0])}, ${f(cap[1])}, level) - ${f(lumps.take)} * lump;
  float film = ${f(dust.most)} * min(1.0, level / ${f(dust.full)}) * smoothstep(${f(dust.from)}, ${f(dust.to)}, materialNoise(p * vec3(${f(dust.across)}, ${f(dust.across)}, ${f(dust.along)})));
  return vec3(max(film, smoothstep(0.0, ${f(edge)}, lies)), ${f(high)} * max(0.0, lies), 1.0 - lump);
}
${perturbedNormalGlsl("standingPerturbedNormal")}`;

/** Whether any can stand there, one value a draw; how much, before the way it faces; the point that goes with the surface; the share of it that holds any. */
const STANDS_ON: Record<Stands, { any: string; level: string; point: string; holds: string }> = {
  paint: {
    any: "standingSnow > 0.0",
    level: "standingSnow",
    point: "vBarePos",
    // None on bare or freshly bent metal, in a well or in the cabin.
    holds: "standingHolds",
  },
  glass: {
    any: "max(standingSnow, standingRim * materialSnow) > 0.0",
    // Whoever sits behind the pane looks out through it: from its back the rim alone.
    level: `max(gl_FrontFacing ? standingSnow : 0.0, standingRim * materialSnow * ${f(rim.holds)} * (1.0 - smoothstep(0.0, 1.0, min(min(vStandingUv.x, 1.0 - vStandingUv.x) / ${f(rim.wide)}, vStandingUv.y / ${f(rim.foot)}))))`,
    point: `vec3(vStandingUv * vec2(${PANE_METRES.map(f).join(", ")}), 0.0).xzy`,
    holds: "1.0",
  },
  house: { any: "materialSnow > 0.0", level: "materialSnow", point: "(cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz)", holds: "1.0" },
};

const PAINT_HOLDS = /* glsl */ `
float standingHolds = (1.0 - bareW) * (1.0 - wellW) * (1.0 - cabinW);
#ifdef PAINT_SCRATCH
standingHolds *= 1.0 - max(dentW, creaseW);
#endif`;

/** After the colour everything else has settled on: `standingK`, how much of it the snow hides and how thick that is. */
const colourOf = (on: Stands): string => /* glsl */ `${on === "paint" ? PAINT_HOLDS : ""}
vec3 standingK = vec3(0.0);
if (${STANDS_ON[on].any}) {
  float standingUp = smoothstep(${f(up[0])}, ${f(up[1])}, dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)));
  float standingLevel = ${STANDS_ON[on].level} * standingUp;
  if (standingLevel > 0.0) standingK = snowStanding(${STANDS_ON[on].point}, standingLevel) * vec3(vec2(${STANDS_ON[on].holds}), 1.0);
  diffuseColor = mix(diffuseColor, vec4(mix(${tone(SNOW_TINT.hollow)}, ${tone(SNOW_TINT.crest)}, smoothstep(${f(SNOW_TINT.span[0])}, ${f(SNOW_TINT.span[1])}, standingK.z)), 1.0), standingK.x);
}`;

const normalOf = (on: Stands): string => /* glsl */ `
if (${STANDS_ON[on].any}) normal = normalize(mix(normal, standingPerturbedNormal(nonPerturbedNormal, vec2(dFdx(standingK.y), dFdy(standingK.y)), faceDirection), standingK.x));`;

/**
 * Snow stands on `material`. `userData.standing` is how much (0 to 1), an object its keeper shares and writes; `userData.standingRim` 1 on a pane with its own uv, whose edges hold some of what
 * lies on the ground. A paint is patched before anything else, so that the snow lies over everything any later patch draws.
 */
export function standSnowOn<T extends THREE.MeshStandardMaterial>(material: T, on: Stands, standing: { value: number } = { value: 0 }): T {
  material.userData.standing = standing;
  material.userData.standingRim = { value: 0 };
  material.userData.snowCarried = false;
  return patchMaterial(material, {
    glsl: (shader) => {
      shader.uniforms.standingSnow = material.userData.standing;
      shader.uniforms.standingRim = material.userData.standingRim;
      shader.uniforms.materialSnow = MATERIAL_SNOW;
      if (on === "glass") {
        shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vStandingUv;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvStandingUv = uv;");
        shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vStandingUv;");
      }
      const carried: unknown = material.userData.snowCarried;
      if (carried === true) {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", `#include <common>\nattribute float ${CARRIED_SNOW_ATTRIBUTE};\nflat varying float vCarriedSnow;`)
          // A part of the lot has no uv: its own points place the lumps.
          .replace("vStandingUv = uv;", `vStandingUv = position.zx / vec2(${PANE_METRES.map(f).join(", ")});`)
          .replace("#include <begin_vertex>", `#include <begin_vertex>\nvCarriedSnow = ${CARRIED_SNOW_ATTRIBUTE};`);
      }
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${carried === true ? STANDING_PARS.replace("uniform float standingSnow;", "flat varying float vCarriedSnow;\n#define standingSnow vCarriedSnow") : STANDING_PARS}\nvoid main() {`)
        .replace("#include <color_fragment>", `#include <color_fragment>${colourOf(on)}`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, ${f(SNOW_LOOK.roughness)}, standingK.x);`)
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - standingK.x;")
        .replace("#include <clearcoat_normal_fragment_maps>", `#include <clearcoat_normal_fragment_maps>${normalOf(on)}`)
        .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= 1.0 - standingK.x;\n#endif")
        .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= 1.0 - ${f(SNOW_LOOK.dulls)} * standingK.x;`);
    },
    key: (previous) => `${previous()}|standing-${on}`,
    node: STANDING_SNOW_NODE_PATCHES[on],
  });
}

/** `material`, a paint or a glass, draws many cars' parts: each vertex says how much stands there (`CARRIED_SNOW_ATTRIBUTE`). Before its first draw. */
export function carrySnow<T extends THREE.MeshStandardMaterial>(material: T): T {
  material.userData.snowCarried = true;
  const own = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${own.call(material)}|carried-snow`;
  return material;
}
