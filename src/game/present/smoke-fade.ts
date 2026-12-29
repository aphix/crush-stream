import type * as THREE from "three";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";

/** The WebGPU half of the puffs' fade (`smoke-nodes.ts`). */
export const SMOKE_NODE_PATCH = new NodePatch("smoke-fade");
/** A puff nearer the eye (m of depth) than `gone` is not seen, and one past `whole` is as thick as it was thrown: with no fade, an eye 2.5 m from a head-on had up to the whole picture gray, with this a fifth of it. */
export const SMOKE_FADE = { gone: 2.5, whole: 4 } as const;

/** Thins the puffs `material` draws as they near the eye: by the depth in the frame drawn, since a cut moves the camera after the puffs are packed. */
export function fadeNearEye(material: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  return patchMaterial(material, {
    glsl: (shader) => {
      shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>\nvColor.a *= smoothstep(${SMOKE_FADE.gone.toFixed(2)}, ${SMOKE_FADE.whole.toFixed(2)}, -mvPosition.z);`);
    },
    key: (previous) => `${previous()}|smoke-fade`,
    node: SMOKE_NODE_PATCH,
  });
}
