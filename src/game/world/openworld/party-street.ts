import { once } from "../../kernel/scalar.ts";
import { PREFAB } from "../constants.ts";
import { PREFABS } from "../catalog.ts";
import { detAtan2 } from "../../kernel/physics-core.js";
import { giveSpots, OPEN_AIR, type Point, type Spot, standing } from "./open-air.ts";
import { LAYOUT } from "./openworld-constants.ts";
import { openWorldGeometry } from "./openworld-layout.ts";
import { PLACE_NAMES } from "./openworld-programme.ts";
import { buildRoadNetwork, HEADING, HEADING_COUNT, junctionIndex } from "./openworld-roads.ts";
import { PLACE_KIND, SECTOR, type Place } from "./walk-graph.ts";

/** A street the neighbors close for a party: its two lanes (`RoadNetwork`), its middle line along z, and how far the closed stretch goes. */
type PartyStreet = { lanes: readonly number[]; x: number; z0: number; z1: number };

/** The two short streets beside the park: no bus, no front door and no shop on them. By column of the grid, both from this row to the next. */
const COLUMNS = [1, 2] as const;
const ROW = 1;
export const PARTY_STREETS = COLUMNS.length;
/** Each street's party, as its place is called. */
const PARTY_NAMES = [PLACE_NAMES.partyNinth, PLACE_NAMES.partyEighth] as const;
/** The barriers stand this far (m) past the stop bar, clear of whoever crosses, this far apart at least. */
const PAST_STOP_BAR = 1;
const BARRIER_GAP = 0.25;

/** Where the guests stand: in rings of four, each facing another, on either side of the middle line, which stays free to walk along; so far (m) along the street from its middle, west of the line and east of it. */
const RINGS = { west: [-21.5, -13, -4, 4, 13, 21.5], east: [-17.5, -8.5, 8.5, 17.5], aside: 1.75, radius: 0.75 } as const;
/** They come to a ring from outside it, this far (m) from its middle. */
const ROUND = 1.4;
/** Everybody comes from the park's sidewalk through the gap between the two cars parked nearest the street's middle: the curb is this far (m) from the middle line, and the parked cars reach in to here. */
const CURB = LAYOUT.carriageway / 2 + 0.5;
const PAST_CARS = 3;

/** The place of the party in `street` of `PARTY_STREETS`, by its number among all: a point at the curb, and the spots in the street. Whoever is not a guest does not know of it (`STORY_PLACE_NAMES`). */
export function partyPlace(street: number): { place: Place; side: "east" | "west" } {
  const { x } = partyStreets()[street]!;
  // The park lies between the two streets.
  const toPark = x < 0 ? 1 : -1;
  const doorX = x + toPark * CURB;
  const depth = RINGS.west.at(-1)! - RINGS.west[0];
  const place: Place = { kind: PLACE_KIND.hangout, name: PARTY_NAMES[street]!, sector: SECTOR.recreation, style: "", storeys: 0, doorNode: -1, doorX, doorZ: 0, yaw: 0, x, z: 0, width: LAYOUT.carriageway, depth };
  const lead: Point[] = [[x + toPark * PAST_CARS, 0], [x, 0]];
  const ringsAt = (alongs: readonly number[], side: number): Spot[] => alongs.flatMap((along) => ringOf(x + side * RINGS.aside, along, [...lead, [x, along]]));
  giveSpots(place, [...ringsAt(RINGS.west, -1), ...ringsAt(RINGS.east, 1)]);
  return { place, side: toPark > 0 ? "west" : "east" };
}

/** Four round (x, z): two who face each other, then the other two. */
function ringOf(x: number, z: number, way: readonly Point[]): Spot[] {
  const out = RINGS.radius * Math.SQRT1_2;
  return ([[1, 1], [-1, -1], [1, -1], [-1, 1]] as const).map(([right, down]) => standing(x + right * out, z + down * out, detAtan2(-right, -down), OPEN_AIR.pair, [...way, [way.at(-1)![0], z + down * ROUND], [x + right * out, z + down * ROUND]]));
}

export const partyStreets = once((): readonly PartyStreet[] => {
  const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
  return COLUMNS.map((column) => {
    const north = junctionIndex(network, column, ROW);
    const south = junctionIndex(network, column, ROW + 1);
    const inward = network.stopBar + PAST_STOP_BAR;
    return { lanes: [north * HEADING_COUNT + HEADING.south, south * HEADING_COUNT + HEADING.north], x: network.junctionX[north]!, z0: network.junctionZ[north]! + inward, z1: network.junctionZ[south]! - inward };
  });
});

type BarrierProp = { prefab: typeof PREFAB.streetBarrier; x: number; z: number; yaw: number };

/** The barriers of `street` of `PARTY_STREETS`: a row from curb to curb at each end. */
function barriersOf(street: number): BarrierProp[] {
  const { x, z0, z1 } = partyStreets()[street]!;
  const count = Math.floor(LAYOUT.carriageway / (PREFABS[PREFAB.streetBarrier].size[2] + BARRIER_GAP));
  const step = LAYOUT.carriageway / count;
  return [z0, z1].flatMap((z) => Array.from({ length: count }, (_, at): BarrierProp => ({ prefab: PREFAB.streetBarrier, x: x - LAYOUT.carriageway / 2 + (at + 0.5) * step, z, yaw: Math.PI / 2 })));
}

/** Every street's barriers, for the course: there all along, taken away but for the days they are wanted. Street after street, as many each. */
export function barrierProps(): BarrierProp[] {
  return partyStreets().flatMap((_, street) => barriersOf(street));
}
