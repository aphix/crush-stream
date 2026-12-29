import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { PREFABS, type PrefabId } from "../catalog.ts";
import { PREFAB } from "../constants.ts";
import { streetSignStyle } from "../street-kit.ts";
import { mulberry32 } from "../placements.ts";
import { SCENERY_ASSETS } from "../scenery-assets/index.ts";
import { assetPrefab } from "../scenery-assets/pick.ts";
import type { SceneryAsset } from "../scenery-assets/types.ts";
import {
  ASSET,
  BOLLARD_SPOTS,
  CELLAR,
  CELLAR_SEED,
  CORNER_POCKET,
  CROSSING_AXIS_TOLERANCE,
  CROSSWALK_DEPTH,
  DRAIN_FROM_CORNER,
  DRAIN_PAST_CURB,
  FABRIC_SEED,
  FRONTAGE_KITS,
  FURNITURE_CORNER_CLEAR,
  FURNITURE_GAP,
  HYDRANT_ITEM,
  HYDRANT_SHARE,
  KIT_SLIDE,
  LAMP_CLEARANCE,
  PIECE,
  QUARTER_TURN,
  SHELTER_WALL,
  SLIDE_STEP,
  STOP_CURB,
  STOP_CURB_REACH,
  STOP_KIT,
  STOP_SHELTER_REACH,
  STOP_SLIDE,
  TREE_CROWN_CLEARANCE,
  type FurniturePiece,
  type KitItem,
} from "./openworld-fabric-constants.ts";
import type { BlockRef, Geometry, Lots } from "./openworld-layout.ts";
import { BAY, homeFrontages } from "./openworld-facade-solids.ts";
import { STREETS_X, STREETS_Z } from "./openworld-programme.ts";
import { HEADING_DX, HEADING_DZ } from "./openworld-roads.ts";
import { serviceKerbs } from "./openworld-transit.ts";
import { DRIVEWAY, hasGarage, isOnDriveway } from "./garage-bay.ts";
import { KERB_STRIP, lampStations, sidePoint, sidesOf, treeStations, type BlockSide } from "./openworld-sides.ts";
import { PLACE_KIND, type WalkGraph } from "./walk-graph.ts";

/** A course prop as the schema takes it: a street kit prefab, a scenery asset on its generic prefab, or a box of invisible wall. */
type FabricProp = { prefab: PrefabId; x: number; z: number; yaw: number; asset?: string; size?: [number, number, number]; style?: string };

const CORNER_SIGNS = [-1, 1] as const;
const SLIDE_DIRECTIONS = [1, -1] as const;
const ROWS: ReadonlyMap<string, SceneryAsset> = new Map(SCENERY_ASSETS.map((row) => [row.id, row]));

function rowOf(asset: string): SceneryAsset {
  const row = ROWS.get(asset);
  if (row === undefined) throw new Error(`openworld fabric: no scenery asset "${asset}"`);
  return row;
}

function assetProp(asset: string, x: number, z: number, yaw: number, size?: [number, number, number]): FabricProp {
  const prop: FabricProp = { prefab: assetPrefab(rowOf(asset)), asset, x, z, yaw };
  if (size !== undefined) prop.size = size;
  return prop;
}

/** Marked crossings: bars with the traffic, laid across the carriageway at the middle of every crossing edge of the walk graph, in as many decals as cover it at the asset's own pitch. */
function crossingProps(geometry: Geometry, graph: WalkGraph): FabricProp[] {
  const count = Math.max(1, Math.round(geometry.carriageway / rowOf(ASSET.crosswalk).size[0]));
  const width = geometry.carriageway / count;
  const props: FabricProp[] = [];
  for (let node = 0; node < graph.nodeX.length; node++) {
    for (let edge = graph.edgeStart[node]!; edge < graph.edgeStart[node + 1]!; edge++) {
      const other = graph.edgeTo[edge]!;
      if (graph.edgeCrossing[edge] === 0 || other < node) continue;
      const middleX = (graph.nodeX[node]! + graph.nodeX[other]!) / 2;
      const middleZ = (graph.nodeZ[node]! + graph.nodeZ[other]!) / 2;
      const alongX = Math.abs(graph.nodeZ[node]! - graph.nodeZ[other]!) < CROSSING_AXIS_TOLERANCE;
      for (let step = 0; step < count; step++) {
        const offset = (step - (count - 1) / 2) * width;
        props.push(assetProp(ASSET.crosswalk, alongX ? middleX + offset : middleX, alongX ? middleZ : middleZ + offset, alongX ? 0 : QUARTER_TURN, [width, 1, CROSSWALK_DEPTH]));
      }
    }
  }
  return props;
}

/** One manhole cover in the middle of each street segment (between two intersections), in the middle of a travel lane, alternating lanes from segment to segment. */
function manholeProps(geometry: Geometry, random: () => number): FabricProp[] {
  const lane = geometry.travelLane / 2;
  const props: FabricProp[] = [];
  const cover = (x: number, z: number): void => {
    props.push(assetProp(ASSET.manhole, x, z, random() * 2 * Math.PI));
  };
  for (let row = 0; row < geometry.streetZ.length; row++) {
    for (let column = 0; column + 1 < geometry.streetX.length; column++) {
      cover((geometry.streetX[column]! + geometry.streetX[column + 1]!) / 2, geometry.streetZ[row]! + ((row + column) % 2 === 0 ? lane : -lane));
    }
  }
  for (let column = 0; column < geometry.streetX.length; column++) {
    for (let row = 0; row + 1 < geometry.streetZ.length; row++) {
      cover(geometry.streetX[column]! + ((row + column) % 2 === 0 ? lane : -lane), (geometry.streetZ[row]! + geometry.streetZ[row + 1]!) / 2);
    }
  }
  return props;
}

/** Whether a block corner is one of the perimeter loop's four rounded corners, where the road swings in over the sidewalk. */
function isLoopCorner(block: BlockRef, signX: number, signZ: number, geometry: Geometry): boolean {
  const outwardX = signX < 0 ? block.column === 0 : block.column === geometry.columns - 1;
  const outwardZ = signZ < 0 ? block.row === 0 : block.row === geometry.rows - 1;
  return outwardX && outwardZ;
}

/** At two opposite block corners of each intersection a street sign, its blades along the two streets carrying their names; at the other two, bollards round the curb and a storm drain in the gutter. None at the perimeter loop's rounded corners. */
function cornerProps(lots: Lots): FabricProp[] {
  const geometry = lots.geometry;
  const props: FabricProp[] = [];
  for (const block of lots.blocks) {
    for (const signX of CORNER_SIGNS) {
      for (const signZ of CORNER_SIGNS) {
        if (isLoopCorner(block, signX, signZ, geometry)) continue;
        const cornerX = block.centreX + (signX * geometry.blockLength) / 2;
        const cornerZ = block.centreZ + (signZ * geometry.blockDepth) / 2;
        // The blade along x names the street running along x (a row of `streetZ`), the blade along z the one along z.
        const alongX = STREETS_Z[block.row + (signZ > 0 ? 1 : 0)];
        const alongZ = STREETS_X[block.column + (signX > 0 ? 1 : 0)];
        if (signX !== signZ) {
          for (const [outX, outZ] of BOLLARD_SPOTS) props.push({ prefab: PREFAB.bollard, x: cornerX + signX * outX, z: cornerZ + signZ * outZ, yaw: 0 });
          props.push(assetProp(ASSET.drain, cornerX - signX * DRAIN_FROM_CORNER, cornerZ + signZ * (geometry.sidewalk + DRAIN_PAST_CURB), 0));
          continue;
        }
        if (alongX === undefined || alongZ === undefined) continue;
        props.push({ prefab: PREFAB.streetSign, x: cornerX + signX * CORNER_POCKET, z: cornerZ + signZ * CORNER_POCKET, yaw: 0, style: streetSignStyle(alongX, alongZ) });
      }
    }
  }
  return props;
}

/** A face's furniture strip: what already stands along it, as pairs of (from, to) along the face (m). */
type Lane = { side: BlockSide; taken: number[] };

function laneOf(side: BlockSide, keepsDriveway: boolean): Lane {
  const lane: Lane = { side, taken: [] };
  for (const along of lampStations(side)) lane.taken.push(along - LAMP_CLEARANCE, along + LAMP_CLEARANCE);
  for (const along of treeStations(side)) lane.taken.push(along - TREE_CROWN_CLEARANCE, along + TREE_CROWN_CLEARANCE);
  if (keepsDriveway && side.alongX && isOnDriveway((DRIVEWAY.x0 + DRIVEWAY.x1) / 2, sidePoint(side, 0, KERB_STRIP).z)) lane.taken.push(DRIVEWAY.x0, DRIVEWAY.x1);
  return lane;
}

function isFree(lane: Lane, from: number, to: number): boolean {
  if (from < lane.side.start + FURNITURE_CORNER_CLEAR || to > lane.side.start + lane.side.length - FURNITURE_CORNER_CLEAR) return false;
  for (let index = 0; index < lane.taken.length; index += 2) if (from < lane.taken[index + 1]! && to > lane.taken[index]!) return false;
  return true;
}

/** A piece's box (m): along its front, up, across; its prefab's catalogue box. */
function pieceSize(piece: FurniturePiece): readonly [number, number, number] {
  return PREFABS[piece.prefab].size;
}

/** Half the length (m) along the face of a piece turned `turn` off facing the street. */
function alongHalf(piece: FurniturePiece, turn: number): number {
  const [depth, , width] = pieceSize(piece);
  return (width * Math.abs(detCos(turn)) + depth * Math.abs(detSin(turn))) / 2;
}

/** A piece as a course prop at (x, z), turned `yaw`. */
function pieceProp(piece: FurniturePiece, x: number, z: number, yaw: number): FabricProp {
  return { prefab: piece.prefab, x, z, yaw };
}

/** The solid back panel of a bus shelter standing at (x, z) turned `yaw` (its front, local +x, to the curb). */
function shelterWall(x: number, z: number, yaw: number): FabricProp {
  return { prefab: PREFAB.invisibleWall, x: x - detCos(yaw) * SHELTER_WALL.back, z: z + detSin(yaw) * SHELTER_WALL.back, yaw, size: [SHELTER_WALL.thickness, SHELTER_WALL.height, SHELTER_WALL.length] };
}

/** Stand `item` as near `preferred` along the lane as it fits, sliding either way up to `slide` m; whether it fit. */
function standItem(lane: Lane, item: KitItem, preferred: number, slide: number, geometry: Geometry, props: FabricProp[]): boolean {
  const half = alongHalf(item.piece, item.turn);
  for (let step = 0; step * SLIDE_STEP <= slide; step++) {
    for (const direction of SLIDE_DIRECTIONS) {
      if (step === 0 && direction < 0) continue;
      const along = preferred + direction * step * SLIDE_STEP;
      if (!isFree(lane, along - half - FURNITURE_GAP, along + half + FURNITURE_GAP)) continue;
      lane.taken.push(along - half, along + half);
      const at = sidePoint(lane.side, along, geometry.sidewalk - item.stripShare * geometry.sidewalkFurniture);
      const yaw = lane.side.outwardYaw + item.turn;
      props.push(pieceProp(item.piece, at.x, at.z, yaw));
      if (item.piece === PIECE.busShelter) props.push(shelterWall(at.x, at.z, yaw));
      return true;
    }
  }
  return false;
}

/** Stand a place's frontage kit on its face; a piece that finds no room is left out, and a bus stop's shelter may slide the whole face. */
function standKit(lanes: readonly (readonly Lane[])[], lots: Lots, index: number, props: FabricProp[]): void {
  const place = lots.places[index]!;
  const kit = FRONTAGE_KITS[place.kind];
  const link = lots.links.find((candidate) => candidate.place === index);
  if (kit === undefined || link === undefined || link.side === null || index >= lots.backdropStart) return;
  const isBusStop = place.kind === PLACE_KIND.transit;
  if (!isBusStop && (place.storeys === 0 || place.host !== undefined)) return;
  const lane = lanes[link.block]!.find((candidate) => candidate.side.side === link.side)!;
  const door = lane.side.alongX ? place.doorX : place.doorZ;
  for (const [slot, item] of kit.entries()) {
    const slide = isBusStop && slot === 0 ? lane.side.length : KIT_SLIDE;
    if (!standItem(lane, item, door + item.offset, slide, lots.geometry, props) && item.eitherSide) standItem(lane, item, door - item.offset, slide, lots.geometry, props);
  }
}

/** A bus stop out in the streets: the face its kerb belongs to, where along it the standing bus's middle is (m), and which way the bus heads along it. */
type StreetStop = { lane: Lane; along: number; ahead: number };

/** The bus stops out in the streets, all but the one at the bus stop's own shelter. */
function streetStops(lanes: readonly (readonly Lane[])[], lots: Lots): StreetStop[] {
  const { bus, spots } = serviceKerbs();
  const stops: StreetStop[] = [];
  for (const spot of bus) {
    const x = spots.x[spot]!;
    const z = spots.z[spot]!;
    if (lots.places.some((place) => place.kind === PLACE_KIND.transit && hypot2(place.doorX - x, place.doorZ - z) < STOP_SHELTER_REACH)) continue;
    let nearest: Lane | null = null;
    // A stop belongs to the shipped streets: on another layout no curb may lie beside it.
    let nearestGap = STOP_CURB_REACH;
    for (const lane of lanes.flat()) {
      const along = lane.side.alongX ? x : z;
      if (along < lane.side.start || along > lane.side.start + lane.side.length) continue;
      const curb = sidePoint(lane.side, along, lots.geometry.sidewalk);
      const gap = hypot2(curb.x - x, curb.z - z);
      if (gap >= nearestGap) continue;
      nearest = lane;
      nearestGap = gap;
    }
    if (nearest === null) continue;
    const heading = spots.heading[spot]!;
    stops.push({ lane: nearest, along: nearest.side.alongX ? x : z, ahead: HEADING_DX[heading]! + HEADING_DZ[heading]! });
  }
  return stops;
}

/** Bus stops first (their shelter is the widest piece), then the businesses' kits, the signs and benches of the stops out in the streets and a hydrant per face: round lamps and street trees, and off the curb where people get on and off the bus. */
function frontageProps(lots: Lots, random: () => number): FabricProp[] {
  const keepsDriveway = hasGarage(lots);
  const lanes = lots.blocks.map((block) => sidesOf(block, lots.geometry).map((side) => laneOf(side, keepsDriveway)));
  const props: FabricProp[] = [];
  const stops = streetStops(lanes, lots);
  for (const { lane, along } of stops) lane.taken.push(along - STOP_CURB, along + STOP_CURB);
  for (const [index, place] of lots.places.entries()) if (place.kind === PLACE_KIND.transit) standKit(lanes, lots, index, props);
  for (const [index, place] of lots.places.entries()) if (place.kind !== PLACE_KIND.transit) standKit(lanes, lots, index, props);
  for (const { lane, along, ahead } of stops) for (const item of STOP_KIT) standItem(lane, item, along + ahead * item.offset, STOP_SLIDE, lots.geometry, props);
  for (const faces of lanes) {
    for (const lane of faces) {
      const preferred = lane.side.start + lane.side.length * (HYDRANT_SHARE.min + (HYDRANT_SHARE.max - HYDRANT_SHARE.min) * random());
      standItem(lane, HYDRANT_ITEM, preferred, lane.side.length, lots.geometry, props);
    }
  }
  return props;
}

/** Steel cellar doors in the sidewalk before a seeded share of the rowhomes inside the walls, beside the stoop on a seeded side, from just past the property line. */
function cellarProps(lots: Lots): FabricProp[] {
  const random = mulberry32(CELLAR_SEED);
  const props: FabricProp[] = [];
  for (const link of lots.links) {
    if (link.side === null || link.place >= lots.backdropStart) continue;
    // Only a rowhome has a bay and a stoop (`homeFrontages`: the modern infill and the church have neither).
    const [frontage] = homeFrontages([lots.places[link.place]!]);
    if (frontage === undefined || random() >= CELLAR.share) continue;
    // The house's front is its local +x, (cos yaw, -sin yaw); along the front is its local z, (sin yaw, cos yaw), as the kit's boxes are laid (`boxOn`).
    const out = BAY.out + CELLAR.gap + PREFABS[PREFAB.cellarDoor].size[0] / 2;
    const across = BAY.across + BAY.front / 2;
    const cos = detCos(frontage.yaw);
    const sin = detSin(frontage.yaw);
    props.push({ prefab: PREFAB.cellarDoor, x: frontage.x + cos * out + sin * across, z: frontage.z - sin * out + cos * across, yaw: frontage.yaw });
  }
  return props;
}

/** The city's street fabric as course props: marked crossings at the walk graph's crossing edges and a manhole cover per street segment (scenery-asset decals), street signs, bollards and storm drains at block corners, a hydrant per block face, cellar doors before some rowhomes and the frontage kits of businesses and the bus stop (street kit prefabs). */
export function fabricProps(lots: Lots, graph: WalkGraph): FabricProp[] {
  const random = mulberry32(FABRIC_SEED);
  return [...crossingProps(lots.geometry, graph), ...manholeProps(lots.geometry, random), ...cornerProps(lots), ...frontageProps(lots, random), ...cellarProps(lots)];
}
