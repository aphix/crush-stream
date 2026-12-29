import { materialOpacity, positionView, smoothstep, varying } from "three/tsl";
import { SMOKE_FADE, SMOKE_NODE_PATCH } from "./smoke-fade.ts";

/** The puffs' fade near the eye for WebGPU: the GLSL's, a corner at a time. */
export function provideSmokeNodes(): void {
  SMOKE_NODE_PATCH.provide((node) => {
    node.opacityNode = materialOpacity.mul(varying(smoothstep(SMOKE_FADE.gone, SMOKE_FADE.whole, positionView.z.negate())));
  });
}
