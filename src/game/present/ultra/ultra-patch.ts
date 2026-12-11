import type * as THREE from "three";
import { NodePatch, patchMaterial } from "../../vehicle/material-seam.ts";

/** Where a dressed surface keeps the procedural look it wore before (`Ultra`); present exactly while it is dressed. */
export const ULTRA_SAVED = "ultraSaved";
/** Where a dressed surface keeps how many photograph tiles one UV unit spans (WebGPU: the graph reads it; WebGL tiles with a texture clone's repeat). */
export const ULTRA_REPEAT = "ultraRepeat";

/** The WebGPU half of the photographic surfaces (`ultra-nodes.ts`). */
export const ULTRA_SURFACE_NODE_PATCH = new NodePatch("ultra-surface");

export function isDressed(material: THREE.Material): boolean {
  return material.userData[ULTRA_SAVED] !== undefined;
}

const patched = new WeakSet<THREE.Material>();

/** WebGPU only: gives `material` the photographic tiling graph and a program key of its own while it is dressed. Once a material. */
export function patchUltraSurface(material: THREE.Material): void {
  if (patched.has(material)) return;
  patched.add(material);
  patchMaterial(material, {
    glsl: () => undefined,
    key: (previous) => (isDressed(material) ? `${previous()}|ultra-surface` : previous()),
    node: ULTRA_SURFACE_NODE_PATCH,
  });
}
