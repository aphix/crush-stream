import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { wrapPi } from "../kernel/scalar.ts";
import { POS_TAU, YAW_TAU } from "./civilian-anim-smoothing.ts";
import { FAR_DRAW, FEET_Y } from "./civilian-art-constants.ts";
import { box, cyl, painted, type Piece } from "./prefab-pieces.ts";

/** Stretchers out at once: there is one ambulance, and somebody carried on another host's word while hers goes in. */
const STRETCHERS = 2;
/** Half its length to the bars they hold it by, half the mattress's, how far off its middle its rails run, and how far under her back they are (m). */
const FRAME = { ends: 0.9, bed: 0.84, rail: 0.29, under: 0.03 } as const;
/** It stands this high (m) on its wheels, from the street to her back. */
export const STRETCHER_STANDS = 0.24;
/** Further than this (m) from where it was a frame ago it was put there, not carried. */
const PUT = 2;
const CANVAS = 0xd15a2e;
const PAD = 0xf27b36;
const RAIL = 0xbababa;
const BLACK = 0x23231f;

/** A stretcher about the middle of its mattress's top, her feet toward +z: a frame of two rails and two bars, a mattress with a pad for her head, two straps over her legs, and four small wheels on short legs. */
function stretcherPieces(): Piece[] {
  const { ends, bed, rail, under } = FRAME;
  const wheel = 0.05;
  const corners = [-1, 1].flatMap((side) => [-0.6, 0.6].flatMap((along): Piece[] => [
    [box(0.03, STRETCHER_STANDS - under - wheel, 0.03, side * (rail - 0.03), -(under + STRETCHER_STANDS - wheel) / 2, along), RAIL],
    [cyl(wheel, wheel, -0.018, 0.018, 8).rotateZ(Math.PI / 2).translate(side * (rail - 0.03), wheel - STRETCHER_STANDS, along), BLACK],
  ]));
  const straps = [0.28, 0.62].flatMap((along): Piece[] => [
    [box(0.4, 0.015, 0.06, 0, 0.19, along), BLACK],
    ...[-1, 1].map((side): Piece => [box(0.015, 0.23, 0.06, 0, 0, 0).rotateZ(side * 0.4).translate(side * 0.24, 0.085, along), BLACK]),
  ]);
  return [
    ...[-1, 1].flatMap((side): Piece[] => [
      [box(0.035, 0.035, 2 * ends, side * rail, -under, 0), RAIL],
      [box(2 * rail, 0.035, 0.035, 0, -under, side * ends), BLACK],
    ]),
    [box(2 * rail - 0.04, 0.06, 2 * bed, 0, -0.03, 0), CANVAS],
    [box(0.4, 0.03, 0.3, 0, 0.005, -bed + 0.17), PAD],
    ...straps,
    ...corners,
  ];
}

/** The stretcher under whoever is carried: read from her row alone (laid down and on her back: `lying` and `asleep`), so host and guest draw the same one. No mesh is drawn while nobody is. */
export class Stretchers {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** Per stretcher, who lay on it a frame ago, and where it was drawn: x, z, yaw. */
  private readonly rider = new Int32Array(STRETCHERS).fill(-1);
  private readonly spot = new Float64Array(STRETCHERS * 3);

  constructor(material: THREE.MeshStandardMaterial) {
    this.mesh = new THREE.InstancedMesh(painted(stretcherPieces()), material, STRETCHERS);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  /** Once a frame; `held`: the civilians a body of their own stands for. It goes after her row as her drawn body does (`PoseSmoothing.walk`): at a carrier's pace that is 0.3 m behind it. */
  update(poses: CrowdPoses, held: Uint8Array | null, eyeX: number, eyeZ: number, wallDt: number): void {
    const { lying } = poses;
    let drawn = 0;
    for (let civilian = 0; civilian < poses.count && drawn < STRETCHERS; civilian++) {
      if (lying[civilian] === 0 || poses.activity[civilian] !== ACTIVITY.asleep || poses.shown[civilian] === 0 || (held !== null && held[civilian] === 1)) continue;
      if (hypot2(poses.x[civilian]! - eyeX, poses.z[civilian]! - eyeZ) > FAR_DRAW) continue;
      this.place(drawn++, poses, civilian, wallDt);
    }
    for (let slot = drawn; slot < STRETCHERS; slot++) this.rider[slot] = -1;
    this.mesh.count = drawn;
    this.mesh.visible = drawn > 0;
    if (drawn > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }

  private place(slot: number, poses: CrowdPoses, civilian: number, wallDt: number): void {
    const { spot } = this;
    const row = slot * 3;
    const offX = poses.x[civilian]! - spot[row]!;
    const offZ = poses.z[civilian]! - spot[row + 1]!;
    const isPut = this.rider[slot] !== civilian || hypot2(offX, offZ) > PUT;
    this.rider[slot] = civilian;
    const share = isPut ? 1 : 1 - Math.exp(-wallDt / POS_TAU);
    spot[row] = spot[row]! + offX * share;
    spot[row + 1] = spot[row + 1]! + offZ * share;
    spot[row + 2] = spot[row + 2]! + wrapPi(poses.yaw[civilian]! - spot[row + 2]!) * (isPut ? 1 : 1 - Math.exp(-wallDt / YAW_TAU));
    const sin = Math.sin(spot[row + 2]!);
    const cos = Math.cos(spot[row + 2]!);
    const matrix = this.mesh.instanceMatrix.array;
    const at = slot * 16;
    matrix[at] = cos;
    matrix[at + 2] = -sin;
    matrix[at + 5] = 1;
    matrix[at + 8] = sin;
    matrix[at + 10] = cos;
    matrix[at + 12] = spot[row]!;
    matrix[at + 13] = FEET_Y + poses.surfaceY[civilian]!;
    matrix[at + 14] = spot[row + 1]!;
    matrix[at + 15] = 1;
  }
}
