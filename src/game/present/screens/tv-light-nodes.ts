import { dot, exp, float, int, length, max, mix, normalGeometry, positionGeometry, select, uniformArray, varying, vec2, vec4 } from "three/tsl";
import * as THREE from "three";
import type { Node } from "three/webgpu";
import { once } from "../../kernel/scalar.ts";
import { asNode } from "../../vehicle/car-look-stack.ts";
import { facadeGlow } from "../draw-nodes.ts";
import { SCREEN_GLOW } from "./screen-atlas.ts";
import { TV_AHEAD, TV_AT, TV_LAMPS, TV_LIGHTS, TV_NEAR, TV_POWER, TV_ROOM, TV_SLACK, TV_WAY } from "./tv-light.ts";

/** A uniform array of vectors that follows `source`, `stride` numbers each. */
function followed(source: { value: Float32Array }, stride: 3 | 4) {
  const rows = Array.from({ length: source.value.length / stride }, () => new THREE.Vector4());
  const nodes = uniformArray<"vec4">(rows, "vec4");
  nodes.onFrameUpdate(() => {
    for (let at = 0; at < rows.length; at++) rows[at]!.set(source.value[stride * at]!, source.value[stride * at + 1]!, source.value[stride * at + 2]!, stride === 4 ? source.value[stride * at + 3]! : 0);
  });
  return nodes;
}

const shared = once(() => ({ glow: followed(SCREEN_GLOW, 3), at: followed(TV_AT, 4), way: followed(TV_WAY, 4), room: followed(TV_ROOM, 4) }));

/** The light a TV on `channel` throws now. */
export const screenGlowOf = (channel: Node<"float">): Node<"vec3"> => asNode(shared().glow.element(int(channel.add(0.5))), "vec4").xyz;

/** `TV_LIGHT_GLSL`'s `tvLight` at the vertex: the rooms are packed in the world's frame. */
export function tvLight(): Node<"vec4"> {
  const uniforms = shared();
  let sum: Node<"vec4"> = vec4(0);
  for (let tv = 0; tv < TV_LIGHTS; tv++) {
    const [at, way, room] = [uniforms.at, uniforms.way, uniforms.room].map((rows) => asNode(rows.element(int(tv)), "vec4")) as [Node<"vec4">, Node<"vec4">, Node<"vec4">];
    const to = positionGeometry.sub(at.xyz);
    const ahead = dot(to.xz, way.xy);
    const side = dot(to.xz, vec2(way.y.negate(), way.x));
    const past = max(max(max(ahead.negate().sub(0.2), ahead.sub(room.x)), max(room.y.sub(side), side.sub(room.z))), max(way.z.sub(positionGeometry.y), positionGeometry.y.sub(way.w)));
    const away = max(length(to), 0.05);
    const lit = max(0, dot(normalGeometry, to).negate().div(away)).mul(max(0, ahead.div(away)).mul(TV_AHEAD).add(1 - TV_AHEAD)).div(away.mul(away).add(TV_NEAR));
    const glow = asNode(uniforms.glow.element(int(at.w.add(0.5))), "vec4").xyz;
    sum = sum.add(select(at.w.lessThan(0.5).or(past.greaterThan(TV_SLACK)), vec4(0), vec4(glow.mul(lit).mul(TV_POWER), 1)));
  }
  return varying(vec4(float(1).sub(exp(sum.xyz.negate())), sum.w.min(1)));
}

/** `TV_LAMPS_GLSL`. */
export const lampsBy = (inRoom: Node<"float">): Node<"float"> => mix(float(1), float(TV_LAMPS), inRoom.mul(facadeGlow));
