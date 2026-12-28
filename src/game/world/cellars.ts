import type { TrackJson } from "./track-schema.ts";

type Cellar = TrackJson["environment"]["cellars"][number];
type PlanRect = { x0: number; z0: number; x1: number; z1: number };

/** The sides of a cellar slope over this far (m), a cell of the drawn terrain: its rim stands on even metres, so no triangle outside it leans in. */
export const CELLAR_EASE = 2;

/** Sinks the ground's nodes (`heights`, `nx` wide, `cell` m apart from (`minX`, `minZ`)) under every cellar. */
export function sinkCellars(cellars: readonly Cellar[], heights: Float32Array, minX: number, minZ: number, nx: number, cell: number): void {
  for (const { x0, z0, x1, z1, depth } of cellars) {
    for (let z = Math.ceil(z0); z <= z1; z += cell) {
      for (let x = Math.ceil(x0); x <= x1; x += cell) {
        const inside = Math.min(x - x0, x1 - x, z - z0, z1 - z);
        const node = ((z - minZ) / cell) * nx + (x - minX) / cell;
        heights[node] = heights[node]! - depth * Math.min(1, inside / CELLAR_EASE);
      }
    }
  }
}

/** The floor over a cellar, at the ground's own height: its whole rim but for the well its stair goes down, in level pieces. */
export function cellarLids({ x0, z0, x1, z1, well }: Cellar): PlanRect[] {
  return [
    { x0, z0, x1, z1: well.z0 },
    { x0, z0: well.z1, x1, z1 },
    { x0, z0: well.z0, x1: well.x0, z1: well.z1 },
    { x0: well.x1, z0: well.z0, x1, z1: well.z1 },
  ].filter((lid) => lid.x1 > lid.x0 && lid.z1 > lid.z0);
}
