import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { diffuseColor, float, instanceIndex, normalLocal, positionLocal, positionView, vec3 } from "three/tsl";
import { MeshStandardNodeMaterial, NodeFrame, NodeMaterial, type Node } from "three/webgpu";
import "../kernel/rapier-node.test-util.ts";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { carLookOf, type Rgb } from "../vehicle/car-look-stack.ts";
import { compileHooks } from "../vehicle/car-detail-map.test-util.ts";
import { applyNodePatches } from "../vehicle/material-seam.ts";
import { ANIMAL_GROUND, ANIMAL_LEG_ANGLE, ANIMAL_LEG_STRETCH, ANIMAL_LIFT, ANIMAL_TURNS, animalFigures, type AnimalFigures, animalFootOf, animalShapeOf, PART } from "./animal-figure.ts";
import { ANIMAL_SHAPES } from "./animal-shapes.ts";
import { drawnVertices } from "./animal-figure.test-util.ts";
import { FIGURE_ATTRIBUTE, FIGURE_ROLE } from "./civilian-art-constants.ts";
import { civilianFigures } from "./civilian-figure.ts";
import { type DriverLook, driverLook, OUTFIT } from "./driver-look.ts";
import { DECAL_FLAT, FABRIC, FABRIC_MAP, FABRIC_ROUGHNESS } from "./dummy-cloth.ts";
import { litFragment, neckColumns, neckShaderOf, scoopOf } from "./dummy-neckline.test-util.ts";
import { type Figure, figureIn } from "./dummy-posed.test-util.ts";
import { PAINT_LOOK } from "./dummy-face-paint.ts";
import { DOLL_LOOK } from "./dummy-shader.ts";
import { applyMarkMap, SkidMarks, type MarkRenderer } from "./engine-marks.ts";
import { glslProgram } from "./glsl-run.test-util.ts";
import { nodesUnder, type NodeValue, valueOf } from "./node-graph.test-util.ts";
import { provideNodePatches } from "./node-patches.ts";
import { ARMPIT_MIX, ARMPIT_RAISE_FROM, ARMPIT_RAISE_TO, ARMPIT_TOP_FULL_Y, ARMPIT_TOP_GONE_Y, BONES_ATTRIBUTE, KINDS_ATTRIBUTE, PALETTE_AT, PRINT_ATTRIBUTE, ROLE, ROW_TEXELS, SHAPE_WOMAN_ATTRIBUTE, SHOULDER_JOINTS } from "./dummy-rig.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { nodeFormOf } from "./shader-port.ts";
import { branchedImplicitReads, buildShader, interstage, litScene, shaderRenderer, textureReads, uniformBuffers, upscalerRenderer, vertexAttributes, writesTo } from "./wgsl-build.test-util.ts";

stubBrowser();

beforeAll(provideNodePatches);

/** WebGPU's default `maxVertexAttributes`, and its uniform buffers and interstage locations a stage. */
const VERTEX_ATTRIBUTE_LIMIT = 16;
const UNIFORM_BUFFER_LIMIT = 12;
const INTERSTAGE_LIMIT = 16;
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

/** What `mesh`'s node graph has made of each of `lists` once its layers have run, as a build of it ran them. */
function builtGraphs(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>, lists: readonly ("positions" | "normalLocals" | "mapColours" | "normals")[]): Node[] {
  const node = patched(mesh.material);
  const look = carLookOf(node);
  const made: Rgb[] = [];
  // Layers run from the highest rank down: this one is last.
  for (const [at, list] of lists.entries()) look.add(look[list], -1, (value: Rgb) => (made[at] = value));
  buildShader(shaderRenderer(element()), mesh, node);
  return made;
}

/** The attribute a node reads, undefined for any other node. */
function attributeRead(node: Node): string | undefined {
  return node.type === "AttributeNode" ? String(Reflect.get(node, "_attributeName")) : undefined;
}

const vectorOf = (value: NodeValue): THREE.Vector3 => new THREE.Vector3().fromArray(value as readonly number[]);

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

  it("when the lit shader is built for the scene pass and for the upscaler's, then each stage passes at most 16 interstage locations (guard)", () => {
    for (const renderer of [shaderRenderer(element()), upscalerRenderer()]) {
      const mesh = new DummyMesh(2);
      const { outputs, inputs } = interstage(buildShader(renderer, mesh, patched(mesh.material), litScene(renderer)));
      expect(outputs, "vertex outputs").toBeLessThanOrEqual(INTERSTAGE_LIMIT);
      expect(inputs, "fragment inputs").toBeLessThanOrEqual(INTERSTAGE_LIMIT);
    }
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
  // mutation: sed -i '/^  look.add(look.lightsEnds, rank, (builder) => builder.context.reflectedLight.directSpecular.addAssign(rimLit()));/d' src/game/present/figure-nodes.ts
  it("when a far figure's node material is built, then its limbs swing and its head turns before the instance matrix, its colours pick by role, its edges take the people's rim, and it reads eleven vertex attributes (the seven of its geometry and the instance matrix)", () => {
    const { mesh } = civilianFigures(64);
    const node = patched(mesh.material);
    const layers = layersOf(node);
    expect([layers.positions, layers.normalLocals, layers.colours, layers.lightsEnds]).toEqual([1, 1, 1, 1]);
    expect(vertexAttributes(buildShader(shaderRenderer(element()), mesh, node)), "attributes").toBe(11);
  });

  it("when a cat's and a dog's node materials are built, then each poses its legs and body, they share one program key, and each reads its own shape; eleven vertex inputs (position, normal, rig, pose, coat, accent, and the ground, lift, leg angles, leg stretches and turns; the instance matrix is read by instance_index, not a location)", () => {
    const cats = animalFigures(SPECIES.cat, 16);
    const dogs = animalFigures(SPECIES.dog, 16);
    const node = patched(cats.mesh.material);
    const layers = layersOf(node);
    expect([layers.positions, layers.normalLocals, layers.colours]).toEqual([1, 1, 1]);
    expect(cats.mesh.material.customProgramCacheKey(), "one program for both").toBe(dogs.mesh.material.customProgramCacheKey());
    expect(animalShapeOf(cats.mesh.material)!.z, "the cat's leg").not.toBe(animalShapeOf(dogs.mesh.material)!.z);
    expect(vertexAttributes(buildShader(shaderRenderer(element()), cats.mesh, node)), "attributes").toBe(11);
  });

  it("when a cat's and a dog's shaders are built, then each binds no more vertex buffers than WebGPU allows a pipeline: its eight per-instance attributes share one", () => {
    for (const species of [SPECIES.cat, SPECIES.dog]) {
      const { mesh } = animalFigures(species, 20);
      const shader = buildShader(shaderRenderer(element()), mesh, patched(mesh.material));
      expect(shader.buffers, `vertex buffers, species ${species}`).toBeLessThanOrEqual(VERTEX_BUFFER_LIMIT);
    }
  });

  it("when a cat's lit node shader is built, then it reads each paw-ground, lift, leg-angle, leg-stretch and turn attribute and the foot uniform, which holds the leg's half width and the body's half length", () => {
    const { mesh } = animalFigures(SPECIES.cat, 16);
    const renderer = shaderRenderer(element());
    // Lit: an unlit build drops nodes nothing reads.
    const { vertex } = buildShader(renderer, mesh, patched(mesh.material), litScene(renderer));
    for (const name of [ANIMAL_GROUND, ANIMAL_LIFT, ANIMAL_LEG_ANGLE, ANIMAL_LEG_STRETCH, ANIMAL_TURNS]) expect(vertex, name).toContain(name);
    expect(animalFootOf(mesh.material)!.x, "the foot uniform: the leg's half width").toBe(ANIMAL_SHAPES[SPECIES.cat]!.legHalf);
    expect(animalFootOf(mesh.material)!.y, "the foot uniform: how far off the head and the tail are rooted").toBe(ANIMAL_SHAPES[SPECIES.cat]!.bodyLength / 2);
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

/** The colour (linear) the WebGL shader and the node graph give vertex `vertex` of `mesh`'s first figure, with the instance colour three multiplies into every part by itself. */
function figureColours(mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>, vertex: number): { glsl: number[]; nodes: number[] } {
  const { geometry, material, instanceColor } = mesh;
  const held = Object.fromEntries(
    Object.entries(geometry.attributes).map(([name, buffer]) => [name, Array.from({ length: buffer.itemSize }, (_, lane) => buffer.getComponent(buffer instanceof THREE.InstancedBufferAttribute ? 0 : vertex, lane))]),
  );
  const tinted = (colour: readonly number[]): number[] => colour.map((share, lane) => share * (instanceColor?.getComponent(0, lane) ?? 1));
  const shader = { uniforms: {}, vertexShader: "#include <common>\nvoid main() {\n#include <beginnormal_vertex>\n#include <begin_vertex>\n}", fragmentShader: "" };
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  const drawn = glslProgram(shader.vertexShader, {})({ ...held, objectNormal: held.normal!, transformed: held.position! })("vFigureColour");
  const node = patched(material);
  const look = carLookOf(node);
  let graph: Node | null = null;
  // Layers run from the highest rank down: white goes in first, and the last sees what the figure's own made of it.
  look.add(look.colours, Infinity, () => vec3(1));
  look.add(look.colours, -1, (colour) => (graph = colour));
  buildShader(shaderRenderer(element()), mesh, node);
  const worked = valueOf(present<Node>(graph, "the colour's graph"), (each) => held[attributeRead(each) ?? ""]);
  return { glsl: tinted(drawn as readonly number[]), nodes: tinted(worked as readonly number[]) };
}

describe("given a far figure in a black shirt", () => {
  // mutation: sed -i 's/^  mesh.instanceMatrix = matrices.attribute;/&\n  mesh.instanceColor = shirts.attribute;/' src/game/present/civilian-figure.ts
  it("when each part's colour is worked out from the WebGL shader and from the node graph, then the face and hands keep the skin's, the trousers theirs, and only the shirt is black", () => {
    const { mesh, shirts, trousers, skins } = civilianFigures(1);
    const worn = { [FIGURE_ROLE.SKIN]: [0.6, 0.4, 0.3], [FIGURE_ROLE.SHIRT]: [0, 0, 0], [FIGURE_ROLE.TROUSERS]: [0.1, 0.2, 0.5] };
    shirts.set(worn[FIGURE_ROLE.SHIRT]);
    trousers.set(worn[FIGURE_ROLE.TROUSERS]);
    skins.set(worn[FIGURE_ROLE.SKIN]);
    const rig = mesh.geometry.getAttribute(FIGURE_ATTRIBUTE.RIG);
    for (const [role, colour] of Object.entries(worn)) {
      const vertex = Array.from({ length: rig.count }, (_, at) => at).find((at) => rig.getX(at) === Number(role))!;
      for (const [renderer, drawn] of Object.entries(figureColours(mesh, vertex))) for (const [lane, share] of colour.entries()) expect(drawn[lane], `role ${role}, ${renderer}, channel ${lane}`).toBeCloseTo(share, 5);
    }
  });
});

/** One animal of `species` half way between standing, sitting and lying, pitched and lifted, its head turned one way and its tail the other. */
function turnedAnimal(species: number): AnimalFigures {
  const figures = animalFigures(species, 1);
  figures.matrices.set(new THREE.Matrix4().elements);
  figures.poses.set([0, 0, 0.6, 0.2]);
  figures.lifts.set([0.15, 0.04]);
  figures.turns.set([0.7, -0.5]);
  return figures;
}

/** The head's and tail's vertices of `figures` as its node graph places them, beside where the shader's arithmetic does, and how far the graph's normal is from the way the placed surface faces (m, unit). */
function turnedParts(figures: AnimalFigures, species: number): { part: number; moved: number; off: number; normalOff: number }[] {
  const { mesh } = figures;
  const [position, normal] = builtGraphs(mesh, ["positions", "normalLocals"]);
  const frame = new NodeFrame();
  frame.material = mesh.material;
  for (const node of [...nodesUnder(position!), ...nodesUnder(normal!)]) if (node.type === "UniformNode") node.update(frame);
  const { geometry } = mesh;
  const floats = (name: string, vertex: number): number[] => {
    const held = geometry.getAttribute(name);
    const row = held instanceof THREE.InterleavedBufferAttribute ? 0 : vertex;
    return Array.from({ length: held.itemSize }, (_, lane) => held.getComponent(row, lane));
  };
  const read = (graph: Node, vertex: number, point: THREE.Vector3): THREE.Vector3 =>
    vectorOf(
      valueOf(graph, (node) => {
        if (node === positionLocal || node === normalLocal) return point.toArray();
        const name = attributeRead(node);
        return name === undefined ? undefined : floats(name, vertex);
      }),
    );
  const found: { part: number; moved: number; off: number; normalOff: number }[] = [];
  drawnVertices(figures, species, (part, _role, vertex, drawn) => {
    if (part !== PART.head && part !== PART.tail) return;
    const rest = new THREE.Vector3().fromArray(floats("position", vertex));
    const out = new THREE.Vector3().fromArray(floats("normal", vertex));
    const placed = read(position!, vertex, rest);
    // The head and the tail are carried rigidly: a point a metre out along the normal is placed a metre out along the turned one.
    const facing = read(position!, vertex, rest.clone().add(out)).sub(placed);
    found.push({ part, moved: Math.abs(placed.x - rest.x), off: placed.distanceTo(drawn), normalOff: read(normal!, vertex, out).distanceTo(facing) });
  });
  return found;
}

describe("given a cat and a dog whose heads and tails are turned", () => {
  for (const [name, species] of [["cat", SPECIES.cat], ["dog", SPECIES.dog]] as const) {
    it(`when the ${name}'s node graph is worked out, then each vertex of its head and tail stands where the shader's arithmetic puts it, its normal turned with it`, () => {
      const parts = turnedParts(turnedAnimal(species), species);
      for (const part of [PART.head, PART.tail]) {
        const own = parts.filter((vertex) => vertex.part === part);
        expect(own.length, `vertices of part ${part}`).toBeGreaterThan(0);
        expect(Math.max(...own.map(({ moved }) => moved)), `control: part ${part} is turned to a side (m)`).toBeGreaterThan(0.02);
        expect(Math.max(...own.map(({ off }) => off)), `part ${part}: the furthest a vertex is off (m)`).toBeLessThan(1e-5);
        expect(Math.max(...own.map(({ normalOff }) => normalOff)), `part ${part}: the furthest a normal is off`).toBeLessThan(1e-5);
      }
    });
  }

  it("when the upscaler's scene pass draws a cat, then last frame's position is its posed one: a turned head is not motion", () => {
    const { mesh } = turnedAnimal(SPECIES.cat);
    const { vertex } = buildShader(upscalerRenderer(), mesh, patched(mesh.material));
    const [now, before] = [writesTo(vertex, "positionLocal"), writesTo(vertex, "positionPrevious")];
    expect([now.length, before.length], "each is written at rest, posed, then stood by its instance's matrix").toEqual([3, 3]);
    expect(before[1], "last frame's pose is this frame's").toBe("varyings.positionLocal");
    expect(vertex.indexOf(`positionPrevious = ${before[1]!};`), "taken before the matrix moves this frame's").toBeLessThan(vertex.indexOf(`positionLocal = ${now[2]!};`));
    expect(now[1], "control: the pose, not the vertex at rest").not.toBe(now[0]);
    for (const stood of [now[2], before[2]]) expect(stood, "the instance's matrix, last").toContain("[ instanceIndex ]");
  });
});

/** The neck is read every this many degrees round, through pixels this wide (m), or so wide that the groove is gone. */
const NECK_STEP = 30;
const NEAR_PIXEL = 0.001;
const NO_GROOVE_PIXEL = 1e9;
/** What every texture but the pose's reads: a decal's flat texel that paints nothing, a print with no ink. */
const PLAIN_TEXEL = [DECAL_FLAT / 255, DECAL_FLAT / 255, 1, 0] as const;
/** The middle of a weave: its thread neither lightens nor darkens. */
const WEAVE_MIDDLE = [0.5, 0.5, 0.5, 0.5] as const;

/** The surface of a woman's neck is read as low as her hem: this far (m) from its axis and above this height (m, the man's rest). */
const SCOOP_REGION = { reach: 0.3, lowest: 1.24 };
/** A point of the neck: at rest, where its neckline is read, and the normal there. */
type NeckPoint = { rest: THREE.Vector3; neck: THREE.Vector3; normal: THREE.Vector3 };

/** The varying of `graph` that carries the point the neckline is read at, the first three of the four floats in it. */
function neckVarying(graph: Node): Node {
  const found = nodesUnder(graph).find((node) => {
    if (node.type !== "VaryingNode") return false;
    // three keeps a varying's value inside a build of its own, for the vertex stage.
    const value = nodesUnder(node).find(({ type }) => type !== "VaryingNode" && type !== "SubBuild");
    return value?.type === "JoinNode" && Reflect.get(value, "nodeType") === "vec4" && nodesUnder(value).some((node) => attributeRead(node) === SHAPE_WOMAN_ATTRIBUTE);
  });
  return present(found, "the neck point's varying");
}

/** Reads a dummies' node graph at a point of `figure`'s neck: `crossed` is what the vertex stage passed it (undefined: worked out as at a vertex, whose place on her is `hers`). */
function neckReader({ mesh, slot }: Figure) {
  const rows = mesh["rows"];
  return (graph: Node, point: { rest: THREE.Vector3; normal: THREE.Vector3; hers: THREE.Vector3 }, spread: number, crossed?: { node: Node; neck: THREE.Vector3 }): NodeValue => {
    const attributes: Record<string, readonly number[]> = { position: point.rest.toArray(), normal: point.normal.toArray(), [BONES_ATTRIBUTE]: [0, 0, 0, 1], [KINDS_ATTRIBUTE]: [ROLE.SHIRT, 0, 0, 0], [PRINT_ATTRIBUTE]: [0, 0, 0, 0], [SHAPE_WOMAN_ATTRIBUTE]: [...point.hers.toArray(), 0] };
    return valueOf(graph, (node, work) => {
      if (node === crossed?.node) return [...crossed.neck.toArray(), 0];
      if (node === diffuseColor) return [1, 1, 1, 1];
      if (node === instanceIndex) return slot;
      if (node === positionView) return [0, 0, -1];
      if (node.type === "MathNode" && ["dFdx", "dFdy"].includes(Reflect.get(node, "method") as string) && crossed !== undefined && nodesUnder(Reflect.get(node, "aNode") as Node).includes(crossed.node) && Reflect.get(Reflect.get(node, "aNode") as Node, "nodeType") !== "float") {
        const across = new THREE.Vector3(1, 0, 0).cross(point.normal).normalize();
        return (Reflect.get(node, "method") === "dFdx" ? across.clone().cross(point.normal).negate() : across).toArray();
      }
      if (node.type === "MathNode" && Reflect.get(node, "method") === "dFdx") return [spread, 0];
      if (node.type === "MathNode" && Reflect.get(node, "method") === "fwidth") {
        const of = work(Reflect.get(node, "aNode") as Node);
        return typeof of === "object" ? of.map(() => spread) : spread;
      }
      if (node.type === "TextureNode") {
        const map: unknown = Reflect.get(node, "value");
        if (map !== mesh["dolls"]) return map === FABRIC_MAP ? WEAVE_MIDDLE : PLAIN_TEXEL;
        const [texel, row] = work(Reflect.get(node, "uvNode") as Node) as readonly number[];
        const at = (row! * ROW_TEXELS + texel!) * 4;
        return Array.from(rows.subarray(at, at + 4));
      }
      const name = attributeRead(node);
      return name === undefined ? undefined : present(attributes[name], `the attribute ${name}`);
    });
  };
}

/** The neck of a man or woman dressed as `look`: every point of its surface read, what the GLSL draws at one through a pixel `NEAR_PIXEL` wide, and what the dummies' node graph makes of it. */
function neckGraph(look: DriverLook) {
  const figure = figureIn("rest", false, look);
  const { mesh, slot } = figure;
  const [colour, normal] = builtGraphs(mesh, ["mapColours", "normals"]);
  const slopesBy = (method: string): Node[] => nodesUnder(normal!).filter((node) => node.type === "MathNode" && Reflect.get(node, "method") === method).map((node) => Reflect.get(node, "aNode") as Node);
  // The bump's height is the one thing, but the place itself, whose slope is taken both across the screen and down it.
  const down = slopesBy("dFdy");
  const height = present(slopesBy("dFdx").find((of) => of !== positionView && down.includes(of)), "the bump's height");
  const roughness = present(carLookOf(patched(mesh.material)).roughnesses[0], "the roughness layer").apply(float(1));
  const [read, crossing] = [neckReader(figure), new Map([colour!, height, roughness].map((graph) => [graph, neckVarying(graph)] as const))];
  const at = (graph: Node, { rest, neck, normal: facing }: NeckPoint, spread = NEAR_PIXEL): NodeValue => read(graph, { rest, normal: facing, hers: neck }, spread, { node: crossing.get(graph)!, neck });
  const palette = (role: number): THREE.Vector3 => new THREE.Vector3().fromArray(mesh["rows"], (slot * ROW_TEXELS + PALETTE_AT + role) * 4);
  const [shader, scoop] = [neckShaderOf(litFragment(mesh)), scoopOf(figure)];
  return {
    figure,
    shader,
    scoop,
    // Over the chin line the nape is under painted hair (`dummy-nodes.test.ts`).
    points: neckColumns(figure, NECK_STEP, look.woman ? SCOOP_REGION : undefined).flatMap(({ sections }) => sections.flat()).filter(({ rest }) => rest.y <= PAINT_LOOK.hair.chin),
    skin: palette(ROLE.SKIN),
    shirt: palette(ROLE.SHIRT),
    drawnAt: ({ neck, normal: facing }: NeckPoint) => shader.pixel(scoop, neck, facing, NEAR_PIXEL),
    colourAt: (point: NeckPoint) => vectorOf(at(colour!, point)),
    roughnessAt: (point: NeckPoint) => Number(at(roughness, point)),
    grooveHeightAt: (point: NeckPoint) => Number(at(height, point)) - Number(at(height, point, NO_GROOVE_PIXEL)),
    /** The point the vertex stage passes for a vertex at `rest` whose place on her is `hers`. */
    pointPassed: (rest: THREE.Vector3, hers: THREE.Vector3) => new THREE.Vector3().fromArray(read(crossing.get(colour!)!, { rest, normal: rest, hers }, NEAR_PIXEL) as readonly number[]),
  };
}

const MAN: DriverLook = { ...driverLook(1, 0), woman: false };

describe("given the necklines the dummies' cloth is cut by, worked out from their node graph", () => {
  const testCases = [
    { it: "when a man wears a T-shirt, then skin ends and cloth begins where the GLSL cuts them, and its rib's groove is as dark", woman: false, outfit: "TEE", ribbed: true },
    { it: "when a man wears a suit, then skin ends and cloth begins where the GLSL cuts them, with no groove", woman: false, outfit: "SUIT", ribbed: false },
    { it: "when a woman wears her scoop-necked top, then skin turns to cloth over the pixel the GLSL turns it in, and her hem's groove is as dark", woman: true, outfit: "TOP", ribbed: true },
  ] as const;

  for (const testCase of testCases) {
    it(testCase.it, () => {
      const { points, skin, shirt, drawnAt, colourAt } = neckGraph({ ...MAN, woman: testCase.woman, outfit: OUTFIT[testCase.outfit] });
      let [cloth, mixed, deepest, worst] = [0, 0, 0, 0];
      for (const point of points) {
        const drawn = drawnAt(point);
        const expected = skin.clone().lerp(shirt, drawn.cloth).multiplyScalar(1 - (1 - DOLL_LOOK.ribGroove.shade) * drawn.groove);
        if (drawn.cloth >= 0.5) cloth++;
        if (drawn.cloth % 1 !== 0) mixed++;
        deepest = Math.max(deepest, drawn.groove);
        worst = Math.max(worst, colourAt(point).distanceTo(expected));
      }
      expect(skin.distanceTo(shirt), "control: skin and shirt are of two colours").toBeGreaterThan(0.05);
      expect([cloth > 0, cloth < points.length], "control: both cloth and skin are read").toEqual([true, true]);
      expect(deepest > 0.9, "control: the groove's middle is read").toBe(testCase.ribbed);
      expect(mixed > 0, "control: pixels of both skin and cloth are read, on a scoop alone").toBe(testCase.woman);
      expect(worst, "the furthest a point's colour is off").toBeLessThan(1e-5);
    });
  }

  for (const [who, woman, outfit] of [["a man wears a T-shirt", false, "TEE"], ["a woman wears her scoop-necked top", true, "TOP"]] as const) {
    it(`when ${who}, then the groove is sunk in the bump's height as the GLSL sinks it`, () => {
      const { points, drawnAt, grooveHeightAt } = neckGraph({ ...MAN, woman, outfit: OUTFIT[outfit] });
      let [lowest, worst] = [0, 0];
      for (const point of points) {
        const sunk = grooveHeightAt(point);
        lowest = Math.min(lowest, sunk);
        worst = Math.max(worst, Math.abs(sunk - DOLL_LOOK.ribGroove.sink * drawnAt(point).groove));
      }
      expect(lowest, "the groove's lowest (m)").toBeLessThan(0.9 * DOLL_LOOK.ribGroove.sink);
      expect(worst, "the furthest a height is off (m)").toBeLessThan(1e-9);
    });
  }

  it("when a woman wears her scoop-necked top, then the vertex stage passes the point the GLSL reads her neckline at", () => {
    const { figure, shader, scoop, pointPassed } = neckGraph({ ...MAN, woman: true, outfit: OUTFIT.TOP });
    const { geometry } = figure.mesh;
    const [rest, hers] = [geometry.getAttribute("position"), geometry.getAttribute(SHAPE_WOMAN_ATTRIBUTE)];
    let [moved, worst] = [0, 0];
    for (let vertex = 0; vertex < rest.count; vertex++) {
      const point = new THREE.Vector3().fromBufferAttribute(rest, vertex);
      if (point.y < SCOOP_REGION.lowest || Math.hypot(point.x, point.z) > SCOOP_REGION.reach) continue;
      const her = new THREE.Vector3().fromBufferAttribute(hers, vertex);
      const expected = shader.point(scoop, point, her);
      moved = Math.max(moved, expected.distanceTo(point));
      worst = Math.max(worst, pointPassed(point, her).distanceTo(expected));
    }
    expect(moved, "control: the most her own shape moves it (m)").toBeGreaterThan(0.001);
    expect(worst, "the furthest a point is off (m)").toBeLessThan(1e-9);
  });

  it("when a woman wears her scoop-necked top, then a pixel on its edge is as rough as its shares of skin and jersey", () => {
    const { points, drawnAt, roughnessAt } = neckGraph({ ...MAN, woman: true, outfit: OUTFIT.TOP });
    const [skin, jersey] = [FABRIC_ROUGHNESS[FABRIC.SKIN], FABRIC_ROUGHNESS[FABRIC.JERSEY]];
    const off = points.map((point) => Math.abs(roughnessAt(point) - (skin + (jersey - skin) * drawnAt(point).cloth)));
    expect(Math.max(...off), "the furthest a roughness is off").toBeLessThan(1e-5);
  });

  it("when the lit shader is built, then what a pixel spans of the cloth's edge, of the skin and of a wrap is read twice in all, and no picture or derivative but the spray's inside a branch", () => {
    const mesh = new DummyMesh(2);
    const renderer = shaderRenderer(element());
    const { fragment } = buildShader(renderer, mesh, patched(mesh.material), litScene(renderer));
    expect(fragment.match(/\bfwidth\(/g), "reads of a span").toHaveLength(2);
    expect(branchedImplicitReads(fragment), "reads in a branch: the spray's bitmap, which its GLSL reads in one too").toHaveLength(1);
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
  // What the ink does to the picture, and under which tints, is drawn in `scripts/marks-draw.test.mjs`.
  // mutation: sed -i 's/^    diffuseColor.rgb.assign(coloured ? .*/    void coloured;/' src/game/present/marks-nodes.ts
  it("when the ground's node material is built, then the marks darken its colour and kill its specular and diffuse by the same weights", () => {
    const material = new THREE.MeshStandardMaterial();
    applyMarkMap(material);
    const node = patched(material);
    expect(layersOf(node).lightsEnds, "the lights").toBe(1);
    expect(buildShader(shaderRenderer(element()), new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), node).fragment, "torn turf's brown in the colour").toContain("vec3<f32>( 0.075, 0.05, 0.028 )");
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

  it("when WebGPU wipes rows 4 to 9 of the map, then its scissor is on those rows: both count from the top there", () => {
    const marks = new SkidMarks(2);
    marks.setResolution(MAP_SIZE);
    const { renderer, draws } = gpuRenderer(marks);
    marks["wipe"](renderer, present(marks["rt"], "the map"), 0, 4, 10, 6);
    expect(firstMismatch(draws[0]!.scissor, [0, 4, 10, 6])).toBeUndefined();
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
