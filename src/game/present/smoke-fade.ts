import type * as THREE from "three";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";

/** The WebGPU half of the puffs' fade (`smoke-nodes.ts`). */
export const SMOKE_NODE_PATCH = new NodePatch("smoke-fade");
/** The instance attribute that says how thick each puff is now (0 to 1): three's instance colour carries no alpha. */
export const PUFF_FADE = "puffFade";
/** A puff nearer the eye (m of depth) than `gone` is not seen, and one past `whole` is as thick as it was thrown: with no fade, an eye 2.5 m from a head-on had up to the whole picture gray, with this a fifth of it. */
export const SMOKE_FADE = { gone: 2.5, whole: 4 } as const;

/** Draws each puff of `material` as thick as its `PUFF_FADE`, and thins it as it nears the eye: by the depth in the frame drawn, since a cut moves the camera after the puffs are packed. */
export function fadePuffs(material: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  return patchMaterial(material, {
    glsl: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nattribute float ${PUFF_FADE};`)
        .replace("#include <project_vertex>", `#include <project_vertex>\nvColor.a *= ${PUFF_FADE} * smoothstep(${SMOKE_FADE.gone.toFixed(2)}, ${SMOKE_FADE.whole.toFixed(2)}, -mvPosition.z);`);
    },
    key: (previous) => `${previous()}|smoke-fade`,
    node: SMOKE_NODE_PATCH,
  });
}
