import * as THREE from "three";
import { BODY_VERTICES, bodyIndex, bodyShare } from "./dummy-bodies.ts";
import { ankleShare, hairShare, HAND_LENGTH, hipShare, neckShare, restFits, sideOf } from "./dummy-fit.ts";
import { FACE_FRONT_FROM, FACE_FRONT_TO, FACE_HALF_WIDTH, headAt, measureFace, measureHead, PRINT_WIDER, printedAs, printV, RIM_AT } from "./dummy-head.ts";
import { scalpHairline } from "./dummy-hair.ts";
import { loft, type Lofted } from "./dummy-loft.ts";
import { BACK_FADE_WIDTH, BONES_ATTRIBUTE, BUILD, EVERY_BUILD, FLAGS_AT, HEAD, isDrawn, KINDS_ATTRIBUTE, LEFT_ARM, LEFT_FOOT, LEFT_LEG, NO_PRINT, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, PRINT_ATTRIBUTE, RIGHT_ARM, RIGHT_FOOT, RIGHT_LEG, ROLE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, smooth, TORSO, type Fit } from "./dummy-rig.ts";
import { dressRow } from "./dummy-dress.ts";
import { BELT_BOTTOM, hangAttribute, SLEEVE_FROM_SHARE } from "./dummy-garments.ts";
import { UNDER_CAP, wearFor } from "./dummy-wear.ts";
import { underHair } from "./dummy-hair.ts";
import { swayWeights, type Sways } from "./dummy-jiggle.ts";
import { once } from "../kernel/scalar.ts";
import { decimate } from "../vehicle/cage-mesh.ts";
import { interleaveAttributes } from "../vehicle/vertex-buffers.ts";
import { detAtan2, hypot3 } from "../kernel/physics-core.js";

/**
 * The dummy's one continuous body: `dummyGeometry` takes the three fitted bodies (one topology, three rest position sets), gives
 * every vertex two of the twelve `PARTS` as bones with a blend between them and a colour role, and lofts each build's wear after.
 * `DummyMesh` (`ragdoll-mesh.ts`) poses it in the vertex shader; `skinPoint` is that skinning in TS.
 */

const { SHIRT, SKIN, LEGS, HAIR, SHOE, LOCKS, ARM } = ROLE;

/** Bones (first, second, weight of the second) for a `weight` between `first` and `second`: a whole weight is the one bone alone. */
function blendOf(first: number, second: number, weight: number): [number, number, number] {
  return weight <= 0 ? [first, first, 0] : weight >= 1 ? [second, second, 0] : [first, second, weight];
}

/** The foot is the shoe below this height (m); the shin above is the trouser's. */
const FOOT_TOP = 0.1;

/** A cast or a bandage starts under this height (m): the elbow's own bend stays free. */
const WRAP_TOP = 1.13;

/**
 * The body's bones, roles and prints, from the man's fit: the three builds share one topology, so a vertex is the same
 * anatomy on each. Neck skin begins where the neck's blend is done, all round: below it the shirt's neckline is the slot's
 * cut (front and back), so it follows the trapezius instead of cutting the mesh's rings in a zigzag. The face is the slot's
 * face print, projected flat from the front; the scalp under the hair has its place on that print too, at no weight, or the whole
 * picture would be squeezed into the triangles between skin and hair. Her nose hangs lower than his, so her v is her own (in the
 * cell's lane, `NO_PRINT`). A print weight under 0 is the forearm's share of a vertex: where a cast or a bandage goes on.
 */
function paintBody(fit: Fit): { bones: number[]; roleKind: number[]; print: number[] } {
  const head = measureHead(fit);
  const herFace = measureFace(restFits().woman);
  const height = head.top - head.chin;
  const wrist = fit.fingertipY + HAND_LENGTH;
  const { shoulderWeight: arm, elbowWeight: elbow } = fit;
  const knee = bodyShare("knee");
  const bones: number[] = [];
  const roleKind: number[] = [];
  const print: number[] = [];
  for (let i = 0; i < BODY_VERTICES; i++) {
    const [x, y, z] = [fit.rest[i * 3]!, fit.rest[i * 3 + 1]!, fit.rest[i * 3 + 2]!];
    const isLeft = sideOf(fit.rest, i) < 0;
    const upperArm = isLeft ? LEFT_ARM : RIGHT_ARM;
    const thigh = isLeft ? LEFT_LEG : RIGHT_LEG;
    const foot = isLeft ? LEFT_FOOT : RIGHT_FOOT;
    const ankleWeight = ankleShare(y);
    if (elbow[i]! > 0) bones.push(...blendOf(upperArm, upperArm + 1, elbow[i]!));
    else if (arm[i]! > 0) bones.push(...blendOf(TORSO, upperArm, arm[i]!));
    else if (fit.hipWeight[i]! > 0) bones.push(...(fit.hipWeight[i]! < 1 ? blendOf(TORSO, thigh, fit.hipWeight[i]!) : knee[i]! < 1 ? blendOf(thigh, thigh + 1, knee[i]!) : blendOf(thigh + 1, foot, ankleWeight)));
    else bones.push(...blendOf(TORSO, HEAD, fit.neckWeight[i]!));
    const isHand = fit.shoulderWeight[i]! >= 1 && y < wrist;
    const isSkin = isHand || fit.neckWeight[i]! >= 1;
    const role = y < FOOT_TOP ? SHOE : isSkin ? SKIN : fit.shoulderWeight[i]! >= SLEEVE_FROM_SHARE ? ARM : fit.hipWeight[i]! > 0 ? LEGS : SHIRT;
    let kind: number = role;
    let printed: readonly number[] = NO_PRINT;
    if (fit.neckWeight[i] === 1 && role === SKIN) {
      const [, halfDepth, middleZ] = headAt(head, y);
      const frontness = (z - middleZ) / halfDepth;
      if (y > head.chin + height * scalpHairline(detAtan2(Math.abs(x), z))) kind = y > head.chin + RIM_AT * height ? HAIR : LOCKS;
      printed = [0.5 + (x * PRINT_WIDER) / (2 * FACE_HALF_WIDTH), printV(y), NO_PRINT[2] - printV(printedAs(herFace, y)), kind === SKIN ? smooth(FACE_FRONT_FROM, FACE_FRONT_TO, frontness) : 0];
    } else if (fit.shoulderWeight[i]! >= 1) printed = [0, 0, NO_PRINT[2], y < WRAP_TOP ? -elbow[i]! : 0];
    roleKind.push(kind, EVERY_BUILD);
    print.push(...printed);
  }
  return { bones, roleKind, print };
}

/** `a` (`aSize` floats a vertex) and `b` (`bSize`) interleaved vertex by vertex: two attributes packed in one. */
function interleave(a: ArrayLike<number>, aSize: number, b: ArrayLike<number>, bSize: number): Float32Array {
  const size = aSize + bSize;
  const out = new Float32Array((a.length / aSize) * size);
  for (let i = 0; i < a.length / aSize; i++) {
    for (let k = 0; k < aSize; k++) out[i * size + k] = a[i * aSize + k]!;
    for (let k = 0; k < bSize; k++) out[i * size + aSize + k] = b[i * bSize + k]!;
  }
  return out;
}

/** The vertex normals (not of length 1) of the mesh at `at` over `triangles`, into `out`. */
export function normalsInto(at: Float32Array, triangles: ArrayLike<number>, out: Float32Array): void {
  out.fill(0);
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t]! * 3;
    const b = triangles[t + 1]! * 3;
    const c = triangles[t + 2]! * 3;
    const ux = at[b]! - at[a]!;
    const uy = at[b + 1]! - at[a + 1]!;
    const uz = at[b + 2]! - at[a + 2]!;
    const wx = at[c]! - at[a]!;
    const wy = at[c + 1]! - at[a + 1]!;
    const wz = at[c + 2]! - at[a + 2]!;
    const x = uy * wz - uz * wy;
    const y = uz * wx - ux * wz;
    const z = ux * wy - uy * wx;
    for (let k = 0; k < 3; k++) {
      const v = triangles[t + k]! * 3;
      out[v]! += x;
      out[v + 1]! += y;
      out[v + 2]! += z;
    }
  }
}

/** Groups of the vertices `isIn` names that lie in one place (0.01 mm) at `rest`: where two pieces of her hair meet, each has its own there. */
export function seamsOf(rest: ArrayLike<number>, isIn: (v: number) => boolean, count: number): number[][] {
  const places = new Map<string, number[]>();
  for (let v = BODY_VERTICES; v < count; v++) {
    if (!isIn(v)) continue;
    const key = [0, 1, 2].map((k) => Math.round(rest[v * 3 + k]! * 1e5)).join();
    const place = places.get(key);
    if (place === undefined) places.set(key, [v]);
    else place.push(v);
  }
  return [...places.values()].filter((place) => place.length > 1);
}

/** One normal for each of `seams`: the pieces' own ones met there in a crease all round her head. */
export function joinNormals(normals: Float32Array, seams: readonly (readonly number[])[]): void {
  for (const seam of seams) {
    for (let k = 0; k < 3; k++) {
      const all = seam.reduce((sum, v) => sum + normals[v * 3 + k]!, 0);
      for (const v of seam) normals[v * 3 + k] = all;
    }
  }
}

/** The face's skin but the nose is evened out this often, each vertex half way to its neighbours: its few large triangles threw edges of shade across the cheek. */
const FACE_EVENED = 3;
/** The nose (m, half width, from, to): its form is as small as the mesh there. */
const NOSE_BOX = [0.02, 1.562, 1.64] as const;

/** By vertex of the face that is evened out, its neighbours over `index`. */
function faceNeighbours(man: Fit, index: readonly number[]): Map<number, Set<number>> {
  const near = new Map<number, Set<number>>();
  for (let v = 0; v < BODY_VERTICES; v++) {
    const [x, y, z] = [man.rest[v * 3]!, man.rest[v * 3 + 1]!, man.rest[v * 3 + 2]!];
    const isNose = Math.abs(x) < NOSE_BOX[0] && y > NOSE_BOX[1] && y < NOSE_BOX[2];
    if (man.neckWeight[v] === 1 && z > 0 && !isNose) near.set(v, new Set());
  }
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) for (let o = 1; o < 3; o++) near.get(index[t + k]!)?.add(index[t + ((k + o) % 3)]!);
  return near;
}

/** The vertex normals of `positions` over `index`, `seams` joined and the face evened out over its neighbours `near`. */
function normalsOf(positions: Float32Array, index: readonly number[], seams: readonly (readonly number[])[], near: ReadonlyMap<number, ReadonlySet<number>>): Float32Array {
  const normals = new Float32Array(positions.length);
  normalsInto(positions, index, normals);
  joinNormals(normals, seams);
  const one = (v: number): void => {
    const long = hypot3(normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!) || 1;
    for (let k = 0; k < 3; k++) normals[v * 3 + k]! /= long;
  };
  for (let v = 0; v < normals.length / 3; v++) one(v);
  for (let round = 0; round < FACE_EVENED; round++) {
    const before = normals.slice(0, BODY_VERTICES * 3);
    for (const [v, others] of near) {
      for (let k = 0; k < 3; k++) for (const other of others) normals[v * 3 + k]! += before[other * 3 + k]! / others.size;
      one(v);
    }
  }
  return normals;
}

/** Vertices of the hip's blend (the thigh's weight between these), clear of the crotch (|x| over `SETTLE_OUT`, m), that `hipSettle` reads. */
const SETTLE_BLEND = [0.05, 0.95] as const;
const SETTLE_OUT = 0.12;

/** How far (m) `fit`'s hips stand under the man's, on average, over the vertices of the hip's blend: the skin's weights are the man's. */
function hipSettle(man: Fit, fit: Fit): number {
  let [sum, count] = [0, 0];
  for (let i = 0; i < BODY_VERTICES; i++) {
    const w = man.hipWeight[i]!;
    if (w < SETTLE_BLEND[0] || w > SETTLE_BLEND[1] || man.shoulderWeight[i]! > 0 || Math.abs(fit.rest[i * 3]!) < SETTLE_OUT) continue;
    sum += man.rest[i * 3 + 1]! - fit.rest[i * 3 + 1]!;
    count++;
  }
  return sum / count;
}

/**
 * The wear vertices from `first` on, hung over the hips (`Shell.skinned`), are skinned between the torso and the thigh of the side they hang on by the same weight the skin
 * under them has there (`hipShare` of the vertex's height plus `settle`, and its distance from the centre line): the garment bends with the skin, and neighbouring vertices
 * differ smoothly, so no triangle of it is torn between two blends.
 */
function followHips(wear: Lofted, first: number, settle: number): void {
  for (let v = first; v < wear.position.length / 3; v++) {
    const x = wear.position[v * 3]!;
    wear.bones[v * 3] = TORSO;
    wear.bones[v * 3 + 1] = x < 0 ? LEFT_LEG : RIGHT_LEG;
    const behind = wear.position[v * 3 + 2]! < 0;
    wear.bones[v * 3 + 2] = hipShare(wear.position[v * 3 + 1]! + settle, Math.abs(x)) * (behind ? smooth(0, BACK_FADE_WIDTH, Math.abs(x)) : 1);
  }
}

/** The wear vertices from `first` on, hung about the neck (`Shell.skinned`), are skinned between the torso and the head by `share` of the vertex's height, its distance from the centre line and how far ahead it is. */
function followNeck(wear: Lofted, first: number, share: (y: number, out: number, z: number) => number): void {
  for (let v = first; v < wear.position.length / 3; v++) {
    const [a, b, weight] = blendOf(TORSO, HEAD, share(wear.position[v * 3 + 1]!, Math.abs(wear.position[v * 3]!), wear.position[v * 3 + 2]!));
    wear.bones[v * 3] = a;
    wear.bones[v * 3 + 1] = b;
    wear.bones[v * 3 + 2] = weight;
  }
}

type FittedRests = { man: Float32Array; woman: Float32Array; portly: Float32Array };

/** `rest` with `build`'s scalp drawn in under its hair, as far as what a cap covers is (`UNDER_CAP`): the street body's few triangles of hair cut 3 cm into the head. */
function scalpIn(rest: Float32Array, build: number, fit: Fit): Float32Array {
  const out = rest.slice();
  const head = measureHead(fit);
  for (let v = 0; v < BODY_VERTICES; v++) {
    if (fit.neckWeight[v] !== 1) continue;
    const [x, y, z] = [rest[v * 3]!, rest[v * 3 + 1]!, rest[v * 3 + 2]!];
    const inward = UNDER_CAP.inward * underHair(build, head, x, y, z);
    out[v * 3] = x * (1 - inward);
    out[v * 3 + 1] = y + inward * (UNDER_CAP.y - y);
    out[v * 3 + 2] = z + inward * (UNDER_CAP.z - z);
  }
  return out;
}

/** The baked bodies, plus each build's wear lofted on after (one vertex order; three position attributes), and the wear's coarse index (`Lofted.coarse`). */
function buildDummy(): { geometry: THREE.BufferGeometry; coarseWear: number[]; rests: FittedRests } {
  const { man, woman, portly } = restFits();
  const index = Array.from(bodyIndex());
  const { bones, roleKind, print } = paintBody(man);
  const wear: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
  const sways = new Map<number, Sways>();
  for (const [build, fit] of [[BUILD.MAN | BUILD.GIRL, man], [BUILD.WOMAN, woman], [BUILD.PORTLY, portly]] as const) {
    for (const shell of wearFor(build, fit)) {
      const first = wear.position.length / 3;
      loft(shell, wear);
      if (shell.sways !== undefined) for (let v = first; v < wear.position.length / 3; v++) sways.set(BODY_VERTICES + v, shell.sways);
      if (shell.skinned === "hips") followHips(wear, first, hipSettle(man, fit));
      else if (shell.skinned === "neck") followNeck(wear, first, neckShare);
      else if (shell.skinned === "hair") followNeck(wear, first, hairShare);
    }
  }
  const count = BODY_VERTICES + wear.position.length / 3;
  const hang = hangAttribute(man, portly, count);
  const push = (part: number) => hang.filter((_, k) => k % 4 === part);
  const withWear = (body: Float32Array) => {
    const all = new Float32Array(body.length + wear.position.length);
    all.set(body);
    all.set(wear.position, body.length);
    return all;
  };
  for (const vertex of wear.index) index.push(vertex + BODY_VERTICES);
  const [manRest, womanRest, portlyRest] = [withWear(man.rest), withWear(woman.rest), withWear(portly.rest)];
  const kinds = roleKind.concat(wear.roleKind);
  const allBones = bones.concat(wear.bones);
  const lanes = swayWeights({ man: manRest, woman: womanRest }, kinds, allBones, sways);
  // A vertex's own number, from 1, under 0 off the body mesh: a built-in id in the shader would take an attribute slot more.
  const numbered = Float32Array.from({ length: count }, (_, i) => (i < BODY_VERTICES ? i + 1 : -i - 1));
  const seams = seamsOf(manRest, (v) => kinds[v * 2] === LOCKS, count);
  const near = faceNeighbours(man, index);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(scalpIn(manRest, BUILD.MAN, man), 3));
  geometry.setAttribute(SHAPE_WOMAN_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(scalpIn(womanRest, BUILD.WOMAN, woman), 3, push(0), 1), 4));
  geometry.setAttribute(SHAPE_PORTLY_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(scalpIn(portlyRest, BUILD.PORTLY, portly), 3, push(2), 1), 4));
  geometry.setAttribute(NORMAL_WOMAN_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(normalsOf(womanRest, index, seams, near), 3, push(1), 1), 4));
  geometry.setAttribute(NORMAL_PORTLY_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(normalsOf(portlyRest, index, seams, near), 3, push(3), 1), 4));
  geometry.setAttribute(PRINT_ATTRIBUTE, new THREE.Float32BufferAttribute(print.concat(wear.print), 4));
  geometry.setAttribute(BONES_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(allBones, 3, numbered, 1), 4));
  geometry.setAttribute(KINDS_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(kinds, 2, lanes, 2), 4));
  geometry.setIndex(index);
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normalsOf(manRest, index, seams, near), 3));
  // Nine attributes are nine WebGPU vertex buffers, one over its eight: the three nothing reads by array share one.
  interleaveAttributes(geometry, [NORMAL_WOMAN_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, PRINT_ATTRIBUTE]);
  return { geometry, coarseWear: wear.coarse.map((vertex) => vertex + BODY_VERTICES), rests: { man: manRest, woman: womanRest, portly: portlyRest } };
}

const dummy = once(buildDummy);

/** Each build's vertices at rest with the scalp where it is fitted, before `scalpIn`: what hair, caps and other builds are laid on. */
export const fittedRests = (): FittedRests => dummy().rests;

/** The one body every DummyMesh draws, built on first use and shared: only engine teardown disposes it. */
export const dummyGeometry = (): THREE.BufferGeometry => dummy().geometry;

/** Thigh, shin and foot bones (`PARTS` 6-11): a seated driver's legs are under the dash, and so is the bare torso under the belt. */
const LEG_BONES = [LEFT_LEG, LEFT_LEG + 1, RIGHT_LEG, RIGHT_LEG + 1, LEFT_FOOT, RIGHT_FOOT];
/** The vertices the seated driver's body keeps: about 0.9k triangles, the most of a seated figure's budget. */
const SEATED_BODY_VERTICES = 450;

/** The slot flags (`dressRow`) of every look a seated driver wears: a man or a woman, his clothes or a cop's, with a cap or a moustache or not (`driverLook`, `pickedLook`). */
function seatedFlags(): number[] {
  const row = new Float32Array(ROW_TEXELS * 4);
  const flags: number[] = [];
  for (const woman of [false, true]) for (const cop of [false, true]) for (const hat of [null, 0]) for (const mustache of [false, true]) {
    dressRow(row, 0, cop, { woman, shirt: 0, pants: 0, hair: 0, hat, mustache });
    flags.push(row[FLAGS_AT * 4]!);
  }
  return flags;
}

/**
 * `dummyGeometry` under a decimated body index (`decimate` onto its own vertices) and the wear's coarse loft, both without the triangles `hidden` names; its attributes are the full body's own.
 */
function coarseGeometry(hidden: (v: number) => boolean, budget: number): THREE.BufferGeometry {
  const { geometry: full, coarseWear } = dummy();
  const index = full.index!.array;
  const kinds = full.getAttribute(KINDS_ATTRIBUTE);
  const rest = fittedRests().man;
  const shown = (triangles: ArrayLike<number>, to: number, into: number[]) => {
    for (let t = 0; t < to; t += 3) if (!hidden(triangles[t]!) && !hidden(triangles[t + 1]!) && !hidden(triangles[t + 2]!)) into.push(triangles[t]!, triangles[t + 1]!, triangles[t + 2]!);
    return into;
  };
  const body = shown(index, bodyIndex().length, []);
  const vertices = [...new Set(body)];
  const local = new Map(vertices.map((v, i) => [v, i]));
  // Weld groups by colour role, from 1: `decimate` pins group 0's nose and tail (a car body's).
  const group = Uint8Array.from(vertices, (v) => kinds.getX(v) + 1);
  const at = Float32Array.from(vertices.flatMap((v) => [rest[v * 3]!, rest[v * 3 + 1]!, rest[v * 3 + 2]!]));
  const { source, tris } = decimate(at, body.map((v) => local.get(v)!), group, budget);
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(full.attributes)) geometry.setAttribute(name, attribute);
  geometry.setIndex(shown(coarseWear, coarseWear.length, Array.from(tris, (k) => vertices[source[k]!]!)));
  return geometry;
}

/** A seated driver's view: off the legs and above the belt, only the triangles some seated driver's look wears. */
function buildSeatedGeometry(): THREE.BufferGeometry {
  const { geometry: full } = dummy();
  const bones = full.getAttribute(BONES_ATTRIBUTE);
  const kinds = full.getAttribute(KINDS_ATTRIBUTE);
  const rest = full.getAttribute("position");
  const worn = seatedFlags();
  return coarseGeometry((v) => LEG_BONES.includes(bones.getX(v)) || LEG_BONES.includes(bones.getY(v)) || (bones.getY(v) === TORSO && bones.getX(v) === TORSO && rest.getY(v) < BELT_BOTTOM) || !worn.some((flags) => isDrawn(kinds.getY(v), flags)), SEATED_BODY_VERTICES);
}

/** The seated drivers' body (`SeatedDrivers`), built on first use and shared like `dummyGeometry`, whose attributes it draws. */
export const seatedGeometry = once(buildSeatedGeometry);

/** The crowd's street body: the whole dummy decimated, legs and all. */
const STREET_BODY_VERTICES = 1172;

/** The crowd's body past the nearest few (`CivilianArt`), built on first use and shared like `dummyGeometry`, whose attributes it draws. */
export const streetGeometry = once(() => coarseGeometry(() => false, STREET_BODY_VERTICES));

