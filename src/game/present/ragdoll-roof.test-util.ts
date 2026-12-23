import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { JOINTS, PARTS } from "./ragdoll-body.ts";
import type { CageView } from "./ragdoll-car-view.ts";
import type { Part } from "./ragdoll-pose.test-util.ts";

/** Each limb as its parts out from the torso (`PARTS` indices), named by its side in his own frame. */
const LIMBS = { head: [1], "arm-x": [2, 3], "arm+x": [4, 5], "leg-x": [6, 7, 10], "leg+x": [8, 9, 11] } as const;
export type Limb = keyof typeof LIMBS;
export const LEGS: readonly Limb[] = ["leg-x", "leg+x"];
const PART_NAMES = ["torso", "head", "upperArm-x", "forearm-x", "upperArm+x", "forearm+x", "thigh-x", "shin-x", "thigh+x", "shin+x", "foot-x", "foot+x"] as const;

/** A roof node is a covered one whose top is this near (m) the cage's highest: a windshield's own top edge falls away faster. */
const ROOF_DROP = 0.1;
/** A point is over (or under) the roof only this many nodes in from its edge every way: a limb that goes round the edge crosses nothing. */
const ROOF_EDGE = 2;
/** A limb is read along its bones every this far (m). */
const READ_M = 0.02;

const _turn = new THREE.Quaternion();
const _back = new THREE.Quaternion();

/** The pose car `i`'s body stands in in the dummies' world: its proxy's while it is in it, else its drawn body's. */
function bodyFrame(sys: RagdollSystem, i: number, car: DeformableCar): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
  const proxies = sys["proxies"];
  if (proxies.on[i] !== 1) {
    proxies.frame(i, car);
    return proxies.frames[i]!;
  }
  const body = proxies.carBodies[i]!;
  const p = body.translation();
  const q = body.rotation();
  return { position: new THREE.Vector3(p.x, p.y, p.z), quaternion: new THREE.Quaternion(q.x, q.y, q.z, q.w) };
}

/** The drawn roof's height (m, body frame) at (x, z) as the cage has it; NaN off the roof or within `ROOF_EDGE` nodes of its edge. */
function roofReader(cage: CageView): (x: number, z: number) => number {
  const { top, covered } = cage.fields;
  const { step, nu, nv, u0, v0 } = cage.style;
  let crown = -Infinity;
  for (let n = 0; n < top.length; n++) if (covered[n] === 1 && top[n]! > crown) crown = top[n]!;
  const isRoof = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < nu && j < nv && covered[j * nu + i] === 1 && top[j * nu + i]! >= crown - ROOF_DROP;
  return (x, z) => {
    const i = Math.round((x - u0) / step);
    const j = Math.round((z - v0) / step);
    const inside = isRoof(i, j) && isRoof(i - ROOF_EDGE, j) && isRoof(i + ROOF_EDGE, j) && isRoof(i, j - ROOF_EDGE) && isRoof(i, j + ROOF_EDGE);
    return inside ? top[j * nu + i]! : NaN;
  };
}

/** The bones of `limb` in the car's body frame: the torso's middle, each joint on the way out, and the far end of its last part. */
function bonesOf(limb: Limb, bodies: readonly Part[], toCar: (k: number, x: number, y: number, z: number) => THREE.Vector3): THREE.Vector3[] {
  const points = [toCar(0, 0, 0, 0)];
  const chain = LIMBS[limb];
  for (const k of chain) {
    const [, , jx, jy, jz] = JOINTS.find((joint) => joint[1] === k)!;
    const { c, h } = PARTS[k]!;
    points.push(toCar(k, jx - c[0], jy - c[1], jz - c[2]));
    if (k !== chain[chain.length - 1]) continue;
    const alongZ = h[2] > h[1];
    points.push(alongZ ? toCar(k, 0, 0, h[2]) : toCar(k, 0, c[1] > jy ? h[1] : -h[1], 0));
  }
  return points;
}

/** How much of the limb (m, along its bones) lies past the place it goes through the roof; 0 when it does not. */
function pastRoof(bones: readonly THREE.Vector3[], roof: (x: number, z: number) => number): number {
  let side = 0;
  let past = 0;
  let through = false;
  const at = new THREE.Vector3();
  for (let b = 1; b < bones.length; b++) {
    const length = bones[b]!.distanceTo(bones[b - 1]!);
    const reads = Math.max(1, Math.ceil(length / READ_M));
    for (let r = 1; r <= reads; r++) {
      if (through) {
        past += length / reads;
        continue;
      }
      at.lerpVectors(bones[b - 1]!, bones[b]!, r / reads);
      const now = Math.sign(at.y - roof(at.x, at.z));
      through = side !== 0 && now === -side;
      side = Number.isNaN(now) ? 0 : now;
    }
  }
  return past;
}

/** A loose dummy against his own car: where each part's middle is in the car's body frame, how far (m) it stands over the drawn roof (negative: under it, null: not over or under the roof), and how much of each limb (m) is on the far side of the roof from his torso. */
type DummyPlace = {
  slot: number;
  car: number;
  /** His car's body in the world (m): what a `--camera` about it is given. */
  carAt: [number, number, number];
  age: number;
  /** He passes through his own car still (`Doll.apart`). */
  apart: boolean;
  parts: Record<string, { at: [number, number, number]; overRoof: number | null }>;
  pastRoof: Record<Limb, number>;
};

/** Every dummy out of a car of `cars`, read against that car. */
export function dummyPlaces(sys: RagdollSystem, cars: readonly DeformableCar[]): DummyPlace[] {
  const out: DummyPlace[] = [];
  for (const [slot, doll] of sys["dolls"].entries()) {
    const car = cars[doll.car];
    if (!doll.live || car === undefined) continue;
    const frame = bodyFrame(sys, doll.car, car);
    _back.copy(frame.quaternion).invert();
    const toCar = (k: number, x: number, y: number, z: number): THREE.Vector3 => {
      const p = doll.bodies[k]!.translation();
      const q = doll.bodies[k]!.rotation();
      return new THREE.Vector3(x, y, z).applyQuaternion(_turn.set(q.x, q.y, q.z, q.w)).add(p).sub(frame.position).applyQuaternion(_back);
    };
    const roof = roofReader(car.cage);
    const parts: DummyPlace["parts"] = {};
    for (const [k, name] of PART_NAMES.entries()) {
      const at = toCar(k, 0, 0, 0);
      const over = at.y - roof(at.x, at.z);
      parts[name] = { at: [at.x, at.y, at.z], overRoof: Number.isNaN(over) ? null : over };
    }
    const past = { head: 0, "arm-x": 0, "arm+x": 0, "leg-x": 0, "leg+x": 0 };
    for (const limb of Object.keys(LIMBS) as Limb[]) past[limb] = pastRoof(bonesOf(limb, doll.bodies, toCar), roof);
    out.push({ slot, car: doll.car, carAt: [frame.position.x, frame.position.y, frame.position.z], age: doll.age, apart: doll.apart >= 0, parts, pastRoof: past });
  }
  return out;
}
