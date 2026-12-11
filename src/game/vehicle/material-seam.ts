import type * as THREE from "three";
import type { NodeMaterial } from "three/webgpu";

/**
 * A patch site's WebGPU half: the node-graph builder for its material, provided once when the WebGPU path boots (`present/webgpu-boot.ts`)
 * so the TSL code stays out of the WebGL bundle. A site declares one at module level next to its GLSL.
 */
export class NodePatch {
  readonly name: string;
  private build: ((node: NodeMaterial, source: THREE.Material) => void) | null = null;
  private missingReported = false;

  constructor(name: string) {
    this.name = name;
  }

  provide(build: (node: NodeMaterial, source: THREE.Material) => void): void {
    this.build = build;
  }

  applyTo(node: NodeMaterial, source: THREE.Material): void {
    if (this.build !== null) {
      this.build(node, source);
      return;
    }
    if (this.missingReported) return;
    this.missingReported = true;
    console.warn(`WebGPU path: material patch "${this.name}" has no node graph; its materials draw the stock look`);
  }
}

type CompileHook = THREE.Material["onBeforeCompile"];

/** What one patch site says: the GLSL hook and program key WebGL compiles with, and the node patch WebGPU builds with. */
type MaterialPatch = {
  glsl: CompileHook;
  /** The program key from the key the material had before this patch. */
  key: (previous: () => string) => string;
  node: NodePatch;
};

const nodePatches = new WeakMap<THREE.Material, NodePatch[]>();

/**
 * Patches `material` for both renderers at once: under WebGL its `onBeforeCompile` chains `patch.glsl` after the earlier hook and its program key
 * becomes `patch.key`; under WebGPU `installNodePatches` runs `patch.node` on the node material three builds from it, in the order patched.
 */
export function patchMaterial<T extends THREE.Material>(material: T, patch: MaterialPatch): T {
  const previousHook = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previousHook.call(material, shader, renderer);
    patch.glsl.call(material, shader, renderer);
  };
  material.customProgramCacheKey = () => patch.key(() => previousKey.call(material));
  const patches = nodePatches.get(material);
  if (patches === undefined) nodePatches.set(material, [patch.node]);
  else patches.push(patch.node);
  return material;
}

/** Runs `source`'s node patches, in the order it was patched, on `node`, the node material the WebGPU renderer built from it. A material nobody patched gets none. */
export function applyNodePatches(source: THREE.Material, node: NodeMaterial): void {
  const patches = nodePatches.get(source);
  if (patches === undefined) return;
  for (let at = 0; at < patches.length; at++) patches[at]!.applyTo(node, source);
}
