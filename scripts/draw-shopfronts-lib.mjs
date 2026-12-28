/** The drawn shop fronts' pictures (`draw-shopfronts.mjs` draws them, `pack-facades.mjs` packs them): one front, `WIDTH` px across, with `MARGIN` px of the next one either side; its cornice, one storey and the ground band under one another. */
import { drawnHalf } from "../src/game/world/openworld/openworld-facade-solids.ts";
import { frontBayWidth, SHOP_GROUND_STOREY } from "../src/game/world/openworld/interior-kinds.ts";

export const WIDTH = 1024;
export const MARGIN = 18;
export const UPPER = 512;
export const GROUND_TOP = 2 * UPPER;

/** The measures of a picture of the front of an interior's `kind`: pixels a metre, its height, what the packer reads of it, and `rect`: a box of the ground band, across from `a0` to `a1` (m from its middle) and up from `y0` to `y1` (m), as [x0, y0, x1, y1] px (a face's u runs to the viewer's right, the plan's -across). */
function frontOf(kind) {
  const half = drawnHalf(frontBayWidth(kind));
  const scale = WIDTH / (2 * half);
  const height = GROUND_TOP + Math.round(SHOP_GROUND_STOREY * scale);
  return {
    scale,
    height,
    crop: [MARGIN, 0, WIDTH, height],
    bands: { cornice: [0, UPPER], floor: [UPPER, GROUND_TOP], ground: [GROUND_TOP, height] },
    rect: (a0, a1, y0, y1) => [(half - a1) * scale, height - y1 * scale, (half - a0) * scale, height - y0 * scale].map(Math.round),
  };
}
export const LOT_FRONT = frontOf("laundry");
export const MARKET_FRONT = frontOf("market");

/** The solid wall at the lot's +across end, wide enough for a street door of its own, the doorway beside it, and the shop's glass from there to the other end (m across from the lot's middle). */
export const PIER_FROM = 1.2;
export const GLASS = { from: -2.45, to: -0.1, sill: 0.6, head: 2.65 };

/** The windows of the storey drawn over the ground band: the ones of the shipped style it is made from, `bays` of its bays across, in its layer's u and v from the top. */
const upperRects = (bays, windows) => Array.from({ length: bays }, (_, bay) => windows.map(([u0, v0, u1, v1]) => [((bay + u0) * WIDTH) / bays, UPPER + v0 * UPPER, ((bay + u1) * WIDTH) / bays, UPPER + v1 * UPPER].map(Math.round))).flat();

const MULLION = 0.05;
/** `count` panes side by side between `from` and `to` across. */
const panes = (front, from, to, sill, head, count) => {
  const width = (to - from) / count;
  return Array.from({ length: count }, (_, pane) => front.rect(from + pane * width + MULLION / 2, from + (pane + 1) * width - MULLION / 2, sill, head));
};
/** The shop window: three panes side by side. */
export const STOREFRONT_GLASS = panes(LOT_FRONT, GLASS.from, GLASS.to, GLASS.sill, GLASS.head, 3);
/** The garage's sectional door: a solid bottom panel, then rows of glazed panels. */
export const DOOR_PANELS = { rows: 3, columns: 4, frame: 0.09 };
export const GARAGE_GLASS = Array.from({ length: DOOR_PANELS.rows * DOOR_PANELS.columns }, (_, at) => {
  const column = at % DOOR_PANELS.columns;
  const row = Math.floor(at / DOOR_PANELS.columns);
  const width = (GLASS.to - GLASS.from) / DOOR_PANELS.columns;
  const height = (GLASS.head - GLASS.sill) / DOOR_PANELS.rows;
  return LOT_FRONT.rect(GLASS.from + column * width + DOOR_PANELS.frame / 2, GLASS.from + (column + 1) * width - DOOR_PANELS.frame / 2, GLASS.sill + row * height + DOOR_PANELS.frame / 2, GLASS.sill + (row + 1) * height - DOOR_PANELS.frame / 2);
});
/** The market's glass: a wall of panes on either side of the sliding door, from beside its frame to the pier. */
export const MARKET_GLASS = { from: 1.15, to: 4.95, sill: 0.55, head: 2.7 };
export const MARKET_WINDOWS = [-1, 1].flatMap((side) => panes(MARKET_FRONT, Math.min(side * MARKET_GLASS.from, side * MARKET_GLASS.to), Math.max(side * MARKET_GLASS.from, side * MARKET_GLASS.to), MARKET_GLASS.sill, MARKET_GLASS.head, 3));

export const STOREFRONT_PANES = [...upperRects(2, [[0.357, 0.285, 0.643, 0.852]]), ...STOREFRONT_GLASS];
export const GARAGE_PANES = [...upperRects(2, [[0.286, 0.114, 0.721, 0.769]]), ...GARAGE_GLASS];
export const MARKET_PANES = [...upperRects(1, [[0.171, 0.241, 0.343, 0.552], [0.671, 0.241, 0.843, 0.552]]), ...MARKET_WINDOWS];
