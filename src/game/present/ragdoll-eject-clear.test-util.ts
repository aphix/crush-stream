import "../kernel/rapier-node.test-util.ts";
import * as THREE from "three";
import { type HitFrom, stage } from "../vehicle/ejection-direction.test-util.ts";
import type { VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { STEP } from "./ragdoll-config.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { Doll } from "./ragdoll-body.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { Ejection } from "../vehicle/ejection.ts";

/** How long (sim s) the dummy is watched after the throw. */
const WATCH_S = 0.6;
/** A part is inside the car's proxy when it is deeper than this (m) in one of its leaves or pane slabs. */
export const INSIDE_M = 0.01;

/** What a thrown driver did against his own car's proxy over the first `WATCH_S` s, one reading a world step. */
export type Clearance = {
  /** Sim s until he first collides with his own car (every part 0.25 m clear of its proxy, or `GRACE`). */
  joinedAt: number;
  /** Sim s with a part deeper than `INSIDE_M` in one of the car's cuboids (not its glass), for his torso, head and arms, and for his legs. */
  upperInside: number;
  legsInside: number;
  /** His torso's tilt from upright (deg) 0.1 s and 0.2 s after the throw. */
  tilt: [number, number];
};

const DEG = 180 / Math.PI;
/** The last part of his torso, head and arms in `PARTS` order (the legs follow). */
const LAST_UPPER = 5;
/** These stagings have no sandbox barrier. A row that wants one must place it, and give the cars' world the same one: a fresh group stands at the origin, inside the parked car. */
const BARRIER = null;
const _up = new THREE.Vector3();
const _tq = new THREE.Quaternion();

/** The torso's angle from upright (deg). */
function tiltOf(doll: Doll): number {
  const q = doll.bodies[0]!.rotation();
  return Math.acos(Math.min(1, _up.set(0, 1, 0).applyQuaternion(_tq.set(q.x, q.y, q.z, q.w)).y)) * DEG;
}

/** The throw `hit` makes of the driver of a parked car of class `cls`, and that car at rest; null when nobody is thrown. */
function parkedThrow(hit: HitFrom, cls: VehicleClassId): { car: DeformableCar; e: Ejection } | null {
  const held: { car: DeformableCar; e: Ejection }[] = [];
  stage(hit, cls, { thrown: (cars, e) => { held.push({ car: cars[0]!, e }); } });
  held[0]?.car.velocity.set(0, 0, 0);
  return held[0] ?? null;
}

/** Throws the driver of a parked car of class `cls` hit as `hit` says into a ragdoll world with the car held still (nothing else hits him) and reads him against the car's proxy; null when nobody is thrown. */
export async function clearanceOf(hit: HitFrom, cls: VehicleClassId): Promise<Clearance | null> {
  const sys = await loadedRagdolls();
  const out: Clearance = { joinedAt: NaN, upperInside: 0, legsInside: 0, tilt: [NaN, NaN] };
  let steps = 0;
  const watch = (): void => {
    const doll: Doll | undefined = sys["dolls"].find((d: Doll) => d.live);
    if (!doll) return;
    steps++;
    for (const [at, s] of [0.1, 0.2].entries()) if (steps === Math.round(s / STEP)) out.tilt[at] = tiltOf(doll);
    if (doll.apart < 0 && Number.isNaN(out.joinedAt)) out.joinedAt = steps * STEP;
    const body = sys["proxies"].carBodies[0]!;
    let upper = false;
    let legs = false;
    for (const [k, part] of doll.bodies.entries()) {
      for (let c = 0; c < body.numColliders(); c++) {
        const other = body.collider(c);
        if (!other.isEnabled() || other.halfExtents() === undefined) continue;
        const contact = part.collider(0).contactCollider(other, 0);
        if (contact === null || contact.distance >= -INSIDE_M) continue;
        if (k <= LAST_UPPER) upper = true;
        else legs = true;
      }
    }
    if (upper) out.upperInside += STEP;
    if (legs) out.legsInside += STEP;
  };
  const held = parkedThrow(hit, cls);
  if (held === null) return null;
  const { car, e } = held;
  sys.launch(e, [car]);
  const world = sys["world"]!;
  const step = world.step.bind(world);
  world.step = (...args) => {
    step(...args);
    if (steps * STEP < WATCH_S) watch();
  };
  for (let f = 0; f < Math.round(WATCH_S * FRAME_HZ); f++) sys.update(1 / FRAME_HZ, [car], true, true, BARRIER);
  return out;
}

/** His start as the ragdoll world has it, on the car alone (nothing else hits him): the thigh's and shin's bend from the part above (deg), and the torso's tilt from upright (deg) 0.1 s after the throw. */
export type Seating = { hip: number; knee: number; tilt: number };

const _a = new THREE.Quaternion();
const _b = new THREE.Quaternion();
const TILT_AT_S = 0.1;

/** Throws the driver of a parked car hit as `hit` says into a ragdoll world with the car held still, and reads how he sits at launch and how far he has tipped by `TILT_AT_S`; null when nobody is thrown. `walker`: the player takes him over, as in the open world. */
export async function seatingOf(hit: HitFrom, cls: VehicleClassId, walker = false): Promise<Seating | null> {
  const sys = await loadedRagdolls();
  const held = parkedThrow(hit, cls);
  if (held === null) return null;
  const { car, e } = held;
  if (walker) sys.ejectWalker(e, [car]);
  else sys.launch(e, [car]);
  const doll: Doll = sys["dolls"].find((d: Doll) => d.live)!;
  const bend = (parent: number, child: number): number => {
    const p = doll.bodies[parent]!.rotation();
    const c = doll.bodies[child]!.rotation();
    return _a.set(p.x, p.y, p.z, p.w).invert().multiply(_b.set(c.x, c.y, c.z, c.w)).angleTo(_b.identity()) * DEG;
  };
  const out: Seating = { hip: bend(0, 6), knee: bend(6, 7), tilt: NaN };
  for (let f = 0; f < Math.round(TILT_AT_S / STEP); f++) sys["world"]!.step();
  out.tilt = tiltOf(doll);
  return out;
}

/**
 * Sim s from the throw until the driver of a parked car of class `cls` hit as `hit` says first collides with his own car, the hit's striker still driving through (the car is knocked away as in play):
 * NaN when he never does within `WATCH_S`; null when nobody is thrown. `clearOf` false: the geometric rule is held off, so only `GRACE` can join him (the control).
 */
export async function joinTimeOf(hit: HitFrom, cls: VehicleClassId, clearOf = true): Promise<number | null> {
  const sys = await loadedRagdolls();
  if (!clearOf) sys["proxies"].clearOf = () => false;
  let steps = 0;
  let joined = NaN;
  const thrown = stage(hit, cls, {
    thrown: (cars, e) => {
      sys.launch(e, cars);
      const world = sys["world"]!;
      const step = world.step.bind(world);
      world.step = (...args) => {
        step(...args);
        const doll: Doll | undefined = sys["dolls"].find((d: Doll) => d.live);
        if (!doll || steps * STEP >= WATCH_S) return;
        steps++;
        if (doll.apart < 0 && Number.isNaN(joined)) joined = steps * STEP;
      };
    },
    frame: (cars, simDt) => sys.update(simDt, cars, true, true, BARRIER),
  }, WATCH_S);
  return thrown === null ? null : joined;
}

/** Whether the driver of a parked car of class `cls` hit as `hit` says still passes through his own car after a first frame too short (slow motion) for the world to step; null when nobody is thrown, or the frame stepped it. */
export async function apartUnstepped(hit: HitFrom, cls: VehicleClassId): Promise<boolean | null> {
  const sys = await loadedRagdolls();
  const held = parkedThrow(hit, cls);
  if (held === null) return null;
  sys.launch(held.e, [held.car]);
  sys.update(STEP / 4, [held.car], true, true, BARRIER);
  const doll: Doll = sys["dolls"].find((d: Doll) => d.live)!;
  return sys["steps"] === 0 ? doll.apart === held.e.car : null;
}

/**
 * Whether the driver of a parked car of class `cls` hit as `hit` says still passes through his own car after a frame too short for a step in which its proxy is back in the dummies' world, kept
 * out of it for the frame before: no box of it has been put against him yet. Null when nobody is thrown.
 */
export async function apartAsProxyReturns(hit: HitFrom, cls: VehicleClassId): Promise<boolean | null> {
  const held = parkedThrow(hit, cls);
  if (held === null) return null;
  const sys = await loadedRagdolls();
  const proxies = sys["proxies"];
  const follow = proxies.follow.bind(proxies);
  let back = false;
  proxies.follow = (i, obj) => follow(i, i === 0 && !back ? null : obj);
  sys.launch(held.e, [held.car]);
  sys.update(1 / FRAME_HZ, [held.car], true, true, BARRIER);
  const stepped = sys["steps"];
  back = true;
  sys.update(STEP / 4, [held.car], true, true, BARRIER);
  const doll: Doll = sys["dolls"].find((d: Doll) => d.live)!;
  if (sys["steps"] !== stepped || proxies.on[0] !== 1) throw new Error("the proxy is not back on a frame with no step");
  return doll.apart === held.e.car;
}

/** What a driver thrown out of a door at a wall beside the car did in his first second: the farthest (m) any part's middle got past the wall's face, his torso's distance (m) from the face at the end (negative: the car's side), and its top speed over the speed he left at. */
export type AtWall = { past: number; ends: number; faster: number };

/** Throws the driver of a parked car of class `cls`, at rest, hit square on a door's side (`hit`) at a tall wall along the car, its face `gap` m out of the door's pane; null when nobody is thrown. */
export async function atWall(hit: HitFrom, cls: VehicleClassId, gap: number): Promise<AtWall | null> {
  const held = parkedThrow(hit, cls);
  if (held === null) return null;
  const { car, e } = held;
  e.carVel.set(0, 0, 0);
  const side = Math.sign(e.dir.x);
  // From the pane, not from his start: a start pushed out of the car is a start in the wall.
  const face = car.glassWorld(e.exit, new THREE.Vector3()).x + side * gap;
  const sys = await loadedRagdolls();
  sys.setFixedBoxes([{ x0: Math.min(face, face + side), x1: Math.max(face, face + side), z0: -10, z1: 10, y0: 0, y1: 6 }]);
  sys.launch(e, [car]);
  const doll: Doll = sys["dolls"].find((d: Doll) => d.live)!;
  const out: AtWall = { past: -Infinity, ends: NaN, faster: -Infinity };
  const left = e.rel.length();
  const world = sys["world"]!;
  const step = world.step.bind(world);
  world.step = (...args) => {
    step(...args);
    for (const part of doll.bodies) out.past = Math.max(out.past, side * (part.translation().x - face));
    const v = doll.bodies[0]!.linvel();
    out.faster = Math.max(out.faster, Math.hypot(v.x, v.y, v.z) - left);
  };
  for (let f = 0; f < FRAME_HZ; f++) sys.update(1 / FRAME_HZ, [car], true, true, BARRIER);
  out.ends = side * (doll.bodies[0]!.translation().x - face);
  return out;
}

/** What a thrown driver did while his car's proxy was kept out of the dummies' world for `absentS` s (a worker whose cage for it has not arrived). */
export type LateProxy = { joinedAt: number; maxJump: number };

/**
 * Throws the driver of a parked car of class `cls` hit as `hit` says, with car 0's proxy not followed (so not in the dummies' world) for the first `absentS` sim s, the striker driving on: the sim s until he first collides with his own car (NaN: never within `WATCH_S`) and the largest speed change (m/s) of his torso in one world step once the proxy is back; null when nobody is thrown.
 */
export async function lateProxyOf(hit: HitFrom, cls: VehicleClassId, absentS: number): Promise<LateProxy | null> {
  const sys = await loadedRagdolls();
  let now = 0;
  const follow = sys["proxies"].follow.bind(sys["proxies"]);
  sys["proxies"].follow = (i, obj) => follow(i, i === 0 && now < absentS ? null : obj);
  const out: LateProxy = { joinedAt: NaN, maxJump: 0 };
  let steps = 0;
  let last = NaN;
  const thrown = stage(hit, cls, {
    thrown: (cars, e) => {
      now = 0;
      sys.launch(e, cars);
      const world = sys["world"]!;
      const step = world.step.bind(world);
      world.step = (...args) => {
        step(...args);
        const doll: Doll | undefined = sys["dolls"].find((d: Doll) => d.live);
        if (!doll || steps * STEP >= WATCH_S) return;
        steps++;
        const v = doll.bodies[0]!.linvel();
        const speed = Math.hypot(v.x, v.y, v.z);
        if (now >= absentS && !Number.isNaN(last)) out.maxJump = Math.max(out.maxJump, Math.abs(speed - last));
        last = speed;
        if (doll.apart < 0 && Number.isNaN(out.joinedAt)) out.joinedAt = steps * STEP;
      };
    },
    frame: (cars, simDt) => {
      sys.update(simDt, cars, true, true, BARRIER);
      now += simDt;
    },
  }, WATCH_S);
  return thrown === null ? null : out;
}
