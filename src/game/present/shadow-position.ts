import type * as THREE from "three";
import type { Node } from "three/webgpu";

/**
 * The WebGPU shadow pass ignores `customDepthMaterial` and draws a caster with the position node it finds on the caster's own material (`castShadowPositionNode`).
 * A site whose vertices move in a shader names that node here, next to its GLSL, and the WebGPU boot provides the builder.
 */
export class ShadowPositionPort<Args extends unknown[]> {
  private build: ((...args: Args) => Node<"vec3">) | null = null;

  provide(build: (...args: Args) => Node<"vec3">): void {
    this.build = build;
  }

  /** Gives `material` its shadow position; nothing under WebGL, where no builder is provided. */
  applyTo(material: THREE.Material, ...args: Args): void {
    if (this.build !== null) Reflect.set(material, "castShadowPositionNode", this.build(...args));
  }
}
