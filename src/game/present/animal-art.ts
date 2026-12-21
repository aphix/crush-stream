import * as THREE from "three";
import { SPECIES, SPECIES_SPEED } from "../ai/civilians/civilian-constants.ts";
import { CAT_COAT, DOG_COAT, DOWNED_LIFE_SECONDS, LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { FigureStrike } from "../scenes/figure-strike.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { heightInto, PQ_SIZE, PQ_X, PQ_Y, PQ_Z } from "../world/surfaces.ts";
import type { Stoops } from "../world/openworld/openworld-stoops.ts";
import { ANIMAL_SHAPES, animalFigures, animalStance, type AnimalFigures, COLOUR_FLOATS, GROUND_FLOATS, LEG_SWING, MATRIX_FLOATS, POSE_FLOATS, STANCE, STANCE_FLOATS } from "./animal-figure.ts";
import { FAR_DRAW, FEET_Y, SIGHT_RADIUS } from "./civilian-art-constants.ts";
import type { CrowdSight } from "./civilian-art.ts";
import { HIDE_GRACE } from "./openworld-sight.ts";

const FAR_DRAW_SQUARED = FAR_DRAW * FAR_DRAW;
/** An animal slower than this (m/s) is still: it sits, then lies down. */
const STILL_SPEED = 0.05;
/** Seconds a still animal sits before it lies down: a cat settles quicker than a dog (tuned by feel). */
const LIE_AFTER_SECONDS: Readonly<Record<number, number>> = { [SPECIES.cat]: 8, [SPECIES.dog]: 20 };
/** The time constant (s) a pose eases into sitting, lying or standing with: tuned by feel. */
const POSTURE_TAU = 0.4;
/** Figures per species at once: the cast has five cats and a dog; room for a city that keeps more. */
const ANIMAL_SLOTS = 16;
/** Animals run down at once, lying where they were struck. */
const DOWNED_SLOTS = 4;
/** The instance `write` places next: x, y, z, yaw, stride phase, gait, sit, lie. Scratch the call reads, so no double is boxed to cross it (eight arguments boxed about 3 KB a frame for 32 animals). */
const PLACE = new Float64Array(8);
const AT = { x: 0, y: 1, z: 2, yaw: 3, phase: 4, gait: 5, sit: 6, lie: 7 } as const;
/** The ground is read this far (m) ahead of and behind a paw as well, and the three heights averaged: a kerb is climbed over about this long a stretch of the walk, as a stoop's riser is (`Stoops`), not in one frame. */
const GROUND_EASE = 0.07;
const EASE_STEPS = 5;
/** The paws' contact heights over the instance's origin (front left, front right, hind left, hind right), and the stoop's lift under a spot: scratch the ground reads write, so no double is boxed to cross a call. */
const PAWS = new Float64Array(GROUND_FLOATS);
/** The ground query (the people's and the cameras' own: `heightInto`), and the spot being read: its answer, x, z, and the unit direction the ground is eased along. */
const QUERY = new Float64Array(PQ_SIZE);
const SPOT = new Float64Array(5);
const AT_ANSWER = 0;
const AT_X = 1;
const AT_Z = 2;
const AT_DIR_X = 3;
const AT_DIR_Z = 4;
const STANCED = new Float64Array(STANCE_FLOATS);
/** The paws' spots are found again this many times: the ground under a paw sets how far its leg stretches, which sets where the paw stands. */
const STANCE_PASSES = 2;
/** The time constant (s) the ground under a paw is followed with: a step up or down is climbed over a few frames, not in one. */
const GROUND_TAU = 0.03;
const LIFT_X = new Float32Array(1);
const LIFT_Z = new Float32Array(1);
const LIFT_Y = new Float32Array(1);

/** Coat and accent (paws, muzzle) of each coat (sRGB), in `CAT_COAT` and `DOG_COAT` order: picked to read as the cast's descriptions (an orange cat, a black cat with white socks, a tabby, a tan dog). */
const CAT_COATS: readonly (readonly [number, number])[] = [
  [0xd9822b, 0xf3e3c8],
  [0x1c1c1f, 0x2a2a2e],
  [0x1c1c1f, 0xf2f2f0],
  [0x8a7656, 0xd8cdb6],
  [0x7d8088, 0xc9cbd0],
  [0xe8d8b8, 0xf6efe2],
];
const DOG_COATS: readonly (readonly [number, number])[] = [
  [0xb98a52, 0xe8d6b8],
  [0x202024, 0x8a6a48],
  [0x6b4428, 0xc9a27a],
  [0xeceae4, 0xd8c8b0],
];

/** A species' coats as linear floats, coat then accent per entry. */
function linearCoats(coats: readonly (readonly [number, number])[]): Float32Array {
  const out = new Float32Array(coats.length * 2 * COLOUR_FLOATS);
  const colour = new THREE.Color();
  for (let at = 0; at < coats.length; at++) {
    colour.set(coats[at]![0]).toArray(out, at * 2 * COLOUR_FLOATS);
    colour.set(coats[at]![1]).toArray(out, (at * 2 + 1) * COLOUR_FLOATS);
  }
  return out;
}

/** One species' figures, its coats and the instances written this frame. */
type Kind = { species: number; figures: AnimalFigures; coats: Float32Array; coatCount: number; drawn: number };

/**
 * The open world's cats and dogs (the crowd's residents of another species, `CrowdPoses`): one instanced draw per species, every shown animal within `FAR_DRAW` that the sight field has seen within
 * `HIDE_GRACE`, standing at the crowd's spot, its legs swung by its stride, sitting and then lying down while still; one run down lies on its side where it was struck. Allocates nothing a frame.
 */
export class AnimalArt {
  readonly group = new THREE.Group();
  private readonly kinds: readonly Kind[];
  private readonly unseenSeconds: Float32Array;
  private readonly sit: Float32Array;
  private readonly lie: Float32Array;
  private readonly downedLook = new Uint32Array(DOWNED_SLOTS);
  private readonly downedX = new Float32Array(DOWNED_SLOTS);
  private readonly downedZ = new Float32Array(DOWNED_SLOTS);
  private readonly downedYaw = new Float32Array(DOWNED_SLOTS);
  private readonly downedUntil = new Float64Array(DOWNED_SLOTS);
  private downedNext = 0;
  private clock = 0;
  /** This frame's share of the way a posture eases (`POSTURE_TAU`): a field, so `easePosture` is passed no boxed number. */
  private ease = 0;
  /** This frame's share of the way a paw's ground is followed (`GROUND_TAU`). */
  private groundEase = 0;
  /** Per resident, the ground under each of its paws as last drawn (world y, m); NaN until it is first drawn, and while it is hidden. */
  private readonly pawGround: Float32Array;
  /** The stoops the animals' paws stand on beside the ground (`Stoops.liftFeet`, as the people's feet read them); null where the map has none. */
  stoops: Stoops | null = null;

  /** For a crowd of `capacity` residents. */
  constructor(capacity: number) {
    this.group.name = "openworld-animals";
    this.kinds = [
      { species: SPECIES.cat, figures: animalFigures(SPECIES.cat, ANIMAL_SLOTS + DOWNED_SLOTS), coats: linearCoats(CAT_COATS), coatCount: Object.keys(CAT_COAT).length, drawn: 0 },
      { species: SPECIES.dog, figures: animalFigures(SPECIES.dog, ANIMAL_SLOTS + DOWNED_SLOTS), coats: linearCoats(DOG_COATS), coatCount: Object.keys(DOG_COAT).length, drawn: 0 },
    ];
    for (const kind of this.kinds) this.group.add(kind.figures.mesh);
    this.unseenSeconds = new Float32Array(capacity).fill(HIDE_GRACE);
    this.pawGround = new Float32Array(capacity * GROUND_FLOATS).fill(NaN);
    this.sit = new Float32Array(capacity);
    this.lie = new Float32Array(capacity);
    this.downedUntil.fill(-Infinity);
  }

  /** The figures of species `species` (`SPECIES.cat` or `dog`). */
  figuresOf(species: number): AnimalFigures {
    return this.kinds[species === SPECIES.cat ? 0 : 1]!.figures;
  }

  /** Animal `strike.guard` (look word `look`) was run down: it lies on its side where it was struck, facing the way it was thrown, for `DOWNED_LIFE_SECONDS`. */
  knocked(strike: Pick<FigureStrike, "x" | "z" | "vx" | "vz">, look: number): void {
    const slot = this.downedNext;
    this.downedNext = (slot + 1) % DOWNED_SLOTS;
    this.downedLook[slot] = look;
    this.downedX[slot] = strike.x;
    this.downedZ[slot] = strike.z;
    this.downedYaw[slot] = Math.atan2(strike.vx, strike.vz);
    this.downedUntil[slot] = this.clock + DOWNED_LIFE_SECONDS;
  }

  /** A frame: the animals of `poses` drawn as seen from (`eyeX`, `eyeZ`) by the players `sight` stands for, `wallDt` s after the last. */
  update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: CrowdSight, wallDt: number): void {
    this.clock += wallDt;
    this.ease = 1 - Math.exp(-wallDt / POSTURE_TAU);
    this.groundEase = 1 - Math.exp(-wallDt / GROUND_TAU);
    for (let at = 0; at < this.kinds.length; at++) this.kinds[at]!.drawn = 0;
    const count = Math.min(poses.count, this.unseenSeconds.length);
    for (let resident = 0; resident < count; resident++) {
      const species = poses.look[resident]! >>> LOOK.speciesShift;
      const dx = poses.x[resident]! - eyeX;
      const dz = poses.z[resident]! - eyeZ;
      if (poses.shown[resident] === 0 || (species !== SPECIES.cat && species !== SPECIES.dog) || dx * dx + dz * dz > FAR_DRAW_SQUARED) {
        this.unseenSeconds[resident] = HIDE_GRACE;
        this.pawGround.fill(NaN, resident * GROUND_FLOATS, (resident + 1) * GROUND_FLOATS);
        continue;
      }
      const unseen = sight.seen(poses.x[resident]!, poses.z[resident]!, SIGHT_RADIUS) ? 0 : Math.min(HIDE_GRACE, this.unseenSeconds[resident]! + wallDt);
      this.unseenSeconds[resident] = unseen;
      if (unseen >= HIDE_GRACE) continue;
      this.easePosture(poses, resident, species);
      const kind = this.kindOf(species);
      if (kind.drawn >= ANIMAL_SLOTS) continue;
      const shape = ANIMAL_SHAPES[species]!;
      PLACE[AT.x] = poses.x[resident]!;
      PLACE[AT.y] = FEET_Y + poses.feetY[resident]!;
      PLACE[AT.z] = poses.z[resident]!;
      PLACE[AT.yaw] = poses.yaw[resident]!;
      PLACE[AT.phase] = (poses.stride[resident]! / STRIDE_RADIANS_PER_METRE) * ((2 * Math.PI) / shape.stride);
      PLACE[AT.gait] = Math.min(1, poses.speed[resident]! / SPECIES_SPEED[species]!);
      PLACE[AT.sit] = this.sit[resident]!;
      PLACE[AT.lie] = this.lie[resident]!;
      this.standOn(shape, resident);
      this.write(kind, (poses.look[resident]! & LOOK.hashMask) % kind.coatCount, false);
    }
    this.drawDowned();
    for (let at = 0; at < this.kinds.length; at++) this.finish(this.kinds[at]!);
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const kind of this.kinds) {
      kind.figures.mesh.geometry.dispose();
      kind.figures.mesh.material.dispose();
      kind.figures.mesh.dispose();
    }
  }

  private kindOf(species: number): Kind {
    return this.kinds[species === SPECIES.cat ? 0 : 1]!;
  }

  /** Still: sitting, then after `LIE_AFTER_SECONDS` of rest (the crowd's `activityClock`) lying; moving: standing. Eased toward it. */
  private easePosture(poses: CrowdPoses, resident: number, species: number): void {
    const ease = this.ease;
    const still = poses.speed[resident]! < STILL_SPEED;
    const lying = still && poses.activityClock[resident]! >= LIE_AFTER_SECONDS[species]!;
    this.sit[resident] = this.sit[resident]! + ((still && !lying ? 1 : 0) - this.sit[resident]!) * ease;
    this.lie[resident] = this.lie[resident]! + ((lying ? 1 : 0) - this.lie[resident]!) * ease;
  }

  /** The run-down animals still lying, after this frame's living ones. */
  private drawDowned(): void {
    for (let slot = 0; slot < DOWNED_SLOTS; slot++) {
      if (!(this.clock < this.downedUntil[slot]!)) continue;
      const look = this.downedLook[slot]!;
      const species = look >>> LOOK.speciesShift;
      const kind = this.kindOf(species);
      PLACE[AT.x] = this.downedX[slot]!;
      PLACE[AT.z] = this.downedZ[slot]!;
      PLACE[AT.yaw] = this.downedYaw[slot]!;
      SPOT[AT_X] = PLACE[AT.x]!;
      SPOT[AT_Z] = PLACE[AT.z]!;
      SPOT[AT_DIR_X] = 0;
      SPOT[AT_DIR_Z] = 0;
      this.groundUnder();
      PLACE[AT.y] = FEET_Y + SPOT[AT_ANSWER]! + ANIMAL_SHAPES[species]!.bodyHalfWidth;
      PAWS.fill(0);
      PLACE[AT.phase] = 0;
      PLACE[AT.gait] = 0;
      PLACE[AT.sit] = 0;
      PLACE[AT.lie] = 1;
      this.write(kind, (look & LOOK.hashMask) % kind.coatCount, true);
    }
  }

  /** The next instance of `kind` at `PLACE`'s (x, y, z) facing its yaw (on its side when `fallen`), in coat number `coatAt` (the caller reads it from the look word: a cat's or dog's word has its species bits set, past a small integer, so passing it boxed a number a call), in its pose. */
  private write(kind: Kind, coatAt: number, fallen: boolean): void {
    const instance = kind.drawn++;
    const { matrices, poses, coats, accents } = kind.figures;
    const m = instance * MATRIX_FLOATS;
    const cos = Math.cos(PLACE[AT.yaw]!);
    const sin = Math.sin(PLACE[AT.yaw]!);
    // Standing: a turn by `yaw` about y. Fallen: then rolled a quarter onto its side (its x axis is the world's up).
    matrices[m] = fallen ? 0 : cos;
    matrices[m + 1] = fallen ? 1 : 0;
    matrices[m + 2] = fallen ? 0 : -sin;
    matrices[m + 3] = 0;
    matrices[m + 4] = fallen ? -cos : 0;
    matrices[m + 5] = fallen ? 0 : 1;
    matrices[m + 6] = fallen ? sin : 0;
    matrices[m + 7] = 0;
    matrices[m + 8] = sin;
    matrices[m + 9] = 0;
    matrices[m + 10] = cos;
    matrices[m + 11] = 0;
    matrices[m + 12] = PLACE[AT.x]!;
    matrices[m + 13] = PLACE[AT.y]!;
    matrices[m + 14] = PLACE[AT.z]!;
    matrices[m + 15] = 1;
    const p = instance * POSE_FLOATS;
    poses[p] = PLACE[AT.phase]!;
    poses[p + 1] = PLACE[AT.gait]!;
    poses[p + 2] = PLACE[AT.sit]!;
    poses[p + 3] = PLACE[AT.lie]!;
    const g = instance * GROUND_FLOATS;
    for (let paw = 0; paw < GROUND_FLOATS; paw++) kind.figures.grounds[g + paw] = PAWS[paw]!;
    const coat = coatAt * 2 * COLOUR_FLOATS;
    const c = instance * COLOUR_FLOATS;
    for (let channel = 0; channel < COLOUR_FLOATS; channel++) {
      coats[c + channel] = kind.coats[coat + channel]!;
      accents[c + channel] = kind.coats[coat + COLOUR_FLOATS + channel]!;
    }
  }

  /** The ground (m) under the spot `SPOT` has (`AT_X`, `AT_Z`) into `SPOT`[`AT_ANSWER`]: the higher of the active ground's, read at `EASE_STEPS` spots spread over `GROUND_EASE` either side along (`AT_DIR_X`, `AT_DIR_Z`), and the stoop's tread there. */
  private groundUnder(): void {
    const ground = activeGround();
    let sum = 0;
    for (let step = 0; step < EASE_STEPS; step++) {
      const along = ((step / (EASE_STEPS - 1)) * 2 - 1) * GROUND_EASE;
      QUERY[PQ_X] = SPOT[AT_X]! + SPOT[AT_DIR_X]! * along;
      QUERY[PQ_Z] = SPOT[AT_Z]! + SPOT[AT_DIR_Z]! * along;
      QUERY[PQ_Y] = Infinity;
      heightInto(ground, QUERY);
      // Past a fleet disc's rim there is no floor (-Infinity): the figure stands on the street's height there, not in NaN.
      sum += QUERY[PQ_Y]! > NO_FLOOR ? QUERY[PQ_Y]! : 0;
    }
    SPOT[AT_ANSWER] = sum / EASE_STEPS;
    if (this.stoops === null) return;
    LIFT_X[0] = SPOT[AT_X]!;
    LIFT_Z[0] = SPOT[AT_Z]!;
    this.stoops.liftFeet(LIFT_X, LIFT_Z, LIFT_Y, 0);
    if (LIFT_Y[0]! > SPOT[AT_ANSWER]!) SPOT[AT_ANSWER] = LIFT_Y[0]!;
  }

  /** `PAWS` = the ground under each of the four paws of an animal of `shape` as `PLACE` has it, over its origin height: the same ground the people's feet read, so a stoop's steps and a kerb are stood on, not walked through. A paw stands where its leg, swung and stretched to reach it, puts it (`animalStance`): found from the legs hanging straight, then again from where that put them. */
  private standOn(shape: (typeof ANIMAL_SHAPES)[number], resident: number): void {
    const sin = Math.sin(PLACE[AT.yaw]!);
    const cos = Math.cos(PLACE[AT.yaw]!);
    STANCED[STANCE.walk] = 1 - Math.max(PLACE[AT.sit]!, PLACE[AT.lie]!);
    STANCED[STANCE.swing] = PLACE[AT.gait]! * LEG_SWING * Math.sin(PLACE[AT.phase]!) * STANCED[STANCE.walk]!;
    for (let paw = 0; paw < GROUND_FLOATS; paw++) STANCED[STANCE.reach + paw] = (paw < 2 ? shape.legZ : -shape.legZ) - shape.leg * Math.sin(paw === 0 || paw === 3 ? STANCED[STANCE.swing]! : -STANCED[STANCE.swing]!);
    for (let pass = 0; pass < STANCE_PASSES; pass++) {
      for (let paw = 0; paw < GROUND_FLOATS; paw++) {
        const across = (paw & 1) === 0 ? -shape.legX : shape.legX;
        const along = STANCED[STANCE.reach + paw]!;
        SPOT[AT_X] = PLACE[AT.x]! + cos * across + sin * along;
        SPOT[AT_Z] = PLACE[AT.z]! - sin * across + cos * along;
        SPOT[AT_DIR_X] = sin;
        SPOT[AT_DIR_Z] = cos;
        this.groundUnder();
        PAWS[paw] = SPOT[AT_ANSWER]! - PLACE[AT.y]!;
      }
      animalStance(shape, PAWS, STANCED);
    }
    // The ground each paw is drawn on follows the ground found, a step up or down climbed over a few frames; the first frame takes it as it is.
    for (let paw = 0; paw < GROUND_FLOATS; paw++) {
      const at = resident * GROUND_FLOATS + paw;
      const found = PAWS[paw]! + PLACE[AT.y]!;
      const was = this.pawGround[at]!;
      const followed = was === was ? was + (found - was) * this.groundEase : found;
      this.pawGround[at] = followed;
      PAWS[paw] = followed - PLACE[AT.y]!;
    }
  }

  private finish(kind: Kind): void {
    const { mesh, uploads } = kind.figures;
    mesh.count = kind.drawn;
    mesh.visible = kind.drawn > 0;
    if (kind.drawn === 0) return;
    for (let at = 0; at < uploads.length; at++) uploads[at]!.needsUpdate = true;
  }
}
