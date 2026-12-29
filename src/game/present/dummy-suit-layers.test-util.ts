import * as THREE from "three";
import type { ActivityPose } from "./civilian-anim.ts";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { posture } from "./dummy-pose.test-util.ts";
import { CM2, columnsOf, rowsOf, scan, type Window } from "./dummy-hair-view.test-util.ts";
import { inTorsoFrame } from "./dummy-neck-wear.test-util.ts";
import { figureAs, figureIn, type Figure, type PoseName } from "./dummy-posed.test-util.ts";
import { BONES_ATTRIBUTE, BUILD, CUTS_AT, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, ROLE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SUITED } from "./dummy-rig.ts";
import { type GlslValue, glslProgram } from "./glsl-run.test-util.ts";

/** A suit's shirt against its blazer in a pose, both where the card draws them: by the dummies' own vertex GLSL, so with a person's weight and strength. */

const ATTRIBUTES = ["position", "normal", BONES_ATTRIBUTE, KINDS_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE] as const;
const IDENTITY = [0, 1, 2, 3].map((column) => [0, 1, 2, 3].map((row) => Number(row === column)));
/** What is read lies over this height of the resting body (m): the neck and the chest, not the jacket's skirt. */
const READ_FROM = 1.06;
/** ...and under this: the chin over a collar is no fault of it. */
const READ_TO = 1.545;
/** What the eyes look at, in the torso's own frame (m). */
const WINDOW: Window = { half: 0.24, low: 1.06, high: 1.6 };
/** The V between the lapels (m), where the shirt is meant to be seen: its point, its top, its half width there, and what is left at its edges. */
const [V_POINT, V_TOP, V_HALF, V_EDGE] = [1.1, 1.455, 0.085, 0.006];
/** A crew neck's cone: the cloth under it is the blazer's. */
const NECK_AXIS_Z = -0.035;
/** A layer seen this close (m) in front of the one that covers it is through it; farther, it is another part of the body in front. */
const CLOSE = 0.02;

/** Drivers thrown and lying as a throw leaves them: arms flung, knees up, the head back. */
const THROWN = posture({
  1: new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.6, 0.35, 0.1)),
  2: new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.6, 0, -1.9)),
  3: new THREE.Quaternion().setFromEuler(new THREE.Euler(-1, 0, 0)),
  4: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, 0, 2.2)),
  5: new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.2, 0, 0)),
  6: new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.2, 0, 0.3)),
  8: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, 0, -0.3)),
});
const ARMS_UP = posture({ 2: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -2.6)), 4: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 2.6)) });

/** The poses a suit is read in: the drawn clips by name, both arms straight up, and thrown out of a car. */
type SuitPose = PoseName | "arms-up" | "thrown";

/** `look` in `pose`, on slot 0 of the crowd's mesh. */
export function suitedIn(pose: SuitPose, look: DriverLook): Figure {
  if (pose !== "arms-up" && pose !== "thrown") return figureIn(pose, false, look);
  const figure = figureAs({} satisfies Partial<ActivityPose>, false, look);
  for (const [k, part] of (pose === "thrown" ? THROWN : ARMS_UP).entries()) figure.mesh.pose(0, k, part.p, part.q);
  return figure;
}

/** Where the card draws each vertex of `figure` that `wanted` names (three floats a vertex, zero for the rest). */
function drawnPlaces({ mesh, slot }: Figure, wanted: (vertex: number) => boolean): Float32Array {
  const { geometry } = mesh;
  const shader = { uniforms: {}, vertexShader: "#include <common>\nvoid main() {\n#include <begin_vertex>\n}", fragmentShader: "" };
  const material = mesh.customDepthMaterial!;
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  const row = mesh["rows"].subarray(slot * ROW_TEXELS * 4);
  const run = glslProgram(shader.vertexShader, { texelFetch: (_dolls: GlslValue, at: GlslValue) => Array.from(row.subarray((at as number[])[0]! * 4, (at as number[])[0]! * 4 + 4)) });
  const attributes = ATTRIBUTES.map((name) => [name, geometry.getAttribute(name)] as const);
  const out = new Float32Array(geometry.getAttribute("position").count * 3);
  for (let v = 0; v < out.length / 3; v++) {
    if (!wanted(v)) continue;
    const held = Object.fromEntries(attributes.map(([name, attribute]) => [name, Array.from({ length: attribute.itemSize }, (_, lane) => attribute.getComponent(v, lane))]));
    out.set(run({ ...held, dolls: 0, instanceMatrix: IDENTITY, gl_InstanceID: 0 })("transformed") as number[], v * 3);
  }
  return out;
}

/** The vertices on the open edges of what is worn: rims tucked under the skin, which are no fault where the body covers them. */
function rimOf(index: ArrayLike<number>): Set<number> {
  const uses = new Map<string, number>();
  const edgesOf = (t: number): [number, number][] => [0, 1, 2].map((k) => [index[t + k]!, index[t + ((k + 1) % 3)]!]);
  const worn = Array.from({ length: index.length / 3 }, (_, t) => t * 3).filter((t) => index[t]! >= BODY_VERTICES);
  for (const t of worn) for (const [a, b] of edgesOf(t)) uses.set(`${Math.min(a, b)},${Math.max(a, b)}`, (uses.get(`${Math.min(a, b)},${Math.max(a, b)}`) ?? 0) + 1);
  return new Set([...uses].filter(([, count]) => count === 1).flatMap(([edge]) => edge.split(",").map(Number)));
}

/** What a drawn triangle about the neck and chest is: bare skin, the blazer's cloth painted on the body, the shirt, the blazer's collar and lapels. */
const [SKIN, CLOTH, SHIRT, LAPEL, TIE] = [0, 1, 2, 3, 4];
/** A triangle that is seen but holds nothing under it: a rim. */
const RIM = 5;

/** The triangles `figure` draws over `READ_FROM` and what each is, `RIM` added to one that ends in a rim; and those of the body that lie under the shirt between the lapels. */
function suitTriangles({ mesh, slot }: Figure): { index: number[]; layer: number[]; underShirt: Set<number> } {
  const { geometry } = mesh;
  const row = mesh["rows"].subarray(slot * ROW_TEXELS * 4);
  const [flags, neck] = [row[FLAGS_AT * 4]!, row[(CUTS_AT + 1) * 4]!];
  const [kinds, rest, source] = [geometry.getAttribute(KINDS_ATTRIBUTE), geometry.getAttribute("position"), geometry.index!];
  const own = (flags & BUILD.WOMAN) !== 0 ? geometry.getAttribute(SHAPE_WOMAN_ATTRIBUTE) : (flags & BUILD.PORTLY) !== 0 ? geometry.getAttribute(SHAPE_PORTLY_ATTRIBUTE) : rest;
  const isCloth = (v: number): boolean => rest.getY(v) < neck + Math.sqrt(rest.getX(v) ** 2 + (rest.getZ(v) - NECK_AXIS_Z) ** 2);
  const isUnderShirt = (v: number): boolean => own.getZ(v) > -0.02 && own.getY(v) < V_TOP + 0.02 && Math.abs(own.getX(v)) < (V_HALF * (own.getY(v) - V_POINT)) / (V_TOP - V_POINT) + V_EDGE;
  const rim = rimOf(source.array);
  const [index, layer]: [number[], number[]] = [[], []];
  const underShirt = new Set<number>();
  for (let t = 0; t < source.count; t += 3) {
    const corners = [source.getX(t), source.getX(t + 1), source.getX(t + 2)];
    if (corners.some((v) => own.getY(v) < READ_FROM || own.getY(v) > READ_TO || !isDrawn(kinds.getY(v), flags))) continue;
    const role = kinds.getX(corners[0]!);
    if (corners[0]! < BODY_VERTICES) {
      layer.push(corners.every(isCloth) ? CLOTH : SKIN);
      if (corners.some(isUnderShirt)) underShirt.add(index.length);
    } else if ((kinds.getY(corners[0]!) & SUITED) !== 0 && role === ROLE.TIE) layer.push(TIE);
    else if ((kinds.getY(corners[0]!) & SUITED) !== 0 && (role === ROLE.COLLAR || role === ROLE.SHIRT)) layer.push((role === ROLE.COLLAR ? SHIRT : LAPEL) + (corners.some((v) => rim.has(v)) ? RIM : 0));
    else continue;
    index.push(...corners);
  }
  return { index, layer, underShirt };
}

/** What eight eyes round `figure` see of its layers out of order (cm²): its shirt close in front of the blazer, bare skin close in front of a collar, the blazer's cloth on the body close in front of the shirt (over a lapel it is the same cloth), and, from straight ahead, the shirt close in front of the tie; and how much shirt they see at all. */
export function layersThrough(figure: Figure): { shirtOut: number; skinOut: number; clothOut: number; tieUnder: number; shirt: number } {
  const { index, layer, underShirt } = suitTriangles(figure);
  const used = new Set(index);
  const points = inTorsoFrame(figure, drawnPlaces(figure, (v) => used.has(v)));
  const seen = { shirtOut: 0, skinOut: 0, clothOut: 0, tieUnder: 0, shirt: 0 };
  const cells = columnsOf(WINDOW) * rowsOf(WINDOW);
  for (let bearing = 0; bearing < 2 * Math.PI - 1e-6; bearing += Math.PI / 4) {
    const front = { at: new Float32Array(cells).fill(-Infinity), what: new Uint8Array(cells) };
    const tie = new Float32Array(cells).fill(-Infinity);
    const [blazer, worn, white] = [new Float32Array(cells).fill(-Infinity), new Float32Array(cells).fill(-Infinity), new Float32Array(cells).fill(-Infinity)];
    scan({ points, index }, bearing, WINDOW, (cell, at, t) => {
      const what = layer[t / 3]!;
      if (at > front.at[cell]!) [front.at[cell], front.what[cell]] = [at, what];
      if (what === LAPEL || (what === CLOTH && !underShirt.has(t))) blazer[cell] = Math.max(blazer[cell]!, at);
      if (what === LAPEL || what === SHIRT) worn[cell] = Math.max(worn[cell]!, at);
      if (what === SHIRT) white[cell] = Math.max(white[cell]!, at);
      if (what === TIE) tie[cell] = Math.max(tie[cell]!, at);
    });
    for (let cell = 0; cell < cells; cell++) {
      const what = front.what[cell]! % RIM;
      if (front.at[cell] === -Infinity) continue;
      if (what === SHIRT) seen.shirt += CM2;
      if (what === SHIRT && front.at[cell]! - blazer[cell]! < CLOSE) seen.shirtOut += CM2;
      if (what === SKIN && front.at[cell]! - worn[cell]! < CLOSE) seen.skinOut += CM2;
      if (what === CLOTH && front.at[cell]! - white[cell]! < CLOSE) seen.clothOut += CM2;
      // From the side a lapel does pass before the tie.
      if (bearing === 0 && what === SHIRT && front.at[cell]! - tie[cell]! < CLOSE) seen.tieUnder += CM2;
    }
  }
  return seen;
}
