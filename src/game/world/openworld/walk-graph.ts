import type { Cell } from "./openworld-cells.ts";
import type { RoofSolids, WayUp } from "./openworld-ways-up.ts";

export const PLACE_KIND = { home: 0, work: 1, food: 2, shop: 3, hangout: 4, hide: 5, transit: 6 } as const;
export type PlaceKind = (typeof PLACE_KIND)[keyof typeof PLACE_KIND];

/** Pedestrian paths as CSR arrays: node n's edges are `edgeTo[edgeStart[n] .. edgeStart[n + 1]]`; `edgeCrossing` marks a zebra crossing. */
export type WalkGraph = {
  nodeX: Float32Array;
  nodeZ: Float32Array;
  edgeStart: Int32Array;
  edgeTo: Int32Array;
  edgeLength: Float32Array;
  edgeCrossing: Uint8Array;
};

/** What a place's trade is called: `Place.sector`, one spelling for every file that reads or writes it. */
export const SECTOR = {
  retail: "retail",
  services: "services",
  food: "food",
  cafe: "cafe",
  office: "office",
  nightlife: "nightlife",
  auto: "auto",
  grocery: "grocery",
  recreation: "recreation",
  hideout: "hideout",
  transit: "transit",
  residential: "residential",
  worship: "worship",
  police: "police",
  education: "education",
  burial: "burial",
  // Tenants: an artist's studio, the club, the card room, the house with the red lamp, the shelter.
  art: "art",
  club: "club",
  cards: "cardRoom",
  redLamp: "redLamp",
  shelter: "shelter",
  works: "works",
} as const;

/** Which interior a place has: one builder per kind, all from one shared furniture kit. */
export type InteriorKind = "rowhome" | "coffee" | "bar" | "office" | "store" | "school" | "station" | "laundry" | "barber" | "pizza" | "garage" | "club" | "parlor" | "market" | "church" | "shelter" | "lofts" | "cards";

/** The ways up onto a roof: a ladder on the wall, a fire escape (a ladder with an iron landing at every upper floor), and a ladder in a house's top room up through its roof hatch. */
export const WAY = { ladder: 0, escape: 1, hatch: 2 } as const;
export type WayKind = (typeof WAY)[keyof typeof WAY];

/** Floats per seat in `Place.seats`: x, z (world m, the seat's centre), yaw (the way a sitter faces, as a walking civilian's yaw: atan2(dirX, dirZ)), height (world y of the seat's top). */
export const SEAT_STRIDE = 4;
/** Floats per seat in `Place.tables`, a row a seat: how far ahead of the seat's centre a plate stands on the table, desk or counter before it (m; 0: there is none), that table's top and the floor under it (world y), and which of the place's tables or desks it is (from 1; 0: none, or a counter, which has nobody across it). */
export const TABLE = { ahead: 0, top: 1, floor: 2, id: 3 } as const;
export const TABLE_STRIDE = 4;
/** Floats per sleeper's place in `Place.beds`: x, z (world m, the middle of where the sleeper lies), yaw (from the pillow to the foot), the mattress's top and the floor under the bed (world y). */
export const BED_STRIDE = 5;
/** Floats per spot in `Place.roofSpots`: x, z, yaw (as a seat's), the seat's top (0: she stands) and the roof (world y). */
export const ROOF_SPOT_STRIDE = 5;
/** Floats per spot in `Place.counter`: x, z, yaw (as a seat's), counter-top height (world y). */
export const COUNTER_STRIDE = 4;
/** Floats per node in `Place.aisle`: x, z (world m), the index of the node it is reached from (-1 for the first), and the heading from it to that node (a walking civilian's yaw; 0 for the first, or `NO_SHORTCUTS`). */
export const AISLE_STRIDE = 4;
/** As the first node's heading: spots near each other here have something solid between them, so every walk keeps to the aisle. */
export const NO_SHORTCUTS = 1;
/** Floats of `Place.stair`: x, z and height (world m) of its street end, then of the end in the room. */
export const STAIR_ENDS = { streetX: 0, streetZ: 1, streetY: 2, roomX: 3, roomZ: 4, roomY: 5 } as const;
/**
 * Standing spots of a venue with a counter (`Place.standSpots`), for those who have no seat: `STAND_COLUMNS` buying lanes where those who stop to buy without a spot of their own stand (along the counter's front, then further back),
 * `STAND_SPOTS` for customers behind them and `CLERK_SPOTS` for staff along the clerk's side, `STAND_SPACING` m apart in rows `STAND_ROW_DEPTH` m deep, every one clear of the room's walls and furniture. Customers' and clerks' spots number
 * after the venue's seats in the same owner table: one holder to each.
 */
export const STAND_SPOTS = 10;
export const CLERK_SPOTS = 3;
export const STAND_COLUMNS = 5;
export const STAND_SPACING = 0.8;
export const STAND_ROW_DEPTH = 0.8;

/** A lot people go to: its door is `doorNode` on the walk graph; `style` names its facade, `sector` its trade. */
export type Place = {
  kind: PlaceKind;
  name: string;
  doorNode: number;
  doorX: number;
  doorZ: number;
  yaw: number;
  x: number;
  z: number;
  width: number;
  depth: number;
  storeys: number;
  style: string;
  sector: string;
  interior?: InteriorKind;
  /** Every seat of the interior (and a stoop's): `SEAT_STRIDE` floats each, in a stable order that is a seat's identity. A place with no room (`openAir`) or on a roof: every spot of it, a height of 0 for one to stand at. */
  seats?: Float32Array;
  /** The seats of its rooms as the player takes them, a row for every way in (`SEAT` in `street-seats.ts`). The brain never reads them. */
  sits?: Float32Array;
  /** A place in the open, with no room: what each of its spots is like (`OPEN_AIR` bits). Its `aisle` leads to them from its point on the walk graph. */
  openAir?: Uint8Array;
  /** With `openAir`: the nodes of the walk graph by the four kerb spaces its visitors' cars take (`residentSpotAt`), in their order. */
  kerbNodes?: Int32Array;
  /** With `openAir`: the kerb spaces that belong to it; its visitors' cars stand in those, not in the nearest. */
  spaces?: readonly number[];
  /** What each seat has before it: `TABLE_STRIDE` floats a seat, in the seats' order. */
  tables?: Float32Array;
  /** How many of the leading seats are on the stoop (a home's front steps); the rest are indoors. */
  stoopSeats?: number;
  /** The seats (of `seats`) of the sofa before a home's TV, one side after the other. */
  sofa?: Uint16Array;
  /** Every sleeper's place in the interior's beds: `BED_STRIDE` floats each, a double bed's two side by side, in a stable order that is a place's identity. */
  beds?: Float32Array;
  /** It is on a rowhome's roof: its door is the house's own, at the top of the house's stoop. */
  onRowhomeRoof?: boolean;
  /** Two spots, `COUNTER_STRIDE` floats each: where a customer stands to buy, then where the clerk stands. */
  counter?: Float32Array;
  /** Without one: where guests stop on their way in to be handed something off a table (`STAND_COLUMNS` spots, `COUNTER_STRIDE` floats each, the height its top). */
  handouts?: Float32Array;
  /** With a counter: its buying lanes, then customers' standing spots, then clerks' (`counterStandSpots` counts), as world x, z pairs. */
  standSpots?: Float32Array;
  /** Staff spots away from the counter (`COUNTER_STRIDE` floats each: a DJ's at the decks), held by the first of the clerks. */
  posts?: Float32Array;
  /** A room of its own in another place's building: the stair between its street door and its floor (`STAIR_ENDS`). */
  stair?: Float32Array;
  /** With `host` and an interior: the storeys of that building, which its floor and stair are laid for. */
  hostStoreys?: number;
  /** A building with a second street door, at the far end of its front, to a room of its own inside it (`SIDE_DOORWAY`). */
  sideDoor?: boolean;
  /** An artist's house: its top front room is a studio, and its `posts` the spot at the easel. */
  studio?: boolean;
  /** The ground-floor room's walkable floor as a tree from just inside the street door (`AISLE_STRIDE` floats a node, the door's first): where a customer walks between the door, the counter and her spot. Absent: nobody is walked inside. */
  aisle?: Float32Array;
  /** The `aisle` nodes a customer stands at when every seat and standing spot is taken: on the customers' side of the counter, clear of the furniture, a metre apart. */
  standRoom?: Uint16Array;
  /** Its building's sides with no building against them (`OPEN_SIDE` bits), whose facade shows windows a room behind must look out of. Absent: none. */
  openSides?: number;
  /** A rowhome with a back door, down steps into its yard: nothing is built against its back wall. Absent: that wall is whole, inside and out. */
  backDoor?: boolean;
  /** The side of a rowhome's back wall its rear wing stands against (the sign of `across`), which has no window as high as the wing goes. Absent: no wing. */
  wing?: 1 | -1;
  /** Where those of the house who are up on its roof sit or stand (`ROOF_SPOT_STRIDE`): a house with a ladder through its hatch, or the place on its roof if it has one. */
  roofSpots?: Float32Array;
  /** With `roofSpots`: the ways to them over the roof as a tree from its hatch, as `aisle` has a room's. */
  roofWays?: Float32Array;
  /** The police station's holding cells. */
  cells?: readonly Cell[];
  /** How its roof is reached (`WAY`). Absent: it is not. */
  wayUp?: WayKind;
  /** Game hours the place is open, [from, to); `to` below `from` wraps past midnight. Absent: always open. */
  hours?: readonly [from: number, to: number];
  /** The place whose building it is in, by number: a flat over a shop, a cellar, a back room, with a door of its own beside the building's. Its footprint is the building's, and nothing is drawn or solid for it. */
  host?: number;
  /** Which floor of that building it is on (0 the ground floor, under 0 the cellar). */
  level?: number;
};

/**
 * `place` at `doorNode` with every field present (an absent one undefined) in one order: the map's places share one hidden class,
 * so a hot loop's reads of their numbers stay unboxed (built by conditional spreads they came in nine shapes, and a scan allocated per read).
 */
export function placeRecord(place: Place, doorNode: number): Place {
  return {
    kind: place.kind,
    name: place.name,
    doorNode,
    doorX: place.doorX,
    doorZ: place.doorZ,
    yaw: place.yaw,
    x: place.x,
    z: place.z,
    width: place.width,
    depth: place.depth,
    storeys: place.storeys,
    style: place.style,
    sector: place.sector,
    interior: place.interior,
    seats: place.seats,
    sits: place.sits,
    openAir: place.openAir,
    kerbNodes: undefined,
    spaces: place.spaces,
    tables: place.tables,
    stoopSeats: place.stoopSeats,
    sofa: place.sofa,
    beds: place.beds,
    onRowhomeRoof: place.onRowhomeRoof,
    counter: place.counter,
    handouts: place.handouts,
    aisle: place.aisle,
    standRoom: place.standRoom,
    standSpots: place.standSpots,
    posts: place.posts,
    stair: place.stair,
    hostStoreys: place.hostStoreys,
    sideDoor: place.sideDoor,
    studio: place.studio,
    openSides: place.openSides,
    backDoor: place.backDoor,
    wing: place.wing,
    wayUp: place.wayUp,
    roofSpots: place.roofSpots,
    roofWays: place.roofWays,
    cells: place.cells,
    hours: place.hours,
    host: place.host,
    level: place.level,
  };
}

/** `halfX`, `halfZ`: half the playable area's side along x and along z (m). Places with `doorNode = -1` lie beyond the walls; `portals` are the nodes where their residents enter and leave. `bins`, `benches`, `posts` (street lamps): where the street's and the park's stand (x, z pairs; absent: it has none). `sniffed`: the lamps, the street trees and the hydrants, which a dog on a leash stops at. `screens`: the shelter's glass and the café sets, which no neighbor pushes anybody through (`street-screens.ts`). `roofs`, `ways`: the roofs with what stands on them, and the ways up onto them (absent: it has none). */
/** The middles of the streets: x of those that run north to south, z of the others, each from the least. */
export type StreetLines = { x: readonly number[]; z: readonly number[] };

/** `streets`: absent on a map with no blocks. */
export type OpenWorldMap = { streets?: StreetLines; graph: WalkGraph; places: readonly Place[]; portals: Int32Array; halfX: number; halfZ: number; bins?: Float32Array; benches?: Float32Array; benchYaws?: Float32Array; posts?: Float32Array; sniffed?: Float32Array; screens?: Float64Array; roofs?: readonly RoofSolids[]; ways?: readonly WayUp[] };
