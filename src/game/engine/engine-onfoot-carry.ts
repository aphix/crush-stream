import * as THREE from "three";
import { detCos, detSin } from "../kernel/physics-core.js";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { betweenPalms, LEFT_PALM, RIGHT_PALM } from "../present/hand-items.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import type { HeldPose } from "../present/ragdoll-props.ts";
import { smoothstep } from "../present/walker-math.ts";
import type { Placed } from "../world/placements.ts";
import { isLoad, LET_GO, LIFT_S, loadText, throwOf } from "./openworld-loads.ts";

/** It goes down from his hands to the ground over this long (s). Tuned by feel. */
const LOWER_S = 0.3;
/** He sets it down upright this far (m) ahead of him, clear of his feet, and this far (m) over the ground, to settle on it. */
const SET_AHEAD = 0.7;
const SET_OVER = 0.02;
/** It has room there when a ball of this radius (m) gets this far (m) ahead of him: to the far side of the wider of the two loads. */
const ROOM_RADIUS = 0.25;
const ROOM_AHEAD = SET_AHEAD + 0.05;

const UP = new THREE.Vector3(0, 1, 0);
const _at = new THREE.Vector3();
const _left = new THREE.Vector3();
const _right = new THREE.Vector3();
const _v = new THREE.Vector3();
const _still = new THREE.Vector3();
const _held: HeldPose = { at: new THREE.Vector3(), turn: new THREE.Quaternion(), share: 1 };

export type CarryHost = {
  ragdolls: RagdollSystem;
  /** The course's placed props, whether one is off its spot, and taking one off it. */
  props(): readonly Placed[];
  propKnocked(index: number): boolean;
  takeProp(index: number): void;
  /** He lets go of load `index` (`LET_GO`), its middle at `at`, facing `yaw`, at `v` m/s: the others in a room see it. */
  loadLeft(index: number, how: number, at: THREE.Vector3, yaw: number, v: THREE.Vector3): void;
};

/** The bin or news box in his two hands, and those he could take. */
export class OnFootCarry {
  /** The placement in his hands, -1 for none. */
  index = -1;
  private readonly host: CarryHost;
  /** It is on its way from his hands to the ground. */
  lowering = false;
  private heldFor = 0;
  private lowerFor = 0;
  private readonly ground = new THREE.Vector3();
  private loadsOf: readonly Placed[] | null = null;
  private loads: readonly number[] = [];

  constructor(host: CarryHost) {
    this.host = host;
  }

  /** The placements two hands can lift. */
  liftable(): readonly number[] {
    const placed = this.host.props();
    if (this.loadsOf !== placed) {
      this.loadsOf = placed;
      this.loads = Array.from(placed.keys()).filter((index) => isLoad(placed[index]!.prefab));
    }
    return this.loads;
  }

  /** Where the middle of placement `index`, or its foot while it stands, is now, into `out`; false: off its spot and nowhere this machine knows. */
  spot(index: number, out: THREE.Vector3): boolean {
    if (this.host.propKnocked(index)) return this.host.ragdolls.propAt(index, out, _v);
    const { x, y, z } = this.host.props()[index]!;
    out.set(x, y, z);
    return true;
  }

  textOf(index: number): string {
    return loadText(this.host.props()[index]!.prefab);
  }

  take(index: number): void {
    this.host.takeProp(index);
    this.index = index;
    this.heldFor = 0;
    this.lowering = false;
  }

  /** The host has given it to somebody else, or let it fall: it is not in his hands. */
  lose(): void {
    this.index = -1;
  }

  /** Once a frame, after his body is posed: it is where his hands are, or on its way down from them. A run started over puts it back on its spot, out of them. */
  pose(dt: number): void {
    if (this.index < 0) return;
    const { ragdolls } = this.host;
    this.heldFor += dt;
    const { facing } = ragdolls.walker;
    const hands = ragdolls.pickMesh;
    hands.partPoint(WALKER_SLOT, 3, LEFT_PALM, _left);
    hands.partPoint(WALKER_SLOT, 5, RIGHT_PALM, _right);
    betweenPalms(_left, _right, facing, _held.at);
    if (this.lowering) {
      this.lowerFor += dt;
      _held.at.lerp(this.ground, smoothstep(this.lowerFor / LOWER_S));
    }
    _held.turn.setFromAxisAngle(UP, facing);
    _held.share = smoothstep(this.heldFor / LIFT_S);
    if (!this.host.propKnocked(this.index) || !ragdolls.holdProp(this.index, _held)) this.index = -1;
    else if (this.lowering && this.lowerFor >= LOWER_S) this.drop();
  }

  /** It flies out ahead of him. */
  throwIt(): void {
    this.letGo(LET_GO.throw, throwOf(this.host.props()[this.index]!.prefab, this.host.ragdolls.walker.facing, _v));
  }

  /** Whether nothing solid (a car, a post, a tree, a bench) stands in its way to the ground at `floor` m before him at `torso`, at its own height or at his chest's. */
  hasRoom(torso: THREE.Vector3, floor: number): boolean {
    const { ragdolls } = this.host;
    const dirX = detSin(ragdolls.walker.facing);
    const dirZ = detCos(ragdolls.walker.facing);
    const middle = floor + ragdolls.propHalfHeight(this.index);
    return ragdolls.sightClear(torso.x, middle, torso.z, dirX, 0, dirZ, ROOM_AHEAD, ROOM_RADIUS) >= ROOM_AHEAD && ragdolls.sightClear(torso.x, torso.y, torso.z, dirX, 0, dirZ, ROOM_AHEAD, ROOM_RADIUS) >= ROOM_AHEAD;
  }

  /** Whether it could stand at (x, z), where the ground is at `floor` m, with nothing solid there already. */
  fitsAt(x: number, floor: number, z: number): boolean {
    const { ragdolls } = this.host;
    const up = 2 * (ragdolls.propHalfHeight(this.index) - ROOM_RADIUS);
    return ragdolls.sightClear(x, floor + 2 * SET_OVER + ROOM_RADIUS, z, 0, 1, 0, up, ROOM_RADIUS) >= up;
  }

  /** It goes down to stand at (x, z), where the ground is at `floor` m. */
  setDown(x: number, floor: number, z: number): void {
    this.ground.set(x, floor + SET_OVER + this.host.ragdolls.propHalfHeight(this.index), z);
    this.lowerFor = 0;
    this.lowering = true;
    this.host.loadLeft(this.index, LET_GO.stand, this.ground, this.host.ragdolls.walker.facing, _still);
  }

  /** One on its way down stands there now. */
  land(): void {
    if (this.index < 0 || !this.lowering) return;
    _held.at.copy(this.ground);
    _held.turn.setFromAxisAngle(UP, this.host.ragdolls.walker.facing);
    _held.share = 1;
    this.host.ragdolls.holdProp(this.index, _held);
    this.drop();
  }

  /** It falls from where his hands have it. */
  drop(): void {
    this.letGo(LET_GO.drop, _still);
  }

  /** One on its way down was let go of when that began. */
  private letGo(how: number, v: THREE.Vector3): void {
    if (this.index < 0) return;
    const { ragdolls } = this.host;
    if (!this.lowering && ragdolls.propAt(this.index, _at, _left)) this.host.loadLeft(this.index, how, _at, ragdolls.walker.facing, v);
    ragdolls.letGoProp(this.index, WALKER_SLOT, v);
    this.index = -1;
  }
}

/** Where a load he sets down would stand, ahead of `torso` as he faces `facing`, into `out`. */
export function setDownSpot(torso: THREE.Vector3, facing: number, out: { x: number; z: number }): void {
  out.x = torso.x + SET_AHEAD * detSin(facing);
  out.z = torso.z + SET_AHEAD * detCos(facing);
}
