/** The drawn shop fronts' picture (`draw-shopfronts.mjs` draws it, `pack-facades.mjs` packs it): one lot, `WIDTH` px across, with `MARGIN` px of the next lot either side; its cornice, one storey and the ground band under one another. */
import { drawnHalf } from "../src/game/world/openworld/openworld-facade-solids.ts";
import { BAY_WIDTH, SHOP_GROUND_STOREY } from "../src/game/world/openworld/interior-kinds.ts";

export const WIDTH = 1024;
export const MARGIN = 18;
const UPPER = 512;
/** Pixels a metre, across and up the ground band alike. */
export const SCALE = WIDTH / (2 * drawnHalf(BAY_WIDTH));
export const GROUND_TOP = 2 * UPPER;
export const HEIGHT = GROUND_TOP + Math.round(SHOP_GROUND_STOREY * SCALE);
export const SHOPFRONT_CROP = [MARGIN, 0, WIDTH, HEIGHT];
export const SHOPFRONT_BANDS = { cornice: [0, UPPER], floor: [UPPER, GROUND_TOP], ground: [GROUND_TOP, HEIGHT] };

/** The picture's x of a point `across` the lot from its middle (m; a face's u runs to the viewer's right, the plan's -across), and its y at `up` m over the sidewalk. */
const acrossPx = (across) => (drawnHalf(BAY_WIDTH) - across) * SCALE;
const upPx = (up) => HEIGHT - up * SCALE;
/** A box of the ground band, across from `a0` to `a1` and up from `y0` to `y1` (m), as [x0, y0, x1, y1] px. */
export const groundRect = (a0, a1, y0, y1) => [acrossPx(a1), upPx(y1), acrossPx(a0), upPx(y0)].map(Math.round);

/** The solid wall at the lot's +across end, wide enough for a street door of its own, the doorway beside it, and the shop's glass from there to the other end (m across from the lot's middle). */
export const PIER_FROM = 1.2;
export const GLASS = { from: -2.45, to: -0.1, sill: 0.6, head: 2.65 };

/** The windows of the storey drawn over the ground band: the ones of the shipped style it is made from, twice across, in its layer's u and v from the top. */
const upperRects = (u0, v0, u1, v1) => [0, 1].map((half) => [(half + u0) * (WIDTH / 2), UPPER + v0 * UPPER, (half + u1) * (WIDTH / 2), UPPER + v1 * UPPER].map(Math.round));

const MULLION = 0.05;
/** The shop window: three panes side by side. */
export const STOREFRONT_GLASS = [0, 1, 2].map((pane) => {
  const width = (GLASS.to - GLASS.from) / 3;
  return groundRect(GLASS.from + pane * width + MULLION / 2, GLASS.from + (pane + 1) * width - MULLION / 2, GLASS.sill, GLASS.head);
});
/** The garage's sectional door: a solid bottom panel, then rows of glazed panels. */
export const DOOR_PANELS = { rows: 3, columns: 4, frame: 0.09 };
export const GARAGE_GLASS = Array.from({ length: DOOR_PANELS.rows * DOOR_PANELS.columns }, (_, at) => {
  const column = at % DOOR_PANELS.columns;
  const row = Math.floor(at / DOOR_PANELS.columns);
  const width = (GLASS.to - GLASS.from) / DOOR_PANELS.columns;
  const height = (GLASS.head - GLASS.sill) / DOOR_PANELS.rows;
  return groundRect(GLASS.from + column * width + DOOR_PANELS.frame / 2, GLASS.from + (column + 1) * width - DOOR_PANELS.frame / 2, GLASS.sill + row * height + DOOR_PANELS.frame / 2, GLASS.sill + (row + 1) * height - DOOR_PANELS.frame / 2);
});
export const STOREFRONT_PANES = [...upperRects(0.357, 0.285, 0.643, 0.852), ...STOREFRONT_GLASS];
export const GARAGE_PANES = [...upperRects(0.286, 0.114, 0.721, 0.769), ...GARAGE_GLASS];
