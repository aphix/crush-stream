import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { canvasTexture, cinderBlock, concrete } from "./lab-art.ts";
import { PARTS } from "./ragdoll-body.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import type { DriverLook } from "./driver-look.ts";
import type { SprayBitmap } from "./spray.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { MAT } from "../kernel/material-ids.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "../ai/civilians/civilian-activity.ts";
import { poseActivity } from "./civilian-anim.ts";
import type { PoseSink } from "./civilian-anim-rig.ts";
import { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { standingPose } from "./civilian-pose.ts";

/** The garage (m): the room's half width, its back wall, its height; where the driver stands; and what the camera circles. */
export const GARAGE = {
  halfW: 6,
  back: -5,
  height: 3.6,
  turntableR: 2.8,
  /** The driver stands here beside the car, facing +z (the same way as the car): his rest frame is this point's. */
  person: new THREE.Vector3(1.9, 0, 0.6),
  /**
   * The opening shot (`ChaseCamera.frameReset`): from the front right, the car and the driver beside it in view, and the point the
   * orbit circles. Its closest (`minRadius`, m) keeps the near plane out of every body the player can pick (a sedan's would allow
   * 2.05, the monster's needs 3).
   */
  angle: 0.75,
  shot: { lookX: 0.7, lookY: 0.8, lookZ: 0.2, radius: 8.5, pitch: 0.3, minRadius: 3 },
  /**
   * The driver's close shot (`EngineGarage.frameGarage`): the orbit circles his chest (`chest`, on his posed torso), not the car, so a
   * phone can reach his shirt, his hair and his back. At its closest the near plane clears every build's head from above (a woman's
   * needs 0.65 m); there a phone shows 0.5 m of him and the can's smallest dot (4 cm across) 53 px wide.
   */
  driverShot: { radius: 3.5, pitch: 0.14, minRadius: 0.65 },
  /** His sternum on the standing torso (m, part 0's rest frame: its box spans 0.84 to 1.38 m up). */
  chest: new THREE.Vector3(0, 1.25, 0),
} as const;

/** One painted-block tile and one concrete slab (m), as the Lab's garage draws them. */
const BLOCK_TILE = 0.8;
const SLAB_TILE = 3;
const TURNTABLE_STEEL = 0x3d4147;

/** What the driver does beside his car while nobody paints him, one after the other, and for how long (s). */
const IDLES = [
  [ACTIVITY.idle, 9],
  [ACTIVITY.handsInPockets, 8],
  [ACTIVITY.idle, 6],
  [ACTIVITY.stretch, ACTIVITY_SECONDS.stretch],
  [ACTIVITY.idle, 8],
  [ACTIVITY.checkWatch, ACTIVITY_SECONDS.checkWatch],
] as const;
/** He takes the still pose he is painted in, or leaves it, in this long (s). */
const STILL_SECONDS = 0.25;
/** Each part of the still pose where he stands (m); every part is upright in it. */
const STILL_AT = PARTS.map((part) => new THREE.Vector3().fromArray(part.c).add(GARAGE.person));
const UPRIGHT = new THREE.Quaternion();
const _at = new THREE.Vector3();
const _turn = new THREE.Quaternion();

/**
 * The garage's set, drawn only: a concrete floor, painted block on the back and both side walls, a work light under the
 * ceiling, the car's turntable, and the player's driver standing beside it (`stand`, `idle`).
 */
export class GarageArt {
  readonly group = new THREE.Group();
  readonly dummy = new DummyMesh(1, true);
  private readonly own: THREE.Texture[];
  /** What he is doing (`IDLES`), how he eases from one to the next, and how much of the still pose is over it: 1 is that pose exactly, which places his paint (`Garage.restPoint`). */
  private readonly pose = { ...standingPose(), x: GARAGE.person.x, y: GARAGE.person.y, z: GARAGE.person.z };
  private readonly smoothing = new PoseSmoothing(1);
  private readonly sink: PoseSink;
  private doing = 0;
  private frames = 0;
  private still = 1;

  constructor() {
    this.group.name = "garage";
    this.group.visible = false;
    const { halfW, back, height } = GARAGE;
    const blocks = canvasTexture(256, 256, cinderBlock);
    blocks.repeat.set((halfW * 2) / BLOCK_TILE, height / BLOCK_TILE);
    const sides = [
      new THREE.PlaneGeometry(halfW * 2, height).translate(0, height / 2, back),
      new THREE.PlaneGeometry(halfW * 2, height).rotateY(-Math.PI / 2).translate(halfW, height / 2, back + halfW),
      new THREE.PlaneGeometry(halfW * 2, height).rotateY(Math.PI / 2).translate(-halfW, height / 2, back + halfW),
    ];
    const walls = new THREE.Mesh(mergeGeometries(sides)!, tagMaterial(new THREE.MeshStandardMaterial({ map: blocks, roughness: 0.95, metalness: 0 }), MAT.BLOCK_WALL));
    for (const g of sides) g.dispose();
    walls.receiveShadow = true;
    const slab = canvasTexture(512, 512, concrete);
    slab.repeat.set((halfW * 2) / SLAB_TILE, (halfW * 2) / SLAB_TILE);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(halfW * 2, halfW * 2).rotateX(-Math.PI / 2).translate(0, 0.002, back + halfW),
      tagMaterial(new THREE.MeshStandardMaterial({ map: slab, roughness: 0.9, metalness: 0 }), MAT.INDOOR_CONCRETE),
    );
    floor.receiveShadow = true;
    const turntable = new THREE.Mesh(
      new THREE.CylinderGeometry(GARAGE.turntableR, GARAGE.turntableR, 0.01, 48).translate(0, 0.005, 0),
      tagMaterial(new THREE.MeshStandardMaterial({ color: TURNTABLE_STEEL, roughness: 0.5, metalness: 0.6 }), MAT.TURNTABLE_STEEL),
    );
    turntable.receiveShadow = true;
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.06, 0.3).translate(0, height - 0.25, 0), new THREE.MeshBasicMaterial({ color: 0xfff6e0 }));
    this.dummy.castShadow = true;
    this.dummy.frustumCulled = false;
    this.group.add(walls, floor, turntable, lamp, this.dummy);
    this.own = [blocks, slab];
    this.sink = {
      pose: (slot, part, position, rotation) => {
        const still = this.still * this.still * (3 - 2 * this.still);
        this.dummy.pose(slot, part, _at.lerpVectors(position, STILL_AT[part]!, still), _turn.copy(rotation).slerp(UPRIGHT, still));
      },
      armShort: (slot) => this.dummy.armShort(slot),
    };
  }

  /** The player's driver standing beside the car in `look`, wearing `spray`. */
  stand(look: DriverLook, spray: SprayBitmap): void {
    this.dummy.dress(0, false, look);
    this.dummy.spray(0, spray);
    if (this.still === 1) this.hold();
  }

  /** He stands in the still pose from now on, exactly. */
  hold(): void {
    this.still = 1;
    for (let part = 0; part < STILL_AT.length; part++) this.dummy.pose(0, part, STILL_AT[part]!, UPRIGHT);
  }

  /** Once a frame in the garage: he stands about as a resident does, or, `painted` (the can is on him), eases into the still pose and keeps it. */
  idle(dt: number, painted: boolean): void {
    if (painted && this.still === 1) return;
    this.still = Math.max(0, Math.min(1, this.still + (painted ? dt : -dt) / STILL_SECONDS));
    if (this.still === 1) {
      this.hold();
      return;
    }
    const { pose } = this;
    pose.clock += dt;
    if (pose.clock >= IDLES[this.doing]![1]) {
      this.doing = (this.doing + 1) % IDLES.length;
      pose.clock = 0;
    }
    pose.activity = IDLES[this.doing]![0];
    pose.left = IDLES[this.doing]![1] - pose.clock;
    this.smoothing.begin(++this.frames, dt);
    poseActivity(this.sink, 0, pose, this.smoothing);
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o !== this.dummy) o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
    for (const t of this.own) t.dispose();
  }
}
