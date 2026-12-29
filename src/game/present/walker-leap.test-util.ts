import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { Ground, setGround } from "../world/ground.ts";
import { armSolids, PROP } from "../world/surfaces.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { PARTS } from "./ragdoll-body.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import type { FloorBox } from "./walker-floor.ts";
import { LEAP } from "./walker-leap-moves.ts";
import { SPRINT_SPEED } from "./walker-locomotion.ts";

export const FRAME = 1 / FRAME_HZ;
/** The middle of the left palm from its forearm's middle (m), in the forearm's own frame. */
const PALM = new THREE.Vector3(0, -0.215, 0);
/** A box's skin (m): a part's middle this deep in it or less only touches it. */
const SKIN = 0.02;

/** A block of the course, from the ground up to `top`; `role`: what it is to a car and to a leap (`WALL`: a course's wall). */
export type Block = { x0: number; x1: number; z0: number; z1: number; top: number; role?: number };

/** What came of a leap: the kinds of it he was in, how high (m) his torso's centre and how slow (m/s, along +z) he got, how near (m) his left palm came to a top, where he came down (z, m) and on what (m), his least strength from there, how he ended and where, and what was wrong with where he was. */
type Leaped = { kinds: string; peak: number; slowest: number; palmGap: number; landedZ: number; level: number; least: number; state: string; x: number; y: number; z: number; inside: string };

/** A thing `deep` m deep from `z` on, right across his way. */
export function across(z: number, deep: number, top: number, role = PROP): Block {
  return { x0: -4, x1: 4, z0: z, z1: z + deep, top, role };
}

/** A walker of the dummies' world among blocks, floor boxes and cars, facing +z from the origin (or `start` over it). */
export class LeapCourse {
  readonly blocks: readonly Block[];
  readonly cars: DeformableCar[] = [];
  held = 0;
  /** He sprints (`Walker.sprints`), and a car's door is offered to him. */
  sprints = false;
  atDoor = false;
  private readonly sys: RagdollSystem;

  private constructor(sys: RagdollSystem, blocks: readonly Block[]) {
    this.sys = sys;
    this.blocks = blocks;
  }

  static async of(blocks: readonly Block[], { start = 0, floors = [] as readonly FloorBox[] } = {}): Promise<LeapCourse> {
    const sys = await flatSystem();
    const ground = new Ground();
    ground.addPlane(0, -1e4, 1e4, -1e4, 1e4, Infinity);
    for (const [id, b] of blocks.entries()) ground.addPrism({ x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2, yaw: 0, hx: (b.x1 - b.x0) / 2, hz: (b.z1 - b.z0) / 2, base: 0, top: b.top, id, role: b.role ?? PROP });
    setGround(ground);
    armSolids(ground);
    sys.setSolids(ground, [], [], null);
    if (floors.length > 0) sys.setFixedBoxes(floors);
    const course = new LeapCourse(sys, blocks);
    course.stand(WALKER_SLOT, 0, start);
    course.run(1);
    return course;
  }

  /** The grounds and solids are the game's own again. */
  dispose(): void {
    this.sys.dispose();
    armSolids(null);
    setGround(null);
  }

  /** A walker in pool slot `slot` stands at (`x`, 0), his feet at height `y`. */
  stand(slot: number, x: number, y = 0): void {
    this.sys.setCapacity(8);
    if (this.sys.startWalker(new THREE.Vector3(x, y, 0), 0, { cop: false, look: driverLook(0, 0) }, slot) !== slot) throw new Error("no walker stood up");
  }

  /** The first walker is taken away and stood up again where he set out, on the ground. */
  restand(): void {
    this.sys.stopWalker();
    this.stand(WALKER_SLOT, 0);
  }

  get walker() {
    return this.sys.walker;
  }

  walkerIn(slot: number) {
    return this.sys.walkers[slot]!;
  }

  /** The middle of part `part` (`PARTS`) of the body in `slot`. */
  part(part: number, slot = WALKER_SLOT): THREE.Vector3 {
    const { x, y, z } = this.sys["dolls"][slot]!.bodies[part]!.translation();
    return new THREE.Vector3(x, y, z);
  }

  speedZ(): number {
    return this.sys["dolls"][WALKER_SLOT]!.bodies[0]!.linvel().z;
  }

  /** One frame of `dt` s, whatever the last one's length. */
  frame(dt: number): void {
    this.sys.update(dt, this.cars, true, true, null);
  }

  /** His torso takes a blow of `push` N·s along (`dirX`, `dirZ`). */
  strike(dirX: number, dirZ: number, push: number): void {
    this.sys["dolls"][WALKER_SLOT]!.bodies[0]!.applyImpulse({ x: dirX * push, y: 0, z: dirZ * push }, true);
  }

  run(seconds: number, each?: () => void): void {
    for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) {
      this.walker.holds(this.held, 0);
      each?.();
      if (this.sprints) this.walker.sprints(this.atDoor);
      this.sys.update(FRAME, this.cars, true, true, null);
    }
  }

  /** He goes at `speed` m/s along `heading` until his torso is past `z`. */
  goTo(z: number, speed: number, heading = 0): void {
    this.walker.heading = heading;
    this.walker.command = speed;
    for (let f = 0; f < 15 * FRAME_HZ && this.part(0).z < z; f++) this.run(FRAME, () => this.walker.ask());
  }

  /** From where he stands he sprints along `heading` for `seconds`, nothing pressed: what came of it. */
  sprint(seconds: number, heading = 0): Leaped {
    this.sprints = true;
    this.walker.heading = heading;
    this.walker.command = SPRINT_SPEED;
    return this.leap(seconds, { jumps: false });
  }

  /** He leaps (`false`: walks on) and goes on for `seconds` as he was asked to, stopping once he is down again when `stops`. */
  leap(seconds: number, { jumps = true, stops = false } = {}): Leaped {
    const out: Leaped = { kinds: "", peak: 0, slowest: Infinity, palmGap: Infinity, landedZ: NaN, level: NaN, least: 1, state: "", x: 0, y: 0, z: 0, inside: "" };
    if (jumps && !this.walker.jump()) throw new Error("he will not leap");
    this.run(seconds, () => this.watch(out, stops));
    const torso = this.part(0);
    return Object.assign(out, { state: this.walker.state, level: this.walker.floor.level, x: torso.x, y: torso.y, z: torso.z });
  }

  private watch(out: Leaped, stops: boolean): void {
    const { walker } = this;
    walker.ask();
    const torso = this.part(0);
    if (walker.state === "leap") {
      const kind = Object.keys(LEAP)[walker.leap.kind]!;
      if (!out.kinds.endsWith(kind)) out.kinds += `${out.kinds === "" ? "" : " "}${kind}`;
      out.slowest = Math.min(out.slowest, this.speedZ());
      out.palmGap = Math.min(out.palmGap, this.palmGap());
    } else if (out.kinds !== "") {
      if (Number.isNaN(out.landedZ)) out.landedZ = torso.z;
      out.least = Math.min(out.least, walker.strength);
      if (stops) walker.command = 0;
    }
    out.peak = Math.max(out.peak, torso.y);
    if (out.inside === "") out.inside = this.inside([0, 1]);
  }

  /** How far (m) his left palm is from the nearest block's top. */
  palmGap(): number {
    const { x, y, z, w } = this.sys["dolls"][WALKER_SLOT]!.bodies[3]!.rotation();
    const palm = PALM.clone().applyQuaternion(new THREE.Quaternion(x, y, z, w)).add(this.part(3));
    let nearest = Infinity;
    for (const b of this.blocks) nearest = Math.min(nearest, Math.hypot(Math.max(0, b.z0 - palm.z, palm.z - b.z1), palm.y - b.top));
    return nearest;
  }

  /** The first of his `parts` whose middle is in a block or under the ground, "" for none. */
  inside(parts: readonly number[] = PARTS.map((_, part) => part)): string {
    for (const part of parts) {
      const p = this.part(part);
      if (p.y < -SKIN) return `part ${part} under the ground at ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}`;
      for (const b of this.blocks) if (p.x > b.x0 + SKIN && p.x < b.x1 - SKIN && p.z > b.z0 + SKIN && p.z < b.z1 - SKIN && p.y < b.top - SKIN) return `part ${part} in a block at ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}`;
    }
    return "";
  }
}
