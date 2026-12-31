import { hypot2 } from "../../kernel/physics-core.js";
import { PLACE_KIND, SECTOR, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { AREA_PER_JOB, BLOCK_COLUMNS, BLOCK_COUNT, BLOCK_ROWS, FLAT_CAPACITY, HOME_CAPACITY, MAX_JOBS, MIN_JOBS, NO_PLACE, NORTH_IS_LOW_Z, WORKPLACE_KINDS } from "./civilian-constants.ts";
import { PRIVATE_PLACE_NAMES, STORY_PLACE_NAMES } from "./civilian-cast.ts";
import { KIND_COUNT } from "./civilian-names.ts";

/** What the map says that never changes, for the places inside the walls (nobody lives, works or goes beyond them): places by kind, their spots, blocks, who each can employ, the way out. */
export type MapIndex = {
  placeCount: number;
  nodeCount: number;
  placeX: Float32Array;
  placeZ: Float32Array;
  doorNode: Int32Array;
  /** The node a car at a place's kerb is got into and out of: the one beside its door (the end of its spur to the sidewalk), the door itself when it has no spur. */
  carNode: Int32Array;
  kindOf: Uint8Array;
  /** 1 for a place of `STORY_PLACE_NAMES`. */
  isStoryOnly: Uint8Array;
  /** The block (0-8, A1 first) of each place, -1 for one beyond the walls. */
  blockOf: Int8Array;
  /** The places in each block (0-8), but for those of `STORY_PLACE_NAMES`. */
  placesOfBlock: readonly Int32Array[];
  /** Places of each kind with a door on the walk graph. */
  byKind: readonly Int32Array[];
  /** The homes people live in: those with beds and the flats; every home on a map whose homes have no beds (a map with no interiors). */
  homes: Int32Array;
  /** The same in the order they fill up: from the middle of the neighbourhood outward, the flats first with houses between them (`inTurn`). */
  homesByRank: Int32Array;
  /** How many people each place in `homes` takes; 0 anywhere else. */
  homeRoom: Uint8Array;
  workplaces: Int32Array;
  jobCapacity: Uint16Array;
  /** Where those with no home are taken in, or none. */
  shelter: number;
  /** Bus stops at a portal of the map: a visitor who goes there leaves the neighbourhood. */
  exitStops: Int32Array;
  placeByName: ReadonlyMap<string, number>;
};

/** The block (0-8) a point lies in: the playable square in thirds each way, A1 north-west. */
function blockOfPosition(x: number, z: number, halfX: number, halfZ: number): number {
  const column = Math.min(BLOCK_COLUMNS - 1, Math.max(0, Math.floor(((x + halfX) * BLOCK_COLUMNS) / (2 * halfX))));
  const fromLowZ = Math.min(BLOCK_ROWS - 1, Math.max(0, Math.floor(((z + halfZ) * BLOCK_ROWS) / (2 * halfZ))));
  const row = NORTH_IS_LOW_Z ? fromLowZ : BLOCK_ROWS - 1 - fromLowZ;
  return row * BLOCK_COLUMNS + column;
}

function degreeOf(map: OpenWorldMap, node: number): number {
  return map.graph.edgeStart[node + 1]! - map.graph.edgeStart[node]!;
}

function listWhere(count: number, keep: (place: number) => boolean): Int32Array {
  const found: number[] = [];
  for (let place = 0; place < count; place++) if (keep(place)) found.push(place);
  return Int32Array.from(found);
}

/** The place inside the walls nearest (x, z) but `except` and those of `STORY_PLACE_NAMES`, the lower number on a tie; none when there is no other. */
export function nearestPlaceTo(index: MapIndex, x: number, z: number, except: number): number {
  const { placeX, placeZ, doorNode } = index;
  let best = NO_PLACE;
  let bestDistance = Infinity;
  for (let place = 0; place < index.placeCount; place++) {
    if (doorNode[place]! < 0 || place === except || index.isStoryOnly[place] === 1) continue;
    const distance = hypot2(placeX[place]! - x, placeZ[place]! - z);
    if (distance >= bestDistance) continue;
    bestDistance = distance;
    best = place;
  }
  return best;
}

/** While there are flats to let, one home in this many to fill is a house all the same: in a small city the families would have no place. */
const HOUSE_EVERY = 3;

/** Homes `near` the middle first, in the order they fill up: the flats, with a house at every `HOUSE_EVERY`th place, then the other houses. */
function inTurn(near: Int32Array, isFlat: (home: number) => boolean): Int32Array {
  const flats = near.filter(isFlat);
  const houses = near.filter((home) => !isFlat(home));
  let flat = 0;
  let house = 0;
  return near.map((_, turn) => (flat < flats.length && (house === houses.length || turn % HOUSE_EVERY !== 1) ? flats[flat++]! : houses[house++]!));
}

export function buildMapIndex(map: OpenWorldMap): MapIndex {
  const placeCount = map.places.length;
  const placeX = new Float32Array(placeCount);
  const placeZ = new Float32Array(placeCount);
  const doorNode = new Int32Array(placeCount);
  const carNode = new Int32Array(placeCount);
  const kindOf = new Uint8Array(placeCount);
  const blockOf = new Int8Array(placeCount);
  const jobCapacity = new Uint16Array(placeCount);
  const publicPlace = new Uint8Array(placeCount);
  const isStoryOnly = Uint8Array.from(map.places, ({ name }) => (STORY_PLACE_NAMES.includes(name) ? 1 : 0));
  const placeByName = new Map<string, number>();
  for (let place = 0; place < placeCount; place++) {
    const entry = map.places[place]!;
    placeX[place] = entry.x;
    placeZ[place] = entry.z;
    doorNode[place] = entry.doorNode;
    carNode[place] = entry.doorNode >= 0 && degreeOf(map, entry.doorNode) === 1 ? map.graph.edgeTo[map.graph.edgeStart[entry.doorNode]!]! : entry.doorNode;
    kindOf[place] = entry.kind;
    blockOf[place] = entry.doorNode < 0 ? -1 : blockOfPosition(entry.x, entry.z, map.halfX, map.halfZ);
    if (!placeByName.has(entry.name)) placeByName.set(entry.name, place);
    const isPublic = !PRIVATE_PLACE_NAMES.includes(entry.name);
    publicPlace[place] = isPublic ? 1 : 0;
    const employs = isPublic && (WORKPLACE_KINDS as readonly number[]).includes(entry.kind) && entry.doorNode >= 0;
    jobCapacity[place] = employs ? Math.min(MAX_JOBS, Math.max(MIN_JOBS, Math.round((entry.width * entry.depth * entry.storeys) / AREA_PER_JOB))) : 0;
  }
  const portalNodes = new Set(map.portals);
  const isHome = (place: number): boolean => kindOf[place] === PLACE_KIND.home && doorNode[place]! >= 0 && publicPlace[place] === 1 && map.places[place]!.sector !== SECTOR.shelter;
  const isFlat = (place: number): boolean => map.places[place]!.host !== undefined;
  const lettable = listWhere(placeCount, (place) => isHome(place) && (map.places[place]!.beds !== undefined || isFlat(place)));
  const homes = lettable.length > 0 ? lettable : listWhere(placeCount, isHome);
  const homeRoom = new Uint8Array(placeCount);
  for (const home of homes) homeRoom[home] = isFlat(home) ? FLAT_CAPACITY : HOME_CAPACITY;
  const away = (place: number): number => hypot2(placeX[place]!, placeZ[place]!);
  return {
    placeCount,
    nodeCount: map.graph.nodeX.length,
    placeX,
    placeZ,
    doorNode,
    carNode,
    kindOf,
    isStoryOnly,
    blockOf,
    placesOfBlock: Array.from({ length: BLOCK_COUNT }, (_, block) => listWhere(placeCount, (place) => blockOf[place] === block && isStoryOnly[place] === 0)),
    // A trade in another's building is nobody's pick by its kind: only its own rows of the interaction table send people there.
    byKind: Array.from({ length: KIND_COUNT }, (_, kind) => listWhere(placeCount, (place) => kindOf[place] === kind && doorNode[place]! >= 0 && publicPlace[place] === 1 && (kind === PLACE_KIND.home || !isFlat(place)))),
    homes,
    homesByRank: inTurn(homes.slice().sort((first, second) => away(first) - away(second) || first - second), isFlat),
    homeRoom,
    shelter: map.places.findIndex((place) => place.sector === SECTOR.shelter),
    workplaces: listWhere(placeCount, (place) => jobCapacity[place]! > 0),
    jobCapacity,
    exitStops: listWhere(placeCount, (place) => kindOf[place] === PLACE_KIND.transit && portalNodes.has(doorNode[place]!)),
    placeByName,
  };
}
