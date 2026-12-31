import * as THREE from "three";
import { cameraViewMatrix, Fn, instanceIndex, int, ivec2, modelViewMatrix, mrt, output, positionLocal, positionPrevious, texture, varying, vec4 } from "three/tsl";
import { BlendMode, VelocityNode, type Node, type NodeBuilder, type NodeFrame, type WebGPURenderer } from "three/webgpu";
import type MRTNode from "three/src/nodes/core/MRTNode.js";
import { asNode } from "../vehicle/car-look-stack.ts";
import { NEEDS_PREVIOUS, readsInstanceScale, wantsLastFrame } from "../vehicle/node-parts.ts";
import { keepsTravel, travelTexture } from "../vehicle/wheel-travel.ts";
import { SKY_DOME_NAME } from "./sky-dome.ts";

/** The scene pass output the upscaler reads as its reactive mask. */
export const REACTIVE_OUTPUT = "reactive";
/** WebGPU's default `maxVertexAttributes` and `maxVertexBuffers`. */
const MAX_VERTEX_ATTRIBUTES = 16;
const MAX_VERTEX_BUFFERS = 8;
/** An instance matrix takes four vertex attribute locations (its columns), and so do last frame's copy and the tag graph's own read of it (`instanceScale`). */
const MATRIX_LOCATIONS = 4;
/** Bytes of one instance matrix, and of a uniform buffer binding by default: past this many matrices three binds them as vertex attributes. */
const MATRIX_BYTES = 64;
const UNIFORM_BINDING_BYTES = 65536;

/** A prop mesh (`PropTumble`) none of whose instances a knock can move nor a car lean or break: its matrices stay as built, so last frame's are this frame's and need neither a copy nor a buffer. Asked once, as its shader is built. */
function neverTumbles(object: THREE.InstancedMesh): boolean {
  const { knockOf, leans }: Record<string, unknown> = object.userData;
  return leans !== true && knockOf instanceof Int32Array && !knockOf.some((index) => index >= 0);
}

/** A mesh that packs whom it draws (`DummyMesh`): last frame's matrix of an instance may be somebody else's. */
const changesPlaces = (object: THREE.InstancedMesh): boolean => object.userData.changesPlaces === true;

/**
 * Whether `object` is an instanced mesh drawn without last frame's matrices: one that keeps its rows' travel itself (`keepTravel`), one that never tumbles, one whose instances change places, or one that cannot carry last frame's instance matrices as vertex attributes beside its own
 * (the velocity pass would pass the 16 locations a vertex stage may read). All but the first have the camera's motion alone, which is exact for instances that stand still.
 */
export function dropsPreviousFrame(object: THREE.Object3D): boolean {
  if (!(object instanceof THREE.InstancedMesh)) return false;
  if (keepsTravel(object) || neverTumbles(object) || changesPlaces(object)) return true;
  const own = Object.keys(object.geometry.attributes).length + (object.instanceColor === null ? 0 : 1);
  // Three shares instance data between meshes (the matrices are then always attributes) while the buffers of the mesh, its matrices and its colour fit eight.
  const matricesAreAttributes = own + 2 <= MAX_VERTEX_BUFFERS || object.instanceMatrix.count * MATRIX_BYTES > UNIFORM_BINDING_BYTES;
  if (!matricesAreAttributes) return false;
  const scale = readsInstanceScale(object.material) ? MATRIX_LOCATIONS : 0;
  return own + scale + 2 * MATRIX_LOCATIONS > MAX_VERTEX_ATTRIBUTES;
}

/** Where last frame had the vertex of an instanced mesh whose previous matrices are not bound (`dropsPreviousFrame`): where it is now, less what its row went if the mesh keeps that. */
function withoutLastMatrix(object: THREE.Object3D): Node<"vec3"> {
  const rows = travelTexture(object);
  if (rows === undefined) return positionLocal;
  const map = texture(rows);
  const row = map.load(ivec2(int(instanceIndex), 0));
  // three shares one shader between the draws that agree on its key: each reads its own rows.
  row.onObjectUpdate(({ object: drawn }) => {
    const own = drawn === null ? undefined : travelTexture(drawn);
    if (own !== undefined) map.value = own;
  });
  return positionLocal.sub(varying(row.xyz));
}

/** The number of the frame being drawn (`GpuFrame.draw`): three's own moves on in frames the game does not draw too. */
type DrawnFrame = { readonly drawn: number };

/** The frame each object was last drawn in with its motion. */
const drawnIn = new WeakMap<THREE.Object3D, number>();

/** three's velocity, except where `dropsPreviousFrame` holds (`withoutLastMatrix`), and for an object that comes into view: three has the matrix of its last draw, however long ago, so it starts where it stands. */
class BudgetedVelocityNode extends VelocityNode {
  private readonly frame: DrawnFrame;

  constructor(frame: DrawnFrame) {
    super();
    this.frame = frame;
  }

  static get type(): string {
    return "BudgetedVelocityNode";
  }

  override update(nodeFrame: NodeFrame): boolean | undefined {
    const updated = super.update(nodeFrame);
    const { object } = nodeFrame;
    if (object !== null && drawnIn.get(object) !== this.frame.drawn - 1) this.previousModelWorldMatrix.value.copy(object.matrixWorld);
    return updated;
  }

  override updateAfter(nodeFrame: NodeFrame): boolean | undefined {
    if (nodeFrame.object !== null) drawnIn.set(nodeFrame.object, this.frame.drawn);
    return super.updateAfter(nodeFrame);
  }

  override setup(builder: NodeBuilder): Node {
    if (builder.object.name === SKY_DOME_NAME) return this.turnOnly();
    const previousModelView = this.previousCameraViewMatrix.mul(this.previousModelWorldMatrix);
    const before = dropsPreviousFrame(builder.object) ? withoutLastMatrix(builder.object) : positionPrevious;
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

/** The motion source a scene pass writes (`BudgetedVelocityNode`). */
export function budgetedVelocity(frame: DrawnFrame): VelocityNode {
  return new BudgetedVelocityNode(frame);
}

/**
 * `shift`, a displacement the graph adds to the position (a parapet's lift, a sprite's widening), added to last frame's position too: it never moves, so the velocity pass must not read it as the distance it displaced.
 * three's `positionPrevious` carries the instance and skin motion but not a material's own `positionNode`.
 */
export function carryToPrevious(builder: NodeBuilder, shift: Node<"vec3">): void {
  if (wantsLastFrame(builder)) positionPrevious.addAssign(shift);
}

/** What a material writes to the velocity target: its motion and, `ranged`, one over its distance from the eye (0 for the sky); a surface seen through weights them by its alpha (so it blends into the motion behind it), and an additive one writes none. */
const motionOf = (velocity: Node<"vec2">, ranged: boolean): Node<"vec4"> =>
  Fn((builder) => {
    const { material, object } = builder;
    const nearness = ranged && object.name !== SKY_DOME_NAME ? modelViewMatrix.mul(positionLocal).z.negate().reciprocal() : 0;
    if (material === null || !material.transparent) return vec4(velocity, nearness, 1);
    return material.blending === THREE.AdditiveBlending ? vec4(0) : vec4(velocity, nearness, output.a);
  })();

/** What a material writes to the reactive mask: a surface seen through flags its pixels by its alpha, which the upscaler reads as "favour this frame over history"; an opaque one clears them. */
const reactiveFlag = (): Node<"vec4"> => Fn((builder) => (builder.material?.transparent === true ? vec4(1, 0, 0, output.a) : vec4(0, 0, 0, 1)))();

/** `outputs` with those beside the colour blended by the material's own blending and cleared to nothing. */
function besideColour(outputs: MRTNode, names: readonly string[]): MRTNode {
  for (const name of names) {
    outputs.setBlendMode(name, new BlendMode(THREE.MaterialBlending));
    outputs.setClearColor(name, 0x000000, 0);
  }
  return outputs;
}

/** The scene pass's outputs for the upscaler: the colour, the velocity (`ranged` when the motion blur reads it too) and the reactive mask. */
export function sceneOutputs(velocity: VelocityNode, ranged = false): MRTNode {
  return besideColour(mrt({ output, velocity: motionOf(asNode(velocity, "vec2"), ranged), [REACTIVE_OUTPUT]: reactiveFlag() }), ["velocity", REACTIVE_OUTPUT]);
}

/** The scene pass's outputs for the motion blur at native size: the colour and the velocity with the distance, so the pass need not keep its multisampled depth. */
export function motionOutputs(velocity: VelocityNode): MRTNode {
  return besideColour(mrt({ output, velocity: motionOf(asNode(velocity, "vec2"), true) }), ["velocity"]);
}

/** What three's after-draw event nodes hold that is ours to guard: the node's kind and its callback. */
type AfterDrawEvent = { eventType: string; callback: (frame: NodeFrame) => void };

/** The instance-matrix version each instanced mesh last had copied to its previous-frame buffer. */
const copiedAt = new WeakMap<THREE.Object3D, number>();

/** three copies an instanced mesh's matrices to the buffer of last frame's after every draw; at a version already copied the copy is the same numbers again, so it is left out. */
function copyEachVersionOnce(node: unknown): void {
  if (typeof node !== "object" || node === null || Reflect.get(node, "eventType") !== "afterObject") return;
  const event = node as AfterDrawEvent;
  const copy = event.callback;
  event.callback = (frame) => {
    const mesh = frame.object;
    if (mesh instanceof THREE.InstancedMesh) {
      const version = mesh.instanceMatrix.version;
      if (copiedAt.get(mesh) === version) return;
      copiedAt.set(mesh, version);
    }
    copy(frame);
  };
}

/**
 * Makes every node builder of `renderer` leave last frame's data out of a mesh that `dropsPreviousFrame`: its velocity then needs no attributes of its own; and keeps an instanced mesh's
 * previous-frame matrices from being copied again while they have not changed (`copyEachVersionOnce`). Keeps any hook already set.
 */
export function budgetVelocityAttributes(renderer: WebGPURenderer): void {
  const before = renderer.debug.onNodeBuilderCreated;
  renderer.debug.onNodeBuilderCreated = (builder, renderObject) => {
    before?.(builder, renderObject);
    if (dropsPreviousFrame(builder.object)) Reflect.set(builder, NEEDS_PREVIOUS, () => false);
    const afterDraw: unknown = Reflect.get(builder, "updateAfterNodes");
    if (!Array.isArray(afterDraw)) return;
    const push = afterDraw.push.bind(afterDraw);
    afterDraw.push = (...nodes: unknown[]) => {
      for (const node of nodes) copyEachVersionOnce(node);
      return push(...nodes);
    };
  };
}
