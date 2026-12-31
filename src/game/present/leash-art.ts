import * as THREE from "three";
import { STATURE_OF_AGE } from "../ai/civilians/civilian-ages.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import type { DogPlacing } from "../ai/civilians/dog-spot.ts";
import { DOING } from "../ai/civilians/dog-temper.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { GRAVITY } from "../kernel/constants.ts";
import { MAT } from "../kernel/material-ids.ts";
import { STRAIGHT_UP } from "../kernel/scalar.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { NECK_FLOATS, neckTop } from "./animal-figure.ts";
import { ANIMAL_SHAPES } from "./animal-shapes.ts";
import { LEASH_HAND } from "./civilian-anim-clips-daily.ts";
import { FIGURE_TIME } from "./dummy-jiggle.ts";

/** A city leash (m), and the cord's width drawn thick enough to be seen from across the street. */
const LENGTH = 2.1;
const THICK = 0.014;
const RED = 0xa8322a;
/** Her palm is this far (m) behind and over her fingertips, which `LEASH_HAND` has. */
const PALM = { back: 0.1, over: 0.07 } as const;
/** She has the rest of it round her hand: she lets out so much (m) more than the way to the collar, up to the reach at which she would hold the dog back, */
const SLACK = 0.12;
const LETS_OUT = 1.35;
/** and lets it out and takes it in this fast (m/s): a dog that runs on pulls it straight, one that falls back lets it hang. */
const HAND_OVER_HAND = 0.25;
/** Of a dog that throws itself into the leash nothing hangs: what is out of her hand is drawn straight this fast (m/s). */
const PULLED_STRAIGHT = 3;
/** More dogs than this are never out on a leash at once. */
const LEASHES = 12;
const SEGMENTS = 8;
const POINTS = SEGMENTS + 1;
const MATRIX_FLOATS = 16;

/** What share of its swing the air takes (1/s). Tuned by feel. */
const AIR = 2.5;
/** A frame, or this much (s) of a longer one, is worked out in at least this many steps a second, and the lengths are set right so often a step: many short steps keep the cord as long at 30 frames a second as at 240. */
const LONGEST_FRAME = 1 / 30;
const ROPE_HZ = 120;
const PASSES = 4;
/** Longer than what is out by over this share, it is drawn round something; by less, it is only not quite set right. */
const GIVES = 0.03;
/** A hand or a collar that is this far (m) from where it was a frame ago was put there: the cord is hung anew. */
const PUT_M = 0.3;
/** So is one this much (m) longer than the way to the collar, or with less than this (m) left in her hand: the dog has run round her, and she steps out of it. What is out is never long enough to reach the ground. */
const WOUND_M = 0.7;
const IN_HAND_M = 0.15;
/** Her legs as the cord goes round them: an upright oval about her hips so far (m) to a side and before and behind. */
const LEGS = { side: 0.2, before: 0.32 } as const;

/** Where the leash hand's palm and the hips of person `person` are drawn, into `palm` and `hips`; false when nothing draws her near by. */
type LeashHands = (person: number, palm: THREE.Vector3, hips: THREE.Vector3) => boolean;

const palm = new THREE.Vector3();
const hips = new THREE.Vector3();
const collar = new THREE.Vector3();
/** What the cord being worked out must keep off, in `near`: her legs (their oval's sizes, m, and the sine and cosine of the way she faces) and the dog, where it is and the way it faces. */
const NEAR = { legSide: 0, legBefore: 1, herSin: 2, herCos: 3, dogX: 4, dogZ: 5, dogSin: 6, dogCos: 7 } as const;
const near = new Float64Array(8);
/** The frame's steps, in `now`: how long one is (s), what share of its way in the step before a point goes on by in the first and in the others, how far (m) it falls; and how long (m) a segment of the cord may be. */
const NOW = { step: 0, goesFirst: 1, goes: 2, falls: 3, link: 4 } as const;
const now = new Float64Array(5);

/** Every leash in the city, one instanced draw: a small rope each, from its person's hand to the dog's collar, that hangs, swings and is pulled straight. Each machine swings its own; nothing reads it. */
export class LeashArt {
  readonly mesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  /** Per dog, how far ahead of its middle and how high (m) the top of its neck is: a standing dog's, till its drawing says otherwise. */
  readonly necks: Float32Array;
  /** The hands as they are drawn; null: where the clip has them. */
  hands: LeashHands | null = null;
  /** Per dog, x, y, z of its cord's points now and a step ago, what is let out of it (m), and 1 while it hangs as it did (0: it is hung anew). */
  private readonly points: Float64Array;
  private readonly before: Float64Array;
  private readonly out: Float64Array;
  private readonly hangs: Uint8Array;
  /** 1 while the dog whose cord is in hand strains at it. */
  private pulls = 0;
  /** How long (s) the last step was. */
  private readonly lastStep = new Float64Array(1);

  constructor(dogs: number) {
    this.necks = new Float32Array(dogs * NECK_FLOATS);
    for (let dog = 0; dog < dogs; dog++) neckTop(ANIMAL_SHAPES[SPECIES.dog]!, 0, 0, this.necks, dog * NECK_FLOATS);
    this.points = new Float64Array(dogs * POINTS * 3);
    this.before = new Float64Array(dogs * POINTS * 3);
    this.out = new Float64Array(dogs);
    this.hangs = new Uint8Array(dogs);
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(THICK, THICK, 1), tagMaterial(new THREE.MeshStandardMaterial({ color: RED, roughness: 0.8 }), MAT.GENERIC), LEASHES * SEGMENTS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.name = "openworld-leashes";
  }

  /** A frame, `wallDt` s after the last. */
  update(people: CrowdPoses, dogs: DogPlacing, wallDt: number): void {
    const steps = this.stepsIn(wallDt);
    let drawn = 0;
    for (let dog = 0; dog < dogs.poses.count; dog++) {
      if (dogs.poses.shown[dog] === 0 || dogs.holder[dog]! < 0 || drawn === LEASHES) {
        this.hangs[dog] = 0;
        continue;
      }
      this.findEnds(people, dogs, dog);
      if (this.isPut(dog)) this.hangs[dog] = 0;
      else if (this.hangs[dog] === 1) for (let step = 0; step < steps; step++) this.swing(dog, step === 0);
      // Never hung, put elsewhere, or wound too long round her in this frame's steps.
      if (this.hangs[dog] === 0) this.hang(dog);
      for (let segment = 0; segment < SEGMENTS; segment++) this.lay(drawn * SEGMENTS + segment, (dog * POINTS + segment) * 3);
      drawn++;
    }
    if (steps > 0) this.lastStep[0] = now[NOW.step]!;
    this.mesh.count = drawn * SEGMENTS;
    this.mesh.visible = drawn > 0;
    if (drawn > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }

  /** In how many steps a frame of `wallDt` s, by the game's time, is worked out, what holds for each of them into `now`. */
  private stepsIn(wallDt: number): number {
    const frame = Math.min(wallDt * FIGURE_TIME.walk, LONGEST_FRAME);
    const steps = Math.ceil(frame * ROPE_HZ);
    if (steps === 0) return 0;
    const step = frame / steps;
    const goes = Math.exp(-AIR * step);
    now[NOW.step] = step;
    now[NOW.goesFirst] = this.lastStep[0]! > 0 ? (step / this.lastStep[0]!) * goes : 0;
    now[NOW.goes] = goes;
    now[NOW.falls] = GRAVITY * step * step;
    return steps;
  }

  /** Into the scratches: the hand and the collar of dog `dog`'s cord, and what is about it. */
  private findEnds(people: CrowdPoses, dogs: DogPlacing, dog: number): void {
    const person = dogs.holder[dog]!;
    this.pulls = dogs.doing[dog] === DOING.barks || dogs.doing[dog] === DOING.lunges ? 1 : 0;
    const size = STATURE_OF_AGE[people.age[person]!]!;
    const herSin = Math.sin(people.yaw[person]!);
    const herCos = Math.cos(people.yaw[person]!);
    near[NEAR.legSide] = LEGS.side * size;
    near[NEAR.legBefore] = LEGS.before * size;
    near[NEAR.herSin] = herSin;
    near[NEAR.herCos] = herCos;
    if (this.hands?.(person, palm, hips) !== true) {
      const ahead = (LEASH_HAND.z - PALM.back) * size;
      const right = LEASH_HAND.x * size;
      hips.set(people.x[person]!, people.feetY[person]!, people.z[person]!);
      palm.set(hips.x + herSin * ahead - herCos * right, hips.y + (LEASH_HAND.y + PALM.over) * size, hips.z + herCos * ahead + herSin * right);
    }
    const neck = dog * NECK_FLOATS;
    const dogSin = Math.sin(dogs.poses.yaw[dog]!);
    const dogCos = Math.cos(dogs.poses.yaw[dog]!);
    near[NEAR.dogX] = dogs.poses.x[dog]!;
    near[NEAR.dogZ] = dogs.poses.z[dog]!;
    near[NEAR.dogSin] = dogSin;
    near[NEAR.dogCos] = dogCos;
    collar.set(dogs.poses.x[dog]! + dogSin * this.necks[neck]!, this.necks[neck + 1]!, dogs.poses.z[dog]! + dogCos * this.necks[neck]!);
  }

  /** Whether an end of dog `dog`'s cord is not where it can have come to since the last frame. */
  private isPut(dog: number): boolean {
    const { points } = this;
    const hand = dog * POINTS * 3;
    const end = hand + SEGMENTS * 3;
    return hypot3(palm.x - points[hand]!, palm.y - points[hand + 1]!, palm.z - points[hand + 2]!) > PUT_M || hypot3(collar.x - points[end]!, collar.y - points[end + 1]!, collar.z - points[end + 2]!) > PUT_M;
  }

  /** Dog `dog`'s cord hangs still between its ends. */
  private hang(dog: number): void {
    const { points, before } = this;
    const straight = palm.distanceTo(collar);
    // A shallow parabola over `straight` is longer than it by 8 sag² / (3 straight).
    const sag = Math.sqrt((3 / 8) * straight * SLACK);
    for (let point = 0; point < POINTS; point++) {
      const share = point / SEGMENTS;
      const at = (dog * POINTS + point) * 3;
      points[at] = palm.x + (collar.x - palm.x) * share;
      points[at + 1] = palm.y + (collar.y - palm.y) * share - 4 * sag * share * (1 - share);
      points[at + 2] = palm.z + (collar.z - palm.z) * share;
      if (point > 0 && point < SEGMENTS) this.keepOff(at);
      for (let axis = at; axis < at + 3; axis++) before[axis] = points[axis]!;
    }
    this.out[dog] = Math.min(LENGTH, straight + SLACK);
    this.hangs[dog] = 1;
  }

  /** Dog `dog`'s cord a step on: it falls and swings on, its ends go where they are, and it is drawn together to its length round what is in its way. */
  private swing(dog: number, isFirst: boolean): void {
    const { points, before } = this;
    const hand = dog * POINTS * 3;
    const end = hand + SEGMENTS * 3;
    const goes = now[isFirst ? NOW.goesFirst : NOW.goes]!;
    for (let at = hand + 3; at < end; at++) {
      const from = points[at]!;
      points[at] = from + (from - before[at]!) * goes;
      before[at] = from;
    }
    for (let at = hand + 4; at < end; at += 3) points[at] = points[at]! - now[NOW.falls]!;
    // No `toArray`, `distanceTo`, `hypot3` or `clamp` in a step: V8 does not inline them all here, and boxes what they are given and return.
    points[hand] = palm.x;
    points[hand + 1] = palm.y;
    points[hand + 2] = palm.z;
    points[end] = collar.x;
    points[end + 1] = collar.y;
    points[end + 2] = collar.z;
    const straightX = collar.x - palm.x;
    const straightY = collar.y - palm.y;
    const straightZ = collar.z - palm.z;
    const straight = Math.sqrt(straightX * straightX + straightY * straightY + straightZ * straightZ);
    const pulls = this.pulls === 1;
    const most = (pulls ? PULLED_STRAIGHT : HAND_OVER_HAND) * now[NOW.step]!;
    const wanted = (pulls ? straight : Math.min(LETS_OUT, straight + SLACK)) - this.out[dog]!;
    const out = Math.min(LENGTH, Math.max(straight, this.out[dog]! + Math.max(-most, Math.min(most, wanted))));
    now[NOW.link] = out / SEGMENTS;
    for (let pass = 0; pass < PASSES; pass++) {
      // From the hand and from the collar by turns, so neither end's pull is late at the other.
      for (let segment = 0; segment < SEGMENTS; segment++) this.drawTogether(hand, pass % 2 === 0 ? segment : SEGMENTS - 1 - segment);
      for (let at = hand + 3; at < end; at += 3) this.keepOff(at);
    }
    // What has to go round her legs comes out of her hand.
    let long = 0;
    for (let at = hand; at < end; at += 3) {
      const wayX = points[at + 3]! - points[at]!;
      const wayY = points[at + 4]! - points[at + 1]!;
      const wayZ = points[at + 5]! - points[at + 2]!;
      long += Math.sqrt(wayX * wayX + wayY * wayY + wayZ * wayZ);
    }
    this.out[dog] = Math.min(LENGTH, Math.max(out, long / (1 + GIVES)));
    if (long > Math.min(straight + WOUND_M, LENGTH - IN_HAND_M)) this.hangs[dog] = 0;
  }

  /** The two ends of segment `segment` of the cord that begins at `hand` are no farther apart than a segment may be: a cord pulls and never pushes. Its first and last point are held. */
  private drawTogether(hand: number, segment: number): void {
    const { points } = this;
    const at = hand + segment * 3;
    const wayX = points[at + 3]! - points[at]!;
    const wayY = points[at + 4]! - points[at + 1]!;
    const wayZ = points[at + 5]! - points[at + 2]!;
    const long = Math.sqrt(wayX * wayX + wayY * wayY + wayZ * wayZ);
    if (long <= now[NOW.link]!) return;
    const over = 1 - now[NOW.link]! / long;
    const first = segment === 0 ? 0 : segment === SEGMENTS - 1 ? over : over / 2;
    const second = over - first;
    points[at] = points[at]! + wayX * first;
    points[at + 1] = points[at + 1]! + wayY * first;
    points[at + 2] = points[at + 2]! + wayZ * first;
    points[at + 3] = points[at + 3]! - wayX * second;
    points[at + 4] = points[at + 4]! - wayY * second;
    points[at + 5] = points[at + 5]! - wayZ * second;
  }

  /** The cord's point at `at` is put out of her legs and of the dog's body. */
  private keepOff(at: number): void {
    const { points } = this;
    const shape = ANIMAL_SHAPES[SPECIES.dog]!;
    const x = points[at]! - hips.x;
    const z = points[at + 2]! - hips.z;
    const aside = (x * near[NEAR.herCos]! - z * near[NEAR.herSin]!) / near[NEAR.legSide]!;
    const ahead = (x * near[NEAR.herSin]! + z * near[NEAR.herCos]!) / near[NEAR.legBefore]!;
    const inside = Math.sqrt(aside * aside + ahead * ahead);
    if (inside < 1 && inside > 0) {
      points[at] = hips.x + x / inside;
      points[at + 2] = hips.z + z / inside;
    }
    const dogSin = near[NEAR.dogSin]!;
    const dogCos = near[NEAR.dogCos]!;
    const dogX = points[at]! - near[NEAR.dogX]!;
    const dogZ = points[at + 2]! - near[NEAR.dogZ]!;
    const side = dogX * dogCos - dogZ * dogSin;
    const under = collar.y - points[at + 1]!;
    const within = shape.bodyHalfWidth + THICK - Math.abs(side);
    if (under <= 0 || within <= 0 || Math.abs(dogX * dogSin + dogZ * dogCos) > shape.bodyLength / 2) return;
    // The nearer way out of its body: over its back or down its side.
    if (under < within) points[at + 1] = collar.y;
    else {
      points[at] = points[at]! + Math.sign(side) * within * dogCos;
      points[at + 2] = points[at + 2]! - Math.sign(side) * within * dogSin;
    }
  }

  /** Instance `instance` as the segment that begins with the point at `from`: its z axis along it. */
  private lay(instance: number, from: number): void {
    const { points } = this;
    const wayX = points[from + 3]! - points[from]!;
    const wayY = points[from + 4]! - points[from + 1]!;
    const wayZ = points[from + 5]! - points[from + 2]!;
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
    matrix[at + 12] = points[from]! + wayX / 2;
    matrix[at + 13] = points[from + 1]! + wayY / 2;
    matrix[at + 14] = points[from + 2]! + wayZ / 2;
    matrix[at + 15] = 1;
  }
}
