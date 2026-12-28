import { diffuseColor, mix, varying } from "three/tsl";
import type { NodeMaterial } from "three/webgpu";
import { carLookOf, vertexVec4 } from "../../vehicle/car-look-stack.ts";
import { facadeGlow } from "../draw-nodes.ts";
import { LIGHT_ATTRIBUTE } from "../interiors/interior-pack.ts";
import { followNumber } from "../lattice-nodes.ts";
import { GLOW_DAY, GLOW_NIGHT, SIGN_FLICKER, SIGN_GLOW_NODE_PATCH } from "./feed-sign-art.ts";

const signFlicker = followNumber(SIGN_FLICKER);

/** The lamps, screens and lit letters of the signs shine in their own colour, more by night, a screen unsteadily. */
function signNodes(node: NodeMaterial): void {
  const look = carLookOf(node);
  const light = vertexVec4(LIGHT_ATTRIBUTE);
  const glow = varying(light.z.mul(mix(1, signFlicker, light.w)));
  look.add(look.emissives, look.beginPatch(), (emissive) => emissive.add(diffuseColor.rgb.mul(glow).mul(mix(GLOW_DAY, GLOW_NIGHT, facadeGlow))));
}

/** Gives the signs' glow its node graph; called with the facades'. */
export function provideSignNodes(): void {
  SIGN_GLOW_NODE_PATCH.provide(signNodes);
}
