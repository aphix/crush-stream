import * as THREE from "three";
import { cameraProjectionMatrix, float, instancedDynamicBufferAttribute, texture, uv, vec2, vec4 } from "three/tsl";
import { SpriteNodeMaterial } from "three/webgpu";
import { asNode } from "../vehicle/car-look-stack.ts";
import { LAMP_GLOW_DRAW } from "../vehicle/lamp-lights.ts";

/** The lamp glow on WebGPU: one billboard instanced per lit lamp, read from the glow's own position and colour arrays. */

const UNIT_UP = vec4(0, 1, 0, 0);

function glowMesh(position: THREE.InstancedBufferAttribute, colour: THREE.InstancedBufferAttribute, map: THREE.Texture, size: number, lamps: number): THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material> {
  const material = new SpriteNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  material.positionNode = instancedDynamicBufferAttribute(position, "vec3");
  // GL points are `size` over a unit-tan field of view: here the quad's metres are that over the projection's vertical scale.
  material.scaleNode = vec2(float(size).div(cameraProjectionMatrix.mul(UNIT_UP).y));
  const sprite = texture(map, uv());
  material.colorNode = vec4(asNode(instancedDynamicBufferAttribute(colour, "vec3"), "vec3").mul(sprite.rgb), sprite.a);
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, lamps);
  mesh.frustumCulled = false;
  return mesh;
}

/** Gives the lamp glow its WebGPU draw; called when the WebGPU path boots. */
export function provideLampGlowNodes(): void {
  LAMP_GLOW_DRAW.make = glowMesh;
}
