import * as THREE from "three";
import { detCos, detSin } from "../kernel/physics-core.js";
import { heldItem } from "../world/openworld/held-items.ts";
import { smoothstep } from "./walker-math.ts";

/** What poses bodies: the ragdoll pool's dummies, the crowd or the players drawn as figures. False: nothing draws that body. */
export type Bodies = { partPoint(body: number, part: number, rest: THREE.Vector3, out: THREE.Vector3): unknown };

/** The forearms' parts (`PARTS`): the hand that holds things, and the other. */
const HOLDING = 5;
const OTHER = 3;
/** The middle of a palm as the body stands at rest (m): out from the middle line, and up: past the forearm's box, half way down the drawn hand. */
const PALM_OUT = 0.24;
const PALM_UP = 0.715;

const _rest = new THREE.Vector3();
const _left = new THREE.Vector3();

/** Where the origin of thing `id`'s shape is in the hands of body `body` of `bodies` as it is posed now, facing `yaw`, into `out`: the one place a grip becomes a point. False while nothing draws the body. */
export function palmOf(bodies: Bodies, body: number, id: number, yaw: number, out: THREE.Vector3): boolean {
  const { hands, grip } = heldItem(id);
  if (hands === 1) return bodies.partPoint(body, HOLDING, _rest.set(PALM_OUT - grip[0], PALM_UP + grip[1], grip[2]), out) !== false;
  if (bodies.partPoint(body, HOLDING, _rest.set(PALM_OUT, PALM_UP, 0), out) === false || bodies.partPoint(body, OTHER, _rest.set(-PALM_OUT, PALM_UP, 0), _left) === false) return false;
  out.add(_left).multiplyScalar(0.5);
  out.x += grip[2] * detSin(yaw);
  out.y += grip[1];
  out.z += grip[2] * detCos(yaw);
  return true;
}

/** The parts of a sip or a bite: on its way up until the first, on its way down from the second. */
const UP_BY = 0.25;
const DOWN_FROM = 2 / 3;

/** How near the mouth (0 as it is held, 1 at the lips) a thing is `use` through a sip or a bite (`ActivityPose.use`). */
export function raisedAt(use: number): number {
  return smoothstep(Math.max(0, Math.min(1, use / UP_BY, (1 - use) / (1 - DOWN_FROM))));
}
