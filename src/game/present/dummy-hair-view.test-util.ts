import { BODY_VERTICES } from "./dummy-bodies.ts";
import { SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { dummyGeometry, streetGeometry } from "./dummy-skin.ts";

/** What each side of her standing head shows, hair or skin, on the near body and on the street's: a picture a cell a point, no light. */

/** A cell is this wide (m). */
const CELL_M = 0.002;
/** What a view spans (m): this far either side of the middle, and these heights. */
export type Window = { half: number; low: number; high: number };
export const columnsOf = ({ half }: Window): number => Math.round((2 * half) / CELL_M);
export const rowsOf = ({ low, high }: Window): number => Math.round((high - low) / CELL_M);
/** Her hair's view: its ends to over her crown. */
const HAIR_WINDOW: Window = { half: 0.16, low: 1.42, high: 1.78 };
const CELLS = columnsOf(HAIR_WINDOW) * rowsOf(HAIR_WINDOW);
export const CM2 = CELL_M * CELL_M * 1e4;
const NOTHING = 0;
const SKIN = 1;
const HAIR = 2;

/** The views' bearings round her (rad, 0 in front, positive toward her left). */
export const VIEWS = { front: 0, "her front left": Math.PI / 4, "her left": Math.PI / 2, behind: Math.PI, "her right": -Math.PI / 2, "her front right": -Math.PI / 4 } as const;

/** Triangles over flat points (three floats each). */
type Surface = { points: ArrayLike<number>; index: ArrayLike<number> };
/** What a view shows in each cell, and how near. */
type Picture = { shows: Uint8Array; near: Float32Array };

/** `visit(cell, near, t)` for each cell of `window` a triangle of `surface` that faces `bearing` covers: how near (m) it is there, and where the triangle starts in the index. */
export function scan({ points, index }: Surface, bearing: number, window: Window, visit: (cell: number, near: number, t: number) => void): void {
  const [cos, sin] = [Math.cos(bearing), Math.sin(bearing)];
  const [columns, rows] = [columnsOf(window), rowsOf(window)];
  const across = (v: number): number => (points[v * 3]! * cos - points[v * 3 + 2]! * sin + window.half) / CELL_M;
  const up = (v: number): number => (points[v * 3 + 1]! - window.low) / CELL_M;
  const toward = (v: number): number => points[v * 3]! * sin + points[v * 3 + 2]! * cos;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!];
    const [ax, ay, bx, by, cx, cy] = [across(a), up(a), across(b), up(b), across(c), up(c)];
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    // Seen from behind, or edge on: not drawn.
    if (area <= 1e-9) continue;
    const [za, zb, zc] = [toward(a), toward(b), toward(c)];
    for (let row = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)); row < rows && row + 0.5 <= Math.max(ay, by, cy); row++) {
      for (let column = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)); column < columns && column + 0.5 <= Math.max(ax, bx, cx); column++) {
        const [x, y] = [column + 0.5, row + 0.5];
        const wb = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
        const wc = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
        if (wb < 0 || wc < 0 || wb + wc > 1) continue;
        visit(row * columns + column, za + wb * (zb - za) + wc * (zc - za), t);
      }
    }
  }
}

/** `surface` drawn into `picture` as `what`, seen from `bearing`, wherever it is the nearest. */
function draw(picture: Picture, surface: Surface, what: number, bearing: number): void {
  scan(surface, bearing, HAIR_WINDOW, (at, near) => {
    if (near > picture.near[at]!) [picture.near[at], picture.shows[at]] = [near, what];
  });
}

/** Her standing body (`skin`) seen from `bearing` with `hair` on it. */
export function viewOf(skin: Surface, hair: Surface, bearing: number): Uint8Array {
  const picture = { shows: new Uint8Array(CELLS), near: new Float32Array(CELLS).fill(-Infinity) };
  draw(picture, skin, SKIN, bearing);
  draw(picture, hair, HAIR, bearing);
  return picture.shows;
}

/** The heights (m) of the cells of a view of her at `x` (m, toward her left seen from in front) that show hair, from the lowest up. */
export function hairAt(shows: Uint8Array, x: number): number[] {
  const columns = columnsOf(HAIR_WINDOW);
  const column = Math.floor((x + HAIR_WINDOW.half) / CELL_M);
  return Array.from({ length: rowsOf(HAIR_WINDOW) }, (_, row) => row).filter((row) => shows[row * columns + column] === HAIR).map((row) => HAIR_WINDOW.low + (row + 0.5) * CELL_M);
}

/** Where the street body's view differs from the near body's (cm²): hair where the near one shows skin, skin where it shows hair, and an outline that is not the same. */
export function viewsApart(near: Uint8Array, street: Uint8Array): { hairOnSkin: number; skinInHair: number; outline: number } {
  const apart = { hairOnSkin: 0, skinInHair: 0, outline: 0 };
  for (let at = 0; at < near.length; at++) {
    if (near[at] === street[at]) continue;
    if (near[at] === NOTHING || street[at] === NOTHING) apart.outline += CM2;
    else if (street[at] === HAIR) apart.hairOnSkin += CM2;
    else apart.skinInHair += CM2;
  }
  return apart;
}

/** Her standing skin on the near body and on the street's: the triangles of the body mesh, head to chest. */
export function herSkins(): { near: Surface; street: Surface } {
  const shape = dummyGeometry().getAttribute(SHAPE_WOMAN_ATTRIBUTE);
  const points = Float32Array.from({ length: BODY_VERTICES * 3 }, (_, i) => shape.getComponent(Math.floor(i / 3), i % 3));
  const bodyOf = (index: ArrayLike<number>): Surface => {
    const kept: number[] = [];
    for (let t = 0; t < index.length; t += 3) if (index[t]! < BODY_VERTICES && points[index[t]! * 3 + 1]! > HAIR_WINDOW.low - 0.1) kept.push(index[t]!, index[t + 1]!, index[t + 2]!);
    return { points, index: kept };
  };
  return { near: bodyOf(dummyGeometry().index!.array), street: bodyOf(streetGeometry().index!.array) };
}
