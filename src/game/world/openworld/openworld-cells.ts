import { hypot2 } from "../../kernel/physics-core.js";
import { FURNISHING, PARTITION, TURN, type Box, type Turn } from "./interior-kinds.ts";

/** The holding cells stand in a row along the back of the police station's room (plan metres): how many, how deep in their bars are, where the first begins (the way to the stairs stays free beside it), and each one's doorway. */
export const CELL_ROW = { count: 3, front: 11.5, from: -3.05, doorWidth: 0.9, doorTop: 2.1 } as const;
/** Cots in a cell. */
export const BUNKS_A_CELL = 2;

/** Which of `count` cells number `held` (from 0) of those held is in: every cell but the last fills first, both its cots, so a player who is held has one to himself. -1 past the last cot. */
export function cellOfHeld(held: number, count: number): number {
  const shared = BUNKS_A_CELL * (count - 1);
  return held < shared ? held % (count - 1) : held < BUNKS_A_CELL * count ? count - 1 : -1;
}

/** Which of the two cots there is hers (`cellOfHeld`). */
export function bunkOfHeld(held: number, count: number): number {
  const shared = BUNKS_A_CELL * (count - 1);
  return held < shared ? Math.floor(held / (count - 1)) : held - shared;
}

/** How deep (m) into the station one walks along the bars, and how far inside them one stands on coming in. */
const AISLE_DEEP = 10.6;
const INSIDE = 0.75;
/** A cot keeps this far (m) off the walls. */
const COT_CLEAR = 0.02;
/** From a cot's edge (m): where one stands before it, and how far in one sits. */
const BEFORE_COT = 0.3;
const SIT_IN = 0.25;
/** How far (m) from the cot's foot end one sits. */
const SIT_FROM_FOOT = 0.35;
/** One who stands at the bars or paces along them: so far (m) inside, and to her own side of the door. */
const AT_BARS = { inside: 0.32, aside: 0.85 } as const;
const PACING = { inside: 0.5, from: 0.95, to: -0.1 } as const;
/** The officer comes from the service stairs, whose door is so deep in and so far across, by the strip beside the cells, and stands before a cell on the side its door does not swing over. */
const STAIRS = { deep: 13.98, behind: -4.7, strip: -3.62 } as const;
const OFFICER = { off: 0.65, aside: 0.8 } as const;
/** The leaf's gap to its post, and its thickness (m). */
const LEAF_GAP = 0.02;
const LEAF_HALF = 0.04;

export type CellSpot = { readonly x: number; readonly z: number; readonly yaw: number };
type WorldBox = { x0: number; z0: number; x1: number; z1: number; y0: number; y1: number };

/** Where one of the two in a cell stands before her cot, sits and lies on it, stands at the bars, and the two ends of where she paces. */
export type Bunk = { readonly stand: CellSpot; readonly sit: CellSpot; readonly lie: CellSpot; readonly bars: CellSpot; readonly paceFrom: CellSpot; readonly paceTo: CellSpot };

/** A cell's barred door: its hinge's foot, the unit ways along the shut leaf and toward the room it swings into, its size, and the box it closes the doorway with. */
export type CellDoor = { hingeX: number; hingeZ: number; closedX: number; closedZ: number; openX: number; openZ: number; width: number; height: number; shut: WorldBox };

/** One holding cell in world metres: the box within its walls and bars, the way in from the station's street door, how far along it (m) the cell's door is, its two bunks, the officer's way to its door, and its floor and cot tops. */
export type Cell = {
  readonly box: WorldBox;
  readonly way: readonly CellSpot[];
  readonly length: number;
  readonly doorAt: number;
  readonly bunks: readonly [Bunk, Bunk];
  readonly officerWay: readonly CellSpot[];
  /** How long (m) his way is. */
  readonly officerLength: number;
  readonly door: CellDoor;
  readonly floorY: number;
  readonly cotTop: number;
};

/** The room the cells are in: its clear half width and depth (plan m), its floor and ceiling, its street door's place across, and its map from the plan to the world. */
type Station = { half: number; back: number; floorY: number; ceilingY: number; doorAcross: number; at: (deep: number, across: number, turn: Turn) => CellSpot; solid: (box: Box) => WorldBox };

export const cellWidth = (half: number): number => (half - CELL_ROW.from) / CELL_ROW.count;

/** How deep (plan m) the middle of a cot is, and how far across from the middle of its cell. */
export const cotDeep = (back: number): number => back - COT_CLEAR - FURNISHING.cot.width / 2;
export const cotAcross = (half: number): number => (cellWidth(half) - PARTITION - FURNISHING.cot.depth) / 2 - COT_CLEAR;

function wayMetres(way: readonly CellSpot[]): number {
  let metres = 0;
  for (let at = 1; at < way.length; at++) metres += hypot2(way[at]!.x - way[at - 1]!.x, way[at]!.z - way[at - 1]!.z);
  return metres;
}

function bunkOf(station: Station, middle: number, side: -1 | 1): Bunk {
  const { back, at } = station;
  const { front } = CELL_ROW;
  const cot = middle + side * cotAcross(station.half);
  const edge = cot - (side * FURNISHING.cot.depth) / 2;
  const seatDeep = cotDeep(back) - FURNISHING.cot.width / 2 + SIT_FROM_FOOT;
  const inward = side === 1 ? TURN.left : TURN.right;
  return {
    stand: at(seatDeep, edge - side * BEFORE_COT, inward),
    sit: at(seatDeep, edge + side * SIT_IN, inward),
    lie: at(cotDeep(back), cot, TURN.front),
    bars: at(front + AT_BARS.inside, middle + side * AT_BARS.aside, TURN.front),
    paceFrom: at(front + PACING.inside, middle + side * PACING.from, inward),
    paceTo: at(front + PACING.inside, middle + side * PACING.to, inward),
  };
}

function doorOf(station: Station, middle: number): CellDoor {
  const { floorY, at, solid } = station;
  const { front, doorWidth, doorTop } = CELL_ROW;
  const from = middle - doorWidth / 2;
  const hinge = at(front, from + LEAF_GAP, TURN.back);
  const along = at(front, from + LEAF_GAP + 1, TURN.back);
  const out = at(front - 1, from + LEAF_GAP, TURN.back);
  return {
    hingeX: hinge.x,
    hingeZ: hinge.z,
    closedX: along.x - hinge.x,
    closedZ: along.z - hinge.z,
    openX: out.x - hinge.x,
    openZ: out.z - hinge.z,
    width: doorWidth - 2 * LEAF_GAP,
    height: doorTop - LEAF_GAP,
    shut: solid({ deep0: front - LEAF_HALF, deep1: front + LEAF_HALF, across0: from, across1: from + doorWidth, y0: floorY, y1: floorY + doorTop }),
  };
}

export function cellsOf(station: Station): Cell[] {
  const { half, back, floorY, ceilingY, doorAcross, at, solid } = station;
  const { front, from, count } = CELL_ROW;
  const width = cellWidth(half);
  return Array.from({ length: count }, (_, index): Cell => {
    const left = from + index * width;
    const middle = left + width / 2;
    const way = [at(0, doorAcross, TURN.back), at(AISLE_DEEP, doorAcross, TURN.back), at(AISLE_DEEP, middle, TURN.back), at(front + INSIDE, middle, TURN.front)];
    const length = wayMetres(way);
    const officerWay = [at(STAIRS.deep, STAIRS.behind, TURN.right), at(STAIRS.deep, STAIRS.strip, TURN.front), at(AISLE_DEEP, STAIRS.strip, TURN.right), at(front - OFFICER.off, middle + OFFICER.aside, TURN.back)];
    return {
      box: solid({ deep0: front, deep1: back, across0: left, across1: left + width, y0: floorY, y1: ceilingY }),
      way,
      length,
      doorAt: length - INSIDE,
      bunks: [bunkOf(station, middle, -1), bunkOf(station, middle, 1)],
      officerWay,
      officerLength: wayMetres(officerWay),
      door: doorOf(station, middle),
      floorY,
      cotTop: floorY + FURNISHING.cot.height,
    };
  });
}

type Ray = { readonly eyeX: number; readonly eyeY: number; readonly eyeZ: number; readonly dirX: number; readonly dirY: number; readonly dirZ: number };

/** How far (m) along `ray` a cell's bars or walls stop it, from outside or from in it, at most `reach`. */
export function barsMet(cells: readonly Cell[], ray: Ray, reach: number): number {
  let met = reach;
  for (let at = 0; at < cells.length; at++) {
    const { box } = cells[at]!;
    let near = 0;
    let far = met;
    for (let axis = 0; axis < 3; axis++) {
      const eye = axis === 0 ? ray.eyeX : axis === 1 ? ray.eyeY : ray.eyeZ;
      const dir = axis === 0 ? ray.dirX : axis === 1 ? ray.dirY : ray.dirZ;
      const low = axis === 0 ? box.x0 : axis === 1 ? box.y0 : box.z0;
      const high = axis === 0 ? box.x1 : axis === 1 ? box.y1 : box.z1;
      if (Math.abs(dir) < 1e-9) {
        if (eye < low || eye > high) near = Infinity;
        continue;
      }
      const a = (low - eye) / dir;
      const b = (high - eye) / dir;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
    }
    if (near <= far) met = near > 0 ? near : far;
  }
  return met;
}
