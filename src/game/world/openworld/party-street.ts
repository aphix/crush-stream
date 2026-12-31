import { once } from "../../kernel/scalar.ts";
import { PREFAB } from "../constants.ts";
import { PREFABS } from "../catalog.ts";
import { detAtan2 } from "../../kernel/physics-core.js";
import { giveSpots, OPEN_AIR, type Point, type Spot, standing } from "./open-air.ts";
import { LAYOUT } from "./openworld-constants.ts";
import { openWorldGeometry } from "./openworld-layout.ts";
import { PLACE_NAMES } from "./openworld-programme.ts";
import { buildRoadNetwork, HEADING, HEADING_COUNT, junctionIndex } from "./openworld-roads.ts";
import { PARTY_TABLE_TOP } from "../street-kit.ts";
import { PLACE_KIND, SECTOR, STAND_COLUMNS, type Place } from "./walk-graph.ts";

/** A street the neighbors close for a party: its two lanes (`RoadNetwork`), its middle line along z, and how far the closed stretch goes. */
type PartyStreet = { lanes: readonly number[]; x: number; z0: number; z1: number };

/** The short street west of the park, by column of the grid, from this row to the next: no bus, no front door and no shop on it. The one east of the park is not for closing: the trash truck stops there and the ice cream truck goes through. */
const COLUMN = 1;
const ROW = 1;
/** The barriers stand this far (m) past the stop bar, clear of whoever crosses, this far apart at least. */
const PAST_STOP_BAR = 1;
const BARRIER_GAP = 0.25;

/** Where the guests stand: in rings of four, each facing another, on either side of the middle line, which stays free to walk along; so far (m) along the street from its middle, west of the line and east of it. Two who face each other are near enough to talk, and nobody touches her neighbor. */
const RINGS = { west: [-21.5, -13, -4, 4, 13, 21.5], east: [-17.5, -8.5, 8.5, 17.5], aside: 1.75, radius: 0.64 } as const;
/** They come to a ring from outside it, this far (m) from its middle. */
const ROUND = 1.4;
/** Everybody comes from the park's sidewalk through the gap between the two cars parked nearest the street's middle, past the tree that stands before it: the curb is this far (m) from the middle line, the way in begins this far along it, goes between the cars here, and the parked cars reach in to here. */
const CURB = LAYOUT.carriageway / 2 + 0.5;
const WAY_IN_Z = -1;
const BETWEEN_CARS = { x: 5.35, z: -0.3 } as const;
const PAST_CARS = 3;
/** The grill and its cook's spot, north of the way in, and the tables, south of it, all on the park's side: from the middle line (m), then along the street. The cook has the parked cars behind him and the party before him. */
const GRILL = { x: 1.75, z: -3.6 } as const;
const COOK_X = 2.4;
const TABLES = { x: 2.2, z: [2.9, 4.72] } as const;
/** Whoever takes something off a table stands this far (m) from the table's middle, these along the two of them. */
const TAKES_FROM = 0.82;
/** Whoever takes from a table is at most this far (m) from its middle: before one of its ends. */
export const PARTY_TABLE_REACH = 1.24;
const TAKERS = { first: 2.35, apart: 0.75 } as const;
/** The cook's spot: the first after the rings'. */
export const COOK_SPOT = 4 * (RINGS.west.length + RINGS.east.length);

/** The party's place: a point at the curb, and the spots in the street. Whoever is not a guest does not know of it (`STORY_PLACE_NAMES`). */
export function partyPlace(): Place {
  const { x } = partyStreet();
  const depth = RINGS.west.at(-1)! - RINGS.west[0];
  const place: Place = { kind: PLACE_KIND.hangout, name: PLACE_NAMES.party, sector: SECTOR.recreation, style: "", storeys: 0, doorNode: -1, doorX: x + CURB, doorZ: WAY_IN_Z, yaw: 0, x, z: 0, width: LAYOUT.carriageway, depth };
  const between: Point = [x + BETWEEN_CARS.x, BETWEEN_CARS.z];
  const lead: Point[] = [between, [x + PAST_CARS, 0], [x, 0]];
  const ringsAt = (alongs: readonly number[], side: number): Spot[] => alongs.flatMap((along) => ringOf(x + side * RINGS.aside, along, [...lead, [x, along]]));
  const cook = standing(x + COOK_X, GRILL.z, -Math.PI / 2, 0, [between, [x + PAST_CARS, 0], [x + COOK_X, GRILL.z + 1]]);
  giveSpots(place, [...ringsAt(RINGS.west, -1), ...ringsAt(RINGS.east, 1), cook]);
  place.handouts = Float32Array.from(Array.from({ length: STAND_COLUMNS }, (_, at) => [x + TABLES.x - TAKES_FROM, TAKERS.first + at * TAKERS.apart, Math.PI / 2, PARTY_TABLE_TOP]).flat());
  return place;
}

/** Four round (x, z): two who face each other, then the other two. */
function ringOf(x: number, z: number, way: readonly Point[]): Spot[] {
  const out = RINGS.radius * Math.SQRT1_2;
  return ([[1, 1], [-1, -1], [1, -1], [-1, 1]] as const).map(([right, down]) => standing(x + right * out, z + down * out, detAtan2(-right, -down), OPEN_AIR.pair, [...way, [way.at(-1)![0], z + down * ROUND], [x + right * out, z + down * ROUND]]));
}

export const partyStreet = once((): PartyStreet => {
  const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
  const north = junctionIndex(network, COLUMN, ROW);
  const south = junctionIndex(network, COLUMN, ROW + 1);
  const inward = network.stopBar + PAST_STOP_BAR;
  return { lanes: [north * HEADING_COUNT + HEADING.south, south * HEADING_COUNT + HEADING.north], x: network.junctionX[north]!, z0: network.junctionZ[north]! + inward, z1: network.junctionZ[south]! - inward };
});

/** Where the speaker stands, at the park's curb (m from the street's middle), and how far along the street from it a ring dances. */
const SPEAKER = { x: 2.95, z: 13 } as const;
const DANCES_WITHIN = 5;

/** By spot of the street, 1 for one round the speaker. */
const BY_THE_SPEAKER = Uint8Array.from([...RINGS.west, ...RINGS.east].flatMap((along) => Array<number>(4).fill(Math.abs(along - SPEAKER.z) < DANCES_WITHIN ? 1 : 0)));

/** Whether whoever has spot `spot` of the street dances once she has eaten: those round the speaker do. It is asked in every frame of anybody in any room, one with no spot (-1) too. */
export function isByTheSpeaker(spot: number): boolean {
  return spot >= 0 && spot < BY_THE_SPEAKER.length && BY_THE_SPEAKER[spot] === 1;
}

/** The party's speaker, whose music is heard so far (m). */
export const partySpeaker = (): { x: number; z: number; reach: number } => ({ x: partyStreet().x + SPEAKER.x, z: SPEAKER.z, reach: 45 });

type PartyThing = { prefab: typeof PREFAB.partyGrill | typeof PREFAB.partyTable | typeof PREFAB.partySpeaker; x: number; z: number; yaw: number };

/** The party's grill, tables and speaker for the course, brought and taken away with the barriers: they are what stands out of a guest's way. */
export function partyThings(): PartyThing[] {
  const { x } = partyStreet();
  return [{ prefab: PREFAB.partyGrill, x: x + GRILL.x, z: GRILL.z, yaw: 0 }, ...TABLES.z.map((z): PartyThing => ({ prefab: PREFAB.partyTable, x: x + TABLES.x, z, yaw: 0 })), { prefab: PREFAB.partySpeaker, x: x + SPEAKER.x, z: SPEAKER.z, yaw: 0 }];
}

type BarrierProp = { prefab: typeof PREFAB.streetBarrier; x: number; z: number; yaw: number };

/** The street's barriers for the course, a row from curb to curb at each end: there all along, taken away but for the days they are wanted. */
export function barrierProps(): BarrierProp[] {
  const { x, z0, z1 } = partyStreet();
  const count = Math.floor(LAYOUT.carriageway / (PREFABS[PREFAB.streetBarrier].size[2] + BARRIER_GAP));
  const step = LAYOUT.carriageway / count;
  return [z0, z1].flatMap((z) => Array.from({ length: count }, (_, at): BarrierProp => ({ prefab: PREFAB.streetBarrier, x: x - LAYOUT.carriageway / 2 + (at + 0.5) * step, z, yaw: Math.PI / 2 })));
}
