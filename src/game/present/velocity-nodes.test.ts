import { beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { attribute, float, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, NodeFrame, type Node } from "three/webgpu";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { MAT } from "../kernel/material-ids.ts";
import { PREFABS, type PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import type { Placed } from "../world/placements.ts";
import { postOf } from "../world/posts.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { instanceScale } from "../vehicle/node-parts.ts";
import { provideNodePatches } from "./node-patches.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { PropTumble } from "./prop-tumble.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { budgetedVelocity, dropsPreviousFrame, sceneOutputs } from "./velocity-nodes.ts";
import { afterDrawNodes, buildShader, runAfterDraw, uniformBuffers, upscalerRenderer, vertexAttributes } from "./wgsl-build.test-util.ts";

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

describe("given the dummies' mesh, whose instances change places when somebody comes or goes", () => {
  it("when it is drawn with motion, then last frame's matrices are left out: they may be somebody else's", () => {
    expect(dropsPreviousFrame(new DummyMesh(2)), "dropped").toBe(true);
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

describe("given a car's body drawn for a pass that writes motion", () => {
  it("when it drives, is out of the picture for 60 frames and comes back 40 m on, then it went nowhere in the frame it comes back in, and what it drives counts in every other", () => {
    const frame = { drawn: 0 };
    const velocity = budgetedVelocity(frame);
    const body = new THREE.Mesh();
    const nodes = new NodeFrame();
    nodes.camera = new THREE.PerspectiveCamera();
    nodes.object = body;
    const went = (frames: number, metres: number): string => {
      frame.drawn += frames;
      nodes.frameId += frames * 4;
      body.position.x += metres;
      body.updateMatrixWorld();
      nodes.updateNode(velocity);
      const before = velocity.previousModelWorldMatrix.value.elements[12]!;
      runAfterDraw([velocity], body, nodes);
      return (body.position.x - before).toFixed(2);
    };
    expect([went(1, 0), went(1, 0.5), went(1, 0.5), went(61, 40), went(1, 0.5)].join()).toBe("0.00,0.50,0.50,0.00,0.50");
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

describe("given the course's props in the tagged vertex-coloured material the game draws them with", () => {
  beforeAll(provideNodePatches);

  const plain = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }), MAT.GENERIC);
  /** Every prop drawn from the catalog but the scenery sprites, which only a course's asset names. */
  const DRAWN = (Object.keys(PREFABS) as PrefabId[]).filter((id) => !id.startsWith("asset"));
  const movable = (id: PrefabId): boolean => PREFABS[id].body === "knock" || postOf(id) !== undefined;

  /** One `prefab` standing alone, and the meshes it is drawn as. */
  function standing(prefab: PrefabId): { tumble: PropTumble; meshes: THREE.InstancedMesh[] } {
    const meshes: THREE.InstancedMesh[] = [];
    const placed: Placed = { prefab, x: 0, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 };
    const tumble = new PropTumble([placed], { ...plainMaterials(new THREE.MeshBasicMaterial()), plain }, (mesh) => meshes.push(mesh));
    return { tumble, meshes };
  }

  const inPlain = (prefab: PrefabId): THREE.InstancedMesh[] => standing(prefab).meshes.filter((mesh) => mesh.material === plain);

  /** The vertex inputs the upscaler's scene pass reads of `mesh`. */
  function inputsOf(mesh: THREE.InstancedMesh): number {
    const node = new MeshStandardNodeMaterial({ vertexColors: true, flatShading: true });
    applyNodePatches(plain, node);
    return vertexAttributes(buildShader(upscalerRenderer(), mesh, node));
  }

  it("when a lamp stands, then its post, head and pool keep last frame's matrices, for a car may break it after their shader is built, and so does the dark head it is given then", () => {
    const { tumble, meshes } = standing(PREFAB.acornLamp);
    expect(meshes.map(dropsPreviousFrame), "the post, the head and the pool").toEqual([false, false, false]);
    tumble.place(0, new THREE.Vector3(1, 0, 0), new THREE.Quaternion());
    expect(meshes, "control: the break made a dark head").toHaveLength(4);
    expect(dropsPreviousFrame(meshes[3]!), "the dark head").toBe(false);
  });

  it("when a post, a bin, a cone and a prop no car moves are built for the upscaler, then the three that move read last frame's four columns over what the still one reads, and none reads more than 16 inputs", () => {
    const stands = DRAWN.find((id) => !movable(id) && inPlain(id).length > 0)!;
    const still = inputsOf(inPlain(stands)[0]!);
    for (const id of [PREFAB.acornLamp, PREFAB.litterBin, PREFAB.cone]) {
      const inputs = inputsOf(inPlain(id)[0]!);
      expect(inputs - still, `${id}: inputs over those of ${stands}`).toBe(4);
      expect(inputs, `${id}: inputs`).toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
    }
  });

  it("when every prop is drawn, then each that moves keeps last frame's matrices, and none has the attributes of one that stands still: three would hand it that one's shader", () => {
    const attributesDrawn = (ids: readonly PrefabId[]): Set<string> => new Set(ids.flatMap((id) => inPlain(id).map((mesh) => Object.keys(mesh.geometry.attributes).sort().join())));
    const moving = DRAWN.filter(movable);
    expect(moving.filter((id) => inPlain(id).some(dropsPreviousFrame)), "movers drawn as still").toHaveLength(0);
    const still = attributesDrawn(DRAWN.filter((id) => !movable(id)));
    const shared = [...attributesDrawn(moving)].filter((names) => still.has(names));
    expect([moving.length > 0, still.size > 0], "control: both kinds are drawn").toEqual([true, true]);
    expect(shared, "attributes a mover shares with a still prop").toHaveLength(0);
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
  /** How many times the mesh's matrices were copied over `frames` draws, its matrices marked changed before each draw in `changed`. */
  const copiesOver = (frames: number, changed: readonly number[]): number => {
    const mesh = instanced(3, MANY, false);
    const built = afterDrawNodes(upscalerRenderer(), mesh, new MeshBasicNodeMaterial());
    const frame = new NodeFrame();
    const set = vi.spyOn(Float32Array.prototype, "set");
    for (let drawn = 0; drawn < frames; drawn++) {
      if (changed.includes(drawn)) mesh.instanceMatrix.needsUpdate = true;
      runAfterDraw(built, mesh, frame);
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
    const outputs = sceneOutputs(budgetedVelocity({ drawn: 0 }));
    for (const name of ["velocity", "reactive"]) {
      expect(outputs.getBlendMode(name).blending, `${name} blending`).toBe(THREE.MaterialBlending);
      expect(outputs.getClearColor(name)?.a, `${name} clear alpha`).toBe(0);
    }
  });
});
