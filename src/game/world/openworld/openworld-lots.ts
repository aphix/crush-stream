import { PREFAB, SURFACE } from "../constants.ts";
import { FACADE_FACE, OPEN_SIDE } from "./facade-windows.ts";
import { buildingHeight, MAX_STOREYS, MIN_STOREYS, SIDE_DOOR_MARK, sideDoorAcross, type InteriorPlan } from "./interior-kinds.ts";
import { GRAVE_PATH_HALF } from "./graveyard.ts";
import { layOpenAir } from "./open-air.ts";
import { flatBeds, interiorDoor, interiorSpots, placeCells, planInterior, planKey } from "./interior-plan.ts";
import { planBlocks } from "./openworld-blocks.ts";
import { FACING, LAYOUT } from "./openworld-constants.ts";
import { openWorldGeometry, type Area, type BlockPlan, type Building, type Dressing, type Geometry, type Link, type Lots, type LotPlan, type PathPlan, type Rect, type Side } from "./openworld-layout.ts";
import {
  ARTIST_HOMES,
  BACKDROP_MARKET,
  BEYOND,
  BLOCK_ROW_LETTERS,
  BRICK_SHARE_OF_TEN,
  BUS_STOP,
  GRAVEYARD,
  HOME_STYLES,
  HOUSE_STOREYS,
  HUNDRED_STEP,
  HUNDRED_WEST,
  LANE,
  LANELESS_BLOCKS,
  NAMED_HOMES,
  PARK_NAME,
  PLACE_NAMES,
  SIDE_PLACES,
  STREETS_Z,
  UNITS,
  VENUE_SPOTS,
  type Face,
  type Spot,
  type Unit,
  type Venue,
} from "./openworld-programme.ts";
import { detCos, detSin } from "../../kernel/physics-core.js";
import { drawnHalf, homeDoorPoint } from "./openworld-facade-solids.ts";
import { storeysOfFace } from "./openworld-storeys.ts";
import { roofsOf } from "./openworld-roofs.ts";
import { roofSpotsOf, roofWaysOf, waysUp } from "./openworld-ways-up.ts";
import { streetDoorOf, type StreetDoor } from "./street-doors.ts";
import { PLACE_KIND, ROOF_SPOT_STRIDE, SEAT_STRIDE, SECTOR, WAY, type Place } from "./walk-graph.ts";

/** A dumpster stands this far (m) in from the alley's south edge, at these shares of its length. */
const DUMPSTER_BACK = 0.7;
const DUMPSTER_SHARES = [0.25, 0.75] as const;
/** A rear ell: a lower wing behind some houses (the overhead photograph's L-shaped backs), this wide and deep (m), sunk this far into the house's back wall, this far in from the lot's side (m); about this share of the houses have one. */
const ELL = { width: 2.8, depth: 4.5, overlap: 0.4, sideGap: 0.15, shareOfHundred: 45 } as const;
/** Mixing weights of an ell's presence and side: block column, block row, lot index and the south face's offset. */
const ELL_MIX = { column: 11, row: 17, lot: 29, south: 7 } as const;
/** Mixing weights of a house's style: block column, block row, lot index and the south face's offset, so neighbours differ and no house moves another's style. */
const STYLE_MIX = { column: 7, row: 13, lot: 5, south: 3 } as const;

/** `plans`: the interiors planned so far, by kind and size, so the three hundred rowhomes share one. */
type Layout = { places: Place[]; links: Link[]; buildings: Building[]; paths: PathPlan[]; areas: Area[]; dressing: Dressing[]; lanes: Rect[]; plans: Map<string, InteriorPlan> };

const NO_STYLE = "";

const isBlock = (spot: Pick<Spot, "row" | "column">, plan: BlockPlan): boolean => spot.row === plan.row && spot.column === plan.column;

function blockId(plan: BlockPlan): string {
  return `${BLOCK_ROW_LETTERS[plan.row]!}${plan.column + 1}`;
}


function streetOf(plan: BlockPlan, face: Face): string {
  const index = plan.row + (face === "south" ? 1 : 0);
  return index < 0 ? BEYOND.north : index >= STREETS_Z.length ? BEYOND.south : STREETS_Z[index]!;
}

/** House numbers rise westward by block; even on the north face, odd on the south. */
function addressOf(plan: BlockPlan, lot: LotPlan): string {
  const hundred = HUNDRED_WEST - HUNDRED_STEP * plan.column;
  const number = hundred + 2 * (LAYOUT.lotsPerFace - lot.index) - (lot.face === "south" ? 1 : 0);
  return `${number} ${streetOf(plan, lot.face)}`;
}

function homeStyleOf(plan: BlockPlan, lot: LotPlan): string {
  const mix = (plan.column * STYLE_MIX.column + plan.row * STYLE_MIX.row + lot.index * STYLE_MIX.lot + (lot.face === "south" ? STYLE_MIX.south : 0)) % 10;
  return HOME_STYLES[mix < BRICK_SHARE_OF_TEN ? 0 : 1]!;
}

/** A place with an interior stands at the door that interior's frontage gives it, and publishes the seats and counter its furniture makes. */
function furnished(layout: Layout, place: Place): Place {
  if (place.interior === undefined) return place;
  const door = interiorDoor(place.interior, place.width, place.depth, place.x, place.z, place.yaw);
  const standing = { ...place, doorX: door.x, doorZ: door.z };
  const key = planKey(place);
  let plan = layout.plans.get(key);
  if (plan === undefined) {
    plan = planInterior(place);
    layout.plans.set(key, plan);
  }
  const { seats, tables, stoopSeats, beds, counter, standSpots, aisle, standRoom, posts, stair } = interiorSpots(standing, plan);
  const cells = placeCells(standing, plan);
  return { ...standing, ...(seats.length > 0 ? { seats, tables } : {}), ...(stoopSeats > 0 ? { stoopSeats } : {}), ...(beds !== null ? { beds } : {}), ...(counter !== null && standSpots !== null ? { counter, standSpots } : {}), ...(aisle !== null && standRoom !== null ? { aisle, standRoom } : {}), ...(posts === null ? {} : { posts }), ...(stair === null ? {} : { stair }), ...(cells === null ? {} : { cells }) };
}

/** `Place.openSides` when a side is open, else nothing (the field is absent on a building with neighbours on both sides). */
const openSidesField = (openSides: number): { openSides?: number } => (openSides === 0 ? {} : { openSides });

/** The lots of a face with no building on them: the lane's (-1: none) and the graveyard's, `from` up to `to`. */
type OpenLots = { lane: number; from: number; to: number };

/** The sides of a building spanning `lots` that no building stands against (`OPEN_SIDE`): the end of a block's face shows its side wall to the cross street, and a lot beside an open one to it. A face's across runs east on the north face and west on the south. */
function openSidesOf(lots: readonly LotPlan[], open: OpenLots): number {
  const bare = (index: number): boolean => index < 0 || index >= LAYOUT.lotsPerFace || index === open.lane || (index >= open.from && index < open.to);
  const west = bare(lots[0]!.index - 1);
  const east = bare(lots[lots.length - 1]!.index + 1);
  const north = lots[0]!.face === "north";
  return ((north ? east : west) ? OPEN_SIDE.plusAcross : 0) | ((north ? west : east) ? OPEN_SIDE.minusAcross : 0);
}

function layHome(layout: Layout, plan: BlockPlan, blockIndex: number, lot: LotPlan, storeys: number, open: OpenLots, geometry: Geometry): void {
  const style = homeStyleOf(plan, lot);
  const centreZ = (lot.house.z0 + lot.house.z1) / 2;
  const name = NAMED_HOMES.find((home) => isBlock(home, plan) && home.face === lot.face && home.at === lot.index)?.name ?? addressOf(plan, lot);
  // The ell stands against the middle of the back wall, where the back door is: a house has the one or the other.
  const ell = hasEll(plan, lot);
  layout.buildings.push({ x: lot.x, z: centreZ, yaw: lot.yaw, depth: geometry.houseDepth, width: lot.width, height: buildingHeight(storeys, false), style, enterable: true });
  layout.links.push({ place: layout.places.length, block: blockIndex, side: lot.face });
  layout.places.push(
    furnished(layout, { kind: PLACE_KIND.home, name, doorNode: -1, doorX: lot.x, doorZ: lot.frontZ, yaw: lot.yaw, x: lot.x, z: centreZ, width: lot.width, depth: geometry.houseDepth, storeys, style, sector: SECTOR.residential, interior: "rowhome", ...openSidesField(openSidesOf([lot], open)), ...(ell ? {} : { backDoor: true }), ...(ARTIST_HOMES.includes(name) ? { studio: true } : {}) }),
  );
  if (ell) layEll(layout, plan, lot, storeys, style);
}

/** Whether a lot is given a rear ell: a seeded share of the houses, none where a yard place (a named yard, the garden) stands behind it. */
function hasEll(plan: BlockPlan, lot: LotPlan): boolean {
  const yard = SIDE_PLACES.some((side) => side.where === "yard" && isBlock(side, plan) && side.face === lot.face && lot.index >= side.at && lot.index < side.at + side.lots);
  const mix = (plan.column * ELL_MIX.column + plan.row * ELL_MIX.row + lot.index * ELL_MIX.lot + (lot.face === "south" ? ELL_MIX.south : 0)) % 100;
  return !yard && mix < ELL.shareOfHundred;
}

/** The rear ell of a house: a wing one storey lower (two at least), against its back wall on the side the seed picks, in the house's own style; a solid building with no place. */
function layEll(layout: Layout, plan: BlockPlan, lot: LotPlan, storeys: number, style: string): void {
  const side = (plan.column * ELL_MIX.column + plan.row * ELL_MIX.row + lot.index * ELL_MIX.lot) % 2 === 0 ? 1 : -1;
  const backZ = lot.inward === 1 ? lot.house.z1 : lot.house.z0;
  layout.buildings.push({
    x: lot.x + side * (lot.width / 2 - ELL.width / 2 - ELL.sideGap),
    z: backZ + lot.inward * (ELL.depth / 2 - ELL.overlap),
    yaw: lot.yaw,
    depth: ELL.depth,
    width: ELL.width,
    height: buildingHeight(Math.max(MIN_STOREYS, storeys - 1), false),
    style,
    annex: true,
  });
}

/** A venue with an interior stands as tall as the tallest lot it spans; one without, or with a height of its own (the supermarket), as its programme says. */
function venueStoreys(venue: Venue, spanned: readonly number[]): number {
  return venue.interior === undefined || venue.ownHeight === true ? venue.storeys : Math.min(MAX_STOREYS, Math.max(venue.storeys, ...spanned));
}

function layVenue(layout: Layout, blockIndex: number, lots: readonly LotPlan[], venue: Venue, spanned: readonly number[], open: OpenLots, geometry: Geometry): void {
  const first = lots[0]!;
  const storeys = venueStoreys(venue, spanned);
  const x = (first.x + lots[lots.length - 1]!.x) / 2;
  const z = (first.house.z0 + first.house.z1) / 2;
  const width = lots.length * first.width;
  const sideDoor = UNITS.some((unit) => unit.in === venue.name && unit.interior !== undefined);
  layout.buildings.push({ x, z, yaw: first.yaw, depth: geometry.houseDepth, width, height: buildingHeight(storeys, venue.shopGround), style: sideDoor ? `${venue.style}${SIDE_DOOR_MARK}` : venue.style, ...(venue.interior === undefined && !sideDoor ? {} : { enterable: true }) });
  layout.links.push({ place: layout.places.length, block: blockIndex, side: first.face });
  layout.places.push(
    furnished(layout, {
      kind: venue.kind,
      name: venue.name,
      doorNode: -1,
      doorX: x,
      doorZ: first.frontZ,
      yaw: first.yaw,
      x,
      z,
      width,
      depth: geometry.houseDepth,
      storeys,
      style: venue.style,
      sector: venue.sector,
      ...(venue.hours === undefined ? {} : { hours: venue.hours }),
      ...(venue.interior === undefined ? {} : { interior: venue.interior }),
      ...(sideDoor ? { sideDoor } : {}),
      ...openSidesField(openSidesOf(lots, open)),
    }),
  );
}

/** The index of the lot a lane takes on this face of the block, or -1: a block has one on its south face unless it is the park's or one of the garden's. */
function laneOf(plan: BlockPlan, face: Face): number {
  return face === LANE.face && !plan.park && !LANELESS_BLOCKS.some((block) => isBlock(block, plan)) ? LANE.at : -1;
}

/** The graveyard on its lots of the face: grass from the sidewalk to the alley, a paved path up its middle, its gate at the street. */
function layGraveyard(layout: Layout, blockIndex: number, lots: readonly LotPlan[], geometry: Geometry): void {
  const first = lots[0]!;
  const x = (first.x + lots[lots.length - 1]!.x) / 2;
  const ground = { z0: first.lot.z0, z1: first.lot.z1 };
  layout.areas.push({ surface: SURFACE.cobble, x0: x - GRAVE_PATH_HALF, x1: x + GRAVE_PATH_HALF, ...ground }, { surface: SURFACE.grass, x0: first.lot.x0, x1: lots[lots.length - 1]!.lot.x1, ...ground });
  layout.links.push({ place: layout.places.length, block: blockIndex, side: first.face });
  layout.places.push({ kind: PLACE_KIND.hangout, name: GRAVEYARD.name, doorNode: -1, doorX: x, doorZ: first.lineZ, yaw: first.yaw, x, z: (ground.z0 + ground.z1) / 2, width: lots.length * first.width, depth: geometry.lotDepth, storeys: 0, style: NO_STYLE, sector: SECTOR.burial });
}

/** A face, west to east: each venue its lots, a home on every lot between. */
function layFace(layout: Layout, plan: BlockPlan, blockIndex: number, face: Face, geometry: Geometry): void {
  const lots = plan.lots.filter((lot) => lot.face === face);
  const venues = VENUE_SPOTS.filter((spot) => isBlock(spot, plan) && spot.face === face);
  const storeys = storeysOfFace(plan.row, plan.column, face === "south", lots.length);
  const lane = laneOf(plan, face);
  const graves = isBlock(GRAVEYARD, plan) && face === GRAVEYARD.face;
  const open: OpenLots = { lane, from: graves ? GRAVEYARD.at : 0, to: graves ? GRAVEYARD.at + GRAVEYARD.lots : 0 };
  for (let index = 0; index < lots.length; ) {
    if (index === lane) {
      index++;
      continue;
    }
    if (graves && index === open.from) {
      layGraveyard(layout, blockIndex, lots.slice(open.from, open.to), geometry);
      index = open.to;
      continue;
    }
    const venue = venues.find((spot) => spot.at === index)?.venue;
    if (venue) {
      if (lane >= index && lane < index + venue.lots) throw new Error(`${venue.name} stands over the lane of ${blockId(plan)}`);
      layVenue(layout, blockIndex, lots.slice(index, index + venue.lots), venue, storeys.slice(index, index + venue.lots), open, geometry);
      index += venue.lots;
      continue;
    }
    layHome(layout, plan, blockIndex, lots[index]!, storeys[index]!, open, geometry);
    index++;
  }
}

/** Roof places are reached through their house's front door, yard places through a gate on the alley (a spur off the alley path, at the lot's middle). */
function laySidePlaces(layout: Layout, plan: BlockPlan, blockIndex: number): void {
  for (const spot of SIDE_PLACES.filter((side) => isBlock(side, plan))) {
    const lots = plan.lots.filter((lot) => lot.face === spot.face).slice(spot.at, spot.at + spot.lots);
    const first = lots[0]!;
    const middle = lots[Math.floor(lots.length / 2)]!;
    const common = { kind: spot.kind, name: spot.name, yaw: first.yaw, width: lots.length * first.width, sector: spot.sector, style: NO_STYLE, storeys: 0 };
    if (spot.where === "roof") {
      layout.links.push({ place: layout.places.length, block: blockIndex, side: first.face });
      const door = homeDoorPoint(first.x, first.frontZ, first.yaw, first.house.z1 - first.house.z0);
      layout.places.push({ ...common, doorNode: -1, doorX: door.x, doorZ: door.z, x: first.x, z: (first.house.z0 + first.house.z1) / 2, depth: first.house.z1 - first.house.z0, onRowhomeRoof: true });
      continue;
    }
    const gateZ = first.inward === 1 ? first.yard.z1 : first.yard.z0;
    const yardCentreZ = (first.yard.z0 + first.yard.z1) / 2;
    layout.paths.push({ block: blockIndex, points: [[middle.x, plan.centreZ], [middle.x, gateZ]], joins: [] });
    layout.links.push({ place: layout.places.length, block: blockIndex, side: null });
    layout.places.push({ ...common, doorNode: -1, doorX: middle.x, doorZ: gateZ, x: (first.x + lots[lots.length - 1]!.x) / 2, z: yardCentreZ, depth: first.yard.z1 - first.yard.z0 });
  }
}

function layAlley(layout: Layout, plan: BlockPlan, blockIndex: number): void {
  const alley = plan.alley!;
  layout.paths.push(...plan.paths);
  layout.links.push({ place: layout.places.length, block: blockIndex, side: null });
  layout.places.push({ kind: PLACE_KIND.hide, name: `${blockId(plan)} alley`, doorNode: -1, doorX: plan.centreX, doorZ: plan.centreZ, yaw: 0, x: plan.centreX, z: plan.centreZ, width: alley.x1 - alley.x0, depth: alley.z1 - alley.z0, storeys: 0, style: NO_STYLE, sector: SECTOR.hideout });
  layout.areas.push({ surface: SURFACE.asphalt, ...alley });
  for (const share of DUMPSTER_SHARES) layout.dressing.push({ prefab: PREFAB.dumpster, x: alley.x0 + share * (alley.x1 - alley.x0), z: alley.z1 - DUMPSTER_BACK });
}

/** The yards behind a block's houses are grass. The ground keeps the first surface painted on a cell (`paintGrid` takes bare ground only), so they are laid after the alley and the lane, which cross them. */
function layYards(layout: Layout, plan: BlockPlan): void {
  for (const face of ["north", "south"] as const) {
    const lots = plan.lots.filter((lot) => lot.face === face);
    layout.areas.push({ surface: SURFACE.grass, x0: lots[0]!.yard.x0, z0: lots[0]!.yard.z0, x1: lots[lots.length - 1]!.yard.x1, z1: lots[0]!.yard.z1 });
  }
}

/** The lane of a block: its lot paved, and a path from the alley to the sidewalk along it. Laid before the yards, whose grass would otherwise keep the part of the lane that crosses them. */
function layLane(layout: Layout, plan: BlockPlan, blockIndex: number): void {
  const index = laneOf(plan, LANE.face);
  if (index < 0) return;
  const lot = plan.lots.find((candidate) => candidate.face === LANE.face && candidate.index === index)!;
  layout.paths.push({ block: blockIndex, points: [[lot.x, plan.centreZ], [lot.x, lot.lineZ]], joins: [{ point: 1, side: lot.face }] });
  const lane = { x0: lot.lot.x0, z0: Math.min(lot.lot.z0, lot.lot.z1), x1: lot.lot.x1, z1: Math.max(lot.lot.z0, lot.lot.z1) };
  layout.lanes.push(lane);
  layout.areas.push({ surface: SURFACE.asphalt, ...lane });
}

function layPark(layout: Layout, plan: BlockPlan, blockIndex: number): void {
  const { lawn, court, courtDoor } = plan;
  layout.paths.push(...plan.paths);
  layout.areas.push({ surface: SURFACE.grass, ...lawn! }, { surface: SURFACE.asphalt, ...court! });
  layout.links.push({ place: layout.places.length, block: blockIndex, side: null });
  layout.places.push({ kind: PLACE_KIND.hangout, name: PARK_NAME, doorNode: -1, doorX: plan.centreX, doorZ: plan.centreZ, yaw: 0, x: plan.centreX, z: plan.centreZ, width: lawn!.x1 - lawn!.x0, depth: lawn!.z1 - lawn!.z0, storeys: 0, style: NO_STYLE, sector: SECTOR.recreation });
  layout.links.push({ place: layout.places.length, block: blockIndex, side: null });
  layout.places.push({ kind: PLACE_KIND.hangout, name: PLACE_NAMES.parkCourt, doorNode: -1, doorX: courtDoor![0], doorZ: courtDoor![1], yaw: 0, x: (court!.x0 + court!.x1) / 2, z: (court!.z0 + court!.z1) / 2, width: court!.x1 - court!.x0, depth: court!.z1 - court!.z0, storeys: 0, style: NO_STYLE, sector: SECTOR.recreation });
}

/** The bus stop stands on the clear path's curb edge of C1's north face, on Moore St at 10th. */
function layBusStop(layout: Layout, plans: readonly BlockPlan[], geometry: Geometry): void {
  const blockIndex = plans.findIndex((plan) => isBlock(BUS_STOP, plan));
  const lot = plans[blockIndex]!.lots.find((candidate) => candidate.face === "north" && candidate.index === BUS_STOP.at)!;
  const doorZ = lot.lineZ - geometry.sidewalkFrontage - geometry.sidewalkClear;
  layout.links.push({ place: layout.places.length, block: blockIndex, side: "north" });
  layout.places.push({ kind: PLACE_KIND.transit, name: BUS_STOP.name, doorNode: -1, doorX: lot.x, doorZ, yaw: lot.yaw, x: lot.x, z: doorZ, width: lot.width, depth: geometry.sidewalkFurniture, storeys: 0, style: NO_STYLE, sector: SECTOR.transit });
}

/** Where a unit's people come and go, and the way its door faces; `side`: the sidewalk it opens on, null for a lane. */
type UnitDoor = { x: number; z: number; yaw: number; side: Side | null };

/** The street door of `building` on `door`'s wall; one on a lane's wall gets a path from the lane's mouth, which `lay` puts down. */
function unitDoorOf(building: Place, lot: LotPlan, door: StreetDoor, lay: (lane: number, x: number, z: number) => void): UnitDoor {
  const out = drawnHalf(building.depth);
  if (door.face === FACADE_FACE.street) {
    return { x: building.x + detSin(building.yaw) * door.along, z: building.z - lot.inward * out + detCos(building.yaw) * door.along, yaw: building.yaw, side: lot.face };
  }
  // A face's across runs east on the north face and west on the south.
  const isEast = (door.face === FACADE_FACE.plusAcross) === (lot.face === "north");
  const side = isEast ? "east" : "west";
  const x = building.x + (isEast ? 1 : -1) * drawnHalf(building.width);
  const z = building.z - lot.inward * (out - door.along);
  const beside = isEast ? lot.index + Math.round(building.width / lot.width) : lot.index - 1;
  const isBlockEnd = beside < 0 || beside >= LAYOUT.lotsPerFace;
  if (!isBlockEnd) lay(beside, x, z);
  return { x, z, yaw: FACING[side], side: isBlockEnd ? side : null };
}

/** The flats, cellars and back rooms of the buildings laid so far, each a place with a street door of its own in its building's solid wall, or the building's own door where it has no room for one. */
function layUnits(layout: Layout, plans: readonly BlockPlan[]): void {
  /** By building: the walls its units' doors took, and each door by the end of the front it was wanted at (the flats of a building share one). */
  const taken = new Map<string, StreetDoor[]>();
  const doors = new Map<string, UnitDoor>();
  for (const unit of UNITS) {
    const spot = VENUE_SPOTS.find((candidate) => candidate.venue.name === unit.in)!;
    const blockIndex = plans.findIndex((plan) => isBlock(spot, plan));
    const lot = plans[blockIndex]!.lots.find((candidate) => candidate.face === spot.face && candidate.index === spot.at)!;
    const host = layout.places.findIndex((place) => place.name === unit.in);
    const building = layout.places[host]!;
    const side: StreetDoor = { face: FACADE_FACE.street, along: sideDoorAcross(building.width) };
    const others = taken.get(unit.in) ?? (building.sideDoor === true ? [side] : []);
    let door = unit.interior === undefined ? doors.get(`${unit.in} ${unit.door}`) : unitDoorOf(building, lot, side, () => {});
    if (door === undefined) {
      const wall = streetDoorOf(building, unit.door < 0 ? building.width / 2 + unit.door : unit.door - building.width / 2, others);
      if (wall !== null) taken.set(unit.in, [...others, wall]);
      const lay = (lane: number, x: number, z: number): void => {
        const mouth = plans[blockIndex]!.lots.find((candidate) => candidate.face === spot.face && candidate.index === lane)!;
        layout.paths.push({ block: blockIndex, points: [[mouth.x, mouth.lineZ], [x, z]], joins: [] });
      };
      door = wall === null ? { x: building.doorX, z: building.doorZ, yaw: building.yaw, side: spot.face } : unitDoorOf(building, lot, wall, lay);
      doors.set(`${unit.in} ${unit.door}`, door);
    }
    layout.links.push({ place: layout.places.length, block: blockIndex, side: door.side });
    layout.places.push(furnished(layout, unitPlace(unit, building, host, door, `${addressOf(plans[blockIndex]!, lot)} #${unit.level + 1}`)));
  }
}

/** A unit's place faces the way its door does: its building's footprint, turned with it. */
function unitPlace(unit: Unit, building: Place, host: number, door: UnitDoor, address: string): Place {
  const { kind, level, sector, hours, name = address } = unit;
  const { x, z } = building;
  const isTurned = door.yaw !== building.yaw;
  const [width, depth] = isTurned ? [building.depth, building.width] : [building.width, building.depth];
  const beds = kind === PLACE_KIND.home && building.interior !== undefined ? { beds: flatBeds(building, level) } : {};
  const room = unit.interior === undefined ? {} : { interior: unit.interior, hostStoreys: building.storeys };
  return { kind, name, doorNode: -1, doorX: door.x, doorZ: door.z, yaw: door.yaw, x, z, width, depth, storeys: 1, style: NO_STYLE, sector, host, level, ...room, ...beds, ...(hours === undefined ? {} : { hours }) };
}

/** The drawn-only city beyond the walls: a home on every lot, a corner market on every other block's north face. */
function layBackdrop(layout: Layout, plan: BlockPlan, geometry: Geometry): void {
  const market = (plan.column + plan.row) % 2 === 0;
  for (const lot of plan.lots) {
    const isMarket = market && lot.face === "north" && lot.index < BACKDROP_MARKET.lots;
    if (isMarket && lot.index > 0) continue;
    const width = isMarket ? BACKDROP_MARKET.lots * lot.width : lot.width;
    const x = isMarket ? (lot.x + lot.x + lot.width) / 2 : lot.x;
    const style = isMarket ? BACKDROP_MARKET.style : homeStyleOf(plan, lot);
    layout.places.push({
      kind: isMarket ? PLACE_KIND.work : PLACE_KIND.home,
      name: isMarket ? `${BACKDROP_MARKET.name} ${plan.column},${plan.row}` : addressOf(plan, lot),
      doorNode: -1,
      doorX: x,
      doorZ: lot.frontZ,
      yaw: lot.yaw,
      x,
      z: (lot.house.z0 + lot.house.z1) / 2,
      width,
      depth: geometry.houseDepth,
      storeys: HOUSE_STOREYS,
      style,
      sector: isMarket ? BACKDROP_MARKET.sector : SECTOR.residential,
    });
  }
}

/** The playable blocks' lots and places (the programme draft), then the backdrop's. */
export function layOutLots(): Lots {
  const geometry = openWorldGeometry({ ...LAYOUT });
  const plans = planBlocks(geometry);
  const layout: Layout = { places: [], links: [], buildings: [], paths: [], areas: [], dressing: [], lanes: [], plans: new Map() };
  for (const [blockIndex, plan] of plans.playable.entries()) {
    if (plan.park) {
      layPark(layout, plan, blockIndex);
      continue;
    }
    layFace(layout, plan, blockIndex, "north", geometry);
    layFace(layout, plan, blockIndex, "south", geometry);
    laySidePlaces(layout, plan, blockIndex);
    layAlley(layout, plan, blockIndex);
    layLane(layout, plan, blockIndex);
    layYards(layout, plan);
  }
  layBusStop(layout, plans.playable, geometry);
  layUnits(layout, plans.playable);
  const backdropStart = layout.places.length;
  for (const plan of plans.backdrop) layBackdrop(layout, plan, geometry);
  const { plans: _plans, ...laid } = layout;
  const ways = waysUp({ ...laid, backdropStart });
  const roofs = roofsOf(laid);
  for (const way of ways) {
    const place = laid.places[way.place]!;
    place.wayUp = way.kind;
    if (way.kind !== WAY.hatch) continue;
    // A place on the roof (the coop, the deck) has its spots, whoever comes has a chair or stands at the parapet; the house below it has none.
    const above = laid.places.find((other) => other.onRowhomeRoof === true && other.x === place.x && other.z === place.z);
    const spots = roofSpotsOf(roofs[way.roof]!, above !== undefined);
    (above ?? place).roofSpots = spots;
    (above ?? place).roofWays = roofWaysOf(roofs[way.roof]!, spots);
    if (above !== undefined) above.seats = Float32Array.from(Array.from({ length: spots.length / ROOF_SPOT_STRIDE }, (_, spot) => [...spots.subarray(spot * ROOF_SPOT_STRIDE, spot * ROOF_SPOT_STRIDE + SEAT_STRIDE)]).flat());
  }
  const lots: Lots = { geometry, blocks: plans.playable, backdropStart, ways, ...laid };
  layOpenAir(lots);
  return lots;
}
