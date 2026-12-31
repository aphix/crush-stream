import * as THREE from "three";
import type { DrawnFloor } from "./civilian-pose.ts";

/** Where a point of something is (x, y, z: world m; written one by one, `Vector3.toArray` boxes them) and, at `LIFTED`, how far (m) all asked about since that was cleared must go up: an array, so no number is boxed. */
export const POINT = new Float64Array(5);
export const LIFTED = 3;
/** In `POINT`: how high the street is drawn there. */
const TOP = 4;
/** No street is drawn higher (m) than this over the flat ground the sim has it on. */
export const HIGHEST = 0.1;
/** What is this far (m) under the street is in a cellar: no street of its own. */
const CELLAR = -1;
/** The street of the scene on screen where it is drawn higher than its ground; null: nowhere. */
const street: { drawn: DrawnFloor | null } = { drawn: null };
const _lifted = new THREE.Matrix4();
const _x = new Float32Array(1);
const _z = new Float32Array(1);
const _up = new Float32Array(1);

/** Once a frame, before anything loose is drawn: the street it is to be drawn on (`ontoStreet`). */
export function setDrawnStreet(drawn: DrawnFloor | null): void {
  street.drawn = drawn;
}

/** What a thing can lie on: its corners (x, y, z each), every one once, and the box they fill. */
export type Shape = { readonly box: THREE.Box3; readonly corners: Float32Array };

/** The shape of vertices `first` to `first + count` of `position`. */
export function shapeOf(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, first: number, count: number): Shape {
  const seen = new Set<string>();
  const corners: number[] = [];
  for (let vertex = first; vertex < first + count; vertex++) {
    const corner = [position.getX(vertex), position.getY(vertex), position.getZ(vertex)] as const;
    const key = corner.map((lane) => lane.toFixed(4)).join();
    if (seen.has(key)) continue;
    seen.add(key);
    corners.push(...corner);
  }
  return { box: new THREE.Box3().setFromArray(corners), corners: Float32Array.from(corners) };
}

/**
 * `matrix` of a thing of `shape`, brought up by what any corner of it lacks to the street as drawn there: itself where none lacks anything, else a scratch that the next call writes over. A curb is a step
 * to it, not the way up that feet and wheels take (`askStreet`): a cup is as good as all on one side of it.
 */
export function ontoStreet(matrix: THREE.Matrix4, { box: { min, max }, corners }: Shape): THREE.Matrix4 {
  const { drawn } = street;
  if (drawn === null) return matrix;
  const m = matrix.elements;
  const lowest = m[13]! + Math.min(m[1]! * min.x, m[1]! * max.x) + Math.min(m[5]! * min.y, m[5]! * max.y) + Math.min(m[9]! * min.z, m[9]! * max.z);
  // In a hand, on a table, on a roof, in the air (most of them), or down a cellar's steps.
  if (lowest > HIGHEST || lowest < -HIGHEST) return matrix;
  POINT[LIFTED] = 0;
  for (let corner = 0; corner < corners.length; corner += 3) {
    const x = corners[corner]!;
    const y = corners[corner + 1]!;
    const z = corners[corner + 2]!;
    POINT[1] = m[13]! + m[1]! * x + m[5]! * y + m[9]! * z;
    // As high as any street, or as what it has been brought up by.
    if (POINT[1]! + POINT[LIFTED]! >= HIGHEST) continue;
    POINT[0] = m[12]! + m[0]! * x + m[4]! * y + m[8]! * z;
    POINT[2] = m[14]! + m[2]! * x + m[6]! * y + m[10]! * z;
    drawn.top(POINT, TOP);
    POINT[LIFTED] = Math.max(POINT[LIFTED]!, POINT[TOP]! - POINT[1]!);
  }
  if (POINT[LIFTED] === 0) return matrix;
  _lifted.copy(matrix).elements[13]! += POINT[LIFTED]!;
  return _lifted;
}

/** `POINT`[`LIFTED`] grows to what the point lacks to the street as `floor` draws it; nothing for one over it. A point the sim has a hair under its ground is as deep in the drawn one. */
export function askStreet(floor: DrawnFloor): void {
  const y = POINT[1]!;
  if (y > HIGHEST || y < CELLAR) return;
  _x[0] = POINT[0]!;
  _z[0] = POINT[2]!;
  _up[0] = 0;
  floor.raise(_x, _z, 0, _up, 0);
  POINT[LIFTED] = Math.max(POINT[LIFTED]!, _up[0]! - Math.max(0, y));
}
