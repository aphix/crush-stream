import { diffuseColor, mix, varying } from "three/tsl";
import type { NodeMaterial } from "three/webgpu";
import { carLookOf, vertexVec4 } from "../../vehicle/car-look-stack.ts";
import { facadeGlow } from "../draw-nodes.ts";
import { LIGHT_ATTRIBUTE } from "../interiors/interior-pack.ts";
import { GLOW_DAY, GLOW_NIGHT, SIGN_GLOW_NODE_PATCH } from "./feed-sign-art.ts";

/** The lamps and lit letters of the signs shine in their own colour, more by night. */
function signNodes(node: NodeMaterial): void {
  const look = carLookOf(node);
  const glow = varying(vertexVec4(LIGHT_ATTRIBUTE).z);
  look.add(look.emissives, look.beginPatch(), (emissive) => emissive.add(diffuseColor.rgb.mul(glow).mul(mix(GLOW_DAY, GLOW_NIGHT, facadeGlow))));
}

/** Gives the signs' glow its node graph; called with the facades'. */
export function provideSignNodes(): void {
  SIGN_GLOW_NODE_PATCH.provide(signNodes);
}
