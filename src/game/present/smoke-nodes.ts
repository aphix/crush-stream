import { attribute, materialOpacity, positionView, smoothstep, varying } from "three/tsl";
import { PUFF_FADE, SMOKE_FADE, SMOKE_NODE_PATCH } from "./smoke-fade.ts";

/** The puffs' own fade and the one near the eye for WebGPU: the GLSL's, a corner at a time. */
export function provideSmokeNodes(): void {
  SMOKE_NODE_PATCH.provide((node) => {
    node.opacityNode = materialOpacity.mul(varying(attribute(PUFF_FADE, "float").mul(smoothstep(SMOKE_FADE.gone, SMOKE_FADE.whole, positionView.z.negate()))));
  });
}
