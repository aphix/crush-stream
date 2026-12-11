import { diffuseColor, float, mix, varying } from "three/tsl";
import type { NodeMaterial } from "three/webgpu";
import { vertexVec4 } from "../../vehicle/car-look-stack.ts";
import { facadeGlow } from "../draw-nodes.ts";
import { DAY_SKY_GAIN, LAMP_DAY, LAMP_ROOM_DAY } from "./interior-constants.ts";
import { INTERIOR_GLOW_NODE_PATCH, INTERIOR_SOLID_NODE_PATCH } from "./interior-art.ts";
import { LIGHT_ATTRIBUTE } from "./interior-pack.ts";

/** How far the sky's daylight is held back at full night. */
const NIGHT_SKY_CUT = 0.92;

/** A room's surfaces: each corner's colour times its baked lamp light (by day a share of it, by night all) plus its baked daylight (fading out at night). */
function solidNodes(node: NodeMaterial): void {
  const light = varying(vertexVec4(LIGHT_ATTRIBUTE));
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    const lamps = light.rgb.mul(mix(float(LAMP_ROOM_DAY), float(1), facadeGlow));
    const sky = light.a.mul(DAY_SKY_GAIN).mul(float(1).sub(facadeGlow.mul(NIGHT_SKY_CUT)));
    diffuseColor.rgb.mulAssign(lamps.add(sky));
  };
}

/** The lamps and screens: dim by day, full at night. */
function glowNodes(node: NodeMaterial): void {
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    diffuseColor.rgb.mulAssign(mix(float(LAMP_DAY), float(1), facadeGlow));
  };
}

/** Gives the room materials their node graphs; called with the facades'. */
export function provideInteriorNodes(): void {
  INTERIOR_SOLID_NODE_PATCH.provide(solidNodes);
  INTERIOR_GLOW_NODE_PATCH.provide(glowNodes);
}
