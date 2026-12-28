import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";

/** The page's renderer: the WebGL one the game was written for, or three's WebGPU one (the player's Renderer setting). */
export type GameRenderer = THREE.WebGLRenderer | WebGPURenderer;

/** `renderer` as a WebGL renderer; null under WebGPU, where nothing may touch a GL context. */
export function glRendererOf(renderer: GameRenderer): THREE.WebGLRenderer | null {
  return renderer instanceof THREE.WebGLRenderer ? renderer : null;
}
