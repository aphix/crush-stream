import * as THREE from "three";

const _axis = new THREE.Vector3();

/** The turn (`out`) of a post leaning by the plan vector (`x`, `z`), rad: about the level axis across it, so its head goes that way. */
export function leanTurn(x: number, z: number, out: THREE.Quaternion): THREE.Quaternion {
  const lean = Math.sqrt(x * x + z * z);
  return lean < 1e-9 ? out.identity() : out.setFromAxisAngle(_axis.set(z / lean, 0, -x / lean), lean);
}
