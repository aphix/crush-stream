import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GRAVITY } from "../kernel/constants.ts";
import { MAT } from "../kernel/material-ids.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { MAX_CARS } from "../scenes/fleet.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";

/** A 12 oz takeaway cup (m): its height, its radius at the rim and at the foot; the card sleeve's height round its middle and how far it stands off; the lid's thickness and how far it stands out. */
const CUP = { height: 0.11, rim: 0.042, foot: 0.03, sleeve: 0.045, sleeveProud: 0.0015, lid: 0.012, lidProud: 0.002 } as const;
const CUP_SIDES = 12;
const PAPER = 0xf2efe6;
const CARD = 0x9a6b3f;
const LID = 0x1c1a18;
/** Dropped cups that lie about at once: the oldest goes for the next. */
const LITTER_SLOTS = 8;
/** A falling cup turns onto its side at this rate (rad/s): on its side before it lands from the hand. */
const TUMBLE_RATE = 5;
const ON_ITS_SIDE = Math.PI / 2;
/** Each dropped cup points this much (rad) round from the last. */
const LITTER_TURN = 2.4;

/** The middle of the right palm and of the left, in their forearms' rest frames (m): past the forearm's box, half way down the drawn hand. */
export const RIGHT_PALM = new THREE.Vector3(0.24, 0.715, 0);
export const LEFT_PALM = new THREE.Vector3(-0.24, 0.715, 0);
/** A load's middle from the middle of the two palms on it (m): ahead of them, and under them, so they grip it over its middle. */
const PALM_AHEAD = 0.02;
const PALM_DOWN = 0.08;

/** Where a load between the palms at `left` and `right` of somebody facing `yaw` has its middle, into `out`. */
export function betweenPalms(left: THREE.Vector3, right: THREE.Vector3, yaw: number, out: THREE.Vector3): THREE.Vector3 {
  out.addVectors(left, right).multiplyScalar(0.5);
  out.x += PALM_AHEAD * detSin(yaw);
  out.y -= PALM_DOWN;
  out.z += PALM_AHEAD * detCos(yaw);
  return out;
}

/** Where a cup's middle is in the right hand (as `RIGHT_PALM`): its side against the palm. */
export const CUP_IN_HAND = new THREE.Vector3(RIGHT_PALM.x - 0.055, RIGHT_PALM.y, RIGHT_PALM.z);

const _euler = new THREE.Euler(0, 0, 0, "YXZ");
const _turn = new THREE.Quaternion();
const _at = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const ONE = new THREE.Vector3(1, 1, 1);

function part(top: number, foot: number, height: number, up: number, colour: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(top, foot, height, CUP_SIDES).translate(0, up, 0);
  const { r, g, b } = new THREE.Color(colour);
  const colours = new Float32Array(geometry.getAttribute("position").count * 3);
  for (let at = 0; at < colours.length; at += 3) colours.set([r, g, b], at);
  return geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
}

/** The cup standing upright about its middle, where the hand closes on it. */
function cupGeometry(): THREE.BufferGeometry {
  const radiusAt = (up: number): number => CUP.foot + (CUP.rim - CUP.foot) * (up / CUP.height + 0.5);
  const half = CUP.sleeve / 2;
  return mergeGeometries([
    part(CUP.rim, CUP.foot, CUP.height, 0, PAPER),
    part(radiusAt(half) + CUP.sleeveProud, radiusAt(-half) + CUP.sleeveProud, CUP.sleeve, 0, CARD),
    part(CUP.rim + CUP.lidProud, CUP.rim + CUP.lidProud, CUP.lid, (CUP.height + CUP.lid) / 2, LID),
  ]);
}

/** No ray meets a cup: the hook's sight line, a shot and a look pass it. */
const passed = (): void => {};

/** The cup in the player's hand, those in the other players' and the dropped ones: one geometry and one material. */
export class Cups {
  readonly group = new THREE.Group();
  readonly held: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  readonly carried: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  readonly dropped: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private next = 0;
  private readonly x = new Float64Array(LITTER_SLOTS);
  private readonly y = new Float64Array(LITTER_SLOTS);
  private readonly z = new Float64Array(LITTER_SLOTS);
  private readonly fall = new Float64Array(LITTER_SLOTS);
  private readonly tipped = new Float64Array(LITTER_SLOTS);
  private readonly floor = new Float64Array(LITTER_SLOTS);
  private readonly lies = new Uint8Array(LITTER_SLOTS).fill(1);

  constructor() {
    const geometry = cupGeometry();
    const material = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }), MAT.CARDBOARD);
    this.held = new THREE.Mesh(geometry, material);
    this.held.rotation.order = "YXZ";
    this.held.visible = false;
    this.dropped = new THREE.InstancedMesh(geometry, material, LITTER_SLOTS);
    this.dropped.count = 0;
    this.dropped.frustumCulled = false;
    this.carried = new THREE.InstancedMesh(geometry, material, MAX_CARS);
    this.carried.visible = false;
    this.carried.frustumCulled = false;
    for (const mesh of [this.held, this.carried, this.dropped]) {
      mesh.castShadow = true;
      mesh.raycast = passed;
    }
    this.group.add(this.held, this.carried, this.dropped);
  }

  /** The held cup at `hand`, facing `yaw`, its rim tipped `tilt` rad back toward who holds it. */
  pose(hand: THREE.Vector3, yaw: number, tilt: number): void {
    this.held.position.copy(hand);
    this.held.rotation.x = -tilt;
    this.held.rotation.y = yaw;
  }

  /** The `at`th cup in another player's hand, as `pose` puts this player's. */
  poseCarried(at: number, hand: THREE.Vector3, yaw: number, tilt: number): void {
    this.carried.setMatrixAt(at, _matrix.compose(hand, _turn.setFromEuler(_euler.set(-tilt, yaw, 0, "YXZ")), ONE));
  }

  /** The first `count` of them are drawn. */
  showCarried(count: number): void {
    this.carried.visible = count > 0;
    this.carried.count = count;
    if (count > 0) this.carried.instanceMatrix.needsUpdate = true;
  }

  /** A cup falls from `from` and lies on its side where it lands. */
  drop(from: THREE.Vector3): void {
    const slot = this.next % LITTER_SLOTS;
    const ground = activeGround().heightAt(from.x, from.z, from.y);
    this.x[slot] = from.x;
    this.y[slot] = from.y;
    this.z[slot] = from.z;
    this.fall[slot] = 0;
    this.tipped[slot] = 0;
    this.floor[slot] = (ground === NO_FLOOR ? 0 : ground) + CUP.rim;
    this.lies[slot] = 0;
    this.next++;
    this.dropped.count = Math.min(this.next, LITTER_SLOTS);
  }

  /** Every dropped cup is gone. */
  clear(): void {
    this.next = 0;
    this.dropped.count = 0;
    this.lies.fill(1);
  }

  update(dt: number): void {
    for (let slot = 0; slot < this.dropped.count; slot++) {
      if (this.lies[slot] === 1) continue;
      this.fall[slot] = this.fall[slot]! + GRAVITY * dt;
      this.y[slot] = Math.max(this.floor[slot]!, this.y[slot]! - this.fall[slot]! * dt);
      this.tipped[slot] = Math.min(ON_ITS_SIDE, this.tipped[slot]! + TUMBLE_RATE * dt);
      if (this.y[slot] === this.floor[slot] && this.tipped[slot] === ON_ITS_SIDE) this.lies[slot] = 1;
      this.place(slot);
    }
  }

  private place(slot: number): void {
    _euler.set(this.tipped[slot]!, slot * LITTER_TURN, 0, "YXZ");
    _at.set(this.x[slot]!, this.y[slot]!, this.z[slot]!);
    this.dropped.setMatrixAt(slot, _matrix.compose(_at, _turn.setFromEuler(_euler), ONE));
    this.dropped.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.held.geometry.dispose();
    this.held.material.dispose();
    this.carried.dispose();
    this.dropped.dispose();
  }
}
