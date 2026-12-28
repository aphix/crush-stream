import type { Draft } from "./interior-draft.ts";
import { FURNISHING, NAVE, NAVE_WALL, PARTY_WALL, SIDE_FLOOR_Y, SHELL_WALL, STREET_SKIN, streetDoorways, STRIP_WALL, TURN } from "./interior-kinds.ts";
import { LINING, STRIP_FRONT } from "./interior-night-layouts.ts";

const { front: toStreet, right: toRight, back: toBack, left: toLeft } = TURN;

/** The pews' rows, a pitch (m) that keeps a walkable node of the aisle's half-metre grid before every row, and nearer the row behind it than the one ahead. */
const PEW_ROWS = 5;
const FIRST_PEW = 3.05;
const PEW_PITCH = 1.5;
/** A pew's middle is this far (m) off the middle aisle's line, which leaves the aisle 1.5 m. */
const PEW_ACROSS = 2.55;
const ALTAR_DEEP = 11.9;
/** Where the front's and the graveyard side's tall windows are in the facade's picture (m): the middle of each of its two bays. */
const FRONT_WINDOWS = [-4.13, 4.13] as const;
const SIDE_WINDOWS = [3.69, 11.06] as const;
/** The windows' sill over the floor, and how low the lanterns hang (m). */
const WINDOW_SILL = 4.1;
const LANTERN_LIFT = 3.8;
const PILLAR_ACROSS = 4.95;
/** The carpet between the pews (m). */
const CARPET_WIDE = 1.2;
const BLUE = 0x3f6fd8;
const RUBY = 0xd23c48;
const AMBER = 0xe8a53c;
const GREEN = 0x3f9a6a;
const CANDLE_LIGHT = 0xffc070;

/** The nave: pews either side of the aisle from the portal to the altar, the organ and the font on the graveyard side, where the light comes in colored. */
export function layoutChurch(d: Draft): void {
  for (let row = 0; row < PEW_ROWS; row++) for (const side of [-1, 1]) d.put("pew", 0, FIRST_PEW + row * PEW_PITCH, side * PEW_ACROSS, toBack);
  d.put("altar", 0, ALTAR_DEEP, 0, toStreet, { serves: true });
  d.put("rug", 0, 6.2, 0, toStreet, { width: CARPET_WIDE, depth: 9.6 });
  d.put("cross", 0, d.back - FURNISHING.cross.depth / 2, 0, toStreet, { lift: 3.4 });
  d.put("pulpit", 0, 11.2, -3.4, toStreet);
  for (const [deep, across] of [[13.9, -2.2], [13.9, 2.2]] as const) d.put("candleRack", 0, deep, across, toStreet, { tint: CANDLE_LIGHT });
  d.put("candleRack", 0, 1.6, NAVE.left + FURNISHING.candleRack.depth / 2 + 0.05, toRight, { tint: CANDLE_LIGHT });
  d.put("font", 0, 1.7, 2.9, toStreet);
  d.put("organ", 0, 7.4, d.half - FURNISHING.organ.depth / 2, toLeft);
  for (const deep of [2.3, 6.8, 11.3]) d.put("pillar", 0, deep, PILLAR_ACROSS, toStreet);
  for (const deep of [2.3, 5.3, 8.3, 11.3]) d.put("roofTruss", 0, deep, (NAVE.left + d.half) / 2, toStreet, { lift: d.topCeiling - d.floors[0]! - FURNISHING.roofTruss.height, width: d.half - NAVE.left });
  for (const [at, across] of FRONT_WINDOWS.entries()) d.put("stainedGlass", 0, d.front + FURNISHING.stainedGlass.depth / 2, across, toBack, { lift: WINDOW_SILL, tint: at === 0 ? BLUE : AMBER });
  for (const [at, deep] of SIDE_WINDOWS.entries()) d.put("stainedGlass", 0, deep, d.half - FURNISHING.stainedGlass.depth / 2, toLeft, { lift: WINDOW_SILL, tint: at === 0 ? RUBY : GREEN });
  const height = d.topCeiling - d.floors[0]! - LANTERN_LIFT;
  for (const deep of [3.8, 8.3, 12.6]) for (const across of [-2.55, 2.55]) d.put("lantern", 0, deep, across, toStreet, { lift: LANTERN_LIFT, height, tint: CANDLE_LIGHT });
  d.put("lantern", 0, 4.6, 6.6, toStreet, { lift: LANTERN_LIFT, height, tint: CANDLE_LIGHT });
}

/** The shelter's own wall against the nave's (m across, its middle), and the inner face of it. */
const SHELTER_EDGE = NAVE.left - NAVE_WALL;
const SHELTER_RIGHT = SHELTER_EDGE - STRIP_WALL;
/** The first bed's middle from the back wall and the beds' pitch (m): four along each wall, 0.7 m between the two rows. */
const FIRST_BED_OFF_BACK = 1.05;
const BED_PITCH = 2.08;
const BEDS_A_WALL = 4;
/** The mess table and its chairs' middles off it (m): those behind it stand against the nave's wall, and the other side is the way past to the beds. The first is far enough from the bench to get in behind the table. */
const MESS_TABLE = { deep: 3.74, long: 2, wide: 0.7, chairs: 0.7 } as const;
const MESS_CHAIRS = [3.08, 3.74, 4.4] as const;

/** The shelter beside the nave: along its wall a bench by the door, the mess table and the soup, and the beds in two rows behind. */
export function layoutShelter(d: Draft): void {
  const left = -d.half + LINING;
  const back = d.back - LINING;
  const whole = { deep0: STREET_SKIN, deep1: d.depth - STREET_SKIN, across0: -d.width / 2, across1: SHELTER_EDGE };
  d.slab(0, SIDE_FLOOR_Y, [], true, whole);
  d.slab(d.topCeiling, d.topCeiling + LINING, [], true, whole);
  d.crossWall(0, (STREET_SKIN + STRIP_FRONT) / 2, -d.width / 2, SHELTER_EDGE, streetDoorways(d.kind, d.width), true, STRIP_FRONT - STREET_SKIN);
  d.crossWall(0, back + (LINING + SHELL_WALL) / 2, -d.width / 2, SHELTER_EDGE, [], true, SHELL_WALL + LINING);
  d.spineWall(0, SHELTER_EDGE - STRIP_WALL / 2, STRIP_FRONT, back, [], true, STRIP_WALL);
  d.spineWall(0, left - (LINING + PARTY_WALL) / 2, STRIP_FRONT, back, [], true, PARTY_WALL + LINING);
  for (let bed = 0; bed < BEDS_A_WALL; bed++) {
    const deep = back - FIRST_BED_OFF_BACK - bed * BED_PITCH;
    d.put("singleBed", 0, deep, left + FURNISHING.singleBed.width / 2, toStreet);
    d.put("singleBed", 0, deep, SHELTER_RIGHT - FURNISHING.singleBed.width / 2, toStreet);
  }
  const table = SHELTER_RIGHT - FURNISHING.chair.depth / 2 - MESS_TABLE.chairs;
  d.put("table", 0, MESS_TABLE.deep, table, toLeft, { width: MESS_TABLE.long, depth: MESS_TABLE.wide });
  for (const deep of MESS_CHAIRS) for (const side of [-1, 1]) d.put("chair", 0, deep, table + side * MESS_TABLE.chairs, side === 1 ? toLeft : toRight);
  d.put("soupTable", 0, 5.45, SHELTER_RIGHT - FURNISHING.soupTable.depth / 2, toLeft);
  d.put("bench", 0, 1.35, SHELTER_RIGHT - FURNISHING.bench.depth / 2, toLeft);
  for (const deep of [2.4, 6.6, 11]) d.lamp(0, deep, (left + SHELTER_RIGHT) / 2);
}
