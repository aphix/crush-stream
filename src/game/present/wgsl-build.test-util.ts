import * as THREE from "three";
import { color, densityFogFactor, fog, rangeFogFactor, texture } from "three/tsl";
import { NodeBuilder, RenderTarget, WebGPURenderer, type NodeFrame, type NodeMaterial } from "three/webgpu";
import { element } from "../engine/engine-headless.test-util.ts";
import { budgetedVelocity, budgetVelocityAttributes, sceneOutputs } from "./velocity-nodes.ts";

/** A stand-in for what the scene pass drew: one texel of half floats. */
export const halfFloats = () => texture(new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType));

/** A stand-in for the depth of a scene pass drawn with 4 samples. */
export function sceneDepth() {
  const depthTexture = new THREE.DepthTexture(1, 1);
  new THREE.RenderTarget(1, 1, { samples: 4 }).depthTexture = depthTexture;
  return texture(depthTexture);
}

/** A device that has no features and the default limits: enough for the node builder to write WGSL. */
const STUB_DEVICE = { features: new Set<string>(), limits: { maxUniformBufferBindingSize: 65536, maxVertexAttributes: 16, maxVertexBuffers: 8 } };

/** A WebGPU renderer that never touches a GPU: its node builder writes WGSL, which is all the rows read. Bindings are the builder's own groups. */
export function shaderRenderer(canvas: HTMLCanvasElement): WebGPURenderer {
  const renderer = new WebGPURenderer({ canvas, device: STUB_DEVICE });
  Reflect.set(renderer, "_bindings", { getSharedBindGroup: (group: unknown) => group });
  Reflect.set(renderer, "_initialized", true);
  Reflect.set(renderer.backend, "device", STUB_DEVICE);
  return renderer;
}

/** The WGSL of one material on one object, as the renderer would build it for the scene and camera, and how many GPU vertex buffers that draw binds. */
export type BuiltShader = { vertex: string; fragment: string; buffers: number };

/** The vertex buffers `object` is drawn from under the build: each attribute the graph reads (the geometry's or a node's own: an instance matrix), once per buffer. */
function vertexBuffers(builder: NodeBuilder, object: THREE.Mesh): number {
  const read: unknown = Reflect.apply(Reflect.get(builder, "getAttributesArray"), builder, []);
  if (!Array.isArray(read)) throw new Error("the node builder lists no attributes");
  const buffers = new Set<unknown>();
  for (const entry of read) {
    const node: unknown = Reflect.get(entry, "node");
    const own = typeof node === "object" && node !== null && Reflect.get(node, "attribute") ? Reflect.apply(Reflect.get(node, "getObjectAttribute"), node, [object]) : object.geometry.getAttribute(String(Reflect.get(entry, "name")));
    if (own === undefined || own === null) continue;
    buffers.add(own instanceof THREE.InterleavedBufferAttribute ? own.data : own);
  }
  return buffers.size;
}

/** The node builder the backend makes for `object` (three types the backend's factory loosely, so it is asked by name and checked). */
function createBuilder(renderer: WebGPURenderer, object: THREE.Object3D): NodeBuilder {
  const make: unknown = Reflect.get(renderer.backend, "createNodeBuilder");
  if (typeof make !== "function") throw new Error("the backend has no node builder factory");
  const builder: unknown = Reflect.apply(make, renderer.backend, [object, renderer]);
  if (!(builder instanceof NodeBuilder)) throw new Error("the backend's node builder is not a NodeBuilder");
  return builder;
}

/** The text a built builder holds under `key`. */
function textOf(builder: NodeBuilder, key: string): string {
  const text: unknown = Reflect.get(builder, key);
  if (typeof text !== "string") throw new Error(`the node builder wrote no ${key}`);
  return text;
}

/** The scene's lights and fog as the renderer hands them to a node builder (`NodeManager._createNodeBuilder`): without them a built shader leaves out the lighting's and the fog's varyings. */
function litBy(renderer: WebGPURenderer, builder: NodeBuilder, scene: THREE.Scene): void {
  const lights: THREE.Light[] = [];
  scene.traverse((object) => {
    if (object instanceof THREE.Light) lights.push(object);
  });
  if (lights.length > 0) {
    const node = renderer.lighting.getNode(scene);
    node.setLights(lights);
    Reflect.set(builder, "lightsNode", node);
  }
  const { fog: sceneFog } = scene;
  if (sceneFog instanceof THREE.FogExp2) Reflect.set(builder, "fogNode", fog(color(sceneFog.color), densityFogFactor(sceneFog.density)));
  else if (sceneFog instanceof THREE.Fog) Reflect.set(builder, "fogNode", fog(color(sceneFog.color), rangeFogFactor(sceneFog.near, sceneFog.far)));
}

/** Builds `material` for `object` seen by `camera` in `scene` (the renderer's current MRT, if any, applies, and so do the scene's lights and fog) and returns both stages' WGSL. */
export function buildShader(renderer: WebGPURenderer, object: THREE.Object3D, material: NodeMaterial, scene: THREE.Scene = new THREE.Scene(), camera: THREE.Camera = new THREE.PerspectiveCamera()): BuiltShader {
  const builder = createBuilder(renderer, object);
  renderer.debug.onNodeBuilderCreated?.(builder, object);
  Reflect.set(builder, "scene", scene);
  Reflect.set(builder, "material", material);
  Reflect.set(builder, "camera", camera);
  litBy(renderer, builder, scene);
  const context: unknown = builder.context;
  if (typeof context === "object" && context !== null) Reflect.set(context, "material", material);
  Reflect.apply(Reflect.get(builder, "build"), builder, []);
  return { vertex: textOf(builder, "vertexShader"), fragment: textOf(builder, "fragmentShader"), buffers: object instanceof THREE.Mesh ? vertexBuffers(builder, object) : 0 };
}

/** The builder the renderer makes for `object` drawn in `drawn` (the game's own material: three hands the builder that, not the node form `renderer.library` answers), built for a bare scene and camera. */
export function buildAsDrawn(renderer: WebGPURenderer, object: THREE.Object3D, drawn: THREE.Material): NodeBuilder {
  const builder = createBuilder(renderer, object);
  Reflect.set(builder, "scene", new THREE.Scene());
  Reflect.set(builder, "material", drawn);
  Reflect.set(builder, "camera", new THREE.PerspectiveCamera());
  Reflect.apply(Reflect.get(builder, "build"), builder, []);
  return builder;
}

/** `buildAsDrawn` as a compile does it: the build yields between shader stages, and `between` runs at each yield (the frames that draw other objects meanwhile). */
export async function buildAcrossYields(renderer: WebGPURenderer, object: THREE.Object3D, drawn: THREE.Material, between: (yielded: number) => void): Promise<NodeBuilder> {
  const builder = createBuilder(renderer, object);
  Reflect.set(builder, "scene", new THREE.Scene());
  Reflect.set(builder, "material", drawn);
  Reflect.set(builder, "camera", new THREE.PerspectiveCamera());
  const context: unknown = builder.context;
  if (typeof context === "object" && context !== null) Reflect.set(context, "material", drawn);
  let yielded = 0;
  const build: unknown = Reflect.get(builder, "buildAsync");
  if (typeof build !== "function") throw new Error("the node builder has no async build");
  await Reflect.apply(build, builder, [
    () => {
      between(yielded++);
      return Promise.resolve();
    },
  ]);
  return builder;
}

const BINDING = /@binding\(\s*(\d+)\s*\)\s*@group\(\s*(\d+)\s*\)\s*var(?:<[^>]*>)?\s+(\w+)\s*:\s*([\w<>, ]+?)\s*;/g;
const SAMPLED = /textureSample\w*\(\s*\w+\s*,\s*(\w+)\s*[,)]/g;
/** Whether a binding class (`NodeSampledTexture`) or a WGSL type (`texture_2d<f32>`) is a texture, a sampler or a buffer. */
const kindOf = (name: string): string => (/texture/i.test(name) ? "texture" : /sampler/i.test(name) ? "sampler" : "buffer");

/** What is wrong between a built draw's WGSL and the bind group layout its bindings make: a sampled texture whose sampler is not declared, and a declared binding whose kind (buffer, texture, sampler) is not the layout's at that index. */
export function bindingProblems(builder: NodeBuilder): string[] {
  Reflect.apply(Reflect.get(builder, "sortBindingGroups"), builder, []);
  const layout = new Map<string, string>();
  const groups: unknown = Reflect.apply(Reflect.get(builder, "getBindings"), builder, []);
  const indexes: unknown = Reflect.get(builder, "bindingsIndexes");
  if (!Array.isArray(groups) || typeof indexes !== "object" || indexes === null) throw new Error("the node builder lists no bindings");
  for (const group of groups) {
    const at: unknown = Reflect.get(Reflect.get(indexes, Reflect.get(group, "name")), "group");
    const bindings: unknown = Reflect.get(group, "bindings");
    if (!Array.isArray(bindings)) throw new Error("a bind group lists no bindings");
    for (const [index, binding] of bindings.entries()) layout.set(`${at}:${index}`, kindOf(binding instanceof Object ? binding.constructor.name : ""));
  }
  const problems: string[] = [];
  for (const stage of ["vertexShader", "fragmentShader"]) {
    const wgsl = textOf(builder, stage);
    const declared = [...wgsl.matchAll(BINDING)].map((found) => ({ binding: found[1]!, group: found[2]!, name: found[3]!, type: found[4]! }));
    const names = new Set(declared.map((entry) => entry.name));
    for (const sampled of wgsl.matchAll(SAMPLED)) if (!names.has(sampled[1]!)) problems.push(`${stage}: samples with undeclared ${sampled[1]}`);
    for (const entry of declared) {
      const have = layout.get(`${entry.group}:${entry.binding}`);
      if (have !== kindOf(entry.type)) problems.push(`${stage}: @group(${entry.group}) @binding(${entry.binding}) ${entry.name} is a ${kindOf(entry.type)}, the layout has ${have ?? "nothing"}`);
    }
  }
  return problems;
}

/** The nodes `material` on `object` has three run after each draw of it (the copy of an instanced mesh's matrices to last frame's buffer is one), as the renderer would build them. */
export function afterDrawNodes(renderer: WebGPURenderer, object: THREE.Object3D, material: NodeMaterial): unknown[] {
  const builder = createBuilder(renderer, object);
  renderer.debug.onNodeBuilderCreated?.(builder, object);
  Reflect.set(builder, "scene", new THREE.Scene());
  Reflect.set(builder, "material", material);
  Reflect.set(builder, "camera", new THREE.PerspectiveCamera());
  const context: unknown = builder.context;
  if (typeof context === "object" && context !== null) Reflect.set(context, "material", material);
  Reflect.apply(Reflect.get(builder, "build"), builder, []);
  const nodes: unknown = Reflect.get(builder, "updateAfterNodes");
  if (!Array.isArray(nodes)) throw new Error("the node builder lists no after-draw nodes");
  return nodes;
}

/** Runs what three runs after a draw of `object`: `built` are its build's `afterDrawNodes`. */
export function runAfterDraw(built: readonly unknown[], object: THREE.Object3D, frame: NodeFrame): void {
  frame.object = object;
  for (const node of built) Reflect.apply(Reflect.get(frame, "updateAfterNode"), frame, [node]);
}

/** The `@location` inputs of the vertex stage's entry point: the vertex attributes it reads. */
export function vertexAttributes(shader: BuiltShader): number {
  const inputs = /fn main\((.*?)\)\s*->/s.exec(shader.vertex)?.[1] ?? "";
  return inputs.match(/@location\(/g)?.length ?? 0;
}

/** What a vertex stage writes to the varying `name`, in order. */
export function writesTo(vertex: string, name: string): string[] {
  return Array.from(vertex.matchAll(new RegExp(`varyings\\.${name} = (.+);`, "g")), ([, value]) => value!);
}

/** The uniform buffers one stage binds. */
export function uniformBuffers(wgsl: string): number {
  return wgsl.match(/var<uniform>/g)?.length ?? 0;
}

/** The interstage locations a built shader uses: the vertex stage's outputs and the fragment stage's inputs, its front-facing built-in counted as one (WebGPU allows 16 of each). */
export function interstage(shader: BuiltShader): { outputs: number; inputs: number } {
  const outputs = /struct VaryingsStruct \{(.*?)\};/s.exec(shader.vertex)?.[1] ?? "";
  const inputs = /fn main\((.*?)\)\s*->/s.exec(shader.fragment)?.[1] ?? "";
  return { outputs: outputs.match(/@location\(/g)?.length ?? 0, inputs: (inputs.match(/@location\(/g)?.length ?? 0) + (inputs.includes("front_facing") ? 1 : 0) };
}

/** The texture reads of one stage: the samplers it declares, and the texels it loads one by one (how a texture with no sampler is read: WebGPU gives a nearest-filtered texture none). */
export function textureReads(wgsl: string): { samplers: number; loads: number } {
  return { samplers: wgsl.match(/var \w+_sampler : sampler/g)?.length ?? 0, loads: wgsl.match(/textureLoad\(/g)?.length ?? 0 };
}

/** A branch condition made only of the draw's uniforms and literals: every lane of a quad takes the same side. */
const DRAW_UNIFORM_CONDITION = /^(?:object\.\w+|render\.\w+|\d+(?:\.\d+)?|[-+*/<>=!&|().\s])*$/;

/** The lines of a fragment stage that read a texture at the implicit level, or take a screen derivative, inside a loop or a branch whose condition is not the draw's uniforms: WGSL leaves a mip level undefined where a quad's lanes diverge. */
export function branchedImplicitReads(wgsl: string): string[] {
  const found: string[] = [];
  const open: string[] = [];
  for (const raw of wgsl.split("\n")) {
    const line = raw.trim();
    if (/\b(?:textureSample|textureSampleBias)\(|\bdpd[xy]\(|\bfwidth\(/.test(line) && open.some((condition) => !DRAW_UNIFORM_CONDITION.test(condition))) found.push(line);
    if (line.startsWith("}")) {
      const closed = open.pop() ?? "";
      const next = /^\}\s*else\s+if\s*(\(.*\))\s*\{$/.exec(line);
      if (next !== null) open.push(`${closed} ${next[1]}`);
      else if (/^\}\s*else\s*\{$/.test(line)) open.push(closed);
    } else if (line.endsWith("{")) {
      const condition = /^if\s*(\(.*\))\s*\{$/.exec(line);
      if (condition !== null) open.push(condition[1]!);
      else open.push(/^(?:loop|for|while)\b/.test(line) ? "loop" : "");
    }
  }
  return found;
}

/** The GLSL that makes a pseudo-random number: a function named a hash, and a `fract(sin(...) * scale)` written in place. */
const HASH_CODE = /\b\w*hash\w*\s*\([^)]*\)\s*\{[^}]*\}|\bfract\(\s*sin\([^;]*;/gi;
const LITERAL = /(?<![\w.])(?:0x[0-9a-f]+|\d+(?:\.\d*)?(?:e[-+]?\d+)?)/gi;
const literalsOf = (shader: string): Set<number> => new Set(Array.from(shader.matchAll(LITERAL), ([text]) => Number(text)));
/** A number a shader multiplies or xors by; over `HASH_SCALE_FROM` only a hash does. */
const SCALED_BY = /[*^]\s*(\d+(?:\.\d+)?)/g;
const HASH_SCALE_FROM = 10_000;

/**
 * The numbers of a material's GLSL hashes, and those that differ in its WGSL: a hash number it nowhere has (a divisor may be written as its reciprocal), and a hash's scale the GLSL has not, which shows a wrong
 * number where a second hash of the same shader still has the right one. One number off is another noise: every patch, star and scratch it places stands somewhere else.
 */
export function hashNumbers(glsl: string, wgsl: string): { all: number[]; differing: number[] } {
  const all = literalsOf((glsl.match(HASH_CODE) ?? []).join("\n"));
  const have = literalsOf(wgsl);
  const missing = [...all].filter((value) => !have.has(value) && !have.has(1 / value));
  const scales = new Set(Array.from(wgsl.matchAll(SCALED_BY), ([, text]) => Number(text)));
  return { all: [...all], differing: [...missing, ...[...scales].filter((value) => value > HASH_SCALE_FROM && !all.has(value))] };
}

/** How many reads of a texture at a fixed mip level a stage makes (`.level()` in the graph). */
export function fixedLevelReads(wgsl: string): number {
  return wgsl.match(/textureSampleLevel\(/g)?.length ?? 0;
}

/** The renderer of the upscaler's scene pass, drawing a colour, a velocity and a reactive target, with the velocity budget the game installs unless `budgeted` is false. */
export function upscalerRenderer(budgeted = true): WebGPURenderer {
  const renderer = shaderRenderer(element());
  const target = new RenderTarget(4, 4, { count: 3 });
  target.textures[0]!.name = "output";
  target.textures[1]!.name = "velocity";
  target.textures[2]!.name = "reactive";
  Reflect.set(renderer, "_renderTarget", target);
  renderer.setMRT(sceneOutputs(budgetedVelocity()));
  if (budgeted) budgetVelocityAttributes(renderer);
  return renderer;
}

/** A scene lit as the game's is, for shaders whose shadow and fog varyings count against the interstage limit: a shadow-casting sun and exponential fog, with `renderer`'s shadows on. */
export function litScene(renderer: WebGPURenderer): THREE.Scene {
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x12141a, 0.008);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  scene.add(sun);
  return scene;
}

/** A render object holding only what the observer reads of one: the nodes `builder` built for its draw. */
function drawnBy(builder: NodeBuilder): object {
  return { getNodeBuilderState: () => ({ updateNodes: Reflect.get(builder, "updateNodes") }) };
}

/** How the renderer would refresh the draw `builder` built on a later frame: the observer's answer (`RenderObjectRefreshType`: 2 is a full refresh). */
export function refreshOnLaterFrame(builder: NodeBuilder): number {
  const observer: unknown = Reflect.get(builder, "observer");
  return Reflect.apply(Reflect.get(Object(observer), "needsRefresh"), observer, [drawnBy(builder), null]);
}

/** Whether the observer of the draw `builder` built refreshes it every frame for the game's own node updates. */
export function refreshesEveryFrame(builder: NodeBuilder): boolean {
  const observer: unknown = Reflect.get(builder, "observer");
  return Reflect.apply(Reflect.get(Object(observer), "unwatched"), observer, [drawnBy(builder)]);
}
