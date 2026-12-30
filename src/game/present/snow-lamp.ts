import * as THREE from "three";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";
import { SNOW_HEIGHT_GLSL, SNOW_LOOK, SNOW_RELIEF, SNOW_ROAD, SNOW_SHADE, SNOW_SURFACE_GLSL } from "../vehicle/snow-relief.ts";
import { glslFloat } from "../vehicle/car-finish.ts";
import { ACORN_LAMP } from "../world/street-kit.ts";
import { readSnowTracks } from "./engine-marks.ts";

/**
 * A lamp's pool is a picture of light laid over the ground, so what the snow does to light has to be done to it too: it falls from the lamp over the picture's middle on the snow's
 * own height (`snow-relief.ts`), prints and all. The snow's part is in its program only while snow lies with relief (`lampsOnSnow`): else it is the program it always was.
 */

/** The WebGPU half (`snow-lamp-nodes.ts`). */
export const SNOW_LAMP_NODE_PATCH = new NodePatch("snow-lamp");

/** How the light of a lamp this high (m) falls: a slope toward it gets at most `most` of what flat ground gets, and packed snow gives back this share of what loose snow does. */
export const SNOW_LAMP = { height: ACORN_LAMP.globeCentre, most: 1.5, packed: SNOW_SHADE.packed[1] / SNOW_LOOK.colour[1] } as const;

/** Whether the snow's part is in the programs built now. */
export const SNOW_LAMP_ON = { value: false };

const FALLS_ON_SNOW = /* glsl */ `
{
  float snowShade;
  vec4 snowLies = snowSurface(vSnowWorld, materialSnow, 0.0, snowShade);
  // Where the lamp stands: the picture's middle, by how its coordinates run over the ground.
  mat2 snowGround = mat2(dFdx(vSnowWorld.xz), dFdy(vSnowWorld.xz));
  mat2 snowPicture = mat2(dFdx(vMapUv), dFdy(vMapUv));
  float snowTurns = determinant(snowPicture);
  vec2 snowLamp = abs(snowTurns) < 1e-12 ? vec2(0.0) : snowGround * (inverse(snowPicture) * (0.5 - vMapUv));
  vec3 snowToward = normalize(vec3(snowLamp.x, ${glslFloat(SNOW_LAMP.height)}, snowLamp.y));
  float snowLit = min(${glslFloat(SNOW_LAMP.most)}, max(0.0, dot(normalize(vec3(-snowLies.x, 1.0, -snowLies.y)), snowToward)) / snowToward.y);
  diffuseColor.rgb *= mix(1.0, snowLit * mix(1.0, ${glslFloat(SNOW_LAMP.packed)}, snowLies.w) * (1.0 + snowGlint), snowLies.z) * snowShade;
}`;

/** The pools' materials: the game has one, every lamp's and lit shop front's. */
const pools: THREE.MeshBasicMaterial[] = [];

/** Patches a pool's material. */
export function lampOnSnow<T extends THREE.MeshBasicMaterial>(material: T): T {
  pools.push(material);
  return patchMaterial(material, {
    glsl: (shader) => {
      if (!SNOW_LAMP_ON.value) return;
      shader.uniforms.materialSnow = MATERIAL_SNOW;
      shader.uniforms.snowRelief = SNOW_RELIEF;
      shader.uniforms.snowRoad = SNOW_ROAD.lanes;
      shader.uniforms.snowRoadWorn = SNOW_ROAD.worn;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSnowWorld;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvec4 snowWorld = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nsnowWorld = instanceMatrix * snowWorld;\n#endif\nvSnowWorld = (modelMatrix * snowWorld).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vSnowWorld;\nuniform float materialSnow;\nuniform float snowRelief;${SNOW_HEIGHT_GLSL}${SNOW_SURFACE_GLSL}`)
        .replace("#include <map_fragment>", `#include <map_fragment>${FALLS_ON_SNOW}`);
      readSnowTracks(shader);
    },
    key: (previous) => (SNOW_LAMP_ON.value ? `${previous()}|snow-lamp` : previous()),
    node: SNOW_LAMP_NODE_PATCH,
  });
}

/** After the weather's snow or the tier's relief is set: the pools' programs take the snow's part or leave it. */
export function lampsOnSnow(): void {
  const on = MATERIAL_SNOW.value > 0 && SNOW_RELIEF.value > 0;
  if (on === SNOW_LAMP_ON.value) return;
  SNOW_LAMP_ON.value = on;
  for (let at = 0; at < pools.length; at++) pools[at]!.needsUpdate = true;
}
