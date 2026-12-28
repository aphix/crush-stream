import type { Draft } from "./interior-draft.ts";
import { FURNISHING, PARTITION, TURN, type FurnishingKind } from "./interior-kinds.ts";
import { doorway, layoutFlats, layoutOverRoom, serviceStair } from "./interior-layouts.ts";

/** Plan metres, as in the other layouts: `deep` from the street wall inward, `across` from the centre line. */
const { front: toStreet, right: toRight, back: toBack, left: toLeft } = TURN;

/** Half a piece's depth: how far its middle stands from the wall it backs onto. */
export const halfDepth = (kind: FurnishingKind): number => FURNISHING[kind].depth / 2;
/** How deep a piece stands with its back to the street side of a partition at `wall`, a finger clear of it. */
export const beforeWall = (wall: number, kind: FurnishingKind): number => wall - PARTITION / 2 - halfDepth(kind) - 0.02;
const halfWidth = (kind: FurnishingKind): number => FURNISHING[kind].width / 2;

/** Lamps at every crossing of these depths and across lines. */
function lampGrid(d: Draft, deeps: readonly number[], acrosses: readonly number[]): void {
  for (const deep of deeps) for (const across of acrosses) d.lamp(0, deep, across);
}

/** A restroom and shelves behind a wall at `deep`, its door at `doorAt`; the wall starts at the service stair's strip. */
function backRoom(d: Draft, deep: number, from: number, doorAt: number): void {
  d.crossWall(0, deep, from, d.half, [doorway(doorAt)]);
  d.put("backShelf", 0, d.back - halfDepth("backShelf"), from + 1.1, toStreet);
  d.spineWall(0, d.half - 1.7, deep, d.back, [doorway(deep + 0.7, 0.8)]);
  d.put("toilet", 0, d.back - halfDepth("toilet"), d.half - 0.5, toStreet);
  d.put("basin", 0, deep + 1.2, d.half - halfDepth("basin"), toLeft);
}

/** The washers stand back to back down the middle of the laundry, this many a side; the dryers along the right wall. */
const WASHERS_A_SIDE = 6;
const WASHER_PITCH = 0.7;
const WASHER_FIRST = 3.4;
const WASHER_ISLAND = 1.3;
const DRYERS = 7;
const DRYER_FIRST = 2.5;
const DRYER_PITCH = 0.78;
const LAUNDRY_COUNTER = 10.2;
const LAUNDRY_BACK_WALL = 11.7;

/** Washers in an island, dryers on the wall, benches to wait on, a folding table, the service counter, and behind it the back room with its card table. */
export function layoutLaundry(d: Draft): void {
  for (let washer = 0; washer < WASHERS_A_SIDE; washer++) {
    const deep = WASHER_FIRST + washer * WASHER_PITCH;
    d.put("washer", 0, deep, WASHER_ISLAND + halfDepth("washer") + 0.01, toRight);
    d.put("washer", 0, deep, WASHER_ISLAND - halfDepth("washer") - 0.01, toLeft);
  }
  for (let dryer = 0; dryer < DRYERS; dryer++) d.put("dryer", 0, DRYER_FIRST + dryer * DRYER_PITCH, d.half - halfDepth("dryer"), toLeft);
  for (const deep of [2.6, 4.3, 6]) d.put("bench", 0, deep, -d.half + halfDepth("bench"), toRight);
  d.put("fridge", 0, 7.4, -d.half + halfDepth("fridge"), toRight);
  d.put("table", 0, 4.6, -2.3, toRight, { width: 2.4, height: FURNISHING.cabinet.height });
  d.put("laundryCart", 0, 8.4, 3.2, toLeft);
  d.put("laundryCart", 0, 1.9, 1.3, toBack);
  d.put("plant", 0, 0.8, -d.half + halfWidth("plant"), toStreet);
  const stair = serviceStair(d, -1);
  d.put("counter", 0, LAUNDRY_COUNTER, 0.2, toStreet, { width: 3.5, serves: true });
  d.crossWall(0, LAUNDRY_BACK_WALL, stair.innerEdge, d.half, [doorway(3.6)]);
  d.put("cardTable", 0, (LAUNDRY_BACK_WALL + d.back) / 2 + 0.05, -0.4, toStreet);
  d.put("backShelf", 0, 13.2, d.half - halfDepth("backShelf"), toLeft);
  d.lamp(0, (LAUNDRY_BACK_WALL + d.back) / 2, -0.4);
  lampGrid(d, [2.4, 5.6, 8.8], [-3.2, 0, 3.2]);
  layoutFlats(d, stair);
}

/** The barber's station runs from the street inward with its mirrors on the right: the chairs face it, their barbers stand behind them, and who waits or pays is on its left. */
const STATION_ACROSS = 0.1;
const STATION_DEEP = 5.2;
const BARBER_CHAIRS = [-1.3, 0, 1.3] as const;
const CHAIR_FROM_STATION = 1;
const BARBER_FROM_CHAIR = 0.72;
const BARBER_BACK_WALL = 11.2;

/** Three chairs at a mirrored station with room for a barber behind each, a bench to wait on, two wash chairs and a back room. The street end of the right wall stays free. */
export function layoutBarber(d: Draft): void {
  const station = FURNISHING.barberStation;
  d.put("barberStation", 0, STATION_DEEP, STATION_ACROSS, toLeft, { serves: true, clerkReach: CHAIR_FROM_STATION + BARBER_FROM_CHAIR - station.depth / 2 });
  for (const along of BARBER_CHAIRS) d.put("barberChair", 0, STATION_DEEP + along, STATION_ACROSS + CHAIR_FROM_STATION, toLeft);
  for (const deep of [2.8, 4.5, 6.2]) d.put("bench", 0, deep, -d.half + halfDepth("bench"), toRight);
  d.put("table", 0, 7.5, -d.half + 0.4, toRight, { width: 0.7, depth: 0.55, height: 0.44 });
  d.put("barberPole", 0, 1, 0.5, toStreet);
  d.put("plant", 0, 0.8, -d.half + halfWidth("plant"), toStreet);
  for (const across of [2.3, 3.9]) d.put("washChair", 0, beforeWall(BARBER_BACK_WALL, "washChair"), across, toStreet);
  d.put("backShelf", 0, 9.4, d.half - halfDepth("backShelf"), toLeft);
  lampGrid(d, [2.6, 5.2, 7.8], [-2.8, 1.1]);
  d.lamp(0, 10, 2.9);
  d.lamp(0, 12.8, -0.5);
  if (d.sideDoor) {
    backRoom(d, BARBER_BACK_WALL, -d.half, -2.8);
    layoutOverRoom(d);
    return;
  }
  const stair = serviceStair(d, -1);
  backRoom(d, BARBER_BACK_WALL, stair.innerEdge, -2.8);
  layoutFlats(d, stair);
}

/** The pizza place's booths stand along both side walls, `BOOTH_BENCH` m from a table's middle to a bench's. */
const BOOTHS = [2.9, 5.1] as const;
const BOOTH_ACROSS = 4.5;
const BOOTH_BENCH = 0.8;
const PIZZA_COUNTER = 8.1;
const PIZZA_BACK_WALL = 12.2;

/** Booths along the walls, tables between, the counter with its glass case, and behind it, in sight of the street, the prep table and the oven. */
export function layoutPizza(d: Draft): void {
  for (const side of [-1, 1]) {
    for (const deep of BOOTHS) {
      d.put("table", 0, deep, side * BOOTH_ACROSS, toStreet, { width: 1.1, depth: 0.7 });
      d.put("bench", 0, deep - BOOTH_BENCH, side * BOOTH_ACROSS, toBack, { width: 1.25 });
      d.put("bench", 0, deep + BOOTH_BENCH, side * BOOTH_ACROSS, toStreet, { width: 1.25 });
      d.lamp(0, deep, side * BOOTH_ACROSS);
    }
  }
  for (const deep of [2.6, 4.7]) {
    d.put("table", 0, deep, 0.6, toStreet, { width: 0.8, depth: 0.8 });
    d.put("chair", 0, deep, -0.1, toRight);
    d.put("chair", 0, deep, 1.3, toLeft);
    d.lamp(0, deep, 0.6);
  }
  const stair = serviceStair(d, -1);
  d.put("counter", 0, PIZZA_COUNTER, 1, toStreet, { width: 5, serves: true, serveAt: -0.6 });
  d.put("pizzaCase", 0, PIZZA_COUNTER, 2.5, toStreet, { lift: FURNISHING.counter.height });
  d.put("menuBoard", 0, PIZZA_COUNTER + 1.4, 0.4, toStreet, { lift: 2.55 });
  d.put("fridge", 0, 7.9, d.half - halfDepth("fridge"), toLeft);
  d.put("pizzaOven", 0, beforeWall(PIZZA_BACK_WALL, "pizzaOven"), 3.2, toStreet);
  d.put("prepTable", 0, beforeWall(PIZZA_BACK_WALL, "prepTable"), 0.6, toStreet);
  d.put("sink", 0, beforeWall(PIZZA_BACK_WALL, "sink"), -1.1, toStreet);
  backRoom(d, PIZZA_BACK_WALL, stair.innerEdge, -2.6);
  lampGrid(d, [7.4, 10.2], [-1.2, 2.6]);
  layoutFlats(d, stair);
}

/** The car on the lift hangs this high (m), low enough that nobody's way leads under it; its posts stand this far (m) either side of its middle. */
const LIFT_HEIGHT = 1.6;
const LIFT_ACROSS = 1.5;
const LIFT_DEEP = 4.6;
const LIFT_POST = 1.3;
const PARKED_ACROSS = -4.2;
const GARAGE_BENCH = 9.6;

/** A car on a two-post lift behind one big door and one on the floor behind the other, the workbench the mechanics stand at, tools, tires and oil along the walls. The street end of the right wall stays free. */
export function layoutGarage(d: Draft): void {
  d.put("liftedCar", 0, LIFT_DEEP, LIFT_ACROSS, toStreet, { lift: LIFT_HEIGHT });
  for (const side of [-1, 1]) d.put("liftPost", 0, LIFT_DEEP, LIFT_ACROSS + side * LIFT_POST, side === 1 ? toLeft : toRight);
  d.put("parkedCar", 0, 4.5, PARKED_ACROSS, toStreet);
  d.put("counter", 0, GARAGE_BENCH, 0.4, toStreet, { width: 4.4, height: 0.94, serves: true });
  const stair = serviceStair(d, -1);
  d.put("toolChest", 0, d.back - halfDepth("toolChest"), -2.6, toStreet);
  d.put("toolChest", 0, d.back - halfDepth("toolChest"), -1.4, toStreet);
  d.put("pegboard", 0, 5, -d.half + halfDepth("pegboard"), toRight, { lift: 1.6 });
  d.put("backShelf", 0, d.back - halfDepth("backShelf"), 0.7, toStreet);
  for (const across of [2.2, 2.9]) d.put("oilDrum", 0, d.back - halfDepth("oilDrum"), across, toStreet);
  d.put("fridge", 0, d.back - halfDepth("fridge"), 4, toStreet);
  for (const deep of [9, 11.4]) d.put("tireRack", 0, deep, d.half - halfDepth("tireRack"), toLeft);
  lampGrid(d, [2.6, 6.6, 10.6], [-2.8, 1.5]);
  d.lamp(0, 13.2, -1);
  d.lamp(0, 13.2, 3);
  layoutFlats(d, stair);
}
