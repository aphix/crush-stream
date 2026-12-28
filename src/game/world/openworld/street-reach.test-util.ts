import { colliderGap, type PropCollider } from "../placements.ts";
import type { Geometry } from "./openworld-layout.ts";

/** The side (m) of a cell of the search, and half a walker's width (m). */
const CELL = 0.2;
const BODY = 0.3;
/** What a walker steps over (m), and what is over his head enough to walk under (m). */
const STEP = 0.35;
const OVERHEAD = 1.9;

/** The cells within the city whose middle a walker cannot stand at for `solids`. */
function blockedCells(solids: readonly PropCollider[], halfX: number, halfZ: number, cols: number, rows: number): Uint8Array {
  const blocked = new Uint8Array(cols * rows);
  const cell = (metres: number, half: number, most: number): number => Math.max(0, Math.min(most - 1, Math.round((metres + half) / CELL)));
  for (const solid of solids) {
    if (solid.body === "knock" || solid.top <= STEP || solid.base >= OVERHEAD) continue;
    const reach = Math.hypot(solid.hx, solid.hz) + BODY + CELL;
    for (let row = cell(solid.z - reach, halfZ, rows); row <= cell(solid.z + reach, halfZ, rows); row++) {
      for (let col = cell(solid.x - reach, halfX, cols); col <= cell(solid.x + reach, halfX, cols); col++) {
        if (colliderGap(solid, col * CELL - halfX, row * CELL - halfZ) < BODY) blocked[row * cols + col] = 1;
      }
    }
  }
  return blocked;
}

/** Whether a walker can walk from the middle of the street crossing at column 1, row 1 to a point, past `solids`: every point is asked of one search over the whole city. He climbs and jumps nothing. */
export function streetReach(geometry: Geometry, solids: readonly PropCollider[]): (x: number, z: number) => boolean {
  const { halfX, halfZ, streetX, streetZ } = geometry;
  const cols = Math.ceil((2 * halfX) / CELL);
  const rows = Math.ceil((2 * halfZ) / CELL);
  const blocked = blockedCells(solids, halfX, halfZ, cols, rows);
  const cellOf = (x: number, z: number): number => Math.round((z + halfZ) / CELL) * cols + Math.round((x + halfX) / CELL);
  const reached = new Uint8Array(cols * rows);
  const queue = new Int32Array(cols * rows);
  let queued = 0;
  const visit = (cell: number): void => {
    if (cell < 0 || cell >= reached.length || reached[cell] === 1 || blocked[cell] === 1) return;
    reached[cell] = 1;
    queue[queued++] = cell;
  };
  visit(cellOf(streetX[1]!, streetZ[1]!));
  for (let at = 0; at < queued; at++) for (const step of [-1, 1, -cols, cols]) visit(queue[at]! + step);
  return (x, z) => reached[cellOf(x, z)] === 1;
}
