import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { attribute, float, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial, NodeFrame, type Node } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { PREFAB } from "../world/constants.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { instanceScale } from "../vehicle/node-parts.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { PropTumble } from "./prop-tumble.ts";
import { budgetedVelocity, dropsPreviousFrame, sceneOutputs } from "./velocity-nodes.ts";
import { afterDrawNodes, buildShader, uniformBuffers, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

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

  it("when it is built with the budget, then it reads at most 16 attributes, and four fewer than without it: last frame's matrices are left out", () => {
    const mesh = instanced(attributes, MANY, true);
    const without = attributesOf(mesh, attributes, false);
    const budgeted = attributesOf(mesh, attributes, true);
    expect(budgeted, "attributes").toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
    expect(without - budgeted, "the previous matrices' columns").toBe(4);
  });
});

describe("given instanced meshes the budget has no reason to touch", () => {
  it("when a mesh with seven attributes and an instance colour is built with the budget, then it reads as many attributes as without it: it still carries last frame's matrices", () => {
    const mesh = instanced(7, MANY, true);
    expect(dropsPreviousFrame(mesh), "dropped").toBe(false);
    expect(attributesOf(mesh, 7, true), "attributes").toBe(attributesOf(mesh, 7, false));
  });

  it("when a mesh of nine attributes has few enough instances for one uniform buffer, then it is not dropped: its matrices are no attributes, so it has room", () => {
    const mesh = instanced(9, 100, true);
    expect(dropsPreviousFrame(mesh), "dropped").toBe(false);
    const shader = buildShader(upscalerRenderer(true), mesh, readingAll(9));
    expect(vertexAttributes(shader), "attributes").toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
    expect(uniformBuffers(shader.vertex), "uniform buffers of the vertex stage").toBeLessThanOrEqual(12);
  });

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

  it("when the course's lamps and trees stand, then the lamps keep last frame's matrices, for a car may lean or break one after their shader is built, and the trees drop them", () => {
    const dropped = (prefab: typeof PREFAB.acornLamp | typeof PREFAB.tree): boolean[] => {
      const meshes: THREE.InstancedMesh[] = [];
      new PropTumble([{ prefab, x: 0, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 }], plainMaterials(new THREE.MeshBasicMaterial()), (mesh) => meshes.push(mesh));
      return meshes.map(dropsPreviousFrame);
    };
    expect(dropped(PREFAB.acornLamp), "the lamp's post, head and pool").toEqual([false, false, false]);
    expect(dropped(PREFAB.tree)[0], "the tree").toBe(true);
  });
});

describe("given a patched instanced mesh, whose graph reads the instance's scale", () => {
  const patched = (attributes: number): THREE.InstancedMesh => {
    const mesh = instanced(attributes, MANY, true);
    mesh.material = tagMaterial(new THREE.MeshStandardMaterial(), MAT.CONCRETE);
    return mesh;
  };

  it("when it has five geometry attributes and a colour, then the velocity pass reads more than 16 inputs without the budget and at most 16 with it: the scale's four count", () => {
    const mesh = patched(5);
    expect(attributesOf(mesh, 5, false, 1), "without the budget").toBeGreaterThan(VERTEX_ATTRIBUTE_LIMIT);
    expect(attributesOf(mesh, 5, true, 1), "with the budget").toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
  });

  it("when its graph reads the scale three times, then it reads as many inputs as when it reads it once: the instance matrix is one node", () => {
    const mesh = instanced(3, MANY, false);
    expect(attributesOf(mesh, 3, false, 3)).toBe(attributesOf(mesh, 3, false, 1));
  });
});

describe("given an instanced mesh whose last frame's matrices the scene pass keeps", () => {
  /** Draws `mesh` once through the nodes three runs after a draw of it: `built` are those of its build. */
  const afterDraw = (built: unknown[], mesh: THREE.InstancedMesh, frame: NodeFrame): void => {
    frame.object = mesh;
    for (const node of built) Reflect.apply(Reflect.get(frame, "updateAfterNode"), frame, [node]);
  };

  /** How many times the mesh's matrices were copied over `frames` draws, its matrices marked changed before each draw in `changed`. */
  const copiesOver = (frames: number, changed: readonly number[]): number => {
    const mesh = instanced(3, MANY, false);
    const built = afterDrawNodes(upscalerRenderer(), mesh, new MeshBasicNodeMaterial());
    const frame = new NodeFrame();
    const set = vi.spyOn(Float32Array.prototype, "set");
    for (let drawn = 0; drawn < frames; drawn++) {
      if (changed.includes(drawn)) mesh.instanceMatrix.needsUpdate = true;
      afterDraw(built, mesh, frame);
    }
    const copies = set.mock.calls.filter(([source]) => source === mesh.instanceMatrix.array).length;
    set.mockRestore();
    return copies;
  };

  it("when its matrices do not change over ten draws, then they are copied once", () => {
    expect(copiesOver(10, [])).toBe(1);
  });

  it("when its matrices change before the 4th and the 8th of ten draws, then they are copied once for each change and once at the start", () => {
    expect(copiesOver(10, [3, 7])).toBe(3);
  });
});

describe("given materials drawn into the upscaler's scene pass", () => {
  /** The fragment stage of a node material with `traits` over a plain triangle. */
  const fragmentOf = (traits: Partial<MeshBasicNodeMaterial>): string => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    return buildShader(upscalerRenderer(), new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()), Object.assign(new MeshBasicNodeMaterial(), traits)).fragment;
  };
  const velocityLine = /let (nodeConst\d+) = vec4<f32>\( \( \( nodeConst\d+\.xy \/ vec2<f32>\( nodeConst\d+\.w \) \) - \( nodeConst\d+\.xy \/ vec2<f32>\( nodeConst\d+\.w \) \) \), 0\.0, (.+?) \);/;

  it("when a surface seen through is built, then its velocity is weighted by its alpha and it flags its pixels in the reactive mask by the same alpha; an opaque one writes full velocity and clears the flag", () => {
    const seen = fragmentOf({ transparent: true, opacity: 0.3 });
    expect(velocityLine.exec(seen)?.[2], "alpha weights the velocity").toBe("Output.w");
    expect(seen, "alpha flags the reactive mask").toMatch(/let nodeConst\d+ = vec4<f32>\( 1\.0, 0\.0, 0\.0, Output\.w \);/);
    const opaque = fragmentOf({});
    expect(velocityLine.exec(opaque)?.[2], "an opaque surface's weight").toBe("1.0");
    expect(opaque, "an opaque surface clears the flag").toContain("output.m2 = vec4<f32>( 0.0, 0.0, 0.0, 1.0 );");
  });

  it("when an additive surface is built, then it writes no velocity, since it would add its motion to the surface behind it", () => {
    expect(fragmentOf({ transparent: true, blending: THREE.AdditiveBlending })).toContain("output.m1 = vec4<f32>( 0.0, 0.0, 0.0, 0.0 );");
  });

  it("when the pass's outputs are made, then the velocity and the reactive mask are blended as each material blends and cleared to nothing, so a surface seen through weighs into what is behind it", () => {
    const outputs = sceneOutputs(budgetedVelocity());
    for (const name of ["velocity", "reactive"]) {
      expect(outputs.getBlendMode(name).blending, `${name} blending`).toBe(THREE.MaterialBlending);
      expect(outputs.getClearColor(name)?.a, `${name} clear alpha`).toBe(0);
    }
  });
});
