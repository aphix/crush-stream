import type * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import type { GameRenderer } from "../present/game-renderer.ts";

/** Which renderer drew a bench: a card records it so a WebGL card and a WebGPU card are never read as one kind. */
export type RendererKind = "webgl" | "webgpu";

/** Whether `renderer` is three's WebGPU one, read off three's own flag so a stand-in without the class counts as WebGL. */
function isWebGpu(renderer: GameRenderer): renderer is WebGPURenderer {
  return "isWebGPURenderer" in renderer;
}

export function rendererKind(renderer: GameRenderer): RendererKind {
  return isWebGpu(renderer) ? "webgpu" : "webgl";
}

/** `renderer` as the WebGL renderer, null under WebGPU: what only a GL context can answer is asked of this. */
export function webglOf(renderer: GameRenderer): THREE.WebGLRenderer | null {
  return isWebGpu(renderer) ? null : renderer;
}

/** Draw calls of the frame so far (after `info.reset`): WebGL's `render.calls`; WebGPU's `render.calls` counts renders since the start, its frame's draws are `drawCalls`. */
export function frameCalls(renderer: GameRenderer): number {
  return isWebGpu(renderer) ? renderer.info.render.drawCalls : renderer.info.render.calls;
}

/** The programs the renderer holds: the GL program list, or WebGPU's count of active programs. */
export function programCount(renderer: GameRenderer): number {
  return isWebGpu(renderer) ? renderer.info.memory.programs : (renderer.info.programs?.length ?? 0);
}
