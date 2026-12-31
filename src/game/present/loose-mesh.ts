import * as THREE from "three";
import { ontoStreet, type Shape, shapeOf } from "./street-lift.ts";

/**
 * Small things that lie, roll or bounce outdoors, many in one draw. Each is given where the game has it, over the flat ground, and is drawn on the street as that is drawn (`ontoStreet`): nobody who
 * draws one has to think of it. What is meant to stand in the ground is an `InstancedMesh`.
 */
export class LooseMesh<Material extends THREE.Material | THREE.Material[] = THREE.Material> extends THREE.InstancedMesh<THREE.BufferGeometry, Material> {
  private shape: Shape | null = null;

  override setMatrixAt(index: number, matrix: THREE.Matrix4): this {
    const position = this.geometry.getAttribute("position");
    this.shape ??= shapeOf(position, 0, position.count);
    super.setMatrixAt(index, ontoStreet(matrix, this.shape));
    return this;
  }
}

/** `LooseMesh` for things of many shapes: a thing's shape is set before its place. */
export class LooseBatch extends THREE.BatchedMesh {
  private readonly shapes: Shape[] = [];

  override addGeometry(geometry: THREE.BufferGeometry, vertexCount?: number, indexCount?: number): number {
    const position = geometry.getAttribute("position");
    const id = super.addGeometry(geometry, vertexCount, indexCount);
    this.shapes[id] = shapeOf(position, 0, position.count);
    return id;
  }

  override setMatrixAt(instance: number, matrix: THREE.Matrix4): this {
    super.setMatrixAt(instance, ontoStreet(matrix, this.shapes[this.getGeometryIdAt(instance)]!));
    return this;
  }
}
