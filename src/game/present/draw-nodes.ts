import type * as THREE from "three";
import { cross, dFdx, dFdy, float, inverseSqrt, max, normalize, positionView, select, texture } from "three/tsl";
import type { Node } from "three/webgpu";
import { followNumber } from "./lattice-nodes.ts";
import { FACADE_GLOW } from "./facades.ts";

/** How far the windows are lit (0 day, 1 night): the one uniform every building, kit and room graph reads. */
export const facadeGlow = followNumber(FACADE_GLOW);

type DrawFollower<V> = { value: V; onObjectUpdate(callback: (frame: { material: THREE.Material | null }) => void): unknown };
type FrameFollower<V> = { value: V; onFrameUpdate(callback: () => void): unknown };

/**
 * `node` takes what `read` gives for the material being drawn: three shares one compiled shader between materials of a cache key, so
 * what differs per material (its style's textures, its numbers) is read per draw and never baked in. `read` returns undefined for a material it does not know.
 */
export function followDraw<N extends DrawFollower<unknown>>(node: N, read: (material: THREE.Material) => N["value"] | undefined): N {
  node.onObjectUpdate(({ material }) => {
    const next = material === null ? undefined : read(material);
    if (next !== undefined) node.value = next;
  });
  return node;
}

/** `node` takes `read()` once a frame: a shared knob a course swaps (a texture, a frame rectangle). */
export function followFrame<N extends FrameFollower<unknown>>(node: N, read: () => N["value"]): N {
  node.onFrameUpdate(() => {
    node.value = read();
  });
  return node;
}

/** A layered texture read: the texture the material being drawn holds, sampled at `at` in `layer`, with the derivatives `gradient` gives (none: the implicit ones). */
export type LayeredRead = (at: Node<"vec2">, layer: Node<"int">, gradient?: readonly [Node<"vec2">, Node<"vec2">]) => Node<"vec4">;

/** A reader of the array texture `read` finds on the material being drawn (`initial` until then). */
export function layered(initial: THREE.Texture, read: (material: THREE.Material) => THREE.Texture | undefined): LayeredRead {
  const base = texture(initial);
  return (at, layer, gradient) => {
    const sampled = gradient === undefined ? base.sample(at).depth(layer) : base.sample(at).grad(gradient[0], gradient[1]).depth(layer);
    return followDraw(sampled, read);
  };
}

/**
 * The view-space normal `texel` (rgb, 0 to 1) gives over `surface`, in the tangent frame the screen derivatives of `uvNode` make (three's `getTangentFrame`);
 * `scale` weighs its x and y. What three's normal map does for a map whose texture and uv are its own.
 */
export function mapNormal(texel: Node<"vec4">, scale: Node<"float">, uvNode: Node<"vec2">, surface: Node<"vec3">): Node<"vec3"> {
  const q0 = dFdx(positionView);
  const q1 = dFdy(positionView);
  const st0 = dFdx(uvNode);
  const st1 = dFdy(uvNode);
  const q1perp = cross(q1, surface);
  const q0perp = cross(surface, q0);
  const tangent = q1perp.mul(st0.x).add(q0perp.mul(st1.x));
  const bitangent = q1perp.mul(st0.y).add(q0perp.mul(st1.y));
  const determinant = max(tangent.dot(tangent), bitangent.dot(bitangent));
  const unit = select(determinant.equal(0), float(0), inverseSqrt(determinant));
  const mapped = texel.xyz.mul(2).sub(1);
  return normalize(tangent.mul(unit).mul(mapped.x.mul(scale)).add(bitangent.mul(unit).mul(mapped.y.mul(scale))).add(surface.mul(mapped.z)));
}
