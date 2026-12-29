import { dot, float, floor, fract, instanceColor, screenCoordinate, vec2 } from "three/tsl";
import { FADE_NODE_PATCH, FADE_NOISE } from "./fade-doors.ts";

/** The fade doors' screen for WebGPU: the GLSL's noise against the instance's red. */
export function provideFadeNodes(): void {
  FADE_NODE_PATCH.provide((node) => {
    const noise = fract(float(FADE_NOISE.scale).mul(fract(dot(floor(screenCoordinate.xy), vec2(...FADE_NOISE.weights)))));
    node.maskNode = noise.lessThan(instanceColor.r);
  });
}
