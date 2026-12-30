import * as THREE from "three";
import type { DriverLook } from "./driver-look.ts";
import { BONES_ATTRIBUTE, BUILD, KINDS_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, PRINT_ATTRIBUTE, ROW_TEXELS, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { applyDolls } from "./dummy-shader.ts";
import { fittedRests } from "./dummy-skin.ts";
import { YOUNG_WIDTH, youngTexture } from "./dummy-young-shape.ts";
import { type GlslValue, glslProgram } from "./glsl-run.test-util.ts";
import { PARTS } from "./ragdoll-body.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";

/** What the dummies' vertex stage reads of a vertex. */
export const VERTEX_ATTRIBUTES = ["position", "normal", BONES_ATTRIBUTE, KINDS_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE, NORMAL_WOMAN_ATTRIBUTE, NORMAL_PORTLY_ATTRIBUTE, PRINT_ATTRIBUTE] as const;
const IDENTITY = [0, 1, 2, 3].map((column) => [0, 1, 2, 3].map((row) => Number(row === column)));
/** The number the GLSL is handed for the sampler of who is under age. */
export const YOUNGS = 1;

/** The body's rest vertices (x, y, z) of the build slot 0 of `mesh` draws, its scalp on the skull: the drawn one is drawn in under the hair (`UNDER_CAP`), where nobody sees it. */
export function skullRest(mesh: DummyMesh): THREE.BufferAttribute {
  const flags = mesh["flagsOf"](0);
  const { man, woman, portly } = fittedRests();
  return new THREE.BufferAttribute((flags & BUILD.WOMAN) !== 0 ? woman : (flags & BUILD.PORTLY) !== 0 ? portly : man, 3);
}

/** How far (m) under its place on the skull `vertex` of slot 0 of `mesh` is drawn at rest. */
export function drawnUnderSkull(mesh: DummyMesh, vertex: number): number {
  const flags = mesh["flagsOf"](0);
  const shape = (flags & BUILD.WOMAN) !== 0 ? SHAPE_WOMAN_ATTRIBUTE : (flags & BUILD.PORTLY) !== 0 ? SHAPE_PORTLY_ATTRIBUTE : "position";
  return skullRest(mesh).getY(vertex) - mesh.geometry.getAttribute(shape).getY(vertex);
}

/** The texel at column x and row y of what somebody under age is moved by. */
export const youngTexelOf = ([x, y]: readonly number[]): readonly number[] => Array.from((youngTexture().image.data as Float32Array).subarray((y! * YOUNG_WIDTH + x!) * 4, (y! * YOUNG_WIDTH + x! + 1) * 4));

/** Whoever wears `look`, standing at rest, by the dummies' own vertex GLSL: `read(vertex)` answers what it writes to a name. */
export function standingVertices(look: DriverLook): { mesh: DummyMesh; read: (vertex: number) => (name: string) => GlslValue | undefined } {
  const mesh = new DummyMesh(1);
  mesh.dress(0, false, look);
  for (const [k, { c }] of PARTS.entries()) mesh.pose(0, k, new THREE.Vector3(...c), new THREE.Quaternion());
  const shader = { uniforms: {}, vertexShader: "#include <common>\nvoid main() {\n#include <beginnormal_vertex>\n#include <begin_vertex>\n}", fragmentShader: "" };
  const material = new THREE.MeshStandardMaterial();
  applyDolls(material, mesh["dolls"], true, { value: -1 });
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  const row = mesh["rows"].subarray(0, ROW_TEXELS * 4);
  const run = glslProgram(shader.vertexShader, {
    texelFetch: (sampler: GlslValue, at: GlslValue) => (sampler === YOUNGS ? youngTexelOf(at as readonly number[]) : Array.from(row.subarray((at as number[])[0]! * 4, (at as number[])[0]! * 4 + 4))),
  });
  const { geometry } = mesh;
  const read = (vertex: number): ((name: string) => GlslValue | undefined) => {
    const held = Object.fromEntries(VERTEX_ATTRIBUTES.map((name) => [name, Array.from({ length: geometry.getAttribute(name).itemSize }, (_, lane) => geometry.getAttribute(name).getComponent(vertex, lane))]));
    return run({ ...held, dolls: 0, youngs: YOUNGS, instanceMatrix: IDENTITY, gl_InstanceID: 0 });
  };
  return { mesh, read };
}
