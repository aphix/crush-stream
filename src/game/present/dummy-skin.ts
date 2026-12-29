import * as THREE from "three";
import { BODY_VERTICES, bodyIndex } from "./dummy-bodies.ts";
import { ankleShare, hairShare, HAND_LENGTH, hipShare, KNEE_HALF_BAND, neckShare, restFits, RIG_KNEE_Y } from "./dummy-fit.ts";
import { FACE_FRONT_FROM, FACE_FRONT_TO, FACE_HALF_WIDTH, headAt, measureFace, measureHead, printedAs, printV, RIM_AT } from "./dummy-head.ts";
import { scalpHairline } from "./dummy-hair.ts";
import { loft, type Lofted } from "./dummy-loft.ts";
import { BACK_FADE_WIDTH, BONES_ATTRIBUTE, BUILD, EVERY_BUILD, FLAGS_AT, HEAD, isDrawn, KINDS_ATTRIBUTE, LEFT_ARM, LEFT_FOOT, LEFT_LEG, NO_PRINT, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, PRINT_ATTRIBUTE, RIGHT_ARM, RIGHT_FOOT, RIGHT_LEG, ROLE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, smooth, TORSO, type Fit } from "./dummy-rig.ts";
import { dressRow } from "./dummy-dress.ts";
import { BELT_BOTTOM, hangAttribute } from "./dummy-garments.ts";
import { wearFor } from "./dummy-wear.ts";
import { bustWeights } from "./dummy-jiggle.ts";
import { once } from "../kernel/scalar.ts";
import { decimate } from "../vehicle/cage-mesh.ts";
import { interleaveAttributes } from "../vehicle/vertex-buffers.ts";
import { detAtan2 } from "../kernel/physics-core.js";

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
  const bones: number[] = [];
  const roleKind: number[] = [];
  const print: number[] = [];
  for (let i = 0; i < BODY_VERTICES; i++) {
    const [x, y, z] = [fit.rest[i * 3]!, fit.rest[i * 3 + 1]!, fit.rest[i * 3 + 2]!];
    const isLeft = fit.tpose[i * 3]! < 0;
    const upperArm = isLeft ? LEFT_ARM : RIGHT_ARM;
    const thigh = isLeft ? LEFT_LEG : RIGHT_LEG;
    const foot = isLeft ? LEFT_FOOT : RIGHT_FOOT;
    const kneeWeight = smooth(RIG_KNEE_Y + KNEE_HALF_BAND, RIG_KNEE_Y - KNEE_HALF_BAND, y);
    const ankleWeight = ankleShare(y);
    if (fit.shoulderWeight[i]! > 0) bones.push(...(fit.shoulderWeight[i]! < 1 ? blendOf(TORSO, upperArm, fit.shoulderWeight[i]!) : blendOf(upperArm, upperArm + 1, fit.elbowWeight[i]!)));
    else if (fit.hipWeight[i]! > 0) bones.push(...(fit.hipWeight[i]! < 1 ? blendOf(TORSO, thigh, fit.hipWeight[i]!) : kneeWeight < 1 ? blendOf(thigh, thigh + 1, kneeWeight) : blendOf(thigh + 1, foot, ankleWeight)));
    else bones.push(...blendOf(TORSO, HEAD, fit.neckWeight[i]!));
    const isHand = fit.shoulderWeight[i]! >= 1 && y < wrist;
    const isSkin = isHand || fit.neckWeight[i]! >= 1;
    const role = y < FOOT_TOP ? SHOE : isSkin ? SKIN : fit.shoulderWeight[i]! >= 1 ? ARM : fit.hipWeight[i]! > 0 ? LEGS : SHIRT;
    let kind: number = role;
    let printed: readonly number[] = NO_PRINT;
    if (fit.neckWeight[i] === 1 && role === SKIN) {
      const [, halfDepth, middleZ] = headAt(head, y);
      const frontness = (z - middleZ) / halfDepth;
      if (y > head.chin + height * scalpHairline(detAtan2(Math.abs(x), z))) kind = y > head.chin + RIM_AT * height ? HAIR : LOCKS;
      printed = [0.5 + x / (2 * FACE_HALF_WIDTH), printV(y), NO_PRINT[2] - printV(printedAs(herFace, y)), kind === SKIN ? smooth(FACE_FRONT_FROM, FACE_FRONT_TO, frontness) : 0];
    } else if (fit.shoulderWeight[i]! >= 1) printed = [0, 0, NO_PRINT[2], -fit.elbowWeight[i]!];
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

/** Each baked body vertex's lowest-numbered vertex at the same point: the bake splits vertices along seams, and split vertices shade apart. */
export function seamTwins(rest: Float32Array): Int32Array {
  const first = new Map<string, number>();
  const twin = new Int32Array(BODY_VERTICES);
  for (let v = 0; v < BODY_VERTICES; v++) {
    const key = `${rest[v * 3]},${rest[v * 3 + 1]},${rest[v * 3 + 2]}`;
    const seen = first.get(key);
    if (seen === undefined) first.set(key, v);
    twin[v] = seen ?? v;
  }
  return twin;
}

/** `positions`' vertex normals over `index`, each seam twin taking its whole neighbourhood's normal, so smooth skin shades across a baked seam. */
function weldedNormals(positions: Float32Array, index: readonly number[], twin: Int32Array): Float32Array {
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  shape.setIndex(index.map((vertex) => (vertex < BODY_VERTICES ? twin[vertex]! : vertex)));
  shape.computeVertexNormals();
  const normals = new Float32Array(shape.getAttribute("normal").array);
  shape.dispose();
  for (let v = 0; v < BODY_VERTICES; v++) if (twin[v] !== v) normals.copyWithin(v * 3, twin[v]! * 3, twin[v]! * 3 + 3);
  return normals;
}

/** Vertices of the hip's blend (the thigh's weight between these), clear of the crotch (|x| over `SETTLE_OUT`, m), that `hipSettle` reads. */
const SETTLE_BLEND = [0.05, 0.95] as const;
const SETTLE_OUT = 0.12;

/** How far (m) `fit`'s rest stands under the man's T-pose height, on average, over the vertices of the hip's blend: the skin's weights were measured on the man's T-pose, and each build settles a little differently. */
function hipSettle(man: Fit, fit: Fit): number {
  let [sum, count] = [0, 0];
  for (let i = 0; i < BODY_VERTICES; i++) {
    const w = man.hipWeight[i]!;
    if (w < SETTLE_BLEND[0] || w > SETTLE_BLEND[1] || man.shoulderWeight[i]! > 0 || Math.abs(fit.rest[i * 3]!) < SETTLE_OUT) continue;
    sum += man.tpose[i * 3 + 1]! - fit.rest[i * 3 + 1]!;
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

/** The baked bodies, plus each build's wear lofted on after (one vertex order; three position attributes), and the wear's coarse index (`Lofted.coarse`). */
function buildDummy(): { geometry: THREE.BufferGeometry; coarseWear: number[] } {
  const { man, woman, portly } = restFits();
  const index = Array.from(bodyIndex());
  const { bones, roleKind, print } = paintBody(man);
  const wear: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
  for (const [build, fit] of [[BUILD.MAN | BUILD.GIRL, man], [BUILD.WOMAN, woman], [BUILD.PORTLY, portly]] as const) {
    for (const shell of wearFor(build, fit)) {
      const first = wear.position.length / 3;
      loft(shell, wear);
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
  const twin = seamTwins(man.rest);
  const [womanRest, portlyRest] = [withWear(woman.rest), withWear(portly.rest)];
  const kinds = roleKind.concat(wear.roleKind);
  const bust = bustWeights(new THREE.Float32BufferAttribute(womanRest, 3), new THREE.Float32BufferAttribute(kinds, 2));
  const onBody = Float32Array.from({ length: count }, (_, i) => Number(i < BODY_VERTICES));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(withWear(man.rest), 3));
  geometry.setAttribute(SHAPE_WOMAN_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(womanRest, 3, push(0), 1), 4));
  geometry.setAttribute(SHAPE_PORTLY_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(portlyRest, 3, push(2), 1), 4));
  geometry.setAttribute(NORMAL_WOMAN_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(weldedNormals(womanRest, index, twin), 3, push(1), 1), 4));
  geometry.setAttribute(NORMAL_PORTLY_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(weldedNormals(portlyRest, index, twin), 3, push(3), 1), 4));
  geometry.setAttribute(PRINT_ATTRIBUTE, new THREE.Float32BufferAttribute(print.concat(wear.print), 4));
  geometry.setAttribute(BONES_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(bones.concat(wear.bones), 3, onBody, 1), 4));
  geometry.setAttribute(KINDS_ATTRIBUTE, new THREE.Float32BufferAttribute(interleave(kinds, 2, bust, 2), 4));
  geometry.setIndex(index);
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(weldedNormals(withWear(man.rest), index, twin), 3));
  // Nine attributes are nine WebGPU vertex buffers, one over its eight: the three nothing reads by array share one.
  interleaveAttributes(geometry, [NORMAL_WOMAN_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, PRINT_ATTRIBUTE]);
  return { geometry, coarseWear: wear.coarse.map((vertex) => vertex + BODY_VERTICES) };
}

const dummy = once(buildDummy);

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
  const rest = full.getAttribute("position");
  const shown = (triangles: ArrayLike<number>, to: number, into: number[]) => {
    for (let t = 0; t < to; t += 3) if (!hidden(triangles[t]!) && !hidden(triangles[t + 1]!) && !hidden(triangles[t + 2]!)) into.push(triangles[t]!, triangles[t + 1]!, triangles[t + 2]!);
    return into;
  };
  const body = shown(index, bodyIndex().length, []);
  const vertices = [...new Set(body)];
  const local = new Map(vertices.map((v, i) => [v, i]));
  // Weld groups by colour role, from 1: `decimate` pins group 0's nose and tail (a car body's).
  const group = Uint8Array.from(vertices, (v) => kinds.getX(v) + 1);
  const at = Float32Array.from(vertices.flatMap((v) => [rest.getX(v), rest.getY(v), rest.getZ(v)]));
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
const STREET_BODY_VERTICES = 1200;

/** The crowd's body past the nearest few (`CivilianArt`), built on first use and shared like `dummyGeometry`, whose attributes it draws. */
export const streetGeometry = once(() => coarseGeometry(() => false, STREET_BODY_VERTICES));

