import type * as THREE from "three";
import type { NodeMaterial } from "three/webgpu";

/**
 * The WebGPU half of a hand-written GLSL `ShaderMaterial`: a builder of its node material, provided once when the WebGPU path boots so the TSL code
 * stays out of the WebGL bundle. A site declares one at module level next to its GLSL and ports its material with `portShader`.
 */
export class ShaderPort {
  readonly name: string;
  private build: ((source: THREE.ShaderMaterial) => NodeMaterial) | null = null;

  constructor(name: string) {
    this.name = name;
  }

  provide(build: (source: THREE.ShaderMaterial) => NodeMaterial): void {
    this.build = build;
  }

  made(source: THREE.ShaderMaterial): NodeMaterial | null {
    return this.build === null ? null : this.build(source);
  }
}

const makers = new WeakMap<THREE.Material, () => NodeMaterial | null>();
const made = new WeakMap<THREE.Material, NodeMaterial>();

/** Declares that `material` has a node form, built by `port`. */
export function portShader<T extends THREE.ShaderMaterial>(material: T, port: ShaderPort): T {
  makers.set(material, () => port.made(material));
  return material;
}

/** The node material of a ported `source` (one per source, built on the first ask); null where it has no port or its port has no builder yet. */
export function nodeFormOf(source: THREE.Material): NodeMaterial | null {
  const have = made.get(source);
  if (have !== undefined) return have;
  const built = makers.get(source)?.() ?? null;
  if (built !== null) made.set(source, built);
  return built;
}
