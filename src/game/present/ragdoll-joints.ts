import type { ImpulseJoint, RevoluteImpulseJoint, RigidBody, World } from "@dimforge/rapier3d-simd";
import type { Rapier } from "../kernel/rapier.ts";
import { ANKLE_TOES_DOWN, ANKLE_TOES_UP, jointIn, PERSON, type Rig } from "./ragdoll-body.ts";

/**
 * The dummy's joints and what each may do (a crash-test dummy's neck does not fold into its chest). Rapier 0.19.3 takes
 * real limits in JS on revolute joints (`setLimits`) and, through the raw joint set, on each angular axis of a spherical
 * joint (Euler angles: x pitch, then y twist, then z roll). The solver holds them together with the contacts, so nothing
 * snaps or pops. A limit must stay well clear of ±180°, where the angle wraps: an arm limit at 150° blew dummies up
 * (400 throws: parts at 50–200 m/s) because a hard hit carried the angle over the wrap and the solver saw a 175° error.
 * Elbows and knees are hinges about x, the neck and hips spherical joints with Euler limits, and the shoulders plain
 * spherical joints: any limit on them (Euler angles are no cone round an arm that starts raised) blew up the same way.
 */
const DEG = Math.PI / 180;
/** `RawJointAxis` of the angular axes (the enum is not exported from the package's JS). */
const ANG = [3, 4, 5] as const;
/** Angle limits (rad) of a spherical joint's x, y, z rotation. */
type Euler = readonly [readonly [number, number], readonly [number, number], readonly [number, number]];
/** What a joint may do: bend about x between two angles (rad, growing toward the back, −z), swing within Euler limits, or (null) move freely. */
type Limit = { hinge: readonly [number, number] } | { euler: Euler } | null;

/** An elbow bends forward 120°, a knee back 120°; neither bends the wrong way at all. */
const ELBOW: Limit = { hinge: [-120 * DEG, 0] };
const KNEE: Limit = { hinge: [0, 120 * DEG] };
/** An ankle brings the toes up and down (`ANKLE_TOES_UP`, `ANKLE_TOES_DOWN`); the hinge's angle grows toes down. */
const ANKLE: Limit = { hinge: [-ANKLE_TOES_UP, ANKLE_TOES_DOWN] };
/** Neck: nods 45° either way, tilts 40° to a side (together at most 60°), turns 55°. */
const NECK: Limit = { euler: [[-45 * DEG, 45 * DEG], [-55 * DEG, 55 * DEG], [-40 * DEG, 40 * DEG]] };
/** Hip: a thigh swings forward 35° and back 10°, out 30° and across 5°, and turns 40°. Left and right mirror in roll. */
const HIP_L: Limit = { euler: [[-35 * DEG, 10 * DEG], [-40 * DEG, 40 * DEG], [-30 * DEG, 5 * DEG]] };
const HIP_R: Limit = { euler: [[-35 * DEG, 10 * DEG], [-40 * DEG, 40 * DEG], [-5 * DEG, 30 * DEG]] };
/** `JOINTS` order: neck, shoulder, elbow, shoulder, elbow, hip, knee, hip, knee, ankle, ankle. */
const LIMITS: readonly Limit[] = [NECK, null, ELBOW, null, ELBOW, HIP_L, KNEE, HIP_R, KNEE, ANKLE, ANKLE];
/**
 * The joints whose two parts also touch: the head on the chest (the neck's swing stops where the boxes meet, so the
 * head is never inside) and the arms on the chest (the shoulders have no limit of their own). The head sits `0.1` m
 * above its joint (`PARTS`) so a 45° nod still clears the chest; the thighs, whose boxes meet at the hip joint itself,
 * would stiffen to about 10° if they touched, so the hips keep their limits and no contact.
 */
const TOUCH = [0, 1, 3];
/**
 * Damping (per s) a loose dummy's joints put on their parts' relative spin, a velocity motor aimed at none: a loosened limb stops by its own muscle,
 * not by swinging back on the tumble. Under 2 the range throw rested past its 40 m, at 2–3 some range dummies never lay still, at 5 a 15 m/s throw's knees bent under 30° (lane probe).
 */
const JOINT_GIVE = 4;

/** Build the dummy's joints between `bodies` (`JOINTS` order), `size` times `rig`'s: limits set, contacts between jointed parts on only for `TOUCH`. */
export function joinUp(R: Rapier, world: World, bodies: readonly RigidBody[], size: number, rig: Rig = PERSON): ImpulseJoint[] {
  return rig.joints.map(([a, b], j) => {
    const at = [jointIn(j, a, size, { x: 0, y: 0, z: 0 }, rig), jointIn(j, b, size, { x: 0, y: 0, z: 0 }, rig)] as const;
    const limit = LIMITS[j]!;
    const hinge = limit !== null && "hinge" in limit;
    const joint = world.createImpulseJoint(hinge ? R.JointData.revolute(at[0], at[1], { x: 1, y: 0, z: 0 }) : R.JointData.spherical(at[0], at[1]), bodies[a]!, bodies[b]!, true);
    joint.setContactsEnabled(TOUCH.includes(j));
    if (hinge) (joint as RevoluteImpulseJoint).setLimits(limit.hinge[0], limit.hinge[1]);
    else if (limit !== null) for (const [k, [lo, hi]] of limit.euler.entries()) world.impulseJoints.raw.jointSetLimits(joint.handle, ANG[k]!, lo, hi);
    return joint;
  });
}

/**
 * The dummy's `joints` (`joinUp`'s) give (`JOINT_GIVE`). A motor once set stays a row of the solver's even at no damping (a placed dummy's
 * flick and drops moved), so a slot that was loose has its joints built afresh (`joinUp`) for the next dummy that is not.
 */
export function loosen(world: World, joints: readonly ImpulseJoint[]): void {
  for (const [j, joint] of joints.entries()) {
    const limit = LIMITS[j]!;
    for (const axis of limit !== null && "hinge" in limit ? ANG.slice(0, 1) : ANG) world.impulseJoints.raw.jointConfigureMotorVelocity(joint.handle, axis, 0, JOINT_GIVE);
  }
}

/** Damping (per s) on a thrown driver's neck, hips and shoulder twist and spread while airborne: near a lock, so his launch roll turns him whole instead of flinging his limbs out. */
const BRACE = 1000;
/** `JOINTS` indices of the shoulders, and the axes braced there: twist and spread; their swing (x) stays loose, so the raised arms still come down in front. */
const SHOULDERS = [1, 3];
const SHOULDER_BRACED = ANG.slice(1);

/** A loose dummy's spherical joints held (`BRACE`, `airborne`) or given back their `JOINT_GIVE` (once anything first stops a part of him); elbows and knees stay loose. */
export function brace(world: World, joints: readonly ImpulseJoint[], airborne: boolean): void {
  for (const [j, joint] of joints.entries()) {
    const limit = LIMITS[j]!;
    if (limit !== null && "hinge" in limit) continue;
    for (const axis of SHOULDERS.includes(j) ? SHOULDER_BRACED : ANG) world.impulseJoints.raw.jointConfigureMotorVelocity(joint.handle, axis, 0, airborne ? BRACE : JOINT_GIVE);
  }
}
