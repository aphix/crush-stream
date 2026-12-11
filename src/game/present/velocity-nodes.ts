import * as THREE from "three";
import { cameraViewMatrix, Fn, modelViewMatrix, mrt, output, positionLocal, positionPrevious, vec4 } from "three/tsl";
import { BlendMode, VelocityNode, type Node, type NodeBuilder, type WebGPURenderer } from "three/webgpu";
import type MRTNode from "three/src/nodes/core/MRTNode.js";
import { asNode } from "../vehicle/car-look-stack.ts";
import { readsInstanceScale } from "../vehicle/node-parts.ts";
import { SKY_DOME_NAME } from "./sky-dome.ts";

/** The scene pass output the upscaler reads as its reactive mask. */
export const REACTIVE_OUTPUT = "reactive";
/** The node builder's question of whether the pass wants last frame's data (three's typings leave it out). */
const NEEDS_PREVIOUS = "needsPreviousData";
/** WebGPU's default `maxVertexAttributes` and `maxVertexBuffers`. */
const MAX_VERTEX_ATTRIBUTES = 16;
const MAX_VERTEX_BUFFERS = 8;
/** An instance matrix takes four vertex attribute locations (its columns), and so do last frame's copy and the tag graph's own read of it (`instanceScale`). */
const MATRIX_LOCATIONS = 4;
/** Bytes of one instance matrix, and of a uniform buffer binding by default: past this many matrices three binds them as vertex attributes. */
const MATRIX_BYTES = 64;
const UNIFORM_BINDING_BYTES = 65536;

/** A prop mesh (`PropTumble`) none of whose instances a knock can move: its matrices stay as built, so last frame's are this frame's and need neither a copy nor a buffer. */
function neverTumbles(object: THREE.InstancedMesh): boolean {
  const knockOf: unknown = object.userData.knockOf;
  return knockOf instanceof Int32Array && !knockOf.some((index) => index >= 0);
}

/**
 * Whether `object` is an instanced mesh drawn with the camera's motion alone: one that never tumbles, or one that cannot carry last frame's instance matrices as vertex attributes beside its own
 * (the velocity pass would pass the 16 locations a vertex stage may read). Camera motion alone is exact for instances that stand still.
 */
export function dropsPreviousFrame(object: THREE.Object3D): boolean {
  if (!(object instanceof THREE.InstancedMesh)) return false;
  if (neverTumbles(object)) return true;
  const own = Object.keys(object.geometry.attributes).length + (object.instanceColor === null ? 0 : 1);
  // Three shares instance data between meshes (the matrices are then always attributes) while the buffers of the mesh, its matrices and its colour fit eight.
  const matricesAreAttributes = own + 2 <= MAX_VERTEX_BUFFERS || object.instanceMatrix.count * MATRIX_BYTES > UNIFORM_BINDING_BYTES;
  if (!matricesAreAttributes) return false;
  const scale = readsInstanceScale(object.material) ? MATRIX_LOCATIONS : 0;
  return own + scale + 2 * MATRIX_LOCATIONS > MAX_VERTEX_ATTRIBUTES;
}

/** three's velocity, except that where `dropsPreviousFrame` holds the previous position is the instanced current one (the previous instance matrices are not bound). */
class BudgetedVelocityNode extends VelocityNode {
  static get type(): string {
    return "BudgetedVelocityNode";
  }

  override setup(builder: NodeBuilder): Node {
    if (builder.object.name === SKY_DOME_NAME) return this.turnOnly();
    const previousModelView = this.previousCameraViewMatrix.mul(this.previousModelWorldMatrix);
    const before = dropsPreviousFrame(builder.object) ? positionLocal : positionPrevious;
    const current = this.currentProjectionMatrix.mul(modelViewMatrix).mul(positionLocal);
    const previous = this.previousProjectionMatrix.mul(previousModelView).mul(before);
    return current.xy.div(current.w).sub(previous.xy.div(previous.w));
  }

  /** The sky dome's motion: its points are at infinity (`atInfinity` in `sky-nodes.ts`), so only the camera's turn moves them. */
  private turnOnly(): Node {
    const clipXY = (projection: Node<"mat4">, view: Node<"mat4">) => {
      const clip = projection.mul(vec4(view.mul(vec4(positionLocal, 0)).xyz, 1));
      return clip.xy.div(clip.w);
    };
    return clipXY(this.currentProjectionMatrix, cameraViewMatrix).sub(clipXY(this.previousProjectionMatrix, this.previousCameraViewMatrix));
  }
}

/** The motion source the upscaler's scene pass writes (`BudgetedVelocityNode`). */
export function budgetedVelocity(): VelocityNode {
  return new BudgetedVelocityNode();
}

/**
 * `shift`, a displacement the graph adds to the position (a parapet's lift, a sprite's widening), added to last frame's position too: it never moves, so the velocity pass must not read it as the distance it displaced.
 * three's `positionPrevious` carries the instance and skin motion but not a material's own `positionNode`.
 */
export function carryToPrevious(builder: NodeBuilder, shift: Node<"vec3">): void {
  if (Reflect.apply(Reflect.get(builder, NEEDS_PREVIOUS), builder, []) === true) positionPrevious.addAssign(shift);
}

/** What a material writes to the velocity target: its motion; a surface seen through weights it by its alpha (so it blends into the motion behind it), and an additive one writes none. */
const motionOf = (velocity: Node<"vec2">): Node<"vec4"> =>
  Fn((builder) => {
    const { material } = builder;
    if (material === null || !material.transparent) return vec4(velocity, 0, 1);
    return material.blending === THREE.AdditiveBlending ? vec4(0) : vec4(velocity, 0, output.a);
  })();

/** What a material writes to the reactive mask: a surface seen through flags its pixels by its alpha, which the upscaler reads as "favour this frame over history"; an opaque one clears them. */
const reactiveFlag = (): Node<"vec4"> => Fn((builder) => (builder.material?.transparent === true ? vec4(1, 0, 0, output.a) : vec4(0, 0, 0, 1)))();

/** The scene pass's outputs for the upscaler: the colour, the velocity and the reactive mask, the last two blended by the material's own blending and cleared to nothing. */
export function sceneOutputs(velocity: VelocityNode): MRTNode {
  const outputs = mrt({ output, velocity: motionOf(asNode(velocity, "vec2")), [REACTIVE_OUTPUT]: reactiveFlag() });
  for (const name of ["velocity", REACTIVE_OUTPUT]) {
    outputs.setBlendMode(name, new BlendMode(THREE.MaterialBlending));
    outputs.setClearColor(name, 0x000000, 0);
  }
  return outputs;
}

/** Makes every node builder of `renderer` leave last frame's data out of a mesh that `dropsPreviousFrame`: its velocity then needs no attributes of its own. Keeps any hook already set. */
export function budgetVelocityAttributes(renderer: WebGPURenderer): void {
  const before = renderer.debug.onNodeBuilderCreated;
  renderer.debug.onNodeBuilderCreated = (builder, renderObject) => {
    before?.(builder, renderObject);
    if (dropsPreviousFrame(builder.object)) Reflect.set(builder, NEEDS_PREVIOUS, () => false);
  };
}
