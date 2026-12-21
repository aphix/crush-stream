import * as THREE from "three";
import { SPECIES_SPEED } from "../ai/civilians/civilian-constants.ts";
import { CAT_COAT, LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { Stoops } from "../world/openworld/openworld-stoops.ts";
import { AnimalArt } from "./animal-art.ts";
import { ANIMAL_RIG, ANIMAL_SHAPES, type AnimalFigures, animalGeometry, type AnimalShape, GROUND_FLOATS, LEG_SWING, LIE_FRONT_FOLD, LIE_HIND_FOLD, PART, PAW_HEIGHT, PAW_FORWARD, ROLE, SIT_HIND_FOLD, sitPitchOf, turnAboutX, STANCE, STANCE_FLOATS, animalBody, animalLegs, animalPlant, LIFT_FLOATS } from "./animal-figure.ts";

/** The instance's pose: walk phase (rad), gait (0 still to 1 a full walk), sit and lie weights (0-1). */
export type AnimalPose = { phase: number; gait: number; sit: number; lie: number };

/** No ground under any paw: the paws' contact heights (front left, front right, hind left, hind right; m over the figure's origin) all 0. */
export const FLAT_PAWS: readonly number[] = [0, 0, 0, 0];

/** The angle (rad) a leg turns about its top: its swing (the diagonal pairs opposite, a trot), stilled as the animal rests, plus its fold for sitting and lying; 0 for any other part. */
export function legAngle(part: number, pose: AnimalPose): number {
  if (part < PART.frontLeft) return 0;
  const front = part <= PART.frontRight;
  return swingAngle(part, pose) + (front ? pose.lie * LIE_FRONT_FOLD : pose.sit * SIT_HIND_FOLD + pose.lie * LIE_HIND_FOLD);
}

/** The swing alone of a leg (the diagonal pairs opposite), stilled as the animal rests; the same magnitude for all four. */
export function swingAngle(part: number, pose: AnimalPose): number {
  if (part < PART.frontLeft) return 0;
  const diagonal = part === PART.frontLeft || part === PART.hindRight ? 1 : -1;
  return diagonal * pose.gait * LEG_SWING * Math.sin(pose.phase) * (1 - Math.max(pose.sit, pose.lie));
}

/**
 * Where the shader puts a vertex at `x, y, z` (the figure's own frame) of `part` (`role`), whose leg pivots at (`pivotY`, `pivotZ`), in `pose` for `shape` with paws set on `ground`: into `out`. A leg is a rod from its hip to the planted paw (stretched, angled), the paw is kept flat on its ground, a paw is kept flat on it, the body pitches front against hind and the whole figure is lifted; all of it fades as the animal sits or lies.
 */
export function animalPoint(x: number, y: number, z: number, part: number, pivotY: number, pivotZ: number, pose: AnimalPose, shape: AnimalShape, out: THREE.Vector3, ground: readonly number[] = FLAT_PAWS, role = 0, lift: readonly number[] | null = null): THREE.Vector3 {
  const walk = 1 - Math.max(pose.sit, pose.lie);
  const stance = new Float64Array(STANCE_FLOATS);
  stance[STANCE.swing] = pose.gait * LEG_SWING * Math.sin(pose.phase) * walk;
  stance[STANCE.walk] = walk;
  animalBody(shape, ground, stance);
  const pitch = lift === null ? stance[STANCE.pitch]! : lift[0]!;
  const shift = lift === null ? stance[STANCE.shift]! : lift[1]!;
  const leg = part >= PART.frontLeft;
  const paw = leg && role === ROLE.accent;
  stance[STANCE.pitch] = pitch;
  stance[STANCE.shift] = shift;
  animalPlant(shape, stance);
  animalLegs(shape, ground, stance);
  const bend = leg ? stance[STANCE.angle + part - PART.frontLeft]! : 0;
  const stretch = leg ? stance[STANCE.stretch + part - PART.frontLeft]! : 1;
  const target = leg ? ground[part - PART.frontLeft]! : 0;
  const place = (v: THREE.Vector3, k: number): THREE.Vector3 => {
    v.y = pivotY + (v.y - pivotY) * k;
    turnAboutX(v, legAngle(part, pose) - swingAngle(part, pose) + bend, pivotY, pivotZ);
    if (part !== PART.frontLeft && part !== PART.frontRight) turnAboutX(v, -pose.sit * sitPitchOf(shape), shape.leg, shape.legZ);
    v.y -= pose.lie * (shape.leg - shape.legHalf);
    turnAboutX(v, pitch, shape.leg, 0);
    v.y += shift;
    return v;
  };
  out.set(x, y, z);
  if (!paw) return place(out, stretch);
  // A paw stays flat: its middle is placed as the leg's end is (walking, with its sole on the ground), its corners keep their rest offsets from that middle.
  const middleY = PAW_HEIGHT / 2;
  const middleZ = pivotZ + PAW_FORWARD * shape.legHalf;
  const offsetY = y - middleY;
  const offsetZ = z - middleZ;
  const middle = place(new THREE.Vector3(0, middleY, middleZ), stretch);
  return out.set(x, THREE.MathUtils.lerp(middle.y, target + PAW_HEIGHT / 2, Math.min(1, walk + pose.lie)) + offsetY, middle.z + offsetZ);
}

/** Every vertex of the figure of `species` as instance 0 of `figures` draws it (the shader's arithmetic, then the instance's matrix): `visit(part, role, vertexIndex, point)`; the point is reused. */
export function drawnVertices(figures: AnimalFigures, species: number, visit: (part: number, role: number, vertex: number, point: THREE.Vector3) => void): void {
  const geometry = animalGeometry(species);
  const position = geometry.getAttribute("position");
  const rig = geometry.getAttribute(ANIMAL_RIG);
  const pose: AnimalPose = { phase: figures.poses[0]!, gait: figures.poses[1]!, sit: figures.poses[2]!, lie: figures.poses[3]! };
  const ground = Array.from(figures.grounds.subarray(0, GROUND_FLOATS));
  const lift = Array.from(figures.lifts.subarray(0, LIFT_FLOATS));
  const matrix = new THREE.Matrix4().fromArray(figures.matrices, 0);
  const point = new THREE.Vector3();
  for (let vertex = 0; vertex < position.count; vertex++) {
    animalPoint(position.getX(vertex), position.getY(vertex), position.getZ(vertex), rig.getX(vertex), rig.getZ(vertex), rig.getW(vertex), pose, ANIMAL_SHAPES[species]!, point, ground, rig.getY(vertex), lift);
    visit(rig.getX(vertex), rig.getY(vertex), vertex, point.applyMatrix4(matrix));
  }
}

/** Where the middle of each paw's underside is as drawn (front left, front right, hind left, hind right): the mean of the paw's four lowest corners. */
export function drawnSoles(figures: AnimalFigures, species: number): THREE.Vector3[] {
  const rest = animalGeometry(species);
  const position = rest.getAttribute("position");
  const sums = [0, 1, 2, 3].map(() => ({ at: new THREE.Vector3(), count: 0 }));
  drawnVertices(figures, species, (part, role, vertex, point) => {
    if (part < PART.frontLeft || role !== ROLE.accent || position.getY(vertex) > 1e-6) return;
    const sum = sums[part - PART.frontLeft]!;
    sum.at.add(point);
    sum.count++;
  });
  return sums.map((sum) => sum.at.divideScalar(sum.count));
}

/** The stride phase (rad) the crowd's `stride` row (rad of walk) gives an animal of `shape` that has walked a whole number of strides plus `share` of one. */
export function strideAt(shape: AnimalShape, share: number): number {
  return share * shape.stride * STRIDE_RADIANS_PER_METRE;
}

/** One animal of `species` at (x, z) facing `yaw` walking at `speed` m/s (the species' full walk by default), its stride at `share` of a stride and its feet `feetY` up, drawn for `frames` frames over `stoops`, the way the crowd would pose it: the figures drawn. */
export function drawnAnimal(species: number, x: number, z: number, yaw: number, options: { share?: number; speed?: number; feetY?: number; stoops?: Stoops | null; frames?: number; art?: AnimalArt } = {}): AnimalFigures {
  const poses = createCrowdPoses(1);
  poses.shown[0] = 1;
  poses.look[0] = ((species << LOOK.speciesShift) | CAT_COAT.orange) >>> 0;
  poses.x[0] = x;
  poses.z[0] = z;
  poses.yaw[0] = yaw;
  poses.speed[0] = options.speed ?? SPECIES_SPEED[species]!;
  poses.stride[0] = strideAt(ANIMAL_SHAPES[species]!, options.share ?? 0);
  poses.feetY[0] = options.feetY ?? 0;
  const art = options.art ?? new AnimalArt(1);
  art.stoops = options.stoops ?? null;
  for (let frame = 0; frame < (options.frames ?? 60); frame++) art.update(poses, 0, 0, { seen: () => true }, 1 / FRAME_HZ);
  return art.figuresOf(species);
}
