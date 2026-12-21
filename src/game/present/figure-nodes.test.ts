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
import { ANIMAL_GROUND, ANIMAL_LEG_ANGLE, ANIMAL_LEG_STRETCH, ANIMAL_LIFT, ANIMAL_SHAPES, animalFigures, animalFootOf, animalShapeOf } from "./animal-figure.ts";
import { civilianFigures } from "./civilian-figure.ts";
import { applyMarkMap, SkidMarks, type MarkRenderer } from "./engine-marks.ts";
import { provideNodePatches } from "./node-patches.ts";
import { ARMPIT_MIX, ARMPIT_RAISE_FROM, ARMPIT_RAISE_TO, ARMPIT_TOP_FULL_Y, ARMPIT_TOP_GONE_Y, SHOULDER_JOINTS } from "./dummy-rig.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { nodeFormOf } from "./shader-port.ts";
import { buildShader, litScene, shaderRenderer, textureReads, uniformBuffers, vertexAttributes } from "./wgsl-build.test-util.ts";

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
  it("when the lit material's node material is built, then its skinning, cloth, finish, bump, rim and skin layers are set, and the first-person slot is masked", () => {
    const node = patched(new DummyMesh(2).material);
    const layers = layersOf(node);
    for (const list of ["positions", "normalLocals", "mapColours", "roughnesses", "metalnesses", "normals", "lightsEnds", "outputs"]) expect(layers[list], list).toBe(1);
    expect(node.maskNode, "mask").not.toBeNull();
  });

  it("when the shadow pass draws it, then the material carries the skinned position it reads (three ignores the depth material), reading eight vertex attributes (the position, the normal, the two shapes and their normals, the bones and the role) and the pose texture", () => {
    const mesh = new DummyMesh(2);
    const shader = buildShader(shaderRenderer(element()), mesh, shadowMaterial(mesh.material));
    expect(vertexAttributes(shader), "attributes").toBe(8);
    expect(shader.vertex, "pose fetch").toContain("textureLoad");
  });

  it("when the shadow pass's skinning is built, then it carries the armpit corrective: two smoothsteps (the top gate and the raise) over the shared constants", () => {
    const mesh = new DummyMesh(2);
    const { vertex } = buildShader(shaderRenderer(element()), mesh, shadowMaterial(mesh.material));
    // The builder writes a whole number with one decimal ("4.0") and any other as JavaScript prints it.
    const wgsl = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));
    const joint = (at: 0 | 1): string => `vec3<f32>( ${SHOULDER_JOINTS[at].map(wgsl).join(", ")} )`;
    expect(vertex, "the top gate").toContain(`smoothstep( ${wgsl(ARMPIT_TOP_FULL_Y)}, ${wgsl(ARMPIT_TOP_GONE_Y)},`);
    expect(vertex, "the raise gate").toContain(`smoothstep( ${wgsl(ARMPIT_RAISE_FROM)}, ${wgsl(ARMPIT_RAISE_TO)},`);
    expect(vertex, "the share's start").toContain(`( ${wgsl(ARMPIT_MIX)} * 4.0 )`);
    expect(vertex, "the left shoulder").toContain(joint(0));
    expect(vertex, "the right shoulder").toContain(joint(1));
  });

  it("when the lit material is built, then its vertex stage carries the corrective's normal too: at least five more normalizes than the position-only skinning (the corrected normal's mix adds three; the plain one adds none)", () => {
    const mesh = new DummyMesh(2);
    const lit = buildShader(shaderRenderer(element()), mesh, patched(mesh.material)).vertex;
    const plain = buildShader(shaderRenderer(element()), mesh, shadowMaterial(mesh.material)).vertex;
    expect(lit.split("normalize(").length - plain.split("normalize(").length, "normalizes beyond the shadow pass's").toBeGreaterThanOrEqual(5);
  });

  it("when the depth material's node material is built, then it carries the skinned position", () => {
    const mesh = new DummyMesh(2);
    const node = new NodeMaterial();
    applyNodePatches(present(mesh.customDepthMaterial, "a depth material"), node);
    expect(node.positionNode).not.toBeNull();
  });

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

  it("when WebGL compiles the lit and the depth materials, then their program keys and GLSL are as they were before the seam (guard)", () => {
    const mesh = new DummyMesh(1);
    expect(mesh.material.customProgramCacheKey(), "lit key").toContain("|dolls-true");
    expect(present(mesh.customDepthMaterial, "a depth material").customProgramCacheKey(), "depth key").toContain("|dolls-false");
    const lit = compileHooks(mesh.material);
    expect(lit.vertexShader, "skinning").toContain("dollSkin(dollP, dollN);");
    expect(lit.fragmentShader, "environment share").toContain("reflectedLight.indirectSpecular *= materialSpecular(dollEnv);");
  });

  it("when the rim's GLSL is read, then it holds the exponent and colour the node graph uses", () => {
    const glsl = compileHooks(new DummyMesh(1).material).fragmentShader;
    expect(glsl, "exponent").toContain("5.0");
    expect(glsl, "colour").toContain("vec3(0.85, 0.82, 0.74)");
  });
});

describe("given the far civilians, the cats and dogs and the purses on the WebGPU path", () => {
  it("when a far figure's node material is built, then its limbs swing and its head turns before the instance matrix, its colours pick by role, and it reads eleven vertex attributes (the six of its geometry and the instance matrix and colour)", () => {
    const { mesh } = civilianFigures(64);
    const node = patched(mesh.material);
    const layers = layersOf(node);
    expect([layers.positions, layers.normalLocals, layers.colours]).toEqual([1, 1, 1]);
    expect(vertexAttributes(buildShader(shaderRenderer(element()), mesh, node)), "attributes").toBe(11);
  });

  it("when a cat's and a dog's node materials are built, then each poses its legs and body, they share one program key, and each reads its own shape; ten vertex inputs (position, normal, rig, pose, coat, accent, and the ground, lift, leg angles and leg stretches; the instance matrix is read by instance_index, not a location)", () => {
    const cats = animalFigures(SPECIES.cat, 16);
    const dogs = animalFigures(SPECIES.dog, 16);
    const node = patched(cats.mesh.material);
    const layers = layersOf(node);
    expect([layers.positions, layers.normalLocals, layers.colours]).toEqual([1, 1, 1]);
    expect(cats.mesh.material.customProgramCacheKey(), "one program for both").toBe(dogs.mesh.material.customProgramCacheKey());
    expect(animalShapeOf(cats.mesh.material)!.z, "the cat's leg").not.toBe(animalShapeOf(dogs.mesh.material)!.z);
    expect(vertexAttributes(buildShader(shaderRenderer(element()), cats.mesh, node)), "attributes").toBe(10);
  });

  it("when a cat's and a dog's shaders are built, then each binds no more vertex buffers than WebGPU allows a pipeline: its seven per-instance attributes share one", () => {
    for (const species of [SPECIES.cat, SPECIES.dog]) {
      const { mesh } = animalFigures(species, 20);
      const shader = buildShader(shaderRenderer(element()), mesh, patched(mesh.material));
      expect(shader.buffers, `vertex buffers, species ${species}`).toBeLessThanOrEqual(VERTEX_BUFFER_LIMIT);
    }
  });

  it("when a cat's lit node shader is built, then it reads each paw-ground, lift, leg-angle and leg-stretch attribute and the foot uniform, which holds the leg's half width", () => {
    const { mesh } = animalFigures(SPECIES.cat, 16);
    const renderer = shaderRenderer(element());
    // Lit: an unlit build drops nodes nothing reads.
    const { vertex } = buildShader(renderer, mesh, patched(mesh.material), litScene(renderer));
    for (const name of [ANIMAL_GROUND, ANIMAL_LIFT, ANIMAL_LEG_ANGLE, ANIMAL_LEG_STRETCH]) expect(vertex, name).toContain(name);
    expect(animalFootOf(mesh.material)!.x, "the foot uniform: the leg's half width").toBe(ANIMAL_SHAPES[SPECIES.cat]!.legHalf);
  });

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
  it("when the ground's node material is built, then the marks darken its colour and kill its specular and diffuse by the same weights", () => {
    const material = new THREE.MeshStandardMaterial();
    applyMarkMap(material);
    const layers = layersOf(patched(material));
    expect([layers.mapColours, layers.lightsEnds]).toEqual([1, 1]);
  });

  it("when the ground is built before the mark map's target is made, then the map is read through a sampler, as its target will be: a stand-in with none would shift the shader's bindings under the target", () => {
    new SkidMarks(2).dispose();
    const material = new THREE.MeshStandardMaterial();
    applyMarkMap(material);
    const reads = textureReads(buildShader(shaderRenderer(element()), new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), patched(material)).fragment);
    expect(reads.loads, "texels read one by one").toBe(0);
    expect(reads.samplers, "samplers").toBeGreaterThanOrEqual(1);
  });

  it("when WebGL compiles the ground, then its program key and GLSL are as they were before the seam (guard)", () => {
    const material = new THREE.MeshStandardMaterial();
    applyMarkMap(material);
    expect(material.customProgramCacheKey().endsWith("|marks"), "key").toBe(true);
    expect(compileHooks(material).fragmentShader, "darkening").toContain("reflectedLight.indirectDiffuse *= 1.0 - markDark * 0.5;");
  });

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

  it("when a WebGPU renderer flushes a map that was just made, then the whole map is wiped by a draw of the wipe scene, not the stamp scene", () => {
    const marks = new SkidMarks(2);
    marks.setResolution(MAP_SIZE);
    const { renderer, draws } = gpuRenderer(marks);
    marks.flush(renderer, WALL_DT, ...FOCUS);
    expect(draws.length, "draws").toBe(1);
    expect(draws[0]!.scene, "the wipe scene").not.toBe(marks.scene);
    expect(firstMismatch(draws[0]!.scissor, [0, 0, MAP_SIZE, MAP_SIZE]), "the whole map").toBeUndefined();
  });

  it("when WebGPU wipes the texel rect from row 4 up for 6 rows, then its scissor, which counts rows from the top, starts at row 54", () => {
    const marks = new SkidMarks(2);
    marks.setResolution(MAP_SIZE);
    const { renderer, draws } = gpuRenderer(marks);
    marks["wipe"](renderer, present(marks["rt"], "the map"), 0, 4, 10, 6);
    expect(firstMismatch(draws[0]!.scissor, [0, MAP_SIZE - 4 - 6, 10, 6])).toBeUndefined();
    expect(draws[0]!.test, "scissor on").toBe(true);
  });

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
