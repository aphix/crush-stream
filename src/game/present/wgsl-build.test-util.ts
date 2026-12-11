import * as THREE from "three";
import { NodeBuilder, WebGPURenderer, type NodeMaterial } from "three/webgpu";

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

/** Builds `material` for `object` seen by `camera` in `scene` (the renderer's current MRT, if any, applies) and returns both stages' WGSL. */
export function buildShader(renderer: WebGPURenderer, object: THREE.Object3D, material: NodeMaterial, scene: THREE.Scene = new THREE.Scene(), camera: THREE.Camera = new THREE.PerspectiveCamera()): BuiltShader {
  const builder = createBuilder(renderer, object);
  renderer.debug.onNodeBuilderCreated?.(builder, object);
  Reflect.set(builder, "scene", scene);
  Reflect.set(builder, "material", material);
  Reflect.set(builder, "camera", camera);
  const context: unknown = builder.context;
  if (typeof context === "object" && context !== null) Reflect.set(context, "material", material);
  Reflect.apply(Reflect.get(builder, "build"), builder, []);
  return { vertex: textOf(builder, "vertexShader"), fragment: textOf(builder, "fragmentShader"), buffers: object instanceof THREE.Mesh ? vertexBuffers(builder, object) : 0 };
}

/** The `@location` inputs of the vertex stage's entry point: the vertex attributes it reads. */
export function vertexAttributes(shader: BuiltShader): number {
  const inputs = /fn main\((.*?)\)\s*->/s.exec(shader.vertex)?.[1] ?? "";
  return inputs.match(/@location\(/g)?.length ?? 0;
}

/** The uniform buffers one stage binds. */
export function uniformBuffers(wgsl: string): number {
  return wgsl.match(/var<uniform>/g)?.length ?? 0;
}
