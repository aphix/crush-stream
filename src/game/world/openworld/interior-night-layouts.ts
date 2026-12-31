import { flightHead, type Draft } from "./interior-draft.ts";
import { CARD_ROOM, FURNISHING, PARLOR_CEILING, PARTITION, PARTY_WALL, PICTURE_LIFT, SHELL_WALL, SIDE_FLOOR_Y, SIDE_STRIP, STREET_SKIN, streetDoorways, STRIP_HOST_WALL, STRIP_WALL, TURN, type Rect, type Stairs } from "./interior-kinds.ts";
import { doorway, LOW_TABLE, SIDE_STAIR_FOOT as LANDING } from "./interior-layouts.ts";

/*
 * The rooms of their own in the shops' buildings: a side door at the far end of the front, a stair in a strip along the party wall, and the room it leads to. Positions are plan metres, as in `interior-layouts.ts`.
 */
const { front: toStreet, right: toRight, back: toBack, left: toLeft } = TURN;

/** The strip's own wall, by the middle of it (m across): it stands against the building's. */
const STRIP_WALL_ACROSS = SIDE_STRIP.across + STRIP_HOST_WALL + STRIP_WALL / 2;
/** What the building draws of its own along the strip is lined this thick (m), so the two never share a plane. */
export const LINING = 0.02;
/** The strip's street wall: its inner face stands `LINING` and a bit past the building's (m deep). */
export const STRIP_FRONT = 0.35;
/** The strip across the plan, from its wall's shop side to the building's edge. */
const stripRect = (d: Draft, deep0: number, deep1: number): Rect => ({ deep0, deep1, across0: SIDE_STRIP.across, across1: d.width / 2 });

/** From the strip's party wall to the middle of a flight along it: half a flight's width (m). */
const LANE_CENTRE = LINING + 0.45;

/** The walls round the strip on its street level, as far as `end` deep: the street wall with the side door, the shop's side, the party wall's lining and the wall across its end. */
function wallInEntry(d: Draft, end: number): void {
  d.crossWall(d.street, (STREET_SKIN + STRIP_FRONT) / 2, SIDE_STRIP.across, d.width / 2, streetDoorways(d.kind, d.width), true, STRIP_FRONT - STREET_SKIN);
  d.spineWall(d.street, STRIP_WALL_ACROSS, STRIP_FRONT, end, [], true, STRIP_WALL);
  d.spineWall(d.street, d.half - LINING / 2, STRIP_FRONT, end, [], true, LINING);
  d.crossWall(d.street, end + PARTITION / 2, SIDE_STRIP.across, d.width / 2, [], true);
}

/** The card room's table, how far a player's chair stands off its two long sides and its ends (m), and the bar at the end away from the door, with the floor before it left free. */
const CARD_TABLE = { deep: 13.3, across: 2.7, sides: 0.8, ends: 1.46 } as const;
const CARD_CHAIRS = [-0.66, 0, 0.66] as const;
const CARD_BAR = { deep: 13.2, across: -1.6, length: 2.2 } as const;
const CARD_LIGHT = 0xffd08a;

/** The card room behind the laundry: a bare passage from the steel door along the party wall, and at its end a long table under two low lamps, and a small bar. */
export function layoutCards(d: Draft): void {
  const end = d.back - LINING;
  const { deep: front, left } = CARD_ROOM;
  for (const rect of [stripRect(d, STREET_SKIN, front), { deep0: front, deep1: d.depth - STREET_SKIN, across0: left, across1: d.width / 2 }]) {
    d.slab(0, SIDE_FLOOR_Y, [], true, rect);
    d.slab(d.topCeiling, d.topCeiling + LINING, [], true, rect);
  }
  d.crossWall(0, (STREET_SKIN + STRIP_FRONT) / 2, SIDE_STRIP.across, d.width / 2, streetDoorways(d.kind, d.width), true, STRIP_FRONT - STREET_SKIN);
  d.spineWall(0, STRIP_WALL_ACROSS, STRIP_FRONT, front + STRIP_WALL, [], true, STRIP_WALL);
  d.spineWall(0, d.half - LINING / 2, STRIP_FRONT, end, [], true, LINING);
  d.crossWall(0, front + STRIP_WALL / 2, left, STRIP_WALL_ACROSS, [], true, STRIP_WALL);
  d.spineWall(0, left + STRIP_WALL / 2, front, end, [], true, STRIP_WALL);
  d.crossWall(0, end + (LINING + SHELL_WALL) / 2, left, d.width / 2, [], true, SHELL_WALL + LINING);
  d.put("cardTable", 0, CARD_TABLE.deep, CARD_TABLE.across, toStreet);
  for (const side of [-1, 1]) {
    for (const along of CARD_CHAIRS) d.put("chair", 0, CARD_TABLE.deep + side * CARD_TABLE.sides, CARD_TABLE.across + along, side === 1 ? toStreet : toBack);
    d.put("chair", 0, CARD_TABLE.deep, CARD_TABLE.across + side * CARD_TABLE.ends, side === 1 ? toLeft : toRight);
    d.put("lamp", 0, CARD_TABLE.deep, CARD_TABLE.across + side * 0.5, toStreet, { lift: 2, tint: CARD_LIGHT });
  }
  d.put("counter", 0, CARD_BAR.deep, CARD_BAR.across, toRight, { width: CARD_BAR.length, serves: true });
  d.lamp(0, 1, d.half - LANE_CENTRE);
  d.lamp(0, 7, d.half - LANE_CENTRE);
}

/** The Pit's room: its front and back walls' inner faces (m deep), as far as the sunk ground under the garage is level, and how thick they are. */
const CLUB_FRONT = 2.7;
const CLUB_BACK = 12.6;
const CLUB_WALL = 0.2;
/** The bar's middle and length along the left wall, and where along it one is served: its end by the stair, clear of the stools (m). */
const CLUB_BAR = { deep: 6, across: -3.75, length: 6, serveAt: -2.2 } as const;
const CLUB_STOOLS = [5.2, 6.05, 6.9, 7.75, 8.6] as const;
const CLUB_BOOTHS = [8.95, 10.95] as const;
const CLUB_BOOTH_ACROSS = 4.5;
/** A booth's benches stand this far either side of its table, and the table is this deep (m). */
const CLUB_BENCH_OFF = 0.7;
const CLUB_TABLE_DEEP = 0.5;
/** The middle of the dance floor, the decks and the name over them (m across). */
const CLUB_MIDDLE = 0.3;
/** The speakers stand this far either side of the decks (m): the DJ walks in between. */
const CLUB_SPEAKER_OFF = 2.3;
export const VIOLET = 0x8a3cff;
export const MAGENTA = 0xff2fb0;
export const CYAN = 0x22c8ff;
export const AMBER = 0xff9a3c;
const RED = 0xff3040;

/** The stair down to the club, the hole it leaves in the floor over it, and the club's shell. */
function layoutClubShell(d: Draft): { flight: Stairs; well: Rect } {
  const flight = d.stairsEndingAt(0, LANDING, d.half - LANE_CENTRE, -1);
  const well = stripRect(d, LANDING, d.stairwell(flight).deep1);
  const under = { deep0: STREET_SKIN, deep1: CLUB_BACK + CLUB_WALL, across0: -d.width / 2, across1: d.width / 2 };
  d.slab(d.floors[0]! - CLUB_WALL, d.floors[0]!, [], false, under);
  d.slab(d.ceilingOf(0), d.floors[1]!, [well], true, under);
  d.slab(d.topCeiling, d.topCeiling + CLUB_WALL, [], true, stripRect(d, STREET_SKIN, well.deep1 + PARTITION));
  wallInEntry(d, well.deep1);
  d.crossWall(0, CLUB_FRONT - CLUB_WALL / 2, -d.half, STRIP_WALL_ACROSS, [], false, CLUB_WALL);
  d.crossWall(0, CLUB_BACK + CLUB_WALL / 2, -d.half, d.half, [], false, CLUB_WALL);
  for (const side of [-1, 1]) d.spineWall(0, side * (d.width / 2 - PARTY_WALL / 2), STRIP_FRONT, CLUB_BACK + CLUB_WALL, [], false, PARTY_WALL);
  d.spineWall(0, STRIP_WALL_ACROSS, STRIP_FRONT, flight.deep0, [], false, STRIP_WALL);
  return { flight, well };
}

/** The parlor's own walls stand this far (m) inside the building's, clear of the drapes over its windows, and are this thick. */
const PARLOR_WALLS = 0.045;
const PARLOR_WALL = 0.03;
/** The building's inner faces of the street and back walls (m from the plan's ends). */
const BUILDING_WALL = 0.32;
/** What stands over the landing's floor (m) under it. */
const LANDING_SLAB = 0.18;
/** The two rings of sofas: how deep their tables stand, how far across each, and from a table to its sofas (m): there is room to walk between it and the front one. */
const SALON = { deep: 2.92, across: [-2.6, 0.85], sofa: 1.5, armchairs: [-4.45, 2.7] } as const;
const PARLOR_BAR = { deep: 8.3, across: -3.5, length: 3.2, serveAt: -1 } as const;
const PARLOR_DESK = { deep: 8.8, across: 2.6 } as const;
/** The corridor behind the salon: the wall it opens in, its middle and half its width between the side walls' middles, and where its doors are (m). */
const CORRIDOR = { wall: 10.4, across: 0.3, half: 0.85, doors: [11.2, 12.45, 13.7] } as const;
const GOLD_LIGHT = 0xffc070;
const SHADE_LIGHT = 0xff8a4a;

/** The stair up from the side door, the parlor's floor with the hole it comes through, its walls and its ceiling. */
function layoutParlorShell(d: Draft): { flight: Stairs; well: Rect } {
  const flight = d.stairsUp(0, LANDING, d.half - LANE_CENTRE, 1);
  const well = d.stairwell(flight);
  const head = flightHead(flight);
  const end = head + 0.2;
  d.slab(SIDE_FLOOR_Y - LANDING_SLAB, SIDE_FLOOR_Y, [], true, stripRect(d, STREET_SKIN, end + PARTITION));
  wallInEntry(d, end);
  const front = BUILDING_WALL + PARLOR_WALLS;
  const side = d.half - PARLOR_WALLS;
  const whole = { deep0: front, deep1: d.depth - front, across0: -side, across1: side };
  d.slab(d.ceilingOf(0), d.floors[1]!, [well], false, whole);
  d.slab(d.topCeiling, d.topCeiling + PARLOR_CEILING, [], false, whole);
  for (const deep of [front + PARLOR_WALL / 2, d.depth - front - PARLOR_WALL / 2]) d.crossWall(1, deep, -side, side, [], false, PARLOR_WALL);
  for (const end of [-1, 1]) d.spineWall(1, end * (side - PARLOR_WALL / 2), front, d.depth - front, [], false, PARLOR_WALL);
  d.spineWall(1, STRIP_WALL_ACROSS, front, head, [], false, STRIP_WALL);
  return { flight, well };
}

/** The salon at the front: two rings of sofas under a chandelier, a piano by the stair's wall, drapes and pictures. */
function layoutSalon(d: Draft): void {
  const level = d.room;
  const inside = d.half - PARLOR_WALLS - PARLOR_WALL;
  const front = BUILDING_WALL + PARLOR_WALLS + PARLOR_WALL;
  for (const across of SALON.across) {
    d.put("rug", level, SALON.deep, across, toStreet);
    d.put("table", level, SALON.deep, across, toStreet, LOW_TABLE);
    d.put("sofa", level, SALON.deep - SALON.sofa, across, toBack);
    d.put("sofa", level, SALON.deep + SALON.sofa, across, toStreet);
  }
  d.put("armchair", level, SALON.deep, SALON.armchairs[0], toRight);
  d.put("armchair", level, SALON.deep, SALON.armchairs[1], toLeft);
  d.put("chandelier", level, SALON.deep, -0.8, toStreet, { lift: d.topCeiling - d.floors[level]! - FURNISHING.chandelier.height, tint: GOLD_LIGHT });
  d.put("piano", level, 5.65, SIDE_STRIP.across + STRIP_HOST_WALL - FURNISHING.piano.depth / 2 - 0.02, toLeft);
  d.put("chair", level, 5.65, 3.05, toRight);
  for (const across of [-3.4, -0.8, 1.8]) d.put("drape", level, front + FURNISHING.drape.depth / 2, across, toBack);
  for (const [deep, across] of [[0.85, -4.8], [0.85, 3.75], [6.1, -4.8]] as const) d.put("fringeLamp", level, deep, across, toStreet, { tint: SHADE_LIGHT });
  d.put("picture", level, 4.6, -inside + FURNISHING.picture.depth / 2, toRight, { lift: PICTURE_LIFT });
}

/** The corridor behind the salon: three numbered doors on each side of a runner, shut for good. */
function layoutCorridor(d: Draft): void {
  const level = d.room;
  const inside = d.half - PARLOR_WALLS;
  const end = d.depth - BUILDING_WALL - PARLOR_WALLS - PARLOR_WALL;
  d.crossWall(level, CORRIDOR.wall, -inside, inside, [doorway(CORRIDOR.across, 1.4)]);
  for (const side of [-1, 1]) {
    d.spineWall(level, CORRIDOR.across + side * CORRIDOR.half, CORRIDOR.wall + PARTITION / 2, end);
    const face = CORRIDOR.across + side * (CORRIDOR.half - PARTITION / 2);
    const facing = side === 1 ? toLeft : toRight;
    for (const [at, deep] of CORRIDOR.doors.entries()) d.put("roomDoor", level, deep, face - (side * FURNISHING.roomDoor.depth) / 2, facing, { label: `${2 * at + (side === 1 ? 2 : 1)}` });
    for (const deep of [11.83, 13.08]) d.put("sconce", level, deep, face - (side * FURNISHING.sconce.depth) / 2, facing, { lift: 1.65, tint: SHADE_LIGHT });
    d.put("picture", level, CORRIDOR.wall - PARTITION / 2 - FURNISHING.picture.depth / 2, CORRIDOR.across + side * 2.55, toStreet, { lift: PICTURE_LIFT });
  }
  d.put("rug", level, (CORRIDOR.wall + end) / 2, CORRIDOR.across, toStreet, { width: 1, depth: 3.4 });
  d.put("drape", level, end - FURNISHING.drape.depth / 2, CORRIDOR.across, toStreet, { width: 1.5 });
}

/** The parlor over the barber's: up the stair to the reception desk, a small bar on the left wall, the salon at the front and the corridor at the back. */
export function layoutParlor(d: Draft): void {
  d.room = 1;
  const { flight, well } = layoutParlorShell(d);
  d.inner = { deep: flightHead(flight) + 0.4, across: flight.across, well };
  layoutSalon(d);
  d.put("reception", 1, PARLOR_DESK.deep, PARLOR_DESK.across, toRight);
  d.put("counter", 1, PARLOR_BAR.deep, PARLOR_BAR.across, toRight, { width: PARLOR_BAR.length, serves: true, serveAt: PARLOR_BAR.serveAt });
  d.put("backShelf", 1, PARLOR_BAR.deep + 0.3, -d.half + PARLOR_WALLS + PARLOR_WALL + FURNISHING.backShelf.depth / 2, toRight, { width: 2.45 });
  for (const deep of [8.7, 9.5]) d.put("stool", 1, deep, PARLOR_BAR.across + 0.93, toLeft);
  layoutCorridor(d);
  d.put("lamp", 0, LANDING, flight.across, toStreet, { lift: 2.9, tint: SHADE_LIGHT });
  for (const [deep, across] of [[8.2, -0.6], [8.6, 4.3]] as const) d.lamp(1, deep, across);
}

/** The Pit, under the garage: the bar down the left wall, the dance floor before the decks at the back, booths on the right, and by the stair the restrooms' doors and a cash machine. */
export function layoutClub(d: Draft): void {
  d.street = 1;
  const { flight, well } = layoutClubShell(d);
  d.inner = { deep: flight.deep0 + 0.4, across: flight.across, well };
  for (const deep of [4.6, 7.4]) d.put("backShelf", 0, deep, -d.half + FURNISHING.backShelf.depth / 2, toRight, { width: 2.7 });
  d.put("counter", 0, CLUB_BAR.deep, CLUB_BAR.across, toRight, { width: CLUB_BAR.length, serves: true, serveAt: CLUB_BAR.serveAt });
  d.put("neonTube", 0, CLUB_BAR.deep, CLUB_BAR.across + 0.4, toRight, { lift: 0.92, tint: MAGENTA });
  for (const deep of CLUB_STOOLS) d.put("stool", 0, deep, -2.82, toLeft);
  d.put("danceFloor", 0, 8.3, CLUB_MIDDLE, toStreet);
  d.put("djBooth", 0, 11.35, CLUB_MIDDLE, toStreet);
  for (const side of [-1, 1]) d.put("speaker", 0, CLUB_BACK - FURNISHING.speaker.depth / 2 - 0.08, CLUB_MIDDLE + side * CLUB_SPEAKER_OFF, toStreet);
  d.put("brickwork", 0, CLUB_BACK - FURNISHING.brickwork.depth / 2, CLUB_MIDDLE, toStreet);
  d.put("neonName", 0, CLUB_BACK - 0.07, CLUB_MIDDLE, toStreet, { lift: 2.52, tint: MAGENTA, label: "THE PIT" });
  for (const deep of CLUB_BOOTHS) {
    d.put("table", 0, deep, CLUB_BOOTH_ACROSS, toStreet, { width: FURNISHING.bench.width, depth: CLUB_TABLE_DEEP });
    d.put("bench", 0, deep - CLUB_BENCH_OFF, CLUB_BOOTH_ACROSS, toBack);
    d.put("bench", 0, deep + CLUB_BENCH_OFF, CLUB_BOOTH_ACROSS, toStreet);
    d.spotlight(0, deep, CLUB_BOOTH_ACROSS, RED);
  }
  for (const across of [0.4, 1.7]) d.put("wallDoor", 0, CLUB_FRONT + FURNISHING.wallDoor.depth / 2, across, toBack);
  d.put("cashMachine", 0, 5.4, SIDE_STRIP.across - FURNISHING.cashMachine.depth / 2, toLeft);
  for (const across of [-1.9, 3.1]) d.put("pipes", 0, 7.6, across, toRight, { lift: 3.45 });
  for (const deep of [4, 6.4, 8.6]) d.spotlight(0, deep, -4.2, AMBER);
  for (const [deep, across, tint] of [[6.9, -1.2, VIOLET], [6.9, 1.8, CYAN], [9.7, -1.2, CYAN], [9.7, 1.8, MAGENTA], [11.9, CLUB_MIDDLE, VIOLET]] as const) d.spotlight(0, deep, across, tint);
  d.spotlight(0, 4, 1.1, CYAN);
  d.spotlight(0, 7.6, 3.4, VIOLET);
  d.spotlight(1, LANDING, flight.across, MAGENTA);
  d.spotlight(0, 5, flight.across, VIOLET);
}
