import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { attribute, float, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { instanceScale } from "../vehicle/node-parts.ts";
import { dropsPreviousFrame } from "./velocity-nodes.ts";
import { buildShader, uniformBuffers, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

stubBrowser();

/** WebGPU's default `maxVertexAttributes`. */
const VERTEX_ATTRIBUTE_LIMIT = 16;
/** More instances than one uniform buffer holds matrices of (65536 B / 64 B): three binds their matrices as vertex attributes. */
const MANY = 2000;

/** An instanced mesh of `attributes` one-float attributes (the position among them), with an instance colour or none. */
function instanced(attributes: number, instances: number, colour: boolean): THREE.InstancedMesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
  for (let at = 1; at < attributes; at++) geometry.setAttribute(`extra${at}`, new THREE.BufferAttribute(new Float32Array(3), 1));
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), instances);
  if (colour) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(instances * 3), 3);
  return mesh;
}

/** A node material that reads every one of `attributes` of the geometry `instanced` makes, as the game's tagged materials read theirs, and the instance's scale `scaleReads` times. */
function readingAll(attributes: number, scaleReads = 0): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  let sum: Node<"float"> = float(0);
  for (let at = 1; at < attributes; at++) sum = sum.add(attribute(`extra${at}`, "float"));
  for (let read = 0; read < scaleReads; read++) sum = sum.add(instanceScale().x);
  material.colorNode = vec4(sum, sum, sum, 1);
  return material;
}

function attributesOf(mesh: THREE.InstancedMesh, attributes: number, budgeted: boolean, scaleReads = 0): number {
  return vertexAttributes(buildShader(upscalerRenderer(budgeted), mesh, readingAll(attributes, scaleReads)));
}

describe("given an instanced mesh whose own attributes and the velocity pass's previous-frame matrices pass the 16 vertex attributes WebGPU allows", () => {
  const attributes = 9;

  it("when it is built with the velocity pass and no budget, then it reads more than 16 attributes (the failure the budget answers)", () => {
    expect(attributesOf(instanced(attributes, MANY, true), attributes, false)).toBeGreaterThan(VERTEX_ATTRIBUTE_LIMIT);
  });

  // mutation: sed -i '/Reflect.set(builder, "needsPreviousData", () => false);/d' src/game/present/velocity-nodes.ts
  it("when it is built with the budget, then it reads at most 16 attributes, and four fewer than without it: last frame's matrices are left out", () => {
    const mesh = instanced(attributes, MANY, true);
    const without = attributesOf(mesh, attributes, false);
    const budgeted = attributesOf(mesh, attributes, true);
    expect(budgeted, "attributes").toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
    expect(without - budgeted, "the previous matrices' columns").toBe(4);
  });
});

describe("given instanced meshes the budget has no reason to touch", () => {
  // mutation: sed -i 's/  return own + 2 \* MATRIX_LOCATIONS > MAX_VERTEX_ATTRIBUTES;/  return own > 0;/' src/game/present/velocity-nodes.ts
  it("when a mesh with seven attributes and an instance colour is built with the budget, then it reads as many attributes as without it: it still carries last frame's matrices", () => {
    const mesh = instanced(7, MANY, true);
    expect(dropsPreviousFrame(mesh), "dropped").toBe(false);
    expect(attributesOf(mesh, 7, true), "attributes").toBe(attributesOf(mesh, 7, false));
  });

  // mutation: sed -i 's/  if (object.instanceMatrix.count \* MATRIX_BYTES <= UNIFORM_BINDING_BYTES) return false;//' src/game/present/velocity-nodes.ts
  it("when a mesh of nine attributes has few enough instances for one uniform buffer, then it is not dropped: its matrices are no attributes, so it has room", () => {
    const mesh = instanced(9, 100, true);
    expect(dropsPreviousFrame(mesh), "dropped").toBe(false);
    const shader = buildShader(upscalerRenderer(true), mesh, readingAll(9));
    expect(vertexAttributes(shader), "attributes").toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
    expect(uniformBuffers(shader.vertex), "uniform buffers of the vertex stage").toBeLessThanOrEqual(12);
  });

  // mutation: sed -i 's/  if (!(object instanceof THREE.InstancedMesh)) return false;/  if (object.type === "") return false;/' src/game/present/velocity-nodes.ts
  it("when a plain mesh is asked, then it is not dropped", () => {
    expect(dropsPreviousFrame(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()))).toBe(false);
  });
});

describe("given a prop mesh whose placements a knock may or may not move", () => {
  const prop = (knockOf: number[]): THREE.InstancedMesh => {
    const mesh = instanced(3, MANY, true);
    mesh.userData.knockOf = Int32Array.from(knockOf);
    return mesh;
  };

  it("when none of its placements is knockable, then it is drawn with the camera's motion alone and reads four fewer attributes than with last frame's matrices", () => {
    const mesh = prop([-1, -1, -1]);
    expect(dropsPreviousFrame(mesh), "dropped").toBe(true);
    expect(attributesOf(mesh, 3, false) - attributesOf(mesh, 3, true), "the previous matrices' columns").toBe(4);
  });

  it("when one of its placements is knockable, then it keeps last frame's matrices: it reads as many attributes with the budget as without", () => {
    const mesh = prop([-1, 7, -1]);
    expect(dropsPreviousFrame(mesh), "dropped").toBe(false);
    expect(attributesOf(mesh, 3, true), "attributes").toBe(attributesOf(mesh, 3, false));
  });
});

describe("given a patched instanced mesh, whose graph reads the instance's scale", () => {
  const patched = (attributes: number): THREE.InstancedMesh => {
    const mesh = instanced(attributes, MANY, true);
    mesh.material = tagMaterial(new THREE.MeshStandardMaterial(), MAT.CONCRETE);
    return mesh;
  };

  // mutation: sed -i 's/  return \[material\].flat().some(hasNodePatches);/  return false;/' src/game/vehicle/node-parts.ts
  it("when it has five geometry attributes and a colour, then the velocity pass reads more than 16 inputs without the budget and at most 16 with it: the scale's four count", () => {
    const mesh = patched(5);
    expect(attributesOf(mesh, 5, false, 1), "without the budget").toBeGreaterThan(VERTEX_ATTRIBUTE_LIMIT);
    expect(attributesOf(mesh, 5, true, 1), "with the budget").toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
  });

  // mutation: sed -i 's/^export const instanceMatrix = once((): Node<"mat4"> => {/export const instanceMatrix = ((): Node<"mat4"> => {/' src/game/vehicle/node-parts.ts
  it("when its graph reads the scale three times, then it reads as many inputs as when it reads it once: the instance matrix is one node", () => {
    const mesh = instanced(3, MANY, false);
    expect(attributesOf(mesh, 3, false, 3)).toBe(attributesOf(mesh, 3, false, 1));
  });
});
