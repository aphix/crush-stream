import type { DrawnFloor } from "./civilian-pose.ts";

/** Where a point of something is (x, y, z: world m; written one by one, `Vector3.toArray` boxes them) and, at `LIFTED`, how far (m) all asked about since that was cleared must go up: an array, so no number is boxed. */
export const POINT = new Float64Array(4);
export const LIFTED = 3;
/** No street is drawn higher (m) than this over the flat ground the sim has it on. */
export const HIGHEST = 0.1;
/** What is this far (m) under the street is in a cellar: no street of its own. */
const CELLAR = -1;
const _x = new Float32Array(1);
const _z = new Float32Array(1);
const _up = new Float32Array(1);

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
