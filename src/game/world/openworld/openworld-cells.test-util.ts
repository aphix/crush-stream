import type { Cell } from "./openworld-cells.ts";

/** The cell (x, z) is in, -1 for none. */
export function cellAt(cells: readonly Cell[], x: number, z: number): number {
  return cells.findIndex(({ box }) => x > box.x0 && x < box.x1 && z > box.z0 && z < box.z1);
}
