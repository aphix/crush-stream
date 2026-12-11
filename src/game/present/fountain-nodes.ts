import { attribute, clamp, float, positionGeometry, vec3, vec4, vertexStage } from "three/tsl";
import type { NodeMaterial } from "three/webgpu";
import { GRAVITY } from "../kernel/constants.ts";
import { materialProperty } from "../vehicle/node-parts.ts";
import { FOUNTAIN_NODE_PATCH, JET_FADE_S, SPAN_ATTRIBUTE, VELOCITY_ATTRIBUTE } from "./fountain-system.ts";

/**
 * The sparks' flight as a formula of the fountain clock (`userData.fxTime`, read per material) and each spark's launch: position, fade and the cull of a slot not in flight,
 * as the GLSL. Three draws a `Points` as one-pixel primitives on WebGPU, so the dot's size and texture are not carried over.
 */
function sparkNodes(node: NodeMaterial): void {
  const velocity = attribute(VELOCITY_ATTRIBUTE, "vec3");
  const span = attribute(SPAN_ATTRIBUTE, "vec2");
  const age = materialProperty("userData.fxTime", "float").sub(span.x);
  const fade = vertexStage(clamp(span.y.sub(age).div(JET_FADE_S), 0, 1));
  const inFlight = vertexStage(age.greaterThanEqual(0).and(age.lessThan(span.y)).select(float(1), float(0)));
  node.positionNode = positionGeometry.add(velocity.mul(age)).sub(vec3(0, age.mul(age).mul(GRAVITY / 2), 0));
  node.colorNode = vec4(materialProperty("color", "color").mul(fade), 1);
  node.maskNode = inFlight.greaterThan(0.5);
}

/** Gives the spark patch its node graph; called when the WebGPU path boots. */
export function provideFountainNodes(): void {
  FOUNTAIN_NODE_PATCH.provide(sparkNodes);
}
