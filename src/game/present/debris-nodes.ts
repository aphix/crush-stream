import { attribute, frontFacing, materialColor, positionLocal, select, varying, vec3, vec4 } from "three/tsl";
import { BARE_STEEL, BIT_PAINT, DEBRIS_NODE_PATCH, TORN_SHAPE } from "./debris-shape.ts";

/** The bits' shape and paint for WebGPU: the GLSL's. Its shadow pass draws a caster with this position too. */
export function provideDebrisNodes(): void {
  DEBRIS_NODE_PATCH.provide((node) => {
    const bit = attribute(BIT_PAINT, "vec4");
    // The corners of a strip that is not the bit's all go to one point: nothing is left of it to draw.
    node.positionNode = select(attribute(TORN_SHAPE, "float").sub(bit.w).abs().lessThan(0.5), positionLocal, vec3(0));
    node.colorNode = vec4(materialColor.rgb.mul(select(frontFacing, varying(bit.rgb), vec3(...BARE_STEEL))), 1);
  });
}
