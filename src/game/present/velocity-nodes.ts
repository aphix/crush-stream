import * as THREE from "three";
import { modelViewMatrix, positionLocal, positionPrevious } from "three/tsl";
import { VelocityNode, type Node, type NodeBuilder, type WebGPURenderer } from "three/webgpu";

/** WebGPU's default `maxVertexAttributes`. */
const MAX_VERTEX_ATTRIBUTES = 16;
/** An instance matrix takes four vertex attribute locations (its columns), and so does last frame's copy. */
const MATRIX_LOCATIONS = 4;
/** Bytes of one instance matrix, and of a uniform buffer binding by default: three keeps the matrices in a uniform buffer (no attributes) while they fit it. */
const MATRIX_BYTES = 64;
const UNIFORM_BINDING_BYTES = 65536;

/**
 * Whether `object` is an instanced mesh that cannot carry last frame's instance matrices as vertex attributes beside its own (the velocity pass would
 * pass the 16 locations a vertex stage may read). Such a mesh is drawn with the camera's motion alone, which is exact for instances that stand still.
 */
export function dropsPreviousFrame(object: THREE.Object3D): boolean {
  if (!(object instanceof THREE.InstancedMesh)) return false;
  if (object.instanceMatrix.count * MATRIX_BYTES <= UNIFORM_BINDING_BYTES) return false;
  const own = Object.keys(object.geometry.attributes).length + (object.instanceColor === null ? 0 : 1);
  return own + 2 * MATRIX_LOCATIONS > MAX_VERTEX_ATTRIBUTES;
}

/** three's velocity, except that where `dropsPreviousFrame` holds the previous position is the instanced current one (the previous instance matrices are not bound). */
class BudgetedVelocityNode extends VelocityNode {
  static get type(): string {
    return "BudgetedVelocityNode";
  }

  override setup(builder: NodeBuilder): Node {
    const previousModelView = this.previousCameraViewMatrix.mul(this.previousModelWorldMatrix);
    const before = dropsPreviousFrame(builder.object) ? positionLocal : positionPrevious;
    const current = this.currentProjectionMatrix.mul(modelViewMatrix).mul(positionLocal);
    const previous = this.previousProjectionMatrix.mul(previousModelView).mul(before);
    return current.xy.div(current.w).sub(previous.xy.div(previous.w));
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
