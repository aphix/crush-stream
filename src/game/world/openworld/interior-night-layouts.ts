import type { Draft } from "./interior-draft.ts";
import { FURNISHING, PARTITION, PARTY_WALL, SHOPFRONT, SIDE_STRIP, sideDoorAcross, STREET_SKIN, STRIP_HOST_WALL, STRIP_WALL, TURN, type Rect, type Stairs } from "./interior-kinds.ts";

/*
 * The rooms of their own in the shops' buildings: a side door at the far end of the front, a stair in a strip along the party wall, and the room it leads to. Positions are plan metres, as in `interior-layouts.ts`.
 */
const { front: toStreet, right: toRight, back: toBack, left: toLeft } = TURN;

/** The strip's own wall, by the middle of it (m across): it stands against the building's. */
const STRIP_WALL_ACROSS = SIDE_STRIP.across + STRIP_HOST_WALL + STRIP_WALL / 2;
/** What the building draws of its own along the strip is lined this thick (m), so the two never share a plane. */
const LINING = 0.02;
/** The strip's street wall: its inner face stands `LINING` and a bit past the building's (m deep). */
const STRIP_FRONT = 0.35;
/** The floor inside the side door before the stair begins ends this deep (m). */
const LANDING = 1.25;

/** The strip across the plan, from its wall's shop side to the building's edge. */
const stripRect = (d: Draft, deep0: number, deep1: number): Rect => ({ deep0, deep1, across0: SIDE_STRIP.across, across1: d.width / 2 });

/** From the strip's party wall to the middle of a flight along it: half a flight's width (m). */
const LANE_CENTRE = LINING + 0.45;

/** The walls round the strip on its street level, as far as `end` deep: the street wall with the side door, the shop's side, the party wall's lining and the wall across its end. */
function wallInEntry(d: Draft, end: number): void {
  const [door] = SHOPFRONT.club;
  d.crossWall(d.street, (STREET_SKIN + STRIP_FRONT) / 2, SIDE_STRIP.across, d.width / 2, [{ ...door, centre: sideDoorAcross(d.width) }], true, STRIP_FRONT - STREET_SKIN);
  d.spineWall(d.street, STRIP_WALL_ACROSS, STRIP_FRONT, end, [], true, STRIP_WALL);
  d.spineWall(d.street, d.half - LINING / 2, STRIP_FRONT, end, [], true, LINING);
  d.crossWall(d.street, end + PARTITION / 2, SIDE_STRIP.across, d.width / 2, [], true);
}

/** The Pit's room: its front and back walls' inner faces (m deep), as far as the sunk ground under the garage is level, and how thick they are. */
const CLUB_FRONT = 2.7;
const CLUB_BACK = 12.6;
const CLUB_WALL = 0.2;
/** The bar's middle and length along the left wall, and where along it one is served: its end by the stair, clear of the stools (m). */
const CLUB_BAR = { deep: 6, across: -3.75, length: 6, serveAt: -2.2 } as const;
const CLUB_STOOLS = [5.2, 6.05, 6.9, 7.75, 8.6] as const;
const CLUB_BOOTHS = [9.05, 11.35] as const;
const CLUB_BOOTH_ACROSS = 4.3;
/** The middle of the dance floor, the decks and the name over them (m across). */
const CLUB_MIDDLE = 0.3;
/** The speakers stand this far either side of the decks (m): the DJ walks in between. */
const CLUB_SPEAKER_OFF = 2.3;
const VIOLET = 0x8a3cff;
const MAGENTA = 0xff2fb0;
const CYAN = 0x22c8ff;
const AMBER = 0xff9a3c;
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

/** The Pit, under the garage: the bar down the left wall, the dance floor before the decks at the back, booths on the right, and by the stair the restrooms' doors and a cash machine. */
export function layoutClub(d: Draft): void {
  d.street = 1;
  const { flight, well } = layoutClubShell(d);
  d.inner = { deep: flight.deep0 + 0.4, across: flight.across, well };
  for (const deep of [4.6, 7.4]) d.put("backShelf", 0, deep, -d.half + FURNISHING.backShelf.depth / 2, toRight, { width: 2.7 });
  d.put("counter", 0, CLUB_BAR.deep, CLUB_BAR.across, toRight, { width: CLUB_BAR.length, serves: true, serveAt: CLUB_BAR.serveAt });
  d.put("neonTube", 0, CLUB_BAR.deep, CLUB_BAR.across + 0.4, toRight, { lift: 0.92, tint: MAGENTA });
  for (const deep of CLUB_STOOLS) d.put("stool", 0, deep, -2.95, toLeft);
  d.put("danceFloor", 0, 8.3, CLUB_MIDDLE, toStreet);
  d.put("djBooth", 0, 11.35, CLUB_MIDDLE, toStreet);
  for (const side of [-1, 1]) d.put("speaker", 0, CLUB_BACK - FURNISHING.speaker.depth / 2 - 0.08, CLUB_MIDDLE + side * CLUB_SPEAKER_OFF, toStreet);
  d.put("brickwork", 0, CLUB_BACK - FURNISHING.brickwork.depth / 2, CLUB_MIDDLE, toStreet);
  d.put("neonName", 0, CLUB_BACK - 0.07, CLUB_MIDDLE, toStreet, { lift: 2.55, tint: MAGENTA });
  for (const deep of CLUB_BOOTHS) {
    d.put("table", 0, deep, CLUB_BOOTH_ACROSS, toStreet);
    d.put("bench", 0, deep - 0.8, CLUB_BOOTH_ACROSS, toBack);
    d.put("bench", 0, deep + 0.8, CLUB_BOOTH_ACROSS, toStreet);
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
