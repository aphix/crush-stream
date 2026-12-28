import * as THREE from "three";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";

/**
 * The open world's cats and dogs: one flat-shaded low-poly quadruped per species (boxes for the body, head, ears, tail and four legs with paws), instanced, its legs swung and its body sat or laid down in
 * the vertex shader from a pose per instance. `animalPoint` (`animal-figure.test-util.ts`) is the shader's arithmetic in TypeScript, so a test can check what the GPU draws.
 */

/** Which part a vertex belongs to: the legs swing and fold about their tops, the rest rides the body. */
export const PART = { body: 0, head: 1, tail: 2, frontLeft: 3, frontRight: 4, hindLeft: 5, hindRight: 6 } as const;
/** Which colour a vertex takes: the instance's coat, its accent (paws, muzzle), or the dark of a nose. */
export const ROLE = { coat: 0, accent: 1, dark: 2 } as const;

/** A quadruped's build (m): leg length (the hip's height), body, head, ears, snout and tail; `stride` the metres of one whole stride (both pairs of legs) at a walk. */
export type AnimalShape = {
  leg: number;
  legHalf: number;
  legX: number;
  legZ: number;
  bodyLength: number;
  bodyHalfWidth: number;
  bodyHalfHeight: number;
  headHalf: number;
  earHalf: number;
  earHeight: number;
  floppyEars: boolean;
  snout: number;
  tailLength: number;
  tailHalf: number;
  tailLift: number;
  stride: number;
};

/** A domestic cat (~46 cm of body, ~25 cm at the shoulder, ~0.5 m a stride) and a medium dog (~62 cm of body, ~50 cm at the shoulder, ~0.9 m a stride): tuned by feel on those sizes. */
export const ANIMAL_SHAPES: Readonly<Record<number, AnimalShape>> = {
  [SPECIES.cat]: { leg: 0.17, legHalf: 0.022, legX: 0.045, legZ: 0.15, bodyLength: 0.42, bodyHalfWidth: 0.07, bodyHalfHeight: 0.07, headHalf: 0.06, earHalf: 0.022, earHeight: 0.05, floppyEars: false, snout: 0, tailLength: 0.28, tailHalf: 0.015, tailLift: 1, stride: 0.5 },
  [SPECIES.dog]: { leg: 0.3, legHalf: 0.035, legX: 0.07, legZ: 0.22, bodyLength: 0.62, bodyHalfWidth: 0.11, bodyHalfHeight: 0.1, headHalf: 0.08, earHalf: 0.035, earHeight: 0.1, floppyEars: true, snout: 0.12, tailLength: 0.3, tailHalf: 0.02, tailLift: 0.6, stride: 0.9 },
};

/** A leg's swing either way at a full walk (rad), and the folds (rad) that sit the hind legs under the haunch and stretch the legs out lying down: tuned by feel. */
export const LEG_SWING = 0.5;
export const SIT_HIND_FOLD = -1.4;
export const LIE_FRONT_FOLD = -Math.PI / 2;
export const LIE_HIND_FOLD = Math.PI / 2;
/** A paw's height (m): the leg's lowest box, in the accent colour. */
export const PAW_HEIGHT = 0.03;
/** A paw's half length, as a share of a leg's half width: short enough that a leg folded to lie down does not dig its paw into the ground (the toe and this reach ±1.1 of it from the leg's axis). */
const PAW_HALF_LENGTH = 0.85;
/** A paw's middle lies this share of a leg's half width ahead of the leg (the toe). */
export const PAW_FORWARD = 0.25;
/** A leg is stretched about its top by at most this much (and shrunk to at most this share) to reach the ground under its paw. */
export const STRETCH_MOST = 1.5;
export const STRETCH_LEAST = 0.5;
/** The body's rump is this share as wide and tall at its back as at its chest; the face this share as wide at the nose end (a cat's); a dog's snout this at its tip. */
const RUMP_SCALE = 0.86;
const FACE_SCALE = 0.88;
const SNOUT_SCALE = 0.7;
/** The neck's width as a share of the head's. */
const NECK_WIDTH = 0.7;
/** The head's middle is this share of its half size over the body's top, and ahead of its front. */
const HEAD_UP = 0.3;
const HEAD_AHEAD = 0.6;
/** A cat's ears splay outward by this (rad); a dog's ears hang from the head's top swung out by this. */
const EAR_SPLAY = 0.22;
const EAR_FLOP = 0.3;
/** The legs' flare toward their tops (the shoulder's and the thigh's), as a share of a leg's width. */
const FRONT_FLARE = 1.1;
const HIND_FLARE = 1.1;
/** The tail: boxes end to end, the first turned up by `TAIL_RISE` (times the species' lift) and each next `TAIL_CURL` more, each `TAIL_TAPER` thinner than the first, each reaching `TAIL_OVERLAP` m into the one before. */
const TAIL_SEGMENTS = 3;
const TAIL_RISE = 0.2;
const TAIL_CURL = 0.45;
const TAIL_TAPER = 0.22;
const TAIL_OVERLAP = 0.012;
const NOSE_HALF = 0.014;
/** The darkest of a coat, for noses (sRGB). */
export const NOSE_COLOUR = 0x141414;

/** How far the body pitches up when sitting (rad, about the front legs' tops): the underside of its rump, `legZ` + half the body behind them, comes down to the ground. */
export function sitPitchOf(shape: AnimalShape): number {
  return Math.asin(shape.leg / (shape.legZ + shape.bodyLength / 2));
}

/** The middle of the head of a sitting animal of `shape`: how high (m) and how far ahead of the figure's origin. */
export function sittingHead(shape: AnimalShape): { up: number; ahead: number } {
  const head = _head.set(0, shape.leg + 2 * shape.bodyHalfHeight + shape.headHalf * HEAD_UP, shape.bodyLength / 2 + shape.headHalf * HEAD_AHEAD);
  turnAboutX(head, -sitPitchOf(shape), shape.leg, shape.legZ);
  return { up: head.y, ahead: head.z };
}

/** What the stance functions read and write, in one array so no number is boxed to cross a call: the body's pitch (rad, about x, `turnAboutX`'s way: negative lifts the nose), the lift of the whole figure (m), each leg's stretch (front left, front right, hind left, hind right), where each paw's middle stands (z in the figure's frame, m), each leg's angle (rad), `actual` (where each paw's middle really is, z, once its leg is held to its limits), and `swing` and `walk` (read: the legs' nominal swing and 1 walking to 0 resting). */
export const STANCE = { pitch: 0, shift: 1, stretch: 2, reach: 6, swing: 10, walk: 11, angle: 12, actual: 16 } as const;
export const STANCE_FLOATS = 20;

/**
 * The pitch that sets the front paws' ground against the hind's, and the lift that centres the shortest and longest drop any leg needs (the stride's bob sinks it as the legs swing), into `out`, for paws on `ground`
 * (their contact heights over the figure's origin, front left first). Resting, the lift is the paws' mean and the body does not pitch. The body, not a leg, climbs a riser: a leg reaches only its own limit.
 */
export function animalBody(shape: AnimalShape, ground: ArrayLike<number>, out: Float64Array): void {
  const swing = out[STANCE.swing]!;
  const walk = out[STANCE.walk]!;
  const pitch = -Math.atan(((ground[0]! + ground[1]! - ground[2]! - ground[3]!) * 0.5) / (2 * shape.legZ)) * walk;
  const front = shape.leg - shape.legZ * Math.sin(pitch);
  const hind = shape.leg + shape.legZ * Math.sin(pitch);
  let most = -Infinity;
  let least = Infinity;
  for (let leg = 0; leg < 4; leg++) {
    const need = (leg < 2 ? front : hind) - ground[leg]!;
    most = Math.max(most, need);
    least = Math.min(least, need);
  }
  const mean = (ground[0]! + ground[1]! + ground[2]! + ground[3]!) * 0.25;
  const shift = mean + (shape.leg * Math.cos(swing) * Math.cos(pitch) - (most + least) * 0.5 - mean) * walk;
  out[STANCE.pitch] = pitch;
  out[STANCE.shift] = shift;
}

/** Where each paw's middle is to stand (`out[STANCE.reach]`, z in the figure's frame) for the pitch and swing in `out`: where its leg would plant it on level ground, which no ground under it moves. A paw lies flat, its middle a toe ahead of the leg's end. */
export function animalPlant(shape: AnimalShape, out: Float64Array): void {
  const swing = out[STANCE.swing]!;
  const pitch = out[STANCE.pitch]!;
  const toe = PAW_FORWARD * shape.legHalf;
  const length = shape.leg - PAW_HEIGHT;
  for (let leg = 0; leg < 4; leg++) {
    const la = leg === 0 || leg === 3 ? swing : -swing;
    out[STANCE.reach + leg] = (leg < 2 ? shape.legZ : -shape.legZ) * Math.cos(pitch) - length * Math.sin(la) + toe;
  }
}

/** How many times the end of a leg's tilt is solved: its corner that rides highest sets where the end must come to. */
const LEG_END_PASSES = 3;

/**
 * Each leg's stretch and angle, for the pitch and lift in `out` and its paws to stand where `animalPlant` put them on `ground`: a rod from the hip to the leg's end, which comes to the paw's top (the leg's highest bottom
 * corner, `legHalf` either side of its end across the tilt, meets the paw's top plane) a toe behind the paw's middle, so a leg always ends on its paw. The stretch is whatever that takes: no leg is left short of its paw (the body is
 * set so none is far from its own length, `animalBody`). The angle is the leg's own turn about its top, before the body's pitch. `actual` is where each paw's middle then is.
 */
export function animalLegs(shape: AnimalShape, ground: ArrayLike<number>, out: Float64Array): void {
  const walk = out[STANCE.walk]!;
  const pitch = out[STANCE.pitch]!;
  const shift = out[STANCE.shift]!;
  const toe = PAW_FORWARD * shape.legHalf;
  const length = shape.leg - PAW_HEIGHT;
  for (let leg = 0; leg < 4; leg++) {
    const pivotZ = leg < 2 ? shape.legZ : -shape.legZ;
    const hipY = shape.leg - pivotZ * Math.sin(pitch) + shift;
    const hipZ = pivotZ * Math.cos(pitch);
    const endZ = out[STANCE.reach + leg]! - toe;
    let turn = pitch;
    let size = length;
    for (let pass = 0; pass < LEG_END_PASSES; pass++) {
      const endY = ground[leg]! + PAW_HEIGHT - shape.legHalf * Math.abs(Math.sin(turn));
      size = Math.max(Math.sqrt((endY - hipY) * (endY - hipY) + (endZ - hipZ) * (endZ - hipZ)), 1e-3);
      turn = Math.atan2(hipZ - endZ, hipY - endY);
    }
    const stretch = 1 + (size / length - 1) * walk;
    const angle = (turn - pitch) * walk;
    out[STANCE.stretch + leg] = stretch;
    out[STANCE.angle + leg] = angle;
    out[STANCE.actual + leg] = hipZ - length * stretch * Math.sin(angle + pitch) + toe;
  }
}

const _out = new THREE.Vector3();
const _head = new THREE.Vector3();

/** How high (m) the neck a head nods on is: the chest's top, at the body's front end. */
export function neckHeight(shape: AnimalShape): number {
  return shape.leg + 2 * shape.bodyHalfHeight;
}

/** Where a leash ends, a little behind the neck's front and just over its top (m). */
const COLLAR = { back: 0.04, over: 0.015 } as const;
export const NECK_FLOATS = 2;

/** How far ahead of its middle and how high over the ground under it (m) the top of the neck is of one that sits and lies by `sit` and `lie`, into `out` from `at`: `animalPoint`'s turn and drop. */
export function neckTop(shape: AnimalShape, sit: number, lie: number, out: Float32Array, at: number): void {
  const pitch = sit * sitPitchOf(shape);
  const up = neckHeight(shape) + COLLAR.over - shape.leg;
  const ahead = shape.bodyLength / 2 - COLLAR.back - shape.legZ;
  out[at] = shape.legZ + ahead * Math.cos(pitch) - up * Math.sin(pitch);
  out[at + 1] = shape.leg + up * Math.cos(pitch) + ahead * Math.sin(pitch) - lie * (shape.leg - shape.legHalf);
}

/** About the x axis by `angle`, around (y, z) = (`pivotY`, `pivotZ`), in place. */
export function turnAboutX(point: THREE.Vector3, angle: number, pivotY: number, pivotZ: number): void {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dy = point.y - pivotY;
  const dz = point.z - pivotZ;
  point.y = pivotY + dy * c - dz * s;
  point.z = pivotZ + dy * s + dz * c;
}

/**
 * One box of the figure about (`x`, `y`, `z`) with half sizes `hx`, `hy`, `hz`, in `part` and `role`; a leg's top is at its pivot (`pivotY`, `pivotZ`). Its shape: `ends` scales x and y at the back and front
 * ends (`y` about the bottom, so a belly line stays level), `topScale` the top ring's x and z (an ear's point, a thigh's flare), `lean` turns it about z (rad, the tip toward +x) through its bottom centre
 * (its top centre with `leanTop`: a floppy ear), `tilt` turns it about x (rad, lifting a box that extends toward -z) about (`tiltY`, `tiltZ`) from its middle.
 */
type Box = { x: number; y: number; z: number; hx: number; hy: number; hz: number; part: number; role: number; pivotY?: number; pivotZ?: number; ends?: readonly [number, number]; topScale?: number; lean?: number; leanTop?: boolean; tilt?: number; tiltY?: number; tiltZ?: number };
type Buffers = { position: number[]; normal: number[]; rig: number[] };

/** Each face's corners (index = x bit + 2 y bit + 4 z bit), counter-clockwise seen from outside. */
const BOX_FACES = [
  [1, 3, 7, 5],
  [0, 4, 6, 2],
  [2, 6, 7, 3],
  [0, 1, 5, 4],
  [4, 5, 7, 6],
  [0, 2, 3, 1],
] as const;
const QUAD_TRIANGLES = [0, 1, 2, 0, 2, 3] as const;
const CORNERS = 8;

/** `box`'s corner `corner` (index = x bit + 2 y bit + 4 z bit) as it is built: the corner of the half sizes, shaped, leaned, tilted and moved to the box's middle. */
function boxCorner(box: Box, corner: number): THREE.Vector3 {
  const top = (corner & 2) !== 0;
  const end = box.ends === undefined ? 1 : box.ends[(corner & 4) !== 0 ? 1 : 0]!;
  const flare = top ? (box.topScale ?? 1) : 1;
  const point = new THREE.Vector3((corner & 1 ? 1 : -1) * box.hx * end * flare, top ? box.hy * 2 * end - box.hy : -box.hy, (corner & 4 ? 1 : -1) * box.hz * flare);
  if (box.lean !== undefined) {
    const pivot = box.leanTop === true ? box.hy : -box.hy;
    const dy = point.y - pivot;
    const c = Math.cos(box.lean);
    const s = Math.sin(box.lean);
    const x = point.x * c + dy * s;
    point.y = pivot + dy * c - point.x * s;
    point.x = x;
  }
  if (box.tilt !== undefined) turnAboutX(point, box.tilt, box.tiltY ?? -box.hy, box.tiltZ ?? -box.hz);
  return point.add(_out.set(box.x, box.y, box.z));
}

/** A box of the figure (`Box`); flat normals. */
function addBox(into: Buffers, box: Box): void {
  const corners = Array.from({ length: CORNERS }, (_, corner) => boxCorner(box, corner));
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (const face of BOX_FACES) {
    const normal = a.subVectors(corners[face[1]]!, corners[face[0]]!).cross(b.subVectors(corners[face[2]]!, corners[face[0]]!)).normalize().clone();
    for (const at of QUAD_TRIANGLES) {
      corners[face[at]]!.toArray(into.position, into.position.length);
      normal.toArray(into.normal, into.normal.length);
      into.rig.push(box.part, box.role, box.pivotY ?? 0, box.pivotZ ?? 0);
    }
  }
}

/** The legs, each with its paw, pivoting at the body's underside; the upper leg flares toward the top (the shoulder, the thigh). */
function addLegs(into: Buffers, shape: AnimalShape): void {
  const legs = [
    [PART.frontLeft, -1, 1],
    [PART.frontRight, 1, 1],
    [PART.hindLeft, -1, -1],
    [PART.hindRight, 1, -1],
  ] as const;
  for (const [part, side, end] of legs) {
    const x = side * shape.legX;
    const z = end * shape.legZ;
    const pivot = { part, pivotY: shape.leg, pivotZ: z };
    const upper = shape.leg - PAW_HEIGHT;
    addBox(into, { x, y: PAW_HEIGHT + upper / 2, z, hx: shape.legHalf, hy: upper / 2, hz: shape.legHalf, topScale: end < 0 ? HIND_FLARE : FRONT_FLARE, role: ROLE.coat, ...pivot });
    addBox(into, { x, y: PAW_HEIGHT / 2, z: z + shape.legHalf * PAW_FORWARD, hx: shape.legHalf * 1.1, hy: PAW_HEIGHT / 2, hz: shape.legHalf * PAW_HALF_LENGTH, role: ROLE.accent, ...pivot });
  }
}

/** The tail: `TAIL_SEGMENTS` boxes end to end from the rump, each tapering and turned up a further `shape.tailLift` share of `TAIL_CURL`, so it rises and curls; each starts `TAIL_OVERLAP` inside the one before. */
function addTail(into: Buffers, shape: AnimalShape, startY: number, startZ: number): void {
  const length = shape.tailLength / TAIL_SEGMENTS;
  let y = startY;
  let z = startZ;
  for (let segment = 0; segment < TAIL_SEGMENTS; segment++) {
    const angle = shape.tailLift * (TAIL_RISE + TAIL_CURL * segment);
    const half = shape.tailHalf * (1 - TAIL_TAPER * segment);
    const far = (1 - TAIL_TAPER * (segment + 1)) / (1 - TAIL_TAPER * segment);
    const reach = length + TAIL_OVERLAP;
    addBox(into, { x: 0, y, z: z - reach / 2, hx: half, hy: half, hz: reach / 2, ends: [far, 1], part: PART.tail, role: ROLE.coat, tilt: angle, tiltY: 0, tiltZ: reach / 2 });
    y += length * Math.sin(angle);
    z -= length * Math.cos(angle);
  }
}

function animalVertices(shape: AnimalShape): Buffers {
  const into: Buffers = { position: [], normal: [], rig: [] };
  const bodyY = shape.leg + shape.bodyHalfHeight;
  const bodyTop = bodyY + shape.bodyHalfHeight;
  const front = shape.bodyLength / 2;
  addBox(into, { x: 0, y: bodyY, z: 0, hx: shape.bodyHalfWidth, hy: shape.bodyHalfHeight, hz: front, ends: [RUMP_SCALE, 1], part: PART.body, role: ROLE.coat });
  const headY = bodyTop + shape.headHalf * HEAD_UP;
  const headZ = front + shape.headHalf * HEAD_AHEAD;
  // The neck fills the corner where the head sits on the chest: from the chest's top down behind the head to its front.
  addBox(into, { x: 0, y: bodyTop - shape.headHalf * 0.1, z: front + shape.headHalf * 0.1, hx: shape.headHalf * NECK_WIDTH, hy: shape.headHalf * 0.9, hz: shape.headHalf * 0.9, part: PART.head, role: ROLE.coat });
  addBox(into, { x: 0, y: headY, z: headZ, hx: shape.headHalf, hy: shape.headHalf, hz: shape.headHalf, ends: [1, shape.snout > 0 ? 1 : FACE_SCALE], part: PART.head, role: ROLE.coat });
  const muzzleZ = headZ + shape.headHalf + shape.snout / 2;
  if (shape.snout > 0) addBox(into, { x: 0, y: headY - shape.headHalf * 0.4, z: muzzleZ - shape.headHalf * 0.1, hx: shape.headHalf * 0.5, hy: shape.headHalf * 0.45, hz: shape.snout / 2 + shape.headHalf * 0.1, ends: [1, SNOUT_SCALE], part: PART.head, role: ROLE.accent });
  const noseZ = shape.snout > 0 ? muzzleZ + shape.snout / 2 : headZ + shape.headHalf * FACE_SCALE;
  addBox(into, { x: 0, y: headY - (shape.snout > 0 ? shape.headHalf * 0.2 : shape.headHalf * 0.3), z: noseZ, hx: NOSE_HALF, hy: NOSE_HALF, hz: NOSE_HALF, part: PART.head, role: ROLE.dark });
  for (const side of [-1, 1]) {
    if (shape.floppyEars) addBox(into, { x: side * (shape.headHalf + shape.earHalf * 0.2), y: headY + shape.headHalf - shape.earHeight * 0.45, z: headZ - shape.headHalf * 0.1, hx: shape.earHalf * 0.6, hy: shape.earHeight / 2, hz: shape.earHalf, ends: [1, 0.85], lean: -side * EAR_FLOP, leanTop: true, part: PART.head, role: ROLE.coat });
    else addBox(into, { x: side * shape.headHalf * 0.55, y: headY + shape.headHalf - shape.earHeight * 0.1 + shape.earHeight / 2, z: headZ, hx: shape.earHalf * 1.3, hy: shape.earHeight / 2, hz: shape.earHalf * 0.9, topScale: 0.1, lean: side * EAR_SPLAY, part: PART.head, role: ROLE.coat });
  }
  addTail(into, shape, bodyTop - shape.tailHalf * 2, -front + TAIL_OVERLAP);
  addLegs(into, shape);
  return into;
}

/** The vertex attribute of each vertex's part, role and leg pivot (y, z). */
export const ANIMAL_RIG = "animalRig";
/** The instance attributes: pose (phase, gait, sit, lie), coat and accent colours (linear). */
export const ANIMAL_POSE = "animalPose";
export const ANIMAL_COAT = "animalCoat";
export const ANIMAL_ACCENT = "animalAccent";
export const ANIMAL_GROUND = "animalGround";
export const ANIMAL_LIFT = "animalLift";
export const ANIMAL_LEG_ANGLE = "animalLegAngle";
export const ANIMAL_LEG_STRETCH = "animalLegStretch";
export const ANIMAL_TURNS = "animalTurns";
/** Per instance, the head's turn on its neck and the tail's at its root (rad, about the body's own up, positive toward its +x), and the head's nod (rad, positive nose down). */
export const TURN_FLOATS = 3;
/** Per instance, the body's pitch (rad) and lift (m) the drawing was given (`AnimalArt` eases them): floats. */
export const LIFT_FLOATS = 2;
const POSE_FLOATS = 4;
/** The paws' contact heights (front left, front right, hind left, hind right) a figure stands on, over its own origin (m). */
export const GROUND_FLOATS = 4;
export const COLOUR_FLOATS = 3;
export const MATRIX_FLOATS = 16;

/** The figure of `species` (`SPECIES.cat` or `dog`) at rest, standing, +z forward, its feet on y = 0. */
export function animalGeometry(species: number): THREE.BufferGeometry {
  const buffers = animalVertices(ANIMAL_SHAPES[species]!);
  return new THREE.BufferGeometry()
    .setAttribute("position", new THREE.Float32BufferAttribute(buffers.position, 3))
    .setAttribute("normal", new THREE.Float32BufferAttribute(buffers.normal, 3))
    .setAttribute(ANIMAL_RIG, new THREE.Float32BufferAttribute(buffers.rig, 4));
}

/** `animalPoint` in GLSL, the same turns in the same order (a test of the TypeScript checks what is drawn): the turn, then the leg's and the body's angles, read before the normal and the position are posed. */
const ANIMAL_TURN = /* glsl */ `
vec2 animalTurn(vec2 yz, float angle, vec2 pivot) {
  vec2 d = yz - pivot;
  return pivot + vec2(d.x * cos(angle) - d.y * sin(angle), d.x * sin(angle) + d.y * cos(angle));
}
float animalByLeg(vec4 v, float part) {
  return part < 3.5 ? v.x : part < 4.5 ? v.y : part < 5.5 ? v.z : v.w;
}
// The leg's stretch, swing and fold, the sitting turn, the lying drop, then the pitch and lift that set the paws on the ground (the order animalPoint has).
vec2 animalPlace(vec2 yz, vec2 pivot, float stretch, float legAngle, float bodyAngle, float lie, float pitch, float shift, vec4 shape) {
  yz.x = pivot.x + (yz.x - pivot.x) * stretch;
  yz = animalTurn(yz, legAngle, pivot);
  yz = animalTurn(yz, bodyAngle, shape.zw);
  yz.x -= lie * shape.y;
  yz = animalTurn(yz, pitch, vec2(shape.z, 0.0));
  yz.x += shift;
  return yz;
}`;
const ANIMAL_ANGLES = /* glsl */ `
float animalPart = ${ANIMAL_RIG}.x;
bool animalIsHead = abs(animalPart - ${PART.head}.0) < 0.5;
float animalYaw = animalIsHead ? ${ANIMAL_TURNS}.x : abs(animalPart - ${PART.tail}.0) < 0.5 ? ${ANIMAL_TURNS}.y : 0.0;
vec2 animalRoot = vec2(0.0, animalIsHead ? animalFoot.y : -animalFoot.y);
float animalNod = animalIsHead ? ${ANIMAL_TURNS}.z : 0.0;
float animalRest = max(${ANIMAL_POSE}.z, ${ANIMAL_POSE}.w);
float animalFront = step(animalPart, ${PART.frontRight}.5);
float animalLeg = step(${PART.frontLeft}.0 - 0.5, animalPart) * (animalByLeg(${ANIMAL_LEG_ANGLE}, animalPart)
  + animalFront * ${ANIMAL_POSE}.w * ${LIE_FRONT_FOLD.toFixed(3)} + (1.0 - animalFront) * (${ANIMAL_POSE}.z * ${SIT_HIND_FOLD.toFixed(3)} + ${ANIMAL_POSE}.w * ${LIE_HIND_FOLD.toFixed(3)}));
float animalBody = (abs(animalPart - ${PART.frontLeft}.0) < 0.5 || abs(animalPart - ${PART.frontRight}.0) < 0.5) ? 0.0 : -${ANIMAL_POSE}.z * animalShape.x;
float animalWalk = 1.0 - animalRest;
float animalPitch = ${ANIMAL_LIFT}.x;
float animalShift = ${ANIMAL_LIFT}.y;
float animalIsLeg = step(${PART.frontLeft}.0 - 0.5, animalPart);
float animalPaw = animalIsLeg * step(${ROLE.accent}.0 - 0.5, ${ANIMAL_RIG}.y) * step(${ANIMAL_RIG}.y, ${ROLE.accent}.0 + 0.5);
float animalGi = animalByLeg(${ANIMAL_GROUND}, animalPart);
float animalStretch = mix(1.0, animalByLeg(${ANIMAL_LEG_STRETCH}, animalPart), animalIsLeg);`;

/** The WebGPU half of the animals' patch (`present/figure-nodes.ts`). */
const ANIMAL_KEY = "animal-figure";
export const ANIMAL_NODE_PATCH = new NodePatch(ANIMAL_KEY);

const animalShapes = new WeakMap<THREE.Material, THREE.Vector4>();
const animalFeet = new WeakMap<THREE.Material, THREE.Vector4>();

/** The foot uniform (`animalFoot`: x the leg's half width, y how far from the middle the head and the tail are rooted, z the height the head nods on) `material` was made with, read per material as `animalShapeOf` is. */
export function animalFootOf(material: THREE.Material): THREE.Vector4 | undefined {
  return animalFeet.get(material);
}

/** The shape (`animalShape`) `material` was made with: a graph shared by the species' materials reads it per material. */
export function animalShapeOf(material: THREE.Material): THREE.Vector4 | undefined {
  return animalShapes.get(material);
}

/** Standard lighting, each vertex coloured by its role from the instance's coat, its legs and body posed by the instance's pose (`animalShape`: the sitting pitch, the lying drop, the shoulder's y and z). */
function animalMaterial(shape: AnimalShape): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  const nose = new THREE.Color(NOSE_COLOUR);
  const shapeUniform = { value: new THREE.Vector4(sitPitchOf(shape), shape.leg - shape.legHalf, shape.leg, shape.legZ) };
  const footUniform = { value: new THREE.Vector4(shape.legHalf, shape.bodyLength / 2, neckHeight(shape), 0) };
  animalShapes.set(material, shapeUniform.value);
  animalFeet.set(material, footUniform.value);
  return patchMaterial(material, {
    glsl: (shader) => {
      shader.uniforms.animalShape = shapeUniform;
      shader.uniforms.animalFoot = footUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\nuniform vec4 animalShape;\nuniform vec4 animalFoot;\nattribute vec4 ${ANIMAL_RIG};\nattribute vec4 ${ANIMAL_GROUND};\nattribute vec2 ${ANIMAL_LIFT};\nattribute vec4 ${ANIMAL_LEG_ANGLE};\nattribute vec4 ${ANIMAL_LEG_STRETCH};\nattribute vec3 ${ANIMAL_TURNS};\nattribute vec4 ${ANIMAL_POSE};\nattribute vec3 ${ANIMAL_COAT};\nattribute vec3 ${ANIMAL_ACCENT};\nvarying vec3 vAnimalColour;${ANIMAL_TURN}`,
        )
        .replace(
          "#include <beginnormal_vertex>",
          `${ANIMAL_ANGLES}
#include <beginnormal_vertex>
objectNormal.yz = animalTurn(objectNormal.yz, animalNod, vec2(0.0));
objectNormal.xz = animalTurn(objectNormal.xz, -animalYaw, vec2(0.0));
objectNormal.yz = animalTurn(objectNormal.yz, animalLeg * (1.0 - animalPaw), vec2(0.0));
objectNormal.yz = animalTurn(objectNormal.yz, animalBody * (1.0 - animalPaw), vec2(0.0));
objectNormal.yz = animalTurn(objectNormal.yz, animalPitch * (1.0 - animalPaw), vec2(0.0));`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
transformed.yz = animalTurn(transformed.yz, animalNod, vec2(animalFoot.z, animalFoot.y));
transformed.xz = animalTurn(transformed.xz, -animalYaw, animalRoot);
vec2 animalSpot = animalPlace(transformed.yz, ${ANIMAL_RIG}.zw, animalStretch, animalLeg, animalBody, ${ANIMAL_POSE}.w, animalPitch, animalShift, animalShape);
vec2 animalToe = vec2(${PAW_HEIGHT.toFixed(3)} * 0.5, ${ANIMAL_RIG}.w + ${PAW_FORWARD.toFixed(3)} * animalFoot.x);
vec2 animalEnd = animalPlace(vec2(${PAW_HEIGHT.toFixed(3)}, ${ANIMAL_RIG}.w), ${ANIMAL_RIG}.zw, animalStretch, animalLeg, animalBody, ${ANIMAL_POSE}.w, animalPitch, animalShift, animalShape);
vec2 animalFlat = vec2(animalGi + ${PAW_HEIGHT.toFixed(3)} * 0.5 + (transformed.y - animalToe.x), animalEnd.y + ${PAW_FORWARD.toFixed(3)} * animalFoot.x + (transformed.z - animalToe.y));
transformed.yz = mix(animalSpot, animalFlat, animalPaw * animalWalk);
vAnimalColour = ${ANIMAL_RIG}.y < ${ROLE.coat}.5 ? ${ANIMAL_COAT} : ${ANIMAL_RIG}.y < ${ROLE.accent}.5 ? ${ANIMAL_ACCENT} : vec3(${nose.r.toFixed(5)}, ${nose.g.toFixed(5)}, ${nose.b.toFixed(5)});`,
        );
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vAnimalColour;").replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= vAnimalColour;");
    },
    key: () => ANIMAL_KEY,
    node: ANIMAL_NODE_PATCH,
  });
}

/** The per-instance attributes in one interleaved buffer (WebGPU allows eight vertex buffers a draw, one each otherwise): the attribute, its floats, and where it starts in an instance's `INSTANCE_FLOATS`. */
const INSTANCE_FIELDS = [
  [ANIMAL_POSE, POSE_FLOATS],
  [ANIMAL_COAT, COLOUR_FLOATS],
  [ANIMAL_ACCENT, COLOUR_FLOATS],
  [ANIMAL_GROUND, GROUND_FLOATS],
  [ANIMAL_LIFT, LIFT_FLOATS],
  [ANIMAL_LEG_ANGLE, GROUND_FLOATS],
  [ANIMAL_LEG_STRETCH, GROUND_FLOATS],
  [ANIMAL_TURNS, TURN_FLOATS],
] as const;
export const INSTANCE_FLOATS = INSTANCE_FIELDS.reduce((sum, [, floats]) => sum + floats, 0);

/** One species' draw and the buffers its caller rewrites each frame: `uploads` are the buffers to flag after a rewrite. The per-instance fields are views of one interleaved array, each starting at instance 0's value: instance `i`'s is at `i * INSTANCE_FLOATS` in it. */
export type AnimalFigures = {
  mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  matrices: Float32Array;
  poses: Float32Array;
  coats: Float32Array;
  accents: Float32Array;
  /** The paws' contact heights over the instance's origin (`GROUND_FLOATS`). */
  grounds: Float32Array;
  /** The body's pitch and lift over its origin (`LIFT_FLOATS`). */
  lifts: Float32Array;
  /** Each leg's angle (rad) and stretch (front left first). */
  legAngles: Float32Array;
  legStretches: Float32Array;
  /** The head's and the tail's turn and the head's nod (`TURN_FLOATS`). */
  turns: Float32Array;
  uploads: readonly { needsUpdate: boolean }[];
};

/** The names of the cats' and dogs' instanced meshes: the hook's sight line passes them, as it passes the crowd's far figures. */
export const ANIMAL_MESH_NAMES = { cat: "openworld-cats", dog: "openworld-dogs" } as const;

/** `capacity` figures of `species` in one draw, none shown yet. */
export function animalFigures(species: number, capacity: number): AnimalFigures {
  const geometry = animalGeometry(species);
  const mesh = new THREE.InstancedMesh(geometry, animalMaterial(ANIMAL_SHAPES[species]!), capacity);
  const matrixData = new Float32Array(capacity * MATRIX_FLOATS);
  const matrices = new THREE.InstancedBufferAttribute(matrixData, MATRIX_FLOATS).setUsage(THREE.DynamicDrawUsage);
  const data = new Float32Array(capacity * INSTANCE_FLOATS);
  const buffer = new THREE.InstancedInterleavedBuffer(data, INSTANCE_FLOATS, 1).setUsage(THREE.DynamicDrawUsage);
  const views: Float32Array[] = [];
  let offset = 0;
  for (const [name, floats] of INSTANCE_FIELDS) {
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, floats, offset));
    views.push(data.subarray(offset));
    offset += floats;
  }
  mesh.instanceMatrix = matrices;
  mesh.name = species === SPECIES.cat ? ANIMAL_MESH_NAMES.cat : ANIMAL_MESH_NAMES.dog;
  mesh.frustumCulled = false;
  // The sun's depth pass would draw the unposed figure (a sitting cat's shadow standing): no shadow, as the far figures.
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.count = 0;
  mesh.visible = false;
  return { mesh, matrices: matrixData, poses: views[0]!, coats: views[1]!, accents: views[2]!, grounds: views[3]!, lifts: views[4]!, legAngles: views[5]!, legStretches: views[6]!, turns: views[7]!, uploads: [matrices, buffer] };
}
