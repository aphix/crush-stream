import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { MeshStandardNodeMaterial, NodeMaterial } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { carLookOf } from "../vehicle/car-look-stack.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { animalFigures, animalShapeOf } from "./animal-figure.ts";
import { civilianFigures } from "./civilian-figure.ts";
import { applyMarkMap, SkidMarks, type MarkRenderer } from "./engine-marks.ts";
import { provideNodePatches } from "./node-patches.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { nodeFormOf } from "./shader-port.ts";
import { buildShader, shaderRenderer, textureReads, uniformBuffers, vertexAttributes } from "./wgsl-build.test-util.ts";

stubBrowser();

beforeAll(provideNodePatches);

/** WebGPU's default `maxVertexAttributes`, and its uniform buffers a stage. */
const VERTEX_ATTRIBUTE_LIMIT = 16;
const UNIFORM_BUFFER_LIMIT = 12;
/** WebGPU's default `maxVertexBuffers`. */
const VERTEX_BUFFER_LIMIT = 8;

/** The standard node material three builds from `source`, patched as the WebGPU path patches it. */
function patched(source: THREE.Material): MeshStandardNodeMaterial {
  const node = new MeshStandardNodeMaterial();
  applyNodePatches(source, node);
  return node;
}

/** The layers a node material's stack holds, by list. */
function layersOf(node: NodeMaterial): Record<string, number> {
  const layers: Record<string, number> = {};
  for (const [key, value] of Object.entries(carLookOf(node))) if (Array.isArray(value) && value.length > 0) layers[key] = value.length;
  return layers;
}

/** `value`, or a failure naming what was missing. */
function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is missing`);
  return value;
}

/** Mesh `index` of `scene`, drawn with one material. */
function meshAt(scene: THREE.Scene, index: number): THREE.Mesh & { material: THREE.Material } {
  const mesh = scene.children[index];
  if (!(mesh instanceof THREE.Mesh) || Array.isArray(mesh.material)) throw new Error("a mesh with one material");
  return mesh as THREE.Mesh & { material: THREE.Material };
}

/** The node `holder` carries under `property` (the shadow pass's position), or a failure. */
function nodeAt(holder: object, property: string): NodeMaterial["positionNode"] {
  const value: unknown = Reflect.get(holder, property);
  must(typeof value === "object" && value !== null && "isNode" in value && value.isNode === true, `${property} is a node`);
  return value as NodeMaterial["positionNode"];
}

/** A node material whose only graph is the shadow position `holder` carries. */
function shadowMaterial(holder: object): NodeMaterial {
  const material = new NodeMaterial();
  material.positionNode = nodeAt(holder, "castShadowPositionNode");
  return material;
}

describe("given the dummies' materials on the WebGPU path", () => {
  // mutation: sed -i '/^  DOLL_NODE_PATCH.provide(dollNodes);/d' src/game/present/dummy-nodes.ts
  it("when the lit material's node material is built, then its skinning, cloth, finish, bump, rim and skin layers are set, and the first-person slot is masked", () => {
    const node = patched(new DummyMesh(2).material);
    const layers = layersOf(node);
    for (const list of ["positions", "normalLocals", "mapColours", "roughnesses", "metalnesses", "normals", "lightsEnds", "outputs"]) expect(layers[list], list).toBe(1);
    expect(node.maskNode, "mask").not.toBeNull();
  });

  // mutation: sed -i 's/^  if (lit) DOLL_SHADOW.applyTo(material, dolls);/  void dolls;/' src/game/present/dummy-shader.ts
  it("when the shadow pass draws it, then the material carries the skinned position it reads (three ignores the depth material), reading eight vertex attributes (the position, the normal, the two shapes and their normals, the bones and the role) and the pose texture", () => {
    const mesh = new DummyMesh(2);
    const shader = buildShader(shaderRenderer(element()), mesh, shadowMaterial(mesh.material));
    expect(vertexAttributes(shader), "attributes").toBe(8);
    expect(shader.vertex, "pose fetch").toContain("textureLoad");
  });

  // mutation: sed -i 's/^    if (inputs !== undefined) node.positionNode = shadowPosition(inputs.dolls);/    void inputs;/' src/game/present/dummy-nodes.ts
  it("when the depth material's node material is built, then it carries the skinned position", () => {
    const mesh = new DummyMesh(2);
    const node = new NodeMaterial();
    applyNodePatches(present(mesh.customDepthMaterial, "a depth material"), node);
    expect(node.positionNode).not.toBeNull();
  });

  // mutation: sed -i 's/  const kinds = int(roleKind.y.add(0.5));/  const kinds = int(roleKind.y.add(0.5)).bitAnd(0);/' src/game/present/dummy-nodes.ts
  it("when the lit shader is built, then it fetches the pose, reads nine vertex attributes (position, normal, two shapes and their normals, bones, role and print) and binds at most 12 uniform buffers a stage", () => {
    const mesh = new DummyMesh(2);
    const shader = buildShader(shaderRenderer(element()), mesh, patched(mesh.material));
    expect(vertexAttributes(shader), "attributes").toBe(9);
    expect(shader.buffers, "vertex buffers: three of the nine attributes share one").toBeLessThanOrEqual(VERTEX_BUFFER_LIMIT);
    expect(vertexAttributes(shader), "within WebGPU's limit").toBeLessThanOrEqual(VERTEX_ATTRIBUTE_LIMIT);
    expect(shader.vertex, "pose fetch").toContain("textureLoad");
    expect(uniformBuffers(shader.vertex), "vertex uniform buffers").toBeLessThanOrEqual(UNIFORM_BUFFER_LIMIT);
    expect(uniformBuffers(shader.fragment), "fragment uniform buffers").toBeLessThanOrEqual(UNIFORM_BUFFER_LIMIT);
  });

  // mutation: sed -i 's/    key: (previous) => `${previous()}|dolls-${lit}`,/    key: (previous) => previous(),/' src/game/present/dummy-shader.ts
  it("when WebGL compiles the lit and the depth materials, then their program keys and GLSL are as they were before the seam (guard)", () => {
    const mesh = new DummyMesh(1);
    expect(mesh.material.customProgramCacheKey(), "lit key").toContain("|dolls-true");
    expect(present(mesh.customDepthMaterial, "a depth material").customProgramCacheKey(), "depth key").toContain("|dolls-false");
    const lit = compileHooks(mesh.material);
    expect(lit.vertexShader, "skinning").toContain("dollSkin(dollP, dollN);");
    expect(lit.fragmentShader, "environment share").toContain("reflectedLight.indirectSpecular *= materialSpecular(dollEnv);");
  });

  // mutation: sed -i 's/const RIM = { power: 5,/const RIM = { power: 3,/' src/game/present/dummy-nodes.ts
  it("when the rim's GLSL is read, then it holds the exponent and colour the node graph uses", () => {
    const glsl = compileHooks(new DummyMesh(1).material).fragmentShader;
    expect(glsl, "exponent").toContain("5.0");
    expect(glsl, "colour").toContain("vec3(0.85, 0.82, 0.74)");
  });
});

describe("given the far civilians, the cats and dogs and the purses on the WebGPU path", () => {
  // mutation: sed -i '/^  CIVILIAN_FIGURE_NODE_PATCH.provide(civilianNodes);/d' src/game/present/figure-nodes.ts
  it("when a far figure's node material is built, then its limbs swing and its head turns before the instance matrix, its colours pick by role, and it reads eleven vertex attributes (the six of its geometry and the instance matrix and colour)", () => {
    const { mesh } = civilianFigures(64);
    const node = patched(mesh.material);
    const layers = layersOf(node);
    expect([layers.positions, layers.normalLocals, layers.colours]).toEqual([1, 1, 1]);
    expect(vertexAttributes(buildShader(shaderRenderer(element()), mesh, node)), "attributes").toBe(11);
  });

  // mutation: sed -i '/^  ANIMAL_NODE_PATCH.provide(animalNodes);/d' src/game/present/figure-nodes.ts
  it("when a cat's and a dog's node materials are built, then each poses its legs and body, they share one program key, and each reads its own shape; ten vertex attributes (the six of its geometry and the instance matrix)", () => {
    const cats = animalFigures(SPECIES.cat, 16);
    const dogs = animalFigures(SPECIES.dog, 16);
    const node = patched(cats.mesh.material);
    const layers = layersOf(node);
    expect([layers.positions, layers.normalLocals, layers.colours]).toEqual([1, 1, 1]);
    expect(cats.mesh.material.customProgramCacheKey(), "one program for both").toBe(dogs.mesh.material.customProgramCacheKey());
    expect(animalShapeOf(cats.mesh.material)!.z, "the cat's leg").not.toBe(animalShapeOf(dogs.mesh.material)!.z);
    expect(vertexAttributes(buildShader(shaderRenderer(element()), cats.mesh, node)), "attributes").toBe(10);
  });

  // mutation: sed -i '/^  PURSE_SHADOW.provide(purseShadowPosition);/d' src/game/present/figure-nodes.ts
  it("when a purse's node material is built, then a piece of another shape collapses before the instance matrix, the shadow pass carries the same collapse, and it reads thirteen vertex attributes (nine in the shadow pass): its geometry's four and the instance matrix, colour and scale", async () => {
    const purses = present((await loadedRagdolls())["purses"], "the purses");
    const node = patched(purses.mesh.material);
    expect(layersOf(node).positions, "collapse").toBe(1);
    const shader = buildShader(shaderRenderer(element()), purses.mesh, shadowMaterial(purses.mesh.material));
    expect(vertexAttributes(shader), "shadow attributes").toBe(9);
    expect(vertexAttributes(buildShader(shaderRenderer(element()), purses.mesh, node)), "attributes").toBe(13);
  });
});

/** The mark map's one-wheel stamp, as `engine-marks.test.ts` lays it. */
function layStamp(marks: SkidMarks): void {
  marks["queue"](0, 0, 0, 1, 0, 0.24, 0, 1);
}

/** A WebGPU-shaped renderer that records what each draw into the map was, and the scissor the target held then. */
function gpuRenderer(marks: SkidMarks) {
  const draws: { scene: THREE.Scene; camera: THREE.Camera; scissor: number[]; test: boolean }[] = [];
  const renderer = {
    isRenderer: true as const,
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    render: (scene: THREE.Scene, camera: THREE.Camera) => {
      const rt = present(marks["rt"], "the map");
      draws.push({ scene, camera, scissor: rt.scissor.toArray(), test: rt.scissorTest });
    },
  };
  return { renderer, draws };
}

const MAP_SIZE = 64;
const WALL_DT = 0.001;
const FOCUS = [0, 0] as const;

describe("given the skid-mark map on the WebGPU path", () => {
  // mutation: sed -i '/^  MARK_MAP_NODE_PATCH.provide(markMapNodes);/d' src/game/present/marks-nodes.ts
  it("when the ground's node material is built, then the marks darken its colour and kill its specular and diffuse by the same weights", () => {
    const material = new THREE.MeshStandardMaterial();
    applyMarkMap(material);
    const layers = layersOf(patched(material));
    expect([layers.mapColours, layers.lightsEnds]).toEqual([1, 1]);
  });

  // mutation: sed -i '/^blank.m[a-z]*Filter = /s/Linear/Nearest/' src/game/present/engine-marks.ts
  it("when the ground is built before the mark map's target is made, then the map is read through a sampler, as its target will be: a stand-in with none would shift the shader's bindings under the target", () => {
    new SkidMarks(2).dispose();
    const material = new THREE.MeshStandardMaterial();
    applyMarkMap(material);
    const reads = textureReads(buildShader(shaderRenderer(element()), new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), patched(material)).fragment);
    expect(reads.loads, "texels read one by one").toBe(0);
    expect(reads.samplers, "samplers").toBeGreaterThanOrEqual(1);
  });

  // mutation: sed -i 's/^    key: (previous) => `${previous()}|marks`,/    key: () => "marks",/' src/game/present/engine-marks.ts
  it("when WebGL compiles the ground, then its program key and GLSL are as they were before the seam (guard)", () => {
    const material = new THREE.MeshStandardMaterial();
    applyMarkMap(material);
    expect(material.customProgramCacheKey().endsWith("|marks"), "key").toBe(true);
    expect(compileHooks(material).fragmentShader, "darkening").toContain("reflectedLight.indirectDiffuse *= 1.0 - markDark * 0.5;");
  });

  // mutation: sed -i '/^  MARK_STAMP_PORT.provide(stampMaterial);/d' src/game/present/marks-nodes.ts
  it("when the stamp, fade and wipe materials are asked for their node forms, then they are node materials that add, subtract a step, and subtract all ink; the stamp reads two attributes", () => {
    const marks = new SkidMarks(2);
    const stamp = meshAt(marks.scene, 0);
    const stampNode = present(nodeFormOf(stamp.material), "a stamp node form");
    const fadeNode = present(nodeFormOf(meshAt(marks.scene, 1).material), "a fade node form");
    const wipeNode = present(nodeFormOf(meshAt(marks["makeWipeScene"](), 0).material), "a wipe node form");
    expect(stampNode.blendEquation, "stamp adds").toBe(THREE.AddEquation);
    expect(fadeNode.blendEquation, "fade subtracts").toBe(THREE.ReverseSubtractEquation);
    expect(wipeNode.blendEquation, "wipe subtracts").toBe(THREE.ReverseSubtractEquation);
    expect(vertexAttributes(buildShader(shaderRenderer(element()), stamp!, stampNode)), "stamp attributes").toBe(2);
  });

  // mutation: sed -i 's/^    if (isGpuRenderer(renderer)) {$/    if (false) {/' src/game/present/engine-marks.ts
  it("when a WebGPU renderer flushes a map that was just made, then the whole map is wiped by a draw of the wipe scene, not the stamp scene", () => {
    const marks = new SkidMarks(2);
    marks.setResolution(MAP_SIZE);
    const { renderer, draws } = gpuRenderer(marks);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(draws.length, "draws").toBe(1);
    expect(draws[0]!.scene, "the wipe scene").not.toBe(marks.scene);
    expect(firstMismatch(draws[0]!.scissor, [0, 0, MAP_SIZE, MAP_SIZE]), "the whole map").toBeUndefined();
  });

  // mutation: sed -i 's/    rt.scissor.set(x, rt.height - y - h, w, h);/    rt.scissor.set(x, y, w, h);/' src/game/present/engine-marks.ts
  it("when WebGPU wipes the texel rect from row 4 up for 6 rows, then its scissor, which counts rows from the top, starts at row 54", () => {
    const marks = new SkidMarks(2);
    marks.setResolution(MAP_SIZE);
    const { renderer, draws } = gpuRenderer(marks);
    marks["wipe"](renderer, present(marks["rt"], "the map"), 0, 4, 10, 6);
    expect(firstMismatch(draws[0]!.scissor, [0, MAP_SIZE - 4 - 6, 10, 6])).toBeUndefined();
    expect(draws[0]!.test, "scissor on").toBe(true);
  });

  // mutation: sed -i 's/    if (this.quads > 0 || fade) renderer.render(this.scene, this.camera);/    if (fade) renderer.render(this.scene, this.camera);/' src/game/present/engine-marks.ts
  it("when a WebGPU renderer flushes two frames of one stamp, then the stamp scene is drawn once with it", () => {
    const marks = new SkidMarks(2);
    marks.setResolution(MAP_SIZE);
    const { renderer, draws } = gpuRenderer(marks);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    draws.length = 0;
    layStamp(marks);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(draws.filter((draw) => draw.scene === marks.scene), "stamp draws").toHaveLength(1);
  });

  // mutation: sed -i 's/^  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);/  readonly camera = new THREE.Camera();/' src/game/present/engine-marks.ts
  it("when a WebGPU renderer wipes and then stamps the map, then every draw is given a camera with a projection to update, which three's renderer calls on it", () => {
    const marks = new SkidMarks(2);
    marks.setResolution(MAP_SIZE);
    const { renderer, draws } = gpuRenderer(marks);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    layStamp(marks);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(draws.some((draw) => draw.scene !== marks.scene), "a wipe draw").toBe(true);
    expect(draws.some((draw) => draw.scene === marks.scene), "a stamp draw").toBe(true);
    for (const draw of draws) expect(Reflect.get(draw.camera, "updateProjectionMatrix"), "the camera's projection update").toBeTypeOf("function");
  });

  it("when a WebGL renderer flushes, then it is still cleared by its scissored clear (guard)", () => {
    const marks = new SkidMarks(2);
    marks.setResolution(MAP_SIZE);
    const cleared: number[][] = [];
    const renderer: MarkRenderer = {
      autoClear: true,
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      getClearColor: (target) => target,
      getClearAlpha: () => 1,
      setClearColor: () => {},
      clear: () => cleared.push(present(marks["rt"], "the map").scissor.toArray()),
      render: () => {},
    };
    marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(firstMismatch(cleared[0], [0, 0, MAP_SIZE, MAP_SIZE]), "the whole map").toBeUndefined();
    expect(cleared, "one clear").toHaveLength(1);
  });
});
