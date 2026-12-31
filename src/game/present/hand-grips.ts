import * as THREE from "three";
import { detCos, detSin, sinCosAt } from "../kernel/physics-core.js";
import { HELD, HELD_COUNT, heldItem, isWeapon, PALM_OUT, PALM_UP } from "../world/openworld/held-items.ts";
import { SIP } from "./civilian-anim-rig.ts";
import { HOLDING } from "./hand-close.ts";
import { heldGeometry } from "./held-art.ts";
import { PARTS } from "./ragdoll-body.ts";
import { smoothstep } from "./walker-math.ts";

/** What poses bodies: the ragdoll pool's dummies, the crowd or the players drawn as figures. False: nothing draws that body. */
export type Bodies = {
  partPoint(body: number, part: number, rest: THREE.Vector3, out: THREE.Vector3): unknown;
  /** `DummyMesh.closeHand` and `DummyMesh.palmRest`. */
  closeHand(body: number, id: number, axis: THREE.Vector3): void;
  palmRest(body: number, out: THREE.Vector3): void;
};

/** The other hand's part (`PARTS`). */
const OTHER = 3;
/** The hips' middle is this high (m) in the trunk's part at rest. */
const TRUNK = 0;
const HIPS_UP = 0.84;
/** Somebody nothing draws has his hand this far (m) ahead of him. Tuned by feel. */
const UNSEEN_AHEAD = 0.3;
/** A broom leans this far (rad) from who holds it, its head before his feet. */
const POLE_LEAN = 0.25;
/** A phone that is read lies back this far (rad) from upright, its face up to hers. */
const READ_LEAN = 0.75;
/** Over the lap a controller's own up is this far (rad) from upright, ahead of him: near level, its buttons to his face. */
const LAP_LEAN = 1.1;

const _rest = new THREE.Vector3();
const _left = new THREE.Vector3();
const _at = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _half = new Float64Array(4);
const _quaternion = new Float64Array(4);
const _turn = new THREE.Quaternion();
const _basis = new THREE.Matrix4();
const ONE = new THREE.Vector3(1, 1, 1);

/** Where the origin of thing `id`'s shape is in the hands of body `body` of `bodies` as it is posed now, facing `yaw`, into `out`: the one place a grip becomes a point. False while nothing draws the body. */
export function palmOf(bodies: Bodies, body: number, id: number, yaw: number, out: THREE.Vector3): boolean {
  const { hands, grip } = heldItem(id);
  if (hands === 1) {
    // A weapon's grip is where the man's hand has it in every hand.
    if (isWeapon(id)) _rest.set(PALM_OUT, PALM_UP, 0);
    else bodies.palmRest(body, _rest);
    _rest.x -= grip[0];
    _rest.y += grip[1];
    _rest.z += grip[2];
    return bodies.partPoint(body, HOLDING, _rest, out) !== false;
  }
  if (bodies.partPoint(body, HOLDING, _rest.set(PALM_OUT, PALM_UP, 0), out) === false || bodies.partPoint(body, OTHER, _rest.set(-PALM_OUT, PALM_UP, 0), _left) === false) return false;
  out.add(_left).multiplyScalar(0.5);
  out.x += grip[2] * detSin(yaw);
  out.y += grip[1];
  out.z += grip[2] * detCos(yaw);
  return true;
}

/** The palm of the hand that holds nothing, which has the leash, and the hips' middle of body `body` as posed now, into `palm` and `hips`; false while nothing draws it. */
export function leashHandOf(bodies: Bodies, body: number, palm: THREE.Vector3, hips: THREE.Vector3): boolean {
  return bodies.partPoint(body, OTHER, _rest.set(-PALM_OUT, PALM_UP, 0), palm) !== false && bodies.partPoint(body, TRUNK, _rest.set(0, HIPS_UP, 0), hips) !== false;
}

/** The unit way the arm that holds things points in body `body`, elbow to hand, into `out`; false while nothing draws it. */
export function forearmOf(bodies: Bodies, body: number, out: THREE.Vector3): boolean {
  if (bodies.partPoint(body, HOLDING, _rest.set(PALM_OUT, PALM_UP, 0), out) === false) return false;
  bodies.partPoint(body, HOLDING, _rest.set(PALM_OUT, PARTS[HOLDING].c[1], 0), _left);
  out.sub(_left).normalize();
  return true;
}

/** `palmOf` and `forearmOf` for somebody nothing draws: his hand held out ahead of his torso, which `place` has. */
export function unseenPalm(id: number, place: { x: number; y: number; z: number; heading: number }, palm: THREE.Vector3, forearm: THREE.Vector3): void {
  const { grip } = heldItem(id);
  const sin = detSin(place.heading);
  const cos = detCos(place.heading);
  palm.x = place.x + cos * (PALM_OUT - grip[0]) + sin * UNSEEN_AHEAD;
  palm.y = place.y + PALM_UP + grip[1] - PARTS[0].c[1];
  palm.z = place.z - sin * (PALM_OUT - grip[0]) + cos * UNSEEN_AHEAD;
  forearm.x = sin;
  forearm.y = 0;
  forearm.z = cos;
}

/** How somebody stands who holds a thing: the way he faces (rad), how far through a use of it he is (`ActivityPose.use`), how much of it is not eaten yet (1: whole), and the top (world y) of the table he sits at (`NO_TABLE`: none). Kept by who asks: a double handed across a call is boxed. */
export type Holder = { yaw: number; use: number; left: number; table: number; atBall: boolean };
export const NO_TABLE = -Infinity;

/** A golf club goes down the arm to its ball, not out past the thumb. */
const AT_BALL = [0, -1, 0] as const;

/** The fist round a thing reaches this far (m) under its palm: it rests on the table when the thing is too short to stand in it. */
const FIST = 0.05;

const OVER_TABLE = new Float64Array(HELD_COUNT).fill(NaN);

/** How far (m) over a table the origin of each thing is while a hand has it standing there, thing `id`'s filled in: a double handed back would be boxed for everybody at a table, every frame. */
export function overTable(id: number): Float64Array {
  if (Number.isNaN(OVER_TABLE[id]!)) OVER_TABLE[id] = Math.max(-heldGeometry(id).boundingBox!.min.y, FIST + heldItem(id).grip[1]);
  return OVER_TABLE;
}

/** Food in the hand is eaten down toward the height (m) over the fist where the lips meet it, so every bite does; the last of it is this share of the whole. */
const LIPS_UP = 0.083;
const LAST_BITE = 0.35;
const _size = new THREE.Vector3(1, 1, 1);

/** Thing `id` as it is in the hand of body `body`, who stands as `holder` says, into `out`, the hand closed round it; false while nothing draws the body. */
export function poseHeld(bodies: Bodies, body: number, id: number, holder: Holder, out: THREE.Matrix4): boolean {
  if (!palmOf(bodies, body, id, 0, _at)) return false;
  const { carry, hands, round, finger } = heldItem(id);
  if (carry === "upright") raise(holder);
  if (carry === "ear" || carry === "shouldered" || (carry === "lap" && hands === 1)) turnWithHand(bodies, body, holder.atBall && id === HELD.golfClub ? AT_BALL : heldItem(id).up);
  else {
    // Half the lean (0) and half the way it faces (2), written by branches into an array: a double chosen among them, or handed to three's setters, would be boxed for everybody who holds something, every frame.
    _half[0] = 0;
    _half[2] = holder.yaw / 2;
    if (carry === "upright") _half[0] = (-SIP.tilt * _raised[0]! ** 2) / 2;
    else if (carry === "pole") _half[0] = -POLE_LEAN / 2;
    else if (carry === "lap") _half[0] = LAP_LEAN / 2;
    else if (carry === "read") {
      _half[0] = -READ_LEAN / 2;
      _half[2] = (holder.yaw + Math.PI) / 2;
    }
    sinCosAt(_half, 0);
    sinCosAt(_half, 2);
    // The way he faces, then the lean about his own +x.
    _quaternion[0] = _half[0]! * _half[3]!;
    _quaternion[1] = _half[1]! * _half[2]!;
    _quaternion[2] = -_half[0]! * _half[2]!;
    _quaternion[3] = _half[1]! * _half[3]!;
    _turn.fromArray(_quaternion);
  }
  // Round things have their own up as their axis; what hangs hangs from a bar across the hand.
  if (round > 0) bodies.closeHand(body, id, (carry === "hanging" ? _y.set(0, 0, 1) : _y.set(0, 1, 0)).applyQuaternion(_turn));
  // The arm brings it to within a few centimeters: it stands on the table all the same.
  if (carry === "upright" && holder.table !== NO_TABLE) _at.y += (1 - _raised[0]!) * (holder.table + overTable(id)[id]! - _at.y);
  if (finger === true && holder.left < 1) {
    _size.y = LAST_BITE + (1 - LAST_BITE) * holder.left;
    _y.set(0, 0, 0).y = LIPS_UP * (1 - _size.y);
    _at.add(_y.applyQuaternion(_turn));
    out.compose(_at, _turn, _size);
  } else out.compose(_at, _turn, ONE);
  return true;
}

/** Into `_turn`: the thing's up axis where `up` has it in the hand, its face (+z) away from the palm. */
function turnWithHand(bodies: Bodies, body: number, up: readonly [number, number, number]): void {
  bodies.partPoint(body, HOLDING, _rest.set(PALM_OUT, PALM_UP, 0), _left);
  bodies.partPoint(body, HOLDING, _rest.set(PALM_OUT - up[0], PALM_UP + up[1], up[2]), _y);
  bodies.partPoint(body, HOLDING, _rest.set(PALM_OUT - 1, PALM_UP, 0), _z);
  _y.sub(_left);
  _z.sub(_left);
  _x.crossVectors(_y, _z);
  _turn.setFromRotationMatrix(_basis.makeBasis(_x, _y, _z));
}

/** The parts of a sip or a bite: on its way up until the first, on its way down from the second. */
const UP_BY = 0.25;
const DOWN_FROM = 2 / 3;

/** How near the mouth (0 as it is held, 1 at the lips) a thing is `use` through a sip or a bite (`ActivityPose.use`). */
export function raisedAt(use: number): number {
  return smoothstep(Math.max(0, Math.min(1, use / UP_BY, (1 - use) / (1 - DOWN_FROM))));
}

const _raised = new Float64Array(1);

/** `raisedAt` of what `holder` holds, into `_raised`: neither his double nor the answer is handed across a call, which would box it. */
function raise(holder: Holder): void {
  _raised[0] = raisedAt(holder.use);
}

/** How far through a use of `id` somebody is `seconds` after he began it (`CrowdPoses.use`): 0 once it is over. */
export function throughUse(id: number, seconds: number): number {
  const { useSeconds } = heldItem(id);
  return seconds < useSeconds ? seconds / useSeconds : 0;
}
