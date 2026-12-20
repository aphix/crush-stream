import { Matrix3, Matrix4, RenderObjectRefreshType } from "three";
import { EventNode, ModelNode, MaterialReferenceNode, NodeMaterial, NodeMaterialObserver, ReferenceNode, ScreenNode, TextureNode, UniformGroupNode, UniformNode, type Node } from "three/webgpu";

/** The little of a render object the observer reads: the nodes its draw updates. */
type DrawnObject = { getNodeBuilderState(): { updateNodes: readonly Node[] } };

/** Nodes three keeps current itself: the model and material readers, the viewport's, and the object's own matrices (normal matrix, inverse), which the observer compares through the object. */
function threeWatches(node: Node): boolean {
  if (node instanceof ModelNode || node instanceof MaterialReferenceNode || node instanceof UniformGroupNode || node instanceof ScreenNode) return true;
  return node instanceof UniformNode && (node.value instanceof Matrix3 || node.value instanceof Matrix4);
}

/** A node the game updates by its own rule: a callback hung on it, or a read of an object three cannot compare (a ported `ShaderMaterial`'s uniforms), outside the groups every shared refresh uploads. */
function updatedByTheGame(node: Node, textureInputs: ReadonlySet<Node>): boolean {
  if (threeWatches(node) || textureInputs.has(node)) return false;
  if (Reflect.get(Reflect.get(node, "groupNode") ?? {}, "shared") === true) return false;
  return Object.hasOwn(node, "update") || node instanceof ReferenceNode || node instanceof EventNode;
}

/** three's own test, read once: `needsRefresh` runs for every draw of every frame, so nothing is looked up or allocated there. */
const BASE_NEEDS_REFRESH: (this: unknown, drawn: DrawnObject, frame: unknown) => number = Reflect.get(NodeMaterialObserver.prototype, "needsRefresh");

/**
 * three's observer sees only what a draw's material, geometry and object carry. A ported or patched material's node graph is installed on a node
 * material the observer never reads (it reads the GLSL source), so values the graph's callbacks write each frame reach the GPU only when something else
 * triggers a refresh, and on a pipeline with no velocity target that is the draw's first frame. A draw whose graph holds such a node is refreshed every frame.
 */
class SeamObserver extends NodeMaterialObserver {
  private forced: boolean | null = null;

  /** Whether the draw's graph holds a node updated by the game; decided once, from the first draw's built graph. */
  unwatched(drawn: DrawnObject): boolean {
    if (this.forced !== null) return this.forced;
    const nodes = drawn.getNodeBuilderState().updateNodes;
    const textureInputs = new Set<Node>();
    for (const node of nodes) {
      if (!(node instanceof TextureNode)) continue;
      for (const input of [Reflect.get(node, "_matrixUniform"), Reflect.get(node, "_flipYUniform")]) if (input instanceof Object) textureInputs.add(input);
    }
    this.forced = nodes.some((node) => updatedByTheGame(node, textureInputs));
    return this.forced;
  }

  needsRefresh(drawn: DrawnObject, frame: unknown): number {
    if (this.unwatched(drawn)) return RenderObjectRefreshType.FULL;
    return BASE_NEEDS_REFRESH.call(this, drawn, frame);
  }
}

/** Gives `node` an observer that refreshes its draws every frame when its graph needs it (`SeamObserver`). */
export function observeGameUpdates(node: NodeMaterial): void {
  node.setupObserver = (builder) => new SeamObserver(builder);
}
