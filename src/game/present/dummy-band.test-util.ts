import * as THREE from "three";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { figureIn, type PoseName } from "./dummy-posed.test-util.ts";
import { BONES_ATTRIBUTE, FLAGS_AT, isDrawn, KINDS_ATTRIBUTE, LEFT_ARM, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, RIGHT_ARM, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { YOUNGS, youngTexelOf } from "./dummy-vertex.test-util.ts";
import { type GlslValue, glslProgram } from "./glsl-run.test-util.ts";

/** A band round the hips (a belt, a waistband) against the skin under it, both as the card draws them: by the dummies' own vertex GLSL, so with her weight, her strength and her pose. */

const ATTRIBUTES = ["position", "normal", BONES_ATTRIBUTE, KINDS_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE] as const;
const IDENTITY = [0, 1, 2, 3].map((column) => [0, 1, 2, 3].map((row) => Number(row === column)));
/** The skin a band is held against lies between these heights of the resting body (m). */
const SKIN_FROM = 0.78;
const SKIN_TO = 1.12;
/** A band is over this height (m): under it a colour role's triangles are a trouser leg's hem. */
const BAND_FROM = 0.9;

/** How far (m) a band's outer face stands off the skin at the least and the most round the whole body, how far its open edges are out of the skin at the most (under 0: under it), and how many edges are open anywhere else. */
type BandFit = { least: number; most: number; lip: number; torn: number };

type Triangle = { shape: THREE.Triangle; normal: THREE.Vector3 };

/** Signed distance (m) from `point` to the nearest of `skin`, over 0 outside it. */
function overSkin(point: THREE.Vector3, skin: readonly Triangle[]): number {
  const near = new THREE.Vector3();
  let [best, side] = [Infinity, 1];
  for (const { shape, normal } of skin) {
    shape.closestPointToPoint(point, near);
    const away = point.distanceTo(near);
    if (away >= best) continue;
    best = away;
    side = near.sub(point).dot(normal) > 0 ? -1 : 1;
  }
  return best * side;
}

/** `look` in `pose`, and the band of colour role `role` drawn on it, measured. */
export function bandOn(pose: PoseName, look: DriverLook, role: number, kindsOf: number): BandFit {
  const { mesh, slot } = figureIn(pose, false, look);
  const { geometry } = mesh;
  const shader = { uniforms: {}, vertexShader: "#include <common>\nvoid main() {\n#include <begin_vertex>\n}", fragmentShader: "" };
  const material = mesh.customDepthMaterial!;
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  const row = mesh["rows"].subarray(slot * ROW_TEXELS * 4);
  const run = glslProgram(shader.vertexShader, { texelFetch: (sampler: GlslValue, at: GlslValue) => (sampler === YOUNGS ? youngTexelOf(at as readonly number[]) : Array.from(row.subarray((at as number[])[0]! * 4, (at as number[])[0]! * 4 + 4))) });
  const flags = row[FLAGS_AT * 4]!;
  const attributes = ATTRIBUTES.map((name) => [name, geometry.getAttribute(name)] as const);
  const placed = new Map<number, THREE.Vector3>();
  const at = (vertex: number): THREE.Vector3 => {
    let point = placed.get(vertex);
    if (point === undefined) {
      const held = Object.fromEntries(attributes.map(([name, attribute]) => [name, Array.from({ length: attribute.itemSize }, (_, lane) => attribute.getComponent(vertex, lane))]));
      placed.set(vertex, (point = new THREE.Vector3().fromArray(run({ ...held, dolls: 0, youngs: YOUNGS, instanceMatrix: IDENTITY, gl_InstanceID: 0 })("transformed") as number[])));
    }
    return point;
  };
  const [kinds, bones, rest] = [KINDS_ATTRIBUTE, BONES_ATTRIBUTE, "position"].map((name) => geometry.getAttribute(name)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  const isArm = (v: number): boolean => [bones.getX(v), bones.getY(v)].some((bone) => bone >= LEFT_ARM && bone <= RIGHT_ARM + 1);
  const index = geometry.index!;
  const skin: Triangle[] = [];
  const band: number[][] = [];
  for (let t = 0; t < index.count; t += 3) {
    const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    if (!corners.every((v) => isDrawn(kinds.getY(v), flags))) continue;
    if (corners.every((v) => v < BODY_VERTICES)) {
      if (corners.some((v) => isArm(v) || rest.getY(v) < SKIN_FROM || rest.getY(v) > SKIN_TO)) continue;
      const shape = new THREE.Triangle(at(corners[0]!), at(corners[1]!), at(corners[2]!));
      skin.push({ shape, normal: shape.getNormal(new THREE.Vector3()) });
    } else if (corners.every((v) => v >= BODY_VERTICES && rest.getY(v) > BAND_FROM && kinds.getX(v) === role && (kinds.getY(v) & kindsOf) === kindsOf)) band.push(corners);
  }
  return fitOf(band, skin, at);
}

/** The band whose triangles are `band` against `skin`: its outer face is its upright triangles, its open edges those only one triangle has. */
function fitOf(band: readonly number[][], skin: readonly Triangle[], at: (vertex: number) => THREE.Vector3): BandFit {
  const key = (v: number): string => at(v).toArray().map((lane) => lane.toFixed(5)).join();
  const edges = new Map<string, { count: number; ends: [number, number] }>();
  for (const corners of band) {
    for (let e = 0; e < 3; e++) {
      const ends: [number, number] = [corners[e]!, corners[(e + 1) % 3]!];
      const name = ends.map(key).sort().join("|");
      const edge = edges.get(name);
      if (edge === undefined) edges.set(name, { count: 1, ends });
      else edge.count++;
    }
  }
  const open = [...edges.values()].filter(({ count }) => count === 1);
  const isLip = new Set(open.flatMap(({ ends }) => ends.map(key)));
  const fit: BandFit = { least: Infinity, most: -Infinity, lip: -Infinity, torn: open.filter(({ ends }) => ends.some((v) => overSkin(at(v), skin) > 0)).length };
  for (const name of isLip) fit.lip = Math.max(fit.lip, overSkin(new THREE.Vector3().fromArray(name.split(",").map(Number)), skin));
  const middle = new THREE.Vector3();
  for (const corners of band) {
    if (corners.some((v) => isLip.has(key(v)))) continue;
    for (let e = 0; e < 3; e++) {
      const off = overSkin(middle.lerpVectors(at(corners[e]!), at(corners[(e + 1) % 3]!), 0.5), skin);
      fit.least = Math.min(fit.least, off, overSkin(at(corners[e]!), skin));
      fit.most = Math.max(fit.most, off, overSkin(at(corners[e]!), skin));
    }
  }
  return fit;
}
