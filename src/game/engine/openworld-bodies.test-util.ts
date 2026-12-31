import { detCos, detSin } from "../kernel/physics-core.js";
import type { DriverLook } from "../present/driver-look.ts";
import { PERSON } from "../present/ragdoll-body.ts";
import { rigOfLook, torsoOver } from "../present/ragdoll-rigs.ts";
import type { FigureStrike } from "../scenes/figure-strike.ts";
import { BODY_POSTURE, type BodyMotion } from "../net/body-codec.ts";

/** One body of the fake world: where it stands, its steering, whether it is out, on its feet and held up. */
type FakeBody = { slot: number; x: number; z: number; heading: number; speed: number; out: boolean; standing: boolean; steady: boolean; held: boolean; look: DriverLook; dragX: number; dragZ: number; haulX: number; haulZ: number };

/** The dummies' world as the bodies see it, with no physics: a walker moves at the pace it is steered at, and a test sets what it needs of one (knocked down, lagging). */
export class FakeBodyHost {
  capacity = 0;
  readonly bodies = new Map<number, FakeBody>();
  readonly started: { slot: number; x: number; y: number; z: number; yaw: number; vx: number; vz: number }[] = [];
  readonly stopped: number[] = [];
  readonly knocks: { slot: number; strike: FigureStrike }[] = [];
  readonly gotUp: number[] = [];
  /** Slots held by something else (a lying figure), so `freeSlot` skips them. */
  readonly occupied = new Set<number>();
  /** A body that is asked to get up stays down (something holds it). */
  stubborn = false;
  /** The ground's height (m) everywhere. */
  ground = 0;
  /** Each slot's last neck look (turn, nod), and its eyes' turn in the head (yaw, pitch). */
  readonly necks = new Map<number, { turn: number; nod: number }>();
  readonly eyes = new Map<number, { yaw: number; pitch: number }>();

  look(slot: number, turn: number, nod: number, eyeYaw: number, eyePitch: number): void {
    this.necks.set(slot, { turn, nod });
    this.eyes.set(slot, { yaw: eyeYaw, pitch: eyePitch });
  }

  setCapacity(slots: number): void {
    this.capacity = slots;
  }

  freeSlot(from: number): number {
    for (let slot = from; slot < this.capacity; slot++) if (!this.occupied.has(slot) && !this.bodies.get(slot)?.out) return slot;
    return -1;
  }

  /** How many bodies each slot has held (`spawnOf`): a slot's identity, as the real pool's spawn count is. */
  private readonly spawned = new Map<number, number>();

  spawnOf(slot: number): number {
    return this.spawned.get(slot) ?? 0;
  }

  start(x: number, y: number, z: number, yaw: number, look: DriverLook, slot: number, vx: number, vz: number): number {
    this.started.push({ slot, x, y, z, yaw, vx, vz });
    this.spawned.set(slot, this.spawnOf(slot) + 1);
    this.bodies.set(slot, { slot, x, z, heading: yaw, speed: 0, out: true, standing: true, steady: true, held: true, look: { ...look }, dragX: 0, dragZ: 0, haulX: 0, haulZ: 0 });
    return slot;
  }

  dress(slot: number, look: DriverLook): void {
    this.bodies.get(slot)!.look = { ...look };
  }

  stop(slot: number): void {
    this.stopped.push(slot);
    const body = this.bodies.get(slot);
    if (body) body.out = false;
  }

  /** Slots whose body was left lying as a thrown figure (`leave`). */
  readonly left: number[] = [];
  leave(slot: number): void {
    this.left.push(slot);
    this.bodies.get(slot)!.held = false;
  }

  /** By slot, the slot of whoever ran into that body and felled it. */
  readonly runners = new Map<number, number>();
  takeRunner(slot: number): number {
    const by = this.runners.get(slot) ?? -1;
    this.runners.delete(slot);
    return by;
  }

  torso(slot: number, out: { x: number; z: number }): boolean {
    const body = this.bodies.get(slot);
    if (!body?.out) return false;
    out.x = body.x;
    out.z = body.z;
    return true;
  }

  path(slot: number, out: { x: number; z: number }): void {
    this.torso(slot, out);
  }

  steer(slot: number, heading: number, speed: number): void {
    const body = this.bodies.get(slot)!;
    body.heading = heading;
    body.speed = speed;
  }

  standing(slot: number): boolean {
    return this.bodies.get(slot)!.standing;
  }

  steady(slot: number): boolean {
    const body = this.bodies.get(slot)!;
    return body.standing && body.steady;
  }

  /** Each slot's leap as last told (-1: none). */
  readonly leaps = new Map<number, number>();
  leap(slot: number, _to: BodyMotion, word: number): void {
    this.leaps.set(slot, word);
  }

  /** Slots a cable holds. */
  readonly ropedSlots = new Set<number>();
  roped(slot: number): boolean {
    return this.ropedSlots.has(slot);
  }

  torsoOver(slot: number): number {
    return torsoOver(this.bodies.get(slot)!.look);
  }

  strides(slot: number): boolean {
    return rigOfLook(this.bodies.get(slot)!.look) === PERSON;
  }

  holds(slot: number): boolean {
    const body = this.bodies.get(slot);
    return body?.out === true && body.held;
  }

  getUp(slot: number): void {
    this.gotUp.push(slot);
    if (!this.stubborn) this.bodies.get(slot)!.standing = true;
  }

  knock(slot: number, strike: FigureStrike): void {
    this.knocks.push({ slot, strike });
    this.bodies.get(slot)!.standing = false;
  }

  readonly blows: { slot: number; dirX: number; dirY: number; dirZ: number; speed: number }[] = [];
  blow(slot: number, dirX: number, dirY: number, dirZ: number, speed: number): void {
    this.blows.push({ slot, dirX, dirY, dirZ, speed });
  }

  motion(slot: number, out: BodyMotion): boolean {
    const body = this.bodies.get(slot);
    if (!body?.out) return false;
    out.x = body.x;
    out.y = this.ground + this.torsoOver(slot);
    out.z = body.z;
    out.vx = (body.standing ? detSin(body.heading) * body.speed : body.dragX) + body.haulX;
    out.vy = 0;
    out.vz = (body.standing ? detCos(body.heading) * body.speed : body.dragZ) + body.haulZ;
    out.heading = body.heading;
    out.posture = body.standing ? BODY_POSTURE.stand : BODY_POSTURE.down;
    return true;
  }

  readonly drags: { slot: number; vx: number; vy: number; vz: number }[] = [];
  drag(slot: number, vx: number, vy: number, vz: number): void {
    this.drags.push({ slot, vx, vy, vz });
    const body = this.bodies.get(slot)!;
    body.dragX = vx;
    body.dragZ = vz;
  }

  shift(slot: number, dx: number, _dy: number, dz: number): void {
    const body = this.bodies.get(slot)!;
    body.x += dx;
    body.z += dz;
  }

  /** A test's cable pulls the body in `slot` at (vx, vz) m/s, whatever it does. */
  haul(slot: number, vx: number, vz: number): void {
    const body = this.bodies.get(slot)!;
    body.haulX = vx;
    body.haulZ = vz;
  }

  /** The body in `slot` falls over. */
  fell(slot: number): void {
    this.bodies.get(slot)!.standing = false;
  }

  readonly veiled = new Set<number>();
  veil(slot: number, veiled: boolean): void {
    if (veiled) this.veiled.add(slot);
    else this.veiled.delete(slot);
  }

  /** What each body holds, by its slot (`HELD`). */
  readonly holding = new Map<number, number>();
  hold(slot: number, id: number): void {
    this.holding.set(slot, id);
  }

  groundAt(): number {
    return this.ground;
  }

  /** Every body moves `dt` s by what hauls it (`haul`), a standing one also at the pace it was steered at, a lying one also at the speed it is dragged at (`drag`). */
  advance(dt: number): void {
    for (const body of this.bodies.values()) {
      if (!body.out) continue;
      body.x += body.haulX * dt;
      body.z += body.haulZ * dt;
      body.x += body.standing ? detSin(body.heading) * body.speed * dt : body.dragX * dt;
      body.z += body.standing ? detCos(body.heading) * body.speed * dt : body.dragZ * dt;
    }
  }
}
