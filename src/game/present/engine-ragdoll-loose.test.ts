import { describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { makeCar } from "../contact/crash-scenarios.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { blankEjection, type Ejection } from "../vehicle/ejection.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { ARM, type Doll, JOINTS, PARTS, SHOULDER_Y } from "./ragdoll-body.ts";
import { hinge } from "./ragdoll-pose.test-util.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import type { ReleaseScale } from "./ragdoll-boxes.ts";

const FRAME = 1 / FRAME_HZ;
const DEG = 180 / Math.PI;
/** The window the owner watches a thrown dummy over (s), and how far (deg) from its launch angle an elbow and a knee each must travel in it: a limb that gives, not one that holds the pose he left the seat in. */
const FLIGHT_SECONDS = 1;
const BEND_MIN_DEGREES = 30;
/** How far (m) each forearm's height against the shoulder line must change in that second: arms that swing, not a held pose. */
const FOREARM_TRAVEL_MIN = 0.25;
/** A windshield exit, head first with straight limbs: an elbow and a knee each bend at least `BEND_MIN_DEGREES` and both forearms are below the shoulder line (measured along the torso's up) by this many seconds. */
const ARMS_DOWN_BY_SECONDS = 0.8;
const SHOULDER_LINE = SHOULDER_Y - PARTS[0].c[1];
/** The launch's total linear momentum against the rigid launch it replaces, as a share of it (f32 velocities: 1e-7 each). */
const MOMENTUM_TOLERANCE = 1e-4;
/** How near (m, rad) the launch pose is to the standing dummy laid out at the ejection's torso point and turned (an f32 body position at 300 m). */
const POSE_TOLERANCE = 1e-4;
/** Height (m) the ejections start at: far over the sand, so the first second is all air. */
const START_HEIGHT = 12;
const _q = new THREE.Quaternion();

const AXIS_X = new THREE.Vector3(1, 0, 0);
/** A windshield exit, as ever: head first, 80° from upright toward the exit, chest down, the arms raised over his head. */
const LEAN = new THREE.Quaternion().setFromAxisAngle(AXIS_X, (80 * Math.PI) / 180);
const ARM_OVER = new THREE.Quaternion().setFromAxisAngle(AXIS_X, Math.PI);
/** A door exit: still seated, tipped 0.3 rad toward the right-hand door (about the car's length). */
const SIDE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.3);
/** How far (rad, about the lateral axis) each part is turned from standing as he leaves a door seated, by `PARTS` index: upper arms forward and a little low (1.2 rad from hanging) with the elbows bent 0.8 rad, thighs 30 degrees, shins folded 90 degrees back. */
const SEATED = [0, 0, -1.2, -2, -1.2, -2, -0.5236, 1.0472, -0.5236, 1.0472, 1.0472, 1.0472] as const;

/** Ejections as the sim makes them: head first out of the windshield (80° lean, arms raised) or seated out of a door, somersault 3 rad/s about the shoulder line, his own velocity out of the car on top of the car's. */
const SHOTS: readonly { name: string; exit: Ejection["exit"]; quat: THREE.Quaternion; carVel: THREE.Vector3; rel: THREE.Vector3; spin: THREE.Vector3 }[] = [
  { name: "a car at 15 m/s", exit: "windshield", quat: LEAN, carVel: new THREE.Vector3(0, 0, 15), rel: new THREE.Vector3(0, 3.5, 3), spin: new THREE.Vector3(3, 0, 0) },
  { name: "a wall (the car stopped, he keeps 18 m/s)", exit: "windshield", quat: LEAN, carVel: new THREE.Vector3(0, 0, 0), rel: new THREE.Vector3(0, 3.5, 18), spin: new THREE.Vector3(3, 0, 0) },
  { name: "a car half stopped", exit: "windshield", quat: LEAN, carVel: new THREE.Vector3(0, 0, 8), rel: new THREE.Vector3(0, 3.5, 10), spin: new THREE.Vector3(3, 0, 0) },
  { name: "a side door", exit: "doorR", quat: SIDE, carVel: new THREE.Vector3(10, 0, 0), rel: new THREE.Vector3(3, 3.5, 0), spin: new THREE.Vector3(0, 0, -3) },
];

function ejection(shot: (typeof SHOTS)[number]): Ejection {
  const e = blankEjection();
  e.pos.set(-300, START_HEIGHT, 0);
  e.exit = shot.exit;
  e.quat.copy(shot.quat);
  e.carVel.copy(shot.carVel);
  e.rel.copy(shot.rel);
  e.spin.copy(shot.spin);
  return e;
}

/** A ragdoll system on flat sand with no cars, `shot` thrown out of a car (through `launch`, as the sim does); the doll in slot 0. */
async function thrown(shot: (typeof SHOTS)[number], scale?: ReleaseScale): Promise<{ sys: RagdollSystem; doll: Doll; e: Ejection }> {
  const sys = await flatSystem();
  const e = ejection(shot);
  if (scale) sys.launch(e, [makeCar()], true, scale);
  else sys.launch(e, [makeCar()]);
  return { sys, doll: sys["dolls"][0]!, e };
}

/** What a flight did in its first `FLIGHT_SECONDS`, each against where it was at launch: the farthest either elbow (and either knee) went from its launch angle (deg), and the least over the two forearms of the farthest it went from its launch height against the shoulder line, along the torso's up (m). */
function fly(sys: RagdollSystem, doll: Doll): { elbow: number; knee: number; forearm: number; elbowBend: number; kneeBend: number; armsDownAt: number } {
  const elbows = [[2, 3], [4, 5]] as const;
  const knees = [[6, 7], [8, 9]] as const;
  const up = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const away = new THREE.Vector3();
  const heightOf = (k: number): number => {
    const b = doll.bodies;
    up.set(0, 1, 0).applyQuaternion(q.copy(b[0]!.rotation() as THREE.Quaternion));
    return away.copy(b[k]!.translation() as THREE.Vector3).sub(b[0]!.translation() as THREE.Vector3).dot(up);
  };
  const start = { joint: [...elbows, ...knees].map(([p, c]) => hinge(doll.bodies, p, c) * DEG), forearm: [3, 5].map(heightOf) };
  const far = { joint: [0, 0, 0, 0], forearm: [0, 0] };
  const bend = { elbow: 0, knee: 0, armsDownAt: Infinity };
  for (let f = 1; f <= Math.round(FLIGHT_SECONDS * FRAME_HZ); f++) {
    sys.update(FRAME, [], true, false, null);
    for (const [j, [p, c]] of [...elbows, ...knees].entries()) far.joint[j] = Math.max(far.joint[j]!, Math.abs(hinge(doll.bodies, p, c) * DEG - start.joint[j]!));
    for (const [j, k] of [3, 5].entries()) far.forearm[j] = Math.max(far.forearm[j]!, Math.abs(heightOf(k) - start.forearm[j]!));
    bend.elbow = Math.max(bend.elbow, -hinge(doll.bodies, 2, 3) * DEG, -hinge(doll.bodies, 4, 5) * DEG);
    bend.knee = Math.max(bend.knee, hinge(doll.bodies, 6, 7) * DEG, hinge(doll.bodies, 8, 9) * DEG);
    if (heightOf(3) < SHOULDER_LINE || heightOf(5) < SHOULDER_LINE) bend.armsDownAt = Math.min(bend.armsDownAt, f * FRAME);
  }
  return { elbow: Math.max(far.joint[0]!, far.joint[1]!), knee: Math.max(far.joint[2]!, far.joint[3]!), forearm: Math.min(far.forearm[0]!, far.forearm[1]!), elbowBend: bend.elbow, kneeBend: bend.knee, armsDownAt: bend.armsDownAt };
}

/** Damping (per s) that holds a joint's every axis at the angle it has. */
const LOCK_DAMPING = 1e6;

/** The control: every joint held at the seated pose (the hinges limited to the angle they have, the spherical joints and the swing axes damped to a lock), a rigid mannequin in flight. */
function lockLimbs(sys: RagdollSystem, doll: Doll): void {
  const raw = sys["world"]!.impulseJoints.raw;
  for (const [j, joint] of doll.joints.entries()) {
    const [p, c] = [JOINTS[j]![0]!, JOINTS[j]![1]!];
    if ([2, 4, 6, 8].includes(j)) {
      const angle = hinge(doll.bodies, p, c);
      (joint as unknown as { setLimits(lo: number, hi: number): void }).setLimits(angle, angle);
    }
    for (const axis of [3, 4, 5]) raw.jointConfigureMotorVelocity(joint.handle, axis, 0, LOCK_DAMPING);
  }
}

const _r = new THREE.Vector3();
const _p = new THREE.Vector3();

/** Whether this shot leaves seated (a door exit) rather than head first out of the windshield. */
const seated = (shot: (typeof SHOTS)[number]): boolean => shot.exit !== "windshield";
const _s = new THREE.Vector3();
const _turn = new THREE.Quaternion();

/** Part `k`'s centre from the torso's, turned with it: the standing layout with the arms raised over his head about their shoulders (a windshield exit, `spawn`'s recipe), or (`seated`) the seated layout, each segment of the chain of joints down to it turned by its part's `SEATED` angle about the lateral axis (`spawn`'s own recipe, from the joints' table). */
function offset(k: number, q: THREE.Quaternion, into: THREE.Vector3, seated: boolean): THREE.Vector3 {
  if (!seated) {
    const c = PARTS[k]!.c;
    const t0 = PARTS[0].c;
    return into.set(c[0] - t0[0], (ARM(k) ? 2 * SHOULDER_Y - c[1] : c[1]) - t0[1], c[2] - t0[2]).applyQuaternion(q);
  }
  if (k === 0) return into.set(0, 0, 0);
  const chain: number[] = [];
  for (let part = k; part !== 0; ) {
    const j = JOINTS.findIndex((joint) => joint[1] === part);
    chain.unshift(j);
    part = JOINTS[j]![0]!;
  }
  into.set(JOINTS[chain[0]!]![2]! - PARTS[0].c[0], JOINTS[chain[0]!]![3]! - PARTS[0].c[1], JOINTS[chain[0]!]![4]! - PARTS[0].c[2]);
  for (let i = 0; i < chain.length; i++) {
    const here = JOINTS[chain[i]!]!;
    const next = chain[i + 1] === undefined ? undefined : JOINTS[chain[i + 1]!]!;
    const to = next === undefined ? PARTS[k]!.c : [next[2]!, next[3]!, next[4]!];
    into.add(_s.set(to[0]! - here[2]!, to[1]! - here[3]!, to[2]! - here[4]!).applyQuaternion(_turn.setFromAxisAngle(AXIS_X, SEATED[here[1]!]!)));
  }
  return into.applyQuaternion(q);
}

describe("given a driver thrown out of a car", () => {
  it(`when he flies out of the windshield, then in the first ${FLIGHT_SECONDS} s an elbow and a knee each bend at least ${BEND_MIN_DEGREES}° and both forearms drop below the shoulder line by ${ARMS_DOWN_BY_SECONDS} s, in each of the three windshield ejections`, async () => {
    for (const shot of SHOTS.filter((x) => !seated(x))) {
      const { sys, doll } = await thrown(shot);
      const flight = fly(sys, doll);
      sys.dispose();
      const seen = `${shot.name}: elbow ${flight.elbowBend.toFixed(0)}°, knee ${flight.kneeBend.toFixed(0)}°, arms down at ${flight.armsDownAt.toFixed(2)} s`;
      expect(flight.elbowBend, `elbows stayed straight (${seen})`).toBeGreaterThanOrEqual(BEND_MIN_DEGREES);
      expect(flight.kneeBend, `knees stayed straight (${seen})`).toBeGreaterThanOrEqual(BEND_MIN_DEGREES);
      expect(flight.armsDownAt, `arms stayed up (${seen})`).toBeLessThanOrEqual(ARMS_DOWN_BY_SECONDS);
    }
  });

  it(`when he flies out of a door seated, then in the first ${FLIGHT_SECONDS} s an elbow and a knee each travel at least ${BEND_MIN_DEGREES}° from its launch angle and both forearms change height against the shoulder line by at least ${FOREARM_TRAVEL_MIN} m; held at the seated pose they do not`, async () => {
    for (const shot of SHOTS.filter(seated)) {
      const { sys, doll } = await thrown(shot);
      const flight = fly(sys, doll);
      sys.dispose();
      const seen = `${shot.name}: elbow ${flight.elbow.toFixed(0)}°, knee ${flight.knee.toFixed(0)}°, forearm ${flight.forearm.toFixed(2)} m`;
      expect(flight.elbow, `elbows held where they started (${seen})`).toBeGreaterThanOrEqual(BEND_MIN_DEGREES);
      expect(flight.knee, `knees held where they started (${seen})`).toBeGreaterThanOrEqual(BEND_MIN_DEGREES);
      expect(flight.forearm, `forearms held where they started (${seen})`).toBeGreaterThanOrEqual(FOREARM_TRAVEL_MIN);
      const held = await thrown(shot);
      lockLimbs(held.sys, held.doll);
      const control = fly(held.sys, held.doll);
      held.sys.dispose();
      const locked = `${shot.name} held: elbow ${control.elbow.toFixed(0)}°, knee ${control.knee.toFixed(0)}°, forearm ${control.forearm.toFixed(2)} m`;
      expect(control.elbow, `the control's elbows moved (${locked})`).toBeLessThan(BEND_MIN_DEGREES);
      expect(control.knee, `the control's knees moved (${locked})`).toBeLessThan(BEND_MIN_DEGREES);
      expect(control.forearm, `the control's forearms moved (${locked})`).toBeLessThan(FOREARM_TRAVEL_MIN);
    }
  });

  it("when he has just been thrown, then every part is where the exit puts it: out of the windshield the standing layout turned with his torso, arms raised over his head, joints straight; out of a door the seated layout, arms forward with the elbows bent, thighs forward, shins folded back", async () => {
    for (const shot of SHOTS) {
      const { sys, doll, e } = await thrown(shot);
      for (const [k, body] of doll.bodies.entries()) {
        const at = offset(k, e.quat, _r, seated(shot)).add(e.pos);
        const was = body.translation();
        expect(_p.set(was.x, was.y, was.z).distanceTo(at), `${shot.name}: part ${k} is ${_p.distanceTo(at).toFixed(4)} m from the exit's layout`).toBeLessThan(POSE_TOLERANCE);
        const turned = new THREE.Quaternion().copy(e.quat);
        if (seated(shot)) turned.multiply(_turn.setFromAxisAngle(AXIS_X, SEATED[k]!));
        else if (ARM(k)) turned.multiply(ARM_OVER);
        const r = body.rotation();
        const sign = turned.dot(_q.set(r.x, r.y, r.z, r.w)) < 0 ? -1 : 1;
        const off = Math.max(Math.abs(turned.x - sign * r.x), Math.abs(turned.y - sign * r.y), Math.abs(turned.z - sign * r.z), Math.abs(turned.w - sign * r.w));
        expect(off, `${shot.name}: part ${k} is turned ${off.toFixed(5)} off the exit's layout`).toBeLessThan(POSE_TOLERANCE);
      }
      sys.dispose();
    }
  });

  const momentumCases = [
    { it: `when he is thrown unscaled, then his loosened limbs carry the momentum of the rigid launch (his velocity plus spin times each part's offset, all ten parts) within ${MOMENTUM_TOLERANCE * 100}%`, scale: undefined },
    { it: `when he is thrown on the range minigames' release scale, then his loosened limbs carry the momentum of the rigid launch (his velocity plus spin times each part's offset, all ten parts) within ${MOMENTUM_TOLERANCE * 100}%`, scale: { forward: 0.4, upward: 0.7, elevation: null } },
  ] as const;

  for (const { it: title, scale } of momentumCases) {
    it(title, async () => {
      for (const shot of SHOTS) {
        const { sys, doll, e } = await thrown(shot, scale);
        const launched = new THREE.Vector3().copy(e.carVel).add(e.rel);
        if (scale) launched.set(launched.x * scale.forward, launched.y * scale.upward, launched.z * scale.forward);
        const expected = new THREE.Vector3();
        const got = new THREE.Vector3();
        for (const [k, body] of doll.bodies.entries()) {
          const m = body.mass();
          expected.addScaledVector(launched, m).addScaledVector(_p.copy(shot.spin).cross(offset(k, e.quat, _r, seated(shot))), m);
          const v = body.linvel();
          got.x += m * v.x;
          got.y += m * v.y;
          got.z += m * v.z;
        }
        sys.dispose();
        const off = got.distanceTo(expected);
        expect(off, `${shot.name}: momentum off by ${off.toFixed(4)} of ${expected.length().toFixed(1)} kg m/s`).toBeLessThanOrEqual(MOMENTUM_TOLERANCE * expected.length());
      }
    });
  }
});

describe("given a dummy placed in the scene rather than thrown from a car", () => {
  it("when it is placed moving, then every part leaves at the one rigid velocity as it always has", async () => {
    const sys = await flatSystem();
    const v = new THREE.Vector3(6, 4, -2);
    const slot = sys.place(new THREE.Vector3(-300, START_HEIGHT, 0), new THREE.Quaternion(), v, new THREE.Vector3(), Infinity, -1);
    const doll = sys["dolls"][slot]!;
    const speeds = doll.bodies.map((b) => new THREE.Vector3().copy(b.linvel() as THREE.Vector3).distanceTo(v));
    sys.dispose();
    expect(Math.max(...speeds), `a part leaves ${Math.max(...speeds)} m/s from the placed velocity`).toBeLessThan(1e-5);
  });

  it("when it is placed in a slot a loose driver flew in, then it flies exactly as one placed in a fresh world: the loose driver's joint give is gone", async () => {
    const flight = async (afterLoose: boolean) => {
      const sys = await flatSystem();
      if (afterLoose) {
        sys.launch(ejection(SHOTS[0]!), [makeCar()]);
        for (let f = 0; f < FRAME_HZ; f++) sys.update(FRAME, [], true, false, null);
        sys.reset();
      }
      const tumble = new THREE.Quaternion().setFromAxisAngle(AXIS_X, 1);
      const slot = sys.place(new THREE.Vector3(-300, START_HEIGHT, 0), tumble, new THREE.Vector3(6, 4, -2), new THREE.Vector3(5, 2, 0), Infinity, 0);
      for (let f = 0; f < 2 * FRAME_HZ; f++) sys.update(FRAME, [], true, false, null);
      const pose = sys["dolls"][slot]!.bodies.flatMap((b) => [b.translation().x, b.translation().y, b.translation().z]);
      sys.dispose();
      return pose;
    };
    const fresh = await flight(false);
    const reused = await flight(true);
    const off = Math.max(...fresh.map((x, k) => Math.abs(x - reused[k]!)));
    expect(off, `a part flew ${off.toFixed(4)} m off the fresh world's`).toBe(0);
  });
});
