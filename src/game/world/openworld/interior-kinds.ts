import { ROOFLINE } from "../constants.ts";
import { LAYOUT } from "./openworld-constants.ts";
import type { InteriorKind } from "./walk-graph.ts";

/** Plan coordinates: `deep` runs from the building's street face inward, `across` along the face from its centre line (its sign follows the building's local +z). */
export type Rect = { deep0: number; across0: number; deep1: number; across1: number };

/** A solid box in plan coordinates with its heights (m above the ground). */
export type Box = Rect & { y0: number; y1: number };

/** What a gap in a wall is: a doorway, a window (glazed), or the mouth of a bay window's alcove (open to the floor, its glazing and sides outside the wall). */
export const OPENING = { door: 0, window: 1, bay: 2 } as const;
type OpeningKind = (typeof OPENING)[keyof typeof OPENING];

/** A gap in a wall: its centre along the wall, its width, its sill and top above the floor (m), and what it is. */
export type Opening = { centre: number; width: number; sill: number; top: number; kind: OpeningKind; /** The right leaf of a pair: it hangs on its other side, so the two open from the middle. */ hungRight?: true; /** It rolls up over its head: no leaf hangs in it. */ rolls?: true };

/** A sheet of glass standing upright over a plan segment (deep and across at both ends) between two heights above the ground (m), on a floor's `level`. */
export type Pane = { level: number; deep0: number; across0: number; deep1: number; across1: number; y0: number; y1: number };

/** A bay window's alcove on a floor: the room's floor and ceiling carried out over the bay's outline (plan points: deep is negative outside the wall), the apron up to the sill and the head the glass stops at. */
export type Alcove = { level: number; floorY: number; sill: number; head: number; corners: readonly (readonly [deep: number, across: number])[] };

/** A wall running along `axis` at `fixed` on the other axis, `from` to `to`; `shell` walls are the envelope the far view keeps. */
export type Wall = { level: number; axis: "across" | "deep"; fixed: number; from: number; to: number; thick: number; openings: readonly Opening[]; shell: boolean };

/** A floor or ceiling slab: heights and plan rectangle; `shell` ones are part of the far view. */
export type Slab = { y0: number; y1: number; rect: Rect; shell: boolean };

/** Where a furnishing's front points, in plan axes: toward the street, toward +across, toward the back, toward -across. */
export const TURN = { front: 0, right: 1, back: 2, left: 3 } as const;
export type Turn = (typeof TURN)[keyof typeof TURN];

type FurnishingSpec = {
  /** Size across its front (m), along its front's direction, and height. */
  width: number;
  depth: number;
  height: number;
  /** Walkers and cars meet it. */
  solid: boolean;
  /** Seats it offers, evenly along its width, and each one's top above the floor (m). */
  seats: number;
  seatHeight: number;
  /** A sitter's hips are this far (m) ahead of the piece's middle: his shins hang down before its front, not in it. */
  seatAhead?: number;
  /** Whose seat it is, when the player may not take it. */
  keptFor?: string;
  /** Drawn unlit (a lamp, a screen): the night's light. */
  glow: boolean;
  /** Somebody who works there stands this far (m) behind its back, at it (`Place.posts`). */
  post?: number;
};

const BARE = { solid: true, seats: 0, seatHeight: 0, glow: false } as const;
const SEAT = { solid: false, seats: 1, glow: false } as const;
const LIGHT = { solid: false, seats: 0, seatHeight: 0, glow: true } as const;
const SOFT = { solid: true, glow: false } as const;
const DRESSING = { ...BARE, solid: false } as const;

/** A furnishing's size (m): across its front, along its front's direction, and its height. */
const size = (width: number, depth: number, height: number) => ({ width, depth, height });

/** One row per piece of furniture: size, whether it blocks, its seats. */
export const FURNISHING = {
  counter: { ...BARE, ...size(2, 0.7, 1.1) },
  backShelf: { ...BARE, ...size(2, 0.35, 2.1) },
  gondola: { ...BARE, ...size(1.6, 0.5, 1.8) },
  fridge: { ...BARE, ...size(0.75, 0.7, 1.8) },
  cabinet: { ...BARE, ...size(0.6, 0.6, 0.9) },
  stove: { ...BARE, ...size(0.75, 0.65, 0.9) },
  sink: { ...BARE, ...size(1.2, 0.6, 0.9) },
  table: { ...BARE, ...size(0.9, 0.9, 0.75) },
  desk: { ...BARE, ...size(1.4, 0.7, 0.75) },
  bed: { ...BARE, ...size(1.5, 2, 0.55) },
  singleBed: { ...BARE, ...size(0.95, 2, 0.55) },
  dresser: { ...BARE, ...size(1, 0.5, 0.9) },
  bathtub: { ...BARE, ...size(1.7, 0.75, 0.55) },
  toilet: { ...BARE, ...size(0.4, 0.7, 0.7) },
  cot: { ...BARE, ...size(1.95, 0.7, 0.45) },
  bars: { ...BARE, ...size(1, 0.06, 2.4) },
  basin: { ...BARE, ...size(0.5, 0.4, 0.85) },
  tvUnit: { ...BARE, ...size(1.4, 0.45, 0.5) },
  poolTable: { ...BARE, ...size(2.4, 1.3, 0.85) },
  jukebox: { ...BARE, ...size(0.8, 0.6, 1.5) },
  rail: { ...BARE, ...size(3, 0.06, 1) },
  sofa: { ...SOFT, seats: 2, ...size(1.9, 0.9, 0.85), seatHeight: 0.44, seatAhead: 0.28 },
  armchair: { ...SOFT, seats: 1, ...size(0.8, 0.8, 0.85), seatHeight: 0.44, seatAhead: 0.23 },
  bench: { ...SOFT, seats: 2, ...size(1.4, 0.55, 0.9), seatHeight: 0.46, seatAhead: 0.1 },
  stool: { ...SEAT, ...size(0.4, 0.4, 0.7), seatHeight: 0.7 },
  chair: { ...SEAT, ...size(0.45, 0.45, 0.9), seatHeight: 0.46, seatAhead: 0.04 },
  deskChair: { ...SEAT, ...size(0.55, 0.55, 0.95), seatHeight: 0.5 },
  plant: { ...BARE, ...size(0.45, 0.45, 1.2) },
  lamp: { ...LIGHT, ...size(0.45, 0.45, 0.3) },
  screen: { ...LIGHT, ...size(1, 0.05, 0.6) },
  monitor: { ...LIGHT, ...size(1, 0.05, 0.6) },
  blackboard: { solid: false, seats: 0, seatHeight: 0, glow: false, ...size(3.4, 0.05, 1.2) },
  ladder: { solid: false, seats: 0, seatHeight: 0, glow: false, ...size(0.45, 0.06, 2.6) },
  hatchway: { solid: false, seats: 0, seatHeight: 0, glow: false, ...size(0.9, 0.9, 0.04) },
  djBooth: { ...BARE, ...size(1.9, 0.7, 1.05), post: 0.42 },
  speaker: { ...BARE, ...size(0.7, 0.6, 2.2) },
  danceFloor: { ...DRESSING, ...size(4.2, 3.6, 0.02) },
  cashMachine: { ...BARE, ...size(0.55, 0.45, 1.5) },
  wallDoor: { ...DRESSING, ...size(0.95, 0.06, 2.1) },
  pipes: { ...DRESSING, ...size(9, 0.5, 0.2) },
  brickwork: { ...DRESSING, ...size(6, 0.03, 3.4) },
  neonName: { ...DRESSING, ...size(3, 0.06, 0.6) },
  neonTube: { ...DRESSING, ...size(5.8, 0.03, 0.04) },
  spotlight: { ...LIGHT, ...size(0.22, 0.22, 0.3) },
  reception: { ...BARE, ...size(1.6, 0.6, 1.1), post: 0.42 },
  piano: { ...BARE, ...size(1.5, 0.65, 1.25) },
  chandelier: { ...LIGHT, ...size(1.1, 1.1, 0.8) },
  fringeLamp: { ...BARE, ...size(0.36, 0.36, 1.55) },
  sconce: { ...LIGHT, ...size(0.16, 0.2, 0.26) },
  drape: { ...DRESSING, ...size(1.6, 0.12, 2.5) },
  rug: { ...DRESSING, ...size(2.8, 2.6, 0.01) },
  picture: { ...DRESSING, ...size(1.1, 0.05, 0.75) },
  roomDoor: { ...DRESSING, ...size(0.95, 0.06, 2.1) },
  mailBoxes: { ...DRESSING, ...size(0.66, 0.1, 0.5) },
  easel: { ...BARE, ...size(0.72, 0.5, 1.75), post: 0.38 },
  floorCloth: { ...DRESSING, ...size(2.4, 2.5, 0.008) },
  jarShelf: { ...BARE, ...size(1.3, 0.32, 1.65) },
  canvases: { ...BARE, ...size(1.2, 0.34, 1) },
  clayStand: { ...BARE, ...size(0.46, 0.46, 1.35) },
  washer: { ...BARE, ...size(0.68, 0.75, 1.05) },
  dryer: { ...BARE, ...size(0.76, 0.8, 1.95) },
  laundryCart: { ...BARE, ...size(0.8, 0.5, 0.85) },
  cardTable: { ...BARE, ...size(2, 0.9, 0.75) },
  barberStation: { ...BARE, ...size(4.4, 0.4, 1.05) },
  barberChair: { ...SEAT, ...size(0.65, 0.7, 1.1), seatHeight: 0.52, keptFor: "the barber's customer" },
  barberPole: { ...BARE, ...size(0.3, 0.3, 1.7) },
  washChair: { ...BARE, ...size(0.7, 1.3, 1) },
  pizzaOven: { ...BARE, ...size(2.2, 1.7, 2.3) },
  pizzaCase: { solid: false, seats: 0, seatHeight: 0, glow: false, ...size(1.6, 0.5, 0.4) },
  prepTable: { ...BARE, ...size(2, 0.75, 0.9) },
  menuBoard: { solid: false, seats: 0, seatHeight: 0, glow: false, ...size(3, 0.06, 0.8) },
  liftPost: { ...BARE, ...size(0.4, 0.35, 3.3) },
  liftedCar: { ...BARE, ...size(1.8, 4.3, 1.5) },
  parkedCar: { ...BARE, ...size(1.8, 4.3, 1.45) },
  toolChest: { ...BARE, ...size(1.1, 0.5, 1.25) },
  tireRack: { ...BARE, ...size(2.2, 0.65, 2.2) },
  pegboard: { solid: false, seats: 0, seatHeight: 0, glow: false, ...size(3, 0.06, 1.1) },
  oilDrum: { ...BARE, ...size(0.6, 0.6, 0.9) },
  checkout: { ...BARE, ...size(4.8, 0.8, 0.96) },
  cooler: { ...BARE, ...size(2.4, 0.8, 2.2) },
  produceStand: { ...BARE, ...size(2.2, 1.2, 0.95) },
  cartRow: { ...BARE, ...size(0.6, 2.4, 1.02) },
  aisleSign: { solid: false, seats: 0, seatHeight: 0, glow: false, ...size(1.2, 0.04, 0.4) },
  shopCat: { solid: false, seats: 0, seatHeight: 0, glow: false, ...size(0.42, 0.24, 0.24) },
  pew: { ...SOFT, seats: 4, ...size(3.6, 0.5, 0.95), seatHeight: 0.46 },
  altar: { ...BARE, ...size(2.6, 0.8, 1), post: 0.6 },
  pulpit: { ...BARE, ...size(0.8, 0.8, 1.25) },
  candleRack: { ...BARE, ...size(1.2, 0.4, 1.1) },
  stainedGlass: { ...LIGHT, ...size(1.7, 0.06, 4.2) },
  lantern: { ...LIGHT, ...size(0.4, 0.4, 0.7) },
  pillar: { ...BARE, ...size(0.55, 0.55, 8.8) },
  organ: { ...BARE, ...size(3, 1.1, 5.6) },
  font: { ...BARE, ...size(0.75, 0.75, 1) },
  cross: { ...DRESSING, ...size(1.3, 0.1, 2.2) },
  roofTruss: { ...DRESSING, ...size(13, 0.22, 1.7) },
  soupTable: { ...BARE, ...size(1.3, 0.6, 0.85) },
} as const satisfies Record<string, FurnishingSpec>;
export type FurnishingKind = keyof typeof FURNISHING;

/** How many lie in each kind of bed, side by side across its width, and its mattress's top over the floor (m), as the kit draws it. */
export const SLEEPERS: Partial<Record<FurnishingKind, number>> = { bed: 2, singleBed: 1 };
export const MATTRESS_TOP = 0.52;

/** The nave's inner faces of its two side walls (m across), and its ceiling over the street (m); the rest of the church's width, west of it, is the shelter's. */
export const NAVE = { left: -5.15, right: 7.95, ceiling: 8.8 } as const;
/** The wall between the nave and the shelter (m thick), and the shelter's own ceiling (m). */
export const NAVE_WALL = 0.1;
const SHELTER_CEILING_Y = 3.1;

export type Furnishing = {
  kind: FurnishingKind;
  level: number;
  /** Footprint centre in plan coordinates. */
  deep: number;
  across: number;
  facing: Turn;
  width: number;
  depth: number;
  height: number;
  /** Heights above the floor the piece is lifted by (a hanging lamp, a wall sign). */
  lift: number;
  /** The one counter customers buy at: its stand points are published on the place, `serveAt` m along its width from its middle. */
  serves: boolean;
  serveAt: number;
  /** How far (m) behind the counter's back its staff stand: more than an arm's length where what they work on, a barber's chairs, is between. */
  clerkReach: number;
  /** The colour (sRGB) of its light, in place of the room's; 0: the room's. */
  tint: number;
  /** What is written on it: a sign's name, a door's number. */
  label?: string;
};

/** Where the staff stand behind a counter as a rule (m). */
export const CLERK_REACH = 0.5;

/** A straight flight: `steps` treads of `rise` and `run` from its foot `deep0` on the floor of `level`, climbing toward the back (`dir` 1) or toward the street (-1). */
export type Stairs = { level: number; deep0: number; across: number; width: number; steps: number; rise: number; run: number; dir: 1 | -1 };

export type InteriorPlan = {
  kind: InteriorKind;
  width: number;
  depth: number;
  /** Floor tops by level, and the underside of the topmost ceiling (m above the ground). */
  floors: readonly number[];
  topCeiling: number;
  /** The levels its street doors open on and its people are walked on: both 0 but in a room of its own in another's building (`isOwnRoom`). */
  street: number;
  room: number;
  /** Where those levels' stair ends in the room, and the hole it goes through, in plan metres; null where the street door opens on the room itself. */
  inner: { deep: number; across: number; well: Rect } | null;
  walls: readonly Wall[];
  slabs: readonly Slab[];
  furnishings: readonly Furnishing[];
  stairs: readonly Stairs[];
  /** Every window's glass and every alcove, in plan coordinates. */
  panes: readonly Pane[];
  alcoves: readonly Alcove[];
};

/** The rowhome's ground floor stands on its stoop's landing (m). */
export const ROWHOME_FLOOR_Y = 0.9;
/** A rowhome's door stands this far along the lot from its centre line, toward the building's local +z: the bay stack takes the other side. */
const ROWHOME_DOOR_OFFSET = 1.8;
/** A shop floor stands this far over the sidewalk, so it never shares a plane with the ground (m). */
export const SHOP_FLOOR_Y = 0.05;
/** A slab between levels, the street and back walls, the party walls, and a partition (m). */
export const SLAB_THICK = 0.25;
export const SHELL_WALL = 0.3;
export const PARTY_WALL = 0.25;
export const PARTITION = 0.15;
/** The street wall's outer face stands this far behind the facade's own face, so the two never fight for a pixel (m). */
export const STREET_SKIN = 0.02;
/** The most a stair step may rise (m): the walker climbs 0.22 and a person is happiest on less. */
export const MAX_RISER = 0.19;
/** The Pit's floor, under the garage's (m): as deep as a stair in the strip along the building's side wall goes in one flight. */
const CLUB_FLOOR_Y = -4;
/** The floor behind a side door stands under the shop's beside it (m), so that where both are built the shop's is the one seen. */
export const SIDE_FLOOR_Y = 0.03;
/** The ceiling over a side door's stair down, under the shop's own (m). */
const SIDE_CEILING_Y = 2.65;
/** A picture on a wall hangs with its lower edge this far (m) over the floor. */
export const PICTURE_LIFT = 1.35;
/** The parlor's floor and ceiling stand this far (m) off the floors of the building it is between, and its ceiling is this thick. */
const PARLOR_CLEAR = 0.02;
export const PARLOR_CEILING = 0.02;
/** What a building with a side door leaves free on its ground floor for the stair behind it: from its front this deep, along the party wall from this far across (m). */
export const SIDE_STRIP = { deep: 7.5, across: 4.1 } as const;
/** The card room behind the laundry: from this deep to the back wall, and from this far across to the party wall its passage from the side door runs along (m). */
export const CARD_ROOM = { deep: 11.1, left: -3.2 } as const;
/** The building's own wall along that strip, and the one the strip has of its own against it (m thick). */
export const STRIP_HOST_WALL = 0.06;
export const STRIP_WALL = 0.09;
/** Depth of a tread (m). */
export const TREAD_RUN = 0.26;
/** The clear height a climber needs over every tread (m): a standing walker (1.8 m) and a margin. */
export const HEADROOM = 2;

/** Whether `piece` is a home's TV. */
export const isTv = (piece: Pick<Furnishing, "kind">): boolean => piece.kind === "screen";

/** Underside of the ceiling over `level`: the next floor's slab, or the roof's. */
export function ceilingOver(floors: readonly number[], topCeiling: number, level: number): number {
  return level + 1 < floors.length ? floors[level + 1]! - SLAB_THICK : topCeiling;
}

/** A building's storeys: a house or a shop stands between the fewest and the most, three as a rule. */
export const MIN_STOREYS = 2;
export const MAX_STOREYS = 5;
export const DEFAULT_STOREYS = 3;

/** How many storeys of a house's back wall its rear wing covers: all but the top one, two at least. */
export const wingStoreys = (storeys: number): number => Math.max(MIN_STOREYS, storeys - 1);

/** The building prefab's own height (m): a placement stretches it to its height, and every band of its facade is laid in this height's metres. A row pins it to the catalog's. */
export const BLOCK_HEIGHT = 14;
/** Storey heights (m): a house's ground storey (its parlour 3.0-3.7 m), a shop's taller one, each storey above (nominal), the cornice, and what the roof slab adds over the cornice's top. */
export const GROUND_STOREY = 3.6;
export const SHOP_GROUND_STOREY = 4;
export const STOREY = 3;
export const CORNICE_DEPTH = 0.9;
const ROOF_ALLOWANCE = CORNICE_DEPTH + 0.4;
/** A floor stands this far (m) over its storey line, so a window's sill and the floor beside it never share a plane. */
const FLOOR_OVER_LINE = 0.1;

/** Whether an interior is a room of its own in another place's building, with a street door at the far end of that building's front and a stair or a passage behind it. */
export const isOwnRoom = (kind: InteriorKind): boolean => kind === "club" || kind === "parlor" || kind === "shelter" || kind === "cards";

/** Whether a building's side door is its own flats': a narrow hall with their stair, walled off from the shop (`Draft.hall`). */
export const hasStairHall = (kind: InteriorKind): boolean => kind === "store" || kind === "pizza" || kind === "lofts";

/** Whether an interior's building has a shop's taller ground storey. */
const hasShopGround = (kind: InteriorKind): boolean => kind !== "rowhome" && kind !== "church" && kind !== "lofts";

/** The height (m) of a building of `storeys` storeys (a shop's ground storey is taller). */
export function buildingHeight(storeys: number, shopGround: boolean): number {
  return (shopGround ? SHOP_GROUND_STOREY : GROUND_STOREY) + STOREY * (storeys - 1) + ROOF_ALLOWANCE;
}

/** How many storeys a building `height` m tall has (the inverse of `buildingHeight`), within the range buildings are built in. */
export function storeysOfHeight(height: number, shopGround: boolean): number {
  const storeys = Math.round((height - (shopGround ? SHOP_GROUND_STOREY : GROUND_STOREY) - ROOF_ALLOWANCE) / STOREY) + 1;
  return Math.min(MAX_STOREYS, Math.max(MIN_STOREYS, storeys));
}

/**
 * The storey lines of a building of `storeys` storeys, in metres above the ground: 0, the ground band's top, each storey's top above it, the last the cornice's foot. The cornice's top is the roofline
 * (`ROOFLINE` of the prefab's own height, in this building's metres), and the storeys above the ground band share what lies between them equally, so a storey is about `STOREY` tall whatever the count.
 */
export function storeyLines(storeys: number, shopGround: boolean): number[] {
  const ground = shopGround ? SHOP_GROUND_STOREY : GROUND_STOREY;
  const corniceFoot = (ROOFLINE * buildingHeight(storeys, shopGround)) / BLOCK_HEIGHT - CORNICE_DEPTH;
  const repeat = (corniceFoot - ground) / (storeys - 1);
  return [0, ...Array.from({ length: storeys }, (_, at) => ground + at * repeat)];
}

/**
 * Floors and the topmost ceiling of an interior of `storeys` storeys: a rowhome has its stoop's landing, then a floor 0.1 m over each storey line above its ground band; a shop has its own floor
 * 5 cm over the sidewalk, then the flats over it the same way. Level `k` stands in the storey whose top is line `k + 1`.
 */
export function levelsOf(kind: InteriorKind, storeys: number): { floors: readonly number[]; topCeiling: number } {
  if (kind === "club") return { floors: [CLUB_FLOOR_Y, SIDE_FLOOR_Y], topCeiling: SIDE_CEILING_Y };
  if (kind === "church") return { floors: [SHOP_FLOOR_Y], topCeiling: NAVE.ceiling };
  if (kind === "shelter" || kind === "cards") return { floors: [SIDE_FLOOR_Y], topCeiling: SHELTER_CEILING_Y };
  if (kind === "parlor") {
    // Its floor and ceiling stand clear of the shop's floors it is between.
    const shop = levelsOf("barber", storeys);
    return { floors: [SIDE_FLOOR_Y, shop.floors[1]! + PARLOR_CLEAR], topCeiling: ceilingOver(shop.floors, shop.topCeiling, 1) - PARLOR_CLEAR - PARLOR_CEILING };
  }
  const lines = storeyLines(storeys, hasShopGround(kind));
  const floors = Array.from({ length: storeys }, (_, level) => (level === 0 ? (kind === "rowhome" ? ROWHOME_FLOOR_Y : SHOP_FLOOR_Y) : lines[level]! + FLOOR_OVER_LINE));
  return { floors, topCeiling: lines[storeys]! - FLOOR_OVER_LINE };
}

/** A bay window's sill over its floor and its glass's height (m): a 1.5 m sash window. */
const BAY_SILL_ABOVE_FLOOR = 0.75;
const BAY_GLASS_HEIGHT = 1.5;

/** Each floor's bay window, a sash window over it: its sill and head above the ground (m). */
export function bayFloorsOf(floors: readonly number[]): readonly { sill: number; head: number }[] {
  return floors.map((floor) => ({ sill: floor + BAY_SILL_ABOVE_FLOOR, head: floor + BAY_SILL_ABOVE_FLOOR + BAY_GLASS_HEIGHT }));
}

/**
 * What the packed facade's albedo alpha says of a texel: a doorway (cut open always), a window (cut open while the room behind it is built, painted otherwise), the wall. The shader reads them
 * as thresholds halfway between, so a webp's rounding or a mip's blur never moves a texel across.
 */
export const FACADE_ALPHA = { doorway: 0, window: 128, wall: 255 } as const;
/** Over a doorway the facade's surround (transom, hood) runs this high (m): a window there is part of the door, not a room's, and stays painted. */
export const DOOR_SURROUND = 0.6;

/** The frontage bay every shopfront opening is measured in: one lot wide. */
export const BAY_WIDTH = LAYOUT.lotFrontage;

/** A doorway of a frontage bay: its centre from the bay's centre line, its width and its top above the floor (m). */
const doorway = (centre: number, width: number, top: number): Opening => ({ centre, width, sill: 0, top, kind: OPENING.door });

/** A building's side door (`Place.sideDoor`), measured in the last bay of its front: beside the party wall, wide enough for one. */
export const SIDE_DOORWAY = doorway(1.9, 0.95, 2.1);
/** The auto body garage's roller door, across from the building's middle: a truck and the car it tows drive in. It takes the whole of that bay's painted shop door and its staff door. */
export const ROLLER_DOOR: Opening = { ...doorway(2.15, 3.5, 3.1), rolls: true };
/** Ends the style of a building prop whose front has one (`Building.style`): its facade is drawn with the doorway cut out. */
export const SIDE_DOOR_MARK = "+";
/** The room's own cut of it is this much (m) narrower, so its jambs stand proud of the building's where both are drawn. */
const SIDE_DOOR_JAMB = 0.02;
/** The church's two leaves are each this wide and tall (m), under the portal's arch. */
export const CHURCH_LEAF = { width: 0.95, top: 2.5 } as const;
/** The doorway from the lofts' hall into the flat on the ground floor, before the stair begins (m deep). */
export const LOFT_DOOR = doorway(0.95, 0.8, 2.1);
/** A church is this many lots wide, and the shelter's door stands this far across its front (m), at the end away from the graveyard. */
const CHURCH_LOTS = 3;
const SHELTER_DOOR_ACROSS = -6.9;

/**
 * The street wall's doorways per bay, cut through the facade's ground band and through the street wall alike. A doorway is at least 0.9 m wide. Its windows are not here: they are the facade
 * picture's (`facade-windows.ts`), so the room and the facade cannot disagree. A facade's u runs to the viewer's right, the plan's -across: the corner store's door (+0.9) is on the viewer's left.
 */
export const SHOPFRONT = {
  rowhome: [doorway(ROWHOME_DOOR_OFFSET, 1, 2.1)],
  coffee: [doorway(0, 1, 2.2)],
  bar: [doorway(0, 1, 2.25)],
  office: [doorway(0, 1.5, 2.4)],
  store: [doorway(0.9, 0.9, 2.1)],
  school: [doorway(0, 1.5, 2.4)],
  station: [doorway(0, 1.5, 2.4)],
  laundry: [doorway(0.55, 1, 2.2)],
  barber: [doorway(0.55, 1, 2.2)],
  pizza: [doorway(0.55, 1, 2.2)],
  garage: [doorway(0.55, 1, 2.2)],
  club: [{ ...SIDE_DOORWAY, width: SIDE_DOORWAY.width - SIDE_DOOR_JAMB }],
  parlor: [{ ...SIDE_DOORWAY, width: SIDE_DOORWAY.width - SIDE_DOOR_JAMB }],
  market: [doorway(0, 1.6, 2.4)],
  church: [doorway(-CHURCH_LEAF.width / 2, CHURCH_LEAF.width, CHURCH_LEAF.top), { ...doorway(CHURCH_LEAF.width / 2, CHURCH_LEAF.width, CHURCH_LEAF.top), hungRight: true }],
  shelter: [{ ...SIDE_DOORWAY, width: SIDE_DOORWAY.width - SIDE_DOOR_JAMB }],
  lofts: [SIDE_DOORWAY],
  cards: [{ ...SIDE_DOORWAY, width: SIDE_DOORWAY.width - SIDE_DOOR_JAMB }],
} as const satisfies Record<InteriorKind, readonly Opening[]>;

/** How wide (m) one picture of an interior's front is: each has the doorways of `SHOPFRONT` once. A supermarket's spans two lots, and a church has one portal. */
export const frontBayWidth = (kind: InteriorKind): number => (kind === "market" ? 2 * BAY_WIDTH : kind === "church" ? CHURCH_LOTS * BAY_WIDTH : BAY_WIDTH);

/** Where across a front `width` m wide a side door's middle is (m): in its last bay, a church's (the shelter's) at the other end. */
export function sideDoorAcross(width: number): number {
  const bays = Math.round(width / BAY_WIDTH);
  return bays === CHURCH_LOTS ? SHELTER_DOOR_ACROSS : ((bays - 1) / 2) * BAY_WIDTH + SIDE_DOORWAY.centre;
}

/** Every street doorway of a front `width` m wide, each `centre` measured across from the building's middle; a room of its own has the building's side door alone, and so have the lofts. */
export function streetDoorways(kind: InteriorKind, width: number): Opening[] {
  if (isOwnRoom(kind) || kind === "lofts") return [{ ...SHOPFRONT[kind][0]!, centre: sideDoorAcross(width) }];
  const bayWidth = frontBayWidth(kind);
  const bays = Math.max(1, Math.round(width / bayWidth));
  const fronts = Array.from({ length: bays }, (_, bay) => SHOPFRONT[kind].map((opening): Opening => ({ ...opening, centre: opening.centre + (bay - (bays - 1) / 2) * bayWidth }))).flat();
  return kind === "garage" && bays > 1 ? [fronts[0]!, ROLLER_DOOR] : fronts;
}

/** The back door of a rowhome, down into its yard, in the houses that have one (`Place.backDoor`). */
export const BACK_DOOR = doorway(0, 1, 2.1);

/** A person sits on the stoop's third step (the stoop is centred on the door): its top above the ground, how far out of the facade its tread's middle lies, and each sitter's offset from the door's line (m). */
export const STOOP_SEAT_HEIGHT = 0.54;
export const STOOP_SEAT_OUT = 0.92;
export const STOOP_SEAT_SPREAD = 0.4;

/** The look a floor of an interior wears: a flat over a shop is dressed as a home, whatever the shop below. */
export const lookKind = (kind: InteriorKind, level: number): InteriorKind => (level > 0 && !isOwnRoom(kind) ? "rowhome" : kind);

/** Furniture's colours and the room's by interior (sRGB). */
export const ROOM_LOOK = {
  rowhome: { floor: 0x8a6a4a, wall: 0xe8dfcf, ceiling: 0xf4f0e8, trim: 0xf2eee6, wood: 0x6b4a32, accent: 0x5b7a6a, fabric: 0x7d8fa3 },
  coffee: { floor: 0x9a7650, wall: 0xdccfb8, ceiling: 0xefe8da, trim: 0xf1ede4, wood: 0x5a3d28, accent: 0x2f5d50, fabric: 0xb5653f },
  bar: { floor: 0x3a2b25, wall: 0x4a2a2e, ceiling: 0x1f1a1b, trim: 0x2b1f1e, wood: 0x4a2e1e, accent: 0xa3303c, fabric: 0x7a2432 },
  office: { floor: 0x6c7077, wall: 0xe6e9ec, ceiling: 0xf2f4f6, trim: 0xd0d5da, wood: 0x8a735a, accent: 0x2e5f8a, fabric: 0x3b4650 },
  store: { floor: 0xb9b4a8, wall: 0xeae3cf, ceiling: 0xf1eee2, trim: 0xd9d2bf, wood: 0x7a5a3a, accent: 0xc0392b, fabric: 0x2b5ea8 },
  school: { floor: 0xa88f63, wall: 0xf0e6c4, ceiling: 0xf6f3e8, trim: 0x7fa39a, wood: 0x9c7443, accent: 0xd98b2b, fabric: 0x3f7f8f },
  station: { floor: 0x7c8480, wall: 0xd6dcd2, ceiling: 0xeef1ee, trim: 0x55636e, wood: 0x6f5a43, accent: 0x26466b, fabric: 0x4a5561 },
  club: { floor: 0x2b2a31, wall: 0x33303c, ceiling: 0x1a191f, trim: 0x201e27, wood: 0x2c2230, accent: 0x6a2f78, fabric: 0x7b1f3f },
  parlor: { floor: 0x5c3324, wall: 0x7d2230, ceiling: 0xd9c094, trim: 0xb98d3a, wood: 0x4a2a1c, accent: 0xc79a3c, fabric: 0x9b1c2e },
  laundry: { floor: 0xcfd6d4, wall: 0xe4efec, ceiling: 0xf4f7f6, trim: 0xf6f8f7, wood: 0xb9c2c4, accent: 0x1f8a8c, fabric: 0xe08a3c },
  barber: { floor: 0xd8d2c6, wall: 0xe9e2d3, ceiling: 0xf3efe6, trim: 0x2c2a2b, wood: 0x5b3523, accent: 0x8e2430, fabric: 0x7b1f2a },
  pizza: { floor: 0xd9c9ae, wall: 0xf2e6cd, ceiling: 0xf5efe2, trim: 0xf1ead9, wood: 0x6d4326, accent: 0xb3261e, fabric: 0xa8231c },
  market: { floor: 0xd9dcd8, wall: 0xf0f1ea, ceiling: 0xf6f7f3, trim: 0xe4e6e0, wood: 0x9a7448, accent: 0x2f9a45, fabric: 0x2f9a45 },
  garage: { floor: 0x8b8d8c, wall: 0xc9cbc6, ceiling: 0x9da19f, trim: 0x3c4348, wood: 0x77604a, accent: 0x1f4f8f, fabric: 0x2c3238 },
  church: { floor: 0x9a8f80, wall: 0xcfc3ac, ceiling: 0x5a4230, trim: 0xa99a80, wood: 0x5b3a22, accent: 0xa8924f, fabric: 0x7a1f2a },
  shelter: { floor: 0x7f8583, wall: 0xd8dccf, ceiling: 0xefeee6, trim: 0x6d7f86, wood: 0x8a6a48, accent: 0x2f4d63, fabric: 0x4a6a86 },
  lofts: { floor: 0xa58a63, wall: 0xf0efe9, ceiling: 0xe2e0d8, trim: 0x3a3f45, wood: 0x8c6b45, accent: 0x36596b, fabric: 0x5c6770 },
  cards: { floor: 0x4a4038, wall: 0x54604f, ceiling: 0x8d8a7e, trim: 0x2f2a26, wood: 0x523625, accent: 0x1f5a3a, fabric: 0x6b2430 },
} as const satisfies Record<InteriorKind, Record<string, number>>;
