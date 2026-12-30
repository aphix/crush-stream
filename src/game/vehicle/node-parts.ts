import * as THREE from "three";
import { bool, float, floor, fract, length, materialReference, mix, referenceAttribute, vec3, vec4 } from "three/tsl";
import type { MaterialReferenceNode, Node, NodeBuilder } from "three/webgpu";
import { once } from "../kernel/scalar.ts";
import { hasNodePatches } from "./material-seam.ts";

/** The node builder's question of whether the pass being built wants last frame's data (three's typings leave it out). */
export const NEEDS_PREVIOUS = "needsPreviousData";

/** Whether `builder` builds for a pass that writes velocity (the upscaler's scene pass), so last frame's position is read. */
export function wantsLastFrame(builder: NodeBuilder): boolean {
  return Reflect.apply(Reflect.get(builder, NEEDS_PREVIOUS), builder, []) === true;
}

const COLUMN_AXES = [new THREE.Vector4(1, 0, 0, 0), new THREE.Vector4(0, 1, 0, 0), new THREE.Vector4(0, 0, 1, 0)] as const;

/** three's typings do not type a reference attribute's node; its declared node type is checked here. */
function isMat4Node(node: Node): node is Node<"mat4"> {
  return node.nodeType === "mat4";
}

/** The instanced mesh's instance matrix as the object being drawn holds it, one node for every graph: each reference node of it takes four more vertex input locations. The mesh being built must be instanced. */
export const instanceMatrix = once((): Node<"mat4"> => {
  const matrix = referenceAttribute("instanceMatrix", "mat4");
  if (!isMat4Node(matrix)) throw new Error("the instance matrix reference is not a mat4 node");
  return matrix;
});

/** The metres an instanced mesh's instance spans along each axis: the lengths of its matrix's columns. The mesh being built must be instanced. */
export function instanceScale(): Node<"vec3"> {
  const matrix = instanceMatrix();
  const [x, y, z] = COLUMN_AXES.map((axis) => length(matrix.mul(vec4(axis)).xyz));
  return vec3(x, y, z);
}

/** Whether a graph built for `material` may call `instanceScale`: the graph of any patched material does (the tag graph, the cardboard tiling, the facades). */
export function readsInstanceScale(material: THREE.Material | THREE.Material[]): boolean {
  return [material].flat().some(hasNodePatches);
}

function isReferenceOf<T extends "float" | "mat3" | "color">(node: MaterialReferenceNode, type: T): node is MaterialReferenceNode & Node<T> {
  return node.uniformType === type;
}

/** The lattice hash's constants, those of the GLSL `materialHash`: the scale and offset of the point, and the spread that makes its products cover [0, 1). */
const NOISE_HASH_SCALE = 0.3183099;
const NOISE_HASH_OFFSET = 0.1;
const NOISE_HASH_SPREAD = 17;

/** Hash of a lattice point, `materialHash` of the GLSL. */
export function latticeHash(p: Node<"vec3">): Node<"float"> {
  const q = fract(p.mul(NOISE_HASH_SCALE).add(NOISE_HASH_OFFSET)).mul(NOISE_HASH_SPREAD);
  return fract(q.x.mul(q.y).mul(q.z).mul(q.x.add(q.y).add(q.z)));
}

/** Whether the integer `id` is one of `ids`. */
export function isOneOf(id: Node<"int">, ids: readonly number[]): Node<"bool"> {
  return ids.reduce<Node<"bool">>((found, one) => found.or(id.equal(one)), bool(false));
}

/** One octave of lattice value noise, `materialNoise` of the GLSL. */
export function latticeNoise(x: Node<"vec3">): Node<"float"> {
  const cell = floor(x);
  const local = fract(x);
  const f = local.mul(local).mul(float(3).sub(local.mul(2)));
  const corner = (dx: number, dy: number, dz: number) => latticeHash(cell.add(vec3(dx, dy, dz)));
  const along = (dy: number, dz: number) => mix(corner(0, dy, dz), corner(1, dy, dz), f.x);
  return mix(mix(along(0, 0), along(1, 0), f.y), mix(along(0, 1), along(1, 1), f.y), f.z);
}

/** The property `property` (a dotted path) of the material being drawn, as a uniform three updates for each render object: what one shader that several materials share reads per material. */
export function materialProperty<T extends "float" | "mat3" | "color">(property: string, type: T): Node<T> {
  const node = materialReference(property, type);
  if (!isReferenceOf(node, type)) throw new Error(`the material reference ${property} is not a ${type}`);
  return node;
}
