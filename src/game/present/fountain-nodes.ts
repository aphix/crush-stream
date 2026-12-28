import { attribute, clamp, materialColor, select, vec3, vec4, vertexStage } from "three/tsl";
import { type NodeMaterial, SpriteNodeMaterial } from "three/webgpu";
import { GRAVITY } from "../kernel/constants.ts";
import { materialProperty } from "../vehicle/node-parts.ts";
import { FOUNTAIN_NODE_PATCH, JET_FADE_S, SPAN_ATTRIBUTE, VELOCITY_ATTRIBUTE } from "./fountain-system.ts";
import { POINT_AT } from "./point-quad-nodes.ts";

/**
 * The sparks' flight as a formula of the fountain clock (`userData.fxTime`, read per material) and each spark's launch: position and fade as the GLSL's, on the quads that stand for the points
 * (`point-quad-nodes.ts`). The quad of a slot not in flight has no size.
 */
function sparkNodes(node: NodeMaterial): void {
  if (!(node instanceof SpriteNodeMaterial)) throw new Error("a fountain's sparks are drawn as quads on WebGPU");
  const velocity = attribute(VELOCITY_ATTRIBUTE, "vec3");
  const span = attribute(SPAN_ATTRIBUTE, "vec2");
  const age = materialProperty("userData.fxTime", "float").sub(span.x);
  const fade = vertexStage(clamp(span.y.sub(age).div(JET_FADE_S), 0, 1));
  const sprite = vec4(materialColor);
  node.positionNode = attribute(POINT_AT, "vec3").add(velocity.mul(age)).sub(vec3(0, age.mul(age).mul(GRAVITY / 2), 0));
  node.colorNode = vec4(sprite.rgb.mul(fade), sprite.a);
  node.scaleNode = select(age.greaterThanEqual(0).and(age.lessThan(span.y)), 1, 0);
}

/** Gives the spark patch its node graph; called when the WebGPU path boots. */
export function provideFountainNodes(): void {
  FOUNTAIN_NODE_PATCH.provide(sparkNodes);
}
