import * as THREE from "three";
import { length, referenceAttribute, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

const COLUMN_AXES = [new THREE.Vector4(1, 0, 0, 0), new THREE.Vector4(0, 1, 0, 0), new THREE.Vector4(0, 0, 1, 0)] as const;

/** three's typings do not type a reference attribute's node; its declared node type is checked here. */
function isMat4Node(node: Node): node is Node<"mat4"> {
  return node.nodeType === "mat4";
}

/** The metres an instanced mesh's instance spans along each axis: the lengths of its matrix's columns. The mesh being built must be instanced. */
export function instanceScale(): Node<"vec3"> {
  const matrix = referenceAttribute("instanceMatrix", "mat4");
  if (!isMat4Node(matrix)) throw new Error("the instance matrix reference is not a mat4 node");
  const [x, y, z] = COLUMN_AXES.map((axis) => length(matrix.mul(vec4(axis)).xyz));
  return vec3(x, y, z);
}
