import { cameraViewMatrix, diffuseColor, dot, float, int, max, mix, normalView, positionViewDirection, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { asNode, type Rgb, type Scalar } from "../vehicle/car-look-stack.ts";
import { PACK, ROOM_LOOK } from "./room-people.ts";

/** `ROOM_LIT_GLSL`'s `roomLit` on the fragment. No `select` for whoever is out of doors, whose share is 0: it would put all that `outdoors` reads into a branch, where a picture is read blurred. */
export function roomLit(outdoors: Rgb, packed: Scalar): Rgb {
  const bits = int(packed.add(0.5));
  const levels = (from: number, wide: number): Node<"float"> => asNode(float(bits.shiftRight(int(from)).bitAnd(int(2 ** wide - 1))).div(2 ** wide - 1), "float");
  const root = vec3(levels(PACK.share, PACK.light), levels(PACK.share + PACK.light, PACK.light), levels(PACK.share + 2 * PACK.light, PACK.light));
  const above = dot(normalView, cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz);
  const form = above.mul(ROOM_LOOK.above).add(1).mul(max(dot(normalView, positionViewDirection), 0).mul(ROOM_LOOK.facing).add(1 - ROOM_LOOK.facing));
  const indoors = diffuseColor.rgb.mul(root).mul(root).mul(ROOM_LOOK.most).mul(form);
  return asNode(mix(outdoors, indoors, levels(0, PACK.share)), "vec3");
}
