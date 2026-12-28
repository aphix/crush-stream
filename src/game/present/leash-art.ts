import * as THREE from "three";
import { STATURE_OF_AGE } from "../ai/civilians/civilian-ages.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import type { DogPlacing } from "../ai/civilians/dog-spot.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { MAT } from "../kernel/material-ids.ts";
import { STRAIGHT_UP } from "../kernel/scalar.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { ANIMAL_SHAPES, NECK_FLOATS, neckTop } from "./animal-figure.ts";
import { LEASH_HAND } from "./civilian-anim-clips-daily.ts";

/** A city leash (m), and the cord's width drawn thick enough to be seen from across the street. */
const LENGTH = 2.1;
const THICK = 0.014;
const RED = 0xa8322a;
/** Her palm is this far (m) behind and over her fingertips, which `LEASH_HAND` has. */
const PALM = { back: 0.1, over: 0.07 } as const;
/** She gathers it in her hand to this share more than the way to the dog, so it hangs over the dog's back and not through it. */
const SLACK = 0.02;
/** More dogs than this are never out on a leash at once. */
const LEASHES = 12;
const SEGMENTS = 8;
const MATRIX_FLOATS = 16;

/** The cord from a hand to a collar: x, y, z of the points between its segments. */
const cord = new Float64Array((SEGMENTS + 1) * 3);

/** Every leash in the city, one instanced draw: a cord hanging from its person's hand to the dog's collar by the slack it has. */
export class LeashArt {
  readonly mesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  /** Per dog, how far ahead of its middle and how high over the ground (m) the top of its neck is: a standing dog's, till its drawing says otherwise. */
  readonly necks: Float32Array;

  constructor(dogs: number) {
    this.necks = new Float32Array(dogs * NECK_FLOATS);
    for (let dog = 0; dog < dogs; dog++) neckTop(ANIMAL_SHAPES[SPECIES.dog]!, 0, 0, this.necks, dog * NECK_FLOATS);
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(THICK, THICK, 1), tagMaterial(new THREE.MeshStandardMaterial({ color: RED, roughness: 0.8 }), MAT.GENERIC), LEASHES * SEGMENTS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.name = "openworld-leashes";
  }

  update(people: CrowdPoses, dogs: DogPlacing): void {
    let drawn = 0;
    for (let dog = 0; dog < dogs.poses.count && drawn < LEASHES; dog++) {
      if (dogs.poses.shown[dog] === 0 || dogs.holder[dog]! < 0) continue;
      this.hang(people, dogs, dog);
      for (let segment = 0; segment < SEGMENTS; segment++) this.lay(drawn * SEGMENTS + segment, segment);
      drawn++;
    }
    this.mesh.count = drawn * SEGMENTS;
    this.mesh.visible = drawn > 0;
    if (drawn > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }

  private hang(people: CrowdPoses, dogs: DogPlacing, dog: number): void {
    const person = dogs.holder[dog]!;
    const size = STATURE_OF_AGE[people.age[person]!]!;
    const sin = Math.sin(people.yaw[person]!);
    const cos = Math.cos(people.yaw[person]!);
    const ground = people.feetY[person]!;
    const before = LEASH_HAND.z - PALM.back;
    const handX = people.x[person]! + (sin * before - cos * LEASH_HAND.x) * size;
    const handY = ground + (LEASH_HAND.y + PALM.over) * size;
    const handZ = people.z[person]! + (cos * before + sin * LEASH_HAND.x) * size;
    const ahead = this.necks[dog * NECK_FLOATS]!;
    const wayX = dogs.poses.x[dog]! + Math.sin(dogs.poses.yaw[dog]!) * ahead - handX;
    const wayY = this.necks[dog * NECK_FLOATS + 1]! - handY;
    const wayZ = dogs.poses.z[dog]! + Math.cos(dogs.poses.yaw[dog]!) * ahead - handZ;
    const straight = hypot3(wayX, wayY, wayZ);
    // A shallow parabola over `straight` is longer than it by 8 sag² / (3 straight).
    const sag = Math.sqrt((3 / 8) * straight * Math.max(0, Math.min(LENGTH - straight, SLACK * straight)));
    for (let point = 0; point <= SEGMENTS; point++) {
      const share = point / SEGMENTS;
      cord[point * 3] = handX + wayX * share;
      cord[point * 3 + 1] = handY + wayY * share - 4 * sag * share * (1 - share);
      cord[point * 3 + 2] = handZ + wayZ * share;
    }
  }

  /** Instance `instance` as the cord's segment `segment`: its z axis along it. */
  private lay(instance: number, segment: number): void {
    const from = segment * 3;
    const wayX = cord[from + 3]! - cord[from]!;
    const wayY = cord[from + 4]! - cord[from + 1]!;
    const wayZ = cord[from + 5]! - cord[from + 2]!;
    const flat = Math.sqrt(wayX * wayX + wayZ * wayZ);
    const length = hypot3(wayX, wayY, wayZ);
    const acrossX = flat > STRAIGHT_UP ? wayZ / flat : 1;
    const acrossZ = flat > STRAIGHT_UP ? -wayX / flat : 0;
    const matrix = this.mesh.instanceMatrix.array;
    const at = instance * MATRIX_FLOATS;
    matrix[at] = acrossX;
    matrix[at + 1] = 0;
    matrix[at + 2] = acrossZ;
    matrix[at + 3] = 0;
    matrix[at + 4] = length > 0 ? (wayY * acrossZ) / length : 0;
    matrix[at + 5] = length > 0 ? (wayZ * acrossX - wayX * acrossZ) / length : 1;
    matrix[at + 6] = length > 0 ? (-wayY * acrossX) / length : 0;
    matrix[at + 7] = 0;
    matrix[at + 8] = wayX;
    matrix[at + 9] = wayY;
    matrix[at + 10] = wayZ;
    matrix[at + 11] = 0;
    matrix[at + 12] = cord[from]! + wayX / 2;
    matrix[at + 13] = cord[from + 1]! + wayY / 2;
    matrix[at + 14] = cord[from + 2]! + wayZ / 2;
    matrix[at + 15] = 1;
  }
}
