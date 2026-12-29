import type { Draft } from "./interior-draft.ts";
import { FURNISHING, TURN } from "./interior-kinds.ts";
import { doorway, KITCHEN_ROW, layoutFlats, railStairwell, serviceStair } from "./interior-layouts.ts";
import { beforeWall, halfDepth } from "./interior-shop-layouts.ts";

/** Plan metres, as in the other layouts: `deep` from the street wall inward, `across` from the centre line. */
const { front: toStreet, right: toRight, back: toBack, left: toLeft } = TURN;

/** The tills stand between the two doors, this deep, their clerks' backs to the window; the shelves run inward behind the queue, this far apart, each of two gondolas. */
const TILLS_DEEP = 2.9;
const SHELF_ROWS = [-6.9, -4.6, -2.3, 0, 2.3, 4.6] as const;
const SHELF_DEEPS = [7.1, 8.75] as const;
/** The fruit stands between the door on the left and the wall, the bakery's counter and the carts are on the other side. */
const FRUIT_ACROSS = 8.5;
const BAKERY_ACROSS = -8.7;
const BAKERY_DEEP = 6;
const CARTS = [-8.1, -9] as const;
/** The coolers' wall, their pitch along it, and the stockroom's door at its end. */
const STOCK_WALL = 12.4;
const COOLER_PITCH = 2.45;
const STOCK_DOOR = 8.9;

/** A floor over the market is its staff's: a kitchen along the back, a table in the middle, desks at the window, stock along the shelves. */
function layoutStaffFloor(d: Draft, level: number, arrival: Parameters<Parameters<typeof layoutFlats>[2] & object>[2]): void {
  railStairwell(d, level, arrival.flight, arrival.well);
  let along = -3;
  for (const kind of KITCHEN_ROW) {
    d.put(kind, level, d.back - halfDepth(kind), along + FURNISHING[kind].width / 2, toStreet);
    along += FURNISHING[kind].width;
  }
  for (const across of [-1.6, 1.6]) {
    d.put("table", level, 10, across, toStreet);
    d.put("chair", level, 10, across - 0.8, toRight);
    d.put("chair", level, 10, across + 0.8, toLeft);
    d.lamp(level, 10, across);
  }
  for (const across of [-2.6, 2.6]) {
    d.put("desk", level, 2.4, across, toStreet);
    d.put("deskChair", level, 1.65, across, toBack);
    d.lamp(level, 2.4, across);
  }
  for (const across of [-5.4, 5.4]) for (const deep of [5, 6.65]) d.put("gondola", level, deep, across, toRight);
}

/** The supermarket: two doors, tills between them, six rows of shelves under their signs, fruit, a bakery, a wall of lit coolers and the stockroom behind it. */
export function layoutMarket(d: Draft): void {
  d.put("checkout", 0, TILLS_DEEP, 0, toBack, { serves: true });
  for (const [row, across] of SHELF_ROWS.entries()) {
    for (const deep of SHELF_DEEPS) d.put("gondola", 0, deep, across, row % 2 === 0 ? toRight : toLeft);
    d.put("aisleSign", 0, SHELF_DEEPS[0] - 0.4, across + 1.15, toStreet, { lift: 2.45 });
  }
  for (const deep of [2.4, 4.8]) d.put("produceStand", 0, deep, FRUIT_ACROSS, toLeft);
  d.put("backShelf", 0, 3.6, d.half - halfDepth("backShelf"), toLeft, { width: 4.2 });
  for (const deep of [7.6, 7.6 + COOLER_PITCH]) d.put("cooler", 0, deep, d.half - halfDepth("cooler"), toLeft);
  for (const across of CARTS) d.put("cartRow", 0, 1.9, across, toBack);
  d.put("counter", 0, BAKERY_DEEP, BAKERY_ACROSS, toRight, { width: 3.4 });
  d.put("backShelf", 0, BAKERY_DEEP, -d.half + halfDepth("backShelf"), toRight, { width: 3.4 });
  const stair = serviceStair(d, -1);
  d.crossWall(0, STOCK_WALL, stair.innerEdge, d.half, [doorway(STOCK_DOOR, 1)]);
  for (let cooler = 0; cooler < 6; cooler++) d.put("cooler", 0, beforeWall(STOCK_WALL, "cooler"), -7.2 + cooler * COOLER_PITCH, toStreet);
  for (const across of [-6, -3.6, 2, 4.4, 6.8]) d.put("backShelf", 0, d.back - halfDepth("backShelf"), across, toStreet);
  for (const deep of [2.4, 6.4, 10.2]) for (const across of [-7.8, -2.6, 2.6, 7.8]) d.lamp(0, deep, across);
  d.lamp(0, 13.4, 0);
  layoutFlats(d, stair, layoutStaffFloor);
}
