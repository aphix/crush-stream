import * as THREE from "three";

export type PointSet = THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
/** One quad that faces the camera, instanced over a set of points. */
export type PointQuads = THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;

/** WebGPU draws a point as one pixel, so there quads stand for a set of points and read its own buffers and material; filled in at WebGPU boot, never read on WebGL. */
export const POINT_QUADS: { make: ((points: PointSet) => PointQuads) | null } = { make: null };

/** What a set of points reads per point, `size` floats each: per instance where quads draw it (`gpu`). */
export function pointAttribute(array: Float32Array, size: number, gpu: boolean): THREE.BufferAttribute {
  const attribute = gpu ? new THREE.InstancedBufferAttribute(array, size) : new THREE.BufferAttribute(array, size);
  return attribute.setUsage(THREE.DynamicDrawUsage);
}

/** Puts `points` in the scene as the page's renderer draws them: themselves on WebGL (null), on WebGPU the quads it returns. */
export function standPoints(scene: THREE.Scene, points: PointSet, gpu: boolean): PointQuads | null {
  points.frustumCulled = false;
  const quads = gpu && POINT_QUADS.make !== null ? POINT_QUADS.make(points) : null;
  scene.add(quads ?? points);
  showQuads(quads, points);
  return quads;
}

/** The quads show what their points would: as many of them, while they are visible. */
export function showQuads(quads: PointQuads | null, points: PointSet): void {
  if (quads === null) return;
  quads.geometry.instanceCount = points.geometry.drawRange.count;
  quads.visible = points.visible;
}

export function disposeQuads(quads: PointQuads | null): void {
  quads?.geometry.dispose();
  quads?.material.dispose();
}
