import type * as THREE from "three";
import { MaterialReferenceNode, NodeFrame, type Node } from "three/webgpu";
import { must } from "../kernel/must.test-util.ts";

/** Every node reachable from `root`, once each. */
export function nodesUnder(root: Node | null): Node[] {
  const seen = new Set<Node>();
  const visit = (node: Node): void => {
    if (seen.has(node)) return;
    seen.add(node);
    for (const child of node.getChildren()) visit(child);
  };
  if (root !== null) visit(root);
  return [...seen];
}

/** The reference to `property` of the material being drawn that `root`'s graph reads. */
export function materialReferenceTo(root: Node | null, property: string): MaterialReferenceNode {
  const found = nodesUnder(root).find((node) => node instanceof MaterialReferenceNode && node.property === property);
  must(found instanceof MaterialReferenceNode, `the graph reads ${property} through a material reference`);
  return found;
}

/** The value `reference` holds once three has updated it for a render object that wears `material`. */
export function readFor(reference: MaterialReferenceNode, material: THREE.Material): unknown {
  const frame = new NodeFrame();
  frame.material = material;
  reference.updateReference(frame);
  reference.update(frame);
  return reference.node !== null && "value" in reference.node ? reference.node.value : undefined;
}
