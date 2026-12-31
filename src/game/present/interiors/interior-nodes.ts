import { cos, diffuseColor, float, mix, select, varying } from "three/tsl";
import type { NodeMaterial } from "three/webgpu";
import { vertexVec4 } from "../../vehicle/car-look-stack.ts";
import { facadeGlow } from "../draw-nodes.ts";
import { followNumber } from "../lattice-nodes.ts";
import { BEAT_REST, DAY_SKY_GAIN, LAMP_DAY, LAMP_ROOM_DAY } from "./interior-constants.ts";
import { INTERIOR_GLOW_NODE_PATCH, INTERIOR_SOLID_NODE_PATCH, ROOM_BEAT } from "./interior-art.ts";
import { LIGHT_ATTRIBUTE } from "./interior-pack.ts";
import { provideScreenNodes, roomScreen } from "../screens/screen-nodes.ts";
import { lampsBy, tvLight } from "../screens/tv-light-nodes.ts";
import { FIRST_SCREEN } from "./room-screens.ts";

const roomBeat = followNumber(ROOM_BEAT);

/** How far the sky's daylight is held back at full night. */
const NIGHT_SKY_CUT = 0.92;

/** A room's surfaces: each corner's colour times its baked lamp light (by day a share of it, by night all) plus its baked daylight (fading out at night). */
function solidNodes(node: NodeMaterial): void {
  const light = varying(vertexVec4(LIGHT_ATTRIBUTE));
  const tv = tvLight();
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    const lamps = light.rgb.mul(mix(float(LAMP_ROOM_DAY), float(1), facadeGlow)).mul(lampsBy(tv.w));
    const sky = light.a.mul(DAY_SKY_GAIN).mul(float(1).sub(facadeGlow.mul(NIGHT_SKY_CUT)));
    diffuseColor.rgb.mulAssign(lamps.add(sky).add(tv.xyz));
  };
}

/** The lamps and screens (a TV its picture): dim by day, full at night; those that go in time (a phase under 1) swell and fade with the beat. */
function glowNodes(node: NodeMaterial): void {
  const light = vertexVec4(LIGHT_ATTRIBUTE);
  const phase = varying(light).a;
  const inRoom = varying(select(light.z.lessThan(FIRST_SCREEN - 0.5), tvLight().w, float(0)));
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    diffuseColor.rgb.assign(roomScreen(light, diffuseColor.rgb));
    const swell = cos(roomBeat.sub(phase).mul(2 * Math.PI)).mul(0.5).add(0.5);
    const beat = select(phase.greaterThan(0.99), float(1), mix(float(BEAT_REST), float(1), swell.mul(swell)));
    diffuseColor.rgb.mulAssign(mix(float(LAMP_DAY), float(1), facadeGlow).mul(beat).mul(lampsBy(inRoom)));
  };
}

/** Gives the room materials their node graphs; called with the facades'. */
export function provideInteriorNodes(): void {
  INTERIOR_SOLID_NODE_PATCH.provide(solidNodes);
  INTERIOR_GLOW_NODE_PATCH.provide(glowNodes);
  provideScreenNodes();
}
