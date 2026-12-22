import * as THREE from "three";
import { detCos, detSin } from "../kernel/physics-core.js";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { LEFT_PALM, RIGHT_PALM } from "../present/hand-items.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { smoothstep } from "../present/walker-math.ts";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import type { Placed } from "../world/placements.ts";

/** What two hands can lift: what the prompt calls it, and how fast (m/s) it leaves a throw, the lighter the faster, each a third or more past what its mass takes to knock a standing man down (`knocksDown`). A bench and a bike rack are too much for one man. Tuned by feel. */
const LOADS = new Map<PrefabId, { text: string; speed: number }>([
  [PREFAB.litterBin, { text: "Pick up the bin", speed: 8 }],
  [PREFAB.newsBox, { text: "Pick up the news box", speed: 5.5 }],
]);
/** Thrown, it also goes up this fast (m/s). Tuned by feel. */
const THROW_UP = 2;
/** It comes up into his hands over this long (s). Tuned by feel. */
const LIFT_S = 0.4;
/** It goes down from his hands to the ground over this long (s). Tuned by feel. */
const LOWER_S = 0.3;
/** Its middle from the middle of his two palms (m): ahead of them, and under them, so he grips it over its middle. */
const PALM_AHEAD = 0.02;
const PALM_DOWN = 0.08;
/** He sets it down upright this far (m) ahead of him, clear of his feet, and this far (m) over the ground, to settle on it. */
const SET_AHEAD = 0.7;
const SET_OVER = 0.02;
/** It has room there when a ball of this radius (m) gets this far (m) ahead of him: to the far side of the wider of the two loads. */
const ROOM_RADIUS = 0.25;
const ROOM_AHEAD = SET_AHEAD + 0.05;

const _at = new THREE.Vector3();
const _other = new THREE.Vector3();
const _v = new THREE.Vector3();

export type CarryHost = {
  ragdolls: RagdollSystem;
  /** The course's placed props, whether one is off its spot, and taking one off it. */
  props(): readonly Placed[];
  propKnocked(index: number): boolean;
  takeProp(index: number): void;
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
      this.loads = Array.from(placed.keys()).filter((index) => LOADS.has(placed[index]!.prefab));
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
    return LOADS.get(this.host.props()[index]!.prefab)!.text;
  }

  take(index: number): void {
    this.host.takeProp(index);
    this.index = index;
    this.heldFor = 0;
    this.lowering = false;
  }

  /** Once a frame, after his body is posed: it is where his hands are, or on its way down from them. A run started over puts it back on its spot, out of them. */
  pose(dt: number): void {
    if (this.index < 0) return;
    const { ragdolls } = this.host;
    this.heldFor += dt;
    const { facing } = ragdolls.walker;
    const hands = ragdolls.pickMesh;
    hands.partPoint(WALKER_SLOT, 3, LEFT_PALM, _at);
    hands.partPoint(WALKER_SLOT, 5, RIGHT_PALM, _other);
    _at.add(_other).multiplyScalar(0.5);
    _at.x += PALM_AHEAD * detSin(facing);
    _at.y -= PALM_DOWN;
    _at.z += PALM_AHEAD * detCos(facing);
    if (this.lowering) {
      this.lowerFor += dt;
      _at.lerp(this.ground, smoothstep(Math.min(1, this.lowerFor / LOWER_S)));
    }
    if (!this.host.propKnocked(this.index) || !ragdolls.holdProp(this.index, _at, facing, smoothstep(Math.min(1, this.heldFor / LIFT_S)))) this.index = -1;
    else if (this.lowering && this.lowerFor >= LOWER_S) this.drop();
  }

  /** It flies out ahead of him. */
  throwIt(): void {
    const { speed } = LOADS.get(this.host.props()[this.index]!.prefab)!;
    const { facing } = this.host.ragdolls.walker;
    this.letGo(speed * detSin(facing), THROW_UP, speed * detCos(facing));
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
  }

  /** One on its way down stands there now. */
  land(): void {
    if (this.index < 0 || !this.lowering) return;
    this.host.ragdolls.holdProp(this.index, this.ground, this.host.ragdolls.walker.facing, 1);
    this.drop();
  }

  /** It falls from where his hands have it. */
  drop(): void {
    this.letGo(0, 0, 0);
  }

  private letGo(vx: number, vy: number, vz: number): void {
    if (this.index < 0) return;
    this.host.ragdolls.letGoProp(this.index, WALKER_SLOT, _v.set(vx, vy, vz));
    this.index = -1;
  }
}

/** Where a load he sets down would stand, ahead of `torso` as he faces `facing`, into `out`. */
export function setDownSpot(torso: THREE.Vector3, facing: number, out: { x: number; z: number }): void {
  out.x = torso.x + SET_AHEAD * detSin(facing);
  out.z = torso.z + SET_AHEAD * detCos(facing);
}
