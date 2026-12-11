import * as THREE from "three";
import type { NodeMaterial } from "three/webgpu";

/**
 * A patch site's WebGPU half: the node-graph builder for its material, provided once when the WebGPU path boots (`present/webgpu-patches.ts`)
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

/** What `installNodePatches` needs of a WebGPU renderer's node library. */
type NodeLibrary = { fromMaterial: (material: THREE.Material) => NodeMaterial | null };

/** Makes every node material the library builds from a patched material wear that material's node patches. Called once, as the WebGPU renderer is made. */
export function installNodePatches(library: NodeLibrary): void {
  const stock = library.fromMaterial.bind(library);
  library.fromMaterial = (material) => {
    const built = stock(material);
    if (built === null || built === material) return built;
    for (const patch of nodePatches.get(material) ?? []) patch.applyTo(built, material);
    return built;
  };
}
