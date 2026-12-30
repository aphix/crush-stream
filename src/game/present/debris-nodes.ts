import { attribute, frontFacing, materialColor, select, varying, vec3, vec4 } from "three/tsl";
import { BARE_STEEL, BIT_PAINT, DEBRIS_NODE_PATCH } from "./debris-shape.ts";

/** The bits' paint for WebGPU: the GLSL's. */
export function provideDebrisNodes(): void {
  DEBRIS_NODE_PATCH.provide((node) => {
    node.colorNode = vec4(materialColor.rgb.mul(select(frontFacing, varying(attribute(BIT_PAINT, "vec3")), vec3(...BARE_STEEL))), 1);
  });
}
