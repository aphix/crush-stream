import * as THREE from "three";
import { activeGround } from "../world/ground.ts";
import type { DriverLook } from "../present/driver-look.ts";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { BASE_SLOTS } from "../present/ragdoll-config.ts";
import { BODY_POSTURE, type BodyMotion } from "../net/body-codec.ts";
import type { FigureStrike } from "../scenes/figure-strike.ts";

const _at = new THREE.Vector3();
const _v = new THREE.Vector3();

/** The open world's bodies on the ragdoll pool: the walkers a player on foot and the showcase's figures are (`RagdollSystem.startWalker`), one to a slot past the pool's base slots. */
export class RagdollBodyHost {
  private readonly ragdolls: () => RagdollSystem;

  constructor(ragdolls: () => RagdollSystem) {
    this.ragdolls = ragdolls;
  }

  /** Called as the open world's crowd is made, where players walk and have guns: the pool's pick tables and the city's solids are made with it, not in the frame that first needs them. */
  setCapacity(slots: number): void {
    const ragdolls = this.ragdolls();
    ragdolls.setCapacity(Math.max(BASE_SLOTS, slots));
    ragdolls.pickMesh.warmPicks();
    ragdolls.listSolids();
  }

  freeSlot(from: number): number {
    return this.ragdolls().freeSlot(from);
  }

  start(x: number, y: number, z: number, yaw: number, look: DriverLook, slot: number, vx: number, vz: number): number {
    const started = this.ragdolls().startWalker(_at.set(x, y, z), yaw, { cop: false, look }, slot, _v.set(vx, 0, vz));
    if (started >= 0) this.look(started, 0, 0, 0, 0, true);
    return started;
  }

  dress(slot: number, look: DriverLook): void {
    this.ragdolls().pickMesh.dress(slot, false, look);
  }

  stop(slot: number): void {
    this.ragdolls().stopWalker(slot);
  }

  leave(slot: number, life: number): void {
    this.ragdolls().leaveWalker(slot, life);
  }

  torso(slot: number, out: { x: number; y: number; z: number }): boolean {
    if (!this.ragdolls().torso(slot, _at, null)) return false;
    out.x = _at.x;
    out.y = _at.y;
    out.z = _at.z;
    return true;
  }

  takeRunner(slot: number): number {
    return this.ragdolls().takeRunner(slot);
  }

  torsoOver(slot: number): number {
    return this.ragdolls().dollTorsoOver(slot);
  }

  path(slot: number, out: { x: number; z: number }): void {
    const gait = this.ragdolls().walkers[slot]!.gait;
    out.x = gait.pathX;
    out.z = gait.pathZ;
  }

  steer(slot: number, heading: number, speed: number): void {
    const walker = this.ragdolls().walkers[slot]!;
    walker.heading = heading;
    walker.command = speed;
  }

  look(slot: number, turn: number, nod: number, eyeYaw: number, eyePitch: number, isIdle: boolean): void {
    const ragdolls = this.ragdolls();
    const gait = ragdolls.walkers[slot]!.gait;
    gait.lookTurn = turn;
    gait.lookNod = nod;
    ragdolls.pickMesh.eyes(slot, eyeYaw, eyePitch, isIdle);
  }

  strides(slot: number): boolean {
    return this.ragdolls().walkers[slot]!.hasGait;
  }

  standing(slot: number): boolean {
    return this.ragdolls().walkers[slot]!.up;
  }

  steady(slot: number): boolean {
    const walker = this.ragdolls().walkers[slot]!;
    return walker.up && walker.strength >= 1;
  }

  roped(slot: number): boolean {
    return this.ragdolls().dollRoped(slot);
  }

  holds(slot: number): boolean {
    return this.ragdolls().walkers[slot]?.active === true;
  }

  getUp(slot: number): void {
    this.ragdolls().walkers[slot]!.ask();
  }

  knock(slot: number, strike: FigureStrike): void {
    this.ragdolls().knockWalker(strike, slot);
  }

  blow(slot: number, dirX: number, dirY: number, dirZ: number, speed: number): void {
    const ragdolls = this.ragdolls();
    if (!ragdolls.torso(slot, _at, null)) return;
    ragdolls.blowWalker(slot, _at, _v.set(dirX, dirY, dirZ).normalize(), speed);
    ragdolls.staggerWalker(slot, 0.5);
  }

  motion(slot: number, out: BodyMotion): boolean {
    const ragdolls = this.ragdolls();
    if (!ragdolls.dollMotion(slot, out)) return false;
    const walker = ragdolls.walkers[slot]!;
    out.heading = walker.active ? walker.pointing : 0;
    out.posture = walker.active && walker.up ? BODY_POSTURE.stand : walker.active && walker.state === "getUp" ? BODY_POSTURE.getUp : BODY_POSTURE.down;
    return true;
  }

  drag(slot: number, vx: number, vy: number, vz: number): void {
    this.ragdolls().dragDoll(slot, vx, vy, vz);
  }

  shift(slot: number, dx: number, dy: number, dz: number): void {
    this.ragdolls().shiftDoll(slot, dx, dy, dz);
  }

  veil(slot: number, veiled: boolean): void {
    this.ragdolls().pickMesh.veil(slot, veiled);
  }

  hold(slot: number, id: number, use: number): void {
    this.ragdolls().walkers[slot]?.holds(id, use);
  }

  leap(slot: number, to: BodyMotion, word: number): void {
    this.ragdolls().walkers[slot]?.mirrors(to, word);
  }

  groundAt(x: number, z: number): number {
    return activeGround().heightAt(x, z, 0.5);
  }
}
