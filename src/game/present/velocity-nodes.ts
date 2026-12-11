import * as THREE from "three";
import { cameraViewMatrix, modelViewMatrix, positionLocal, positionPrevious, vec4 } from "three/tsl";
import { VelocityNode, type Node, type NodeBuilder, type WebGPURenderer } from "three/webgpu";
import { readsInstanceScale } from "../vehicle/node-parts.ts";
import { SKY_DOME_NAME } from "./sky-dome.ts";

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

/** Makes every node builder of `renderer` leave last frame's data out of a mesh that `dropsPreviousFrame`: its velocity then needs no attributes of its own. Keeps any hook already set. */
export function budgetVelocityAttributes(renderer: WebGPURenderer): void {
  const before = renderer.debug.onNodeBuilderCreated;
  renderer.debug.onNodeBuilderCreated = (builder, renderObject) => {
    before?.(builder, renderObject);
    if (dropsPreviousFrame(builder.object)) Reflect.set(builder, "needsPreviousData", () => false);
  };
}
