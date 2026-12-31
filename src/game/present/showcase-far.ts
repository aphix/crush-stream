import { detCos, detSin } from "../kernel/physics-core.js";
import { once } from "../kernel/scalar.ts";
import { PREFAB } from "../world/constants.ts";
import { OPEN_SIDE } from "../world/openworld/facade-windows.ts";
import { buildingHeight, DEFAULT_STOREYS, MAX_STOREYS, MIN_STOREYS } from "../world/openworld/interior-kinds.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { PARK_LAMP } from "../world/openworld/openworld-park.ts";
import { BRICK_STYLE, HOME_STYLES } from "../world/openworld/openworld-programme.ts";
import { buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import { PARK_KINDS, SKIN_PREFIX, STREET_KINDS, type StreetTreeKind } from "../world/openworld/openworld-tree-style.ts";
import type { InteriorKind, Place } from "../world/openworld/walk-graph.ts";
import type { Placed } from "../world/placements.ts";
import { TREE_SCALE } from "../world/scenery.ts";
import { streetSignStyle } from "../world/street-kit.ts";
import { facadeSkin, SLAB_STYLE, splitFacadeSkin } from "./facades.ts";
import { SCENERY_EDGE, standRows, type Stand, type StandRow } from "./showcase-gallery-rows.ts";

/**
 * The showcase's far block: everything the courses and the open world draw that the people, car and gallery rows do not hold, in rows past the scenery rows (`SCENERY_EDGE`), small things first and the tallest
 * last. It is drawn only (nothing here is a collider or a knockable), so it is not among the dummies' props (`SHOWCASE_PROPS`). A row that holds no stand reserves its depth for something that is not a placement:
 * the people, the animals, the guns and the traffic lights (`ShowcaseFarArt`).
 */

/** A prefab's `+Z` front turned to face the eye: the memorials and the Mall's halls are drawn facing `+Z`, where the gallery's props face `+X`. */
const FACE_FROM_Z = Math.PI;
/** Along the row's own x: a long prefab (a pool, the White House) laid with its length across the eye's view. */
const LONG_ACROSS_VIEW = 0;

/** The depth (m) a row of people takes: a figure and the room to walk round it. */
const PEOPLE_DEPTH = 3;
/** Open ground (m) kept before a row the eye stands back from to see whole: the people, and each row of house and shop fronts. */
const STREET_DEPTH = 14;

/** One block of the open world's streets with its four junctions' lights: lots one a face and no depth, so the heads stand about 24 m by 39 m apart. */
const SIGNAL_BLOCK = { ...LAYOUT, columns: 1, rows: 1, lotsPerFace: 1, lotDepth: 8, houseDepth: 4 };
/** The road network the traffic lights are drawn for (`TrafficLightArt`). */
export const signalNetwork = once(() => buildRoadNetwork(openWorldGeometry(SIGNAL_BLOCK)));

/** An acorn lamp's plan (m): its night light's pool on the ground, which is much wider than its post. */
const LAMP_POOL_PLAN = [9, 9] as const;

/** What the open world's pavements are furnished with (`street-kit.ts`), the street sign naming two streets of the city. */
const FURNITURE: readonly Stand[] = [
  { prefab: PREFAB.bench },
  { prefab: PREFAB.bikeRack },
  { prefab: PREFAB.litterBin },
  { prefab: PREFAB.parkingMeter },
  { prefab: PREFAB.hydrant },
  { prefab: PREFAB.cafeSet },
  { prefab: PREFAB.busShelter },
  { prefab: PREFAB.busStopSign },
  { prefab: PREFAB.newsBox },
  { prefab: PREFAB.lawnChair },
  { prefab: PREFAB.streetSign, style: streetSignStyle("Market St", "Broad St") },
  { prefab: PREFAB.bollard },
  { prefab: PREFAB.utilityPole },
  { prefab: PREFAB.cellarDoor },
  { prefab: PREFAB.hoopFence },
  { prefab: PREFAB.streetBarrier },
  { prefab: PREFAB.partyGrill },
  { prefab: PREFAB.partyTable },
  { prefab: PREFAB.partySpeaker },
  { prefab: PREFAB.pavilion },
  { prefab: PREFAB.acornLamp, plan: LAMP_POOL_PLAN },
  { prefab: PREFAB.acornLamp, style: PARK_LAMP, plan: LAMP_POOL_PLAN },
];

/** A street tree's drawn plan (m, along the row and across it): its canopy's reach at `TREE_SCALE`, which the prefab's own size does not hold, and which leans toward the street (across the row). */
const TREE_PLAN: Readonly<Record<StreetTreeKind, readonly [number, number]>> = {
  plane: [9.2, 13.2],
  linden: [5.4, 8.6],
  young: [2.6, 3.4],
  cherry: [4.8, 8.2],
  parkPlane: [11, 16.2],
  parkLinden: [7.8, 11.6],
};
const TREES: readonly Stand[] = [...STREET_KINDS, ...PARK_KINDS].map((kind) => ({ prefab: PREFAB.tree, scale: TREE_SCALE, style: `${SKIN_PREFIX}:${kind}`, plan: TREE_PLAN[kind] }));

/** The car parts the number keys throw, standing for once, and the junkyard's wreck, Carhenge and crane. */
const JUNK: readonly Stand[] = [
  { prefab: PREFAB.muscleBumper },
  { prefab: PREFAB.monsterWheel },
  { prefab: PREFAB.carWheel },
  { prefab: PREFAB.wreck },
  { prefab: PREFAB.carhenge },
  { prefab: PREFAB.junkCrane, plan: [12.6, 28.4] },
];

/** The Mall's memorials, the plain marble block and a museum slab (a marble block that wide and tall is drawn in the federal style). */
const MEMORIALS: readonly Stand[] = [
  { prefab: PREFAB.garfieldMonument, yaw: FACE_FROM_Z },
  { prefab: PREFAB.peaceMonument, yaw: FACE_FROM_Z },
  { prefab: PREFAB.grantMemorial, yaw: FACE_FROM_Z },
  { prefab: PREFAB.plaza },
  { prefab: PREFAB.marble },
  { prefab: PREFAB.marble, size: [40, 14, 12], skin: SLAB_STYLE },
];

/** The towers: the plant's cooling tower and stack, Havana's star tower and the Washington Monument. */
const TOWERS: readonly Stand[] = [{ prefab: PREFAB.coolingTower }, { prefab: PREFAB.smokestack }, { prefab: PREFAB.monument }, { prefab: PREFAB.obelisk }];

/** The reflecting pool and the round basin; the long pool lies across the view. */
const POOLS: readonly Stand[] = [{ prefab: PREFAB.pool, yaw: LONG_ACROSS_VIEW }, { prefab: PREFAB.basin }];

/** The White House (its north front toward the eye) and the Lincoln Memorial; the Capitol, its west stair drawn past its footprint, and the Capitol Reflecting Pool. */
const HALLS: readonly Stand[] = [{ prefab: PREFAB.whiteHouse, yaw: LONG_ACROSS_VIEW, plan: [202, 51] }, { prefab: PREFAB.lincoln, yaw: FACE_FROM_Z }];
const CAPITOL: readonly Stand[] = [{ prefab: PREFAB.capitol, plan: [240, 136] }, { prefab: PREFAB.capitolPool, plan: [232, 175] }];

/** A building the far block enters: its interior (and, a rowhome, its facade style and storeys; a business takes the city's first of its kind), the sides of it with no neighbour against them, and whether neighbours stand against both (its side walls drawn blank). */
type Enterable = { interior: InteriorKind; style?: string; storeys?: number; openSides: number; party?: true };

const BOTH_SIDES = OPEN_SIDE.plusAcross | OPEN_SIDE.minusAcross;
const HOME: InteriorKind = "rowhome";
const HOME_STOREYS = Array.from({ length: MAX_STOREYS - MIN_STOREYS + 1 }, (_, at) => MIN_STOREYS + at);
/** One rowhome of each style at each storey count, each alone. */
const HOMES: readonly Enterable[] = HOME_STOREYS.flatMap((storeys) => HOME_STYLES.map((style): Enterable => ({ interior: HOME, style, storeys, openSides: BOTH_SIDES })));
/** Three brick rowhomes wall to wall: the middle one's sides are party walls. The row runs toward +x, which is the plan's +across. */
const TERRACE: readonly Enterable[] = [
  { interior: HOME, style: BRICK_STYLE, storeys: DEFAULT_STOREYS, openSides: OPEN_SIDE.minusAcross },
  { interior: HOME, style: BRICK_STYLE, storeys: DEFAULT_STOREYS + 1, openSides: 0, party: true },
  { interior: HOME, style: BRICK_STYLE, storeys: DEFAULT_STOREYS, openSides: OPEN_SIDE.plusAcross },
];
/** One of each business with a room behind its windows: a coffee shop, a bar, an office and a corner store. */
const BUSINESSES: readonly InteriorKind[] = ["coffee", "bar", "office", "store"];
const SHOPS: readonly Enterable[] = BUSINESSES.map((interior): Enterable => ({ interior, openSides: BOTH_SIDES }));

/** The enterable buildings among the far block's placements, in the order their rows are laid: the lone homes, the terrace, the shops. */
const ENTERABLES: readonly Enterable[] = [...HOMES, ...TERRACE, ...SHOPS];

/** The city's own place that has `building`'s interior (and its facade style and storeys, where it names them), which its look and its door's spot are taken from. */
function templateOf(places: readonly Place[], building: Enterable): Place {
  const found = places.find((place) => place.interior === building.interior && (building.style ?? place.style) === place.style && (building.storeys ?? place.storeys) === place.storeys && place.doorNode >= 0);
  if (found === undefined) throw new Error(`the city has no ${building.interior} in ${building.style ?? "any style"} of ${building.storeys ?? "any"} storeys`);
  return found;
}

/** The stand of a building as the city draws it: its drawn-only shell at the template's footprint and height, in the skin its facade style, storeys and party walls name. */
function standOf(building: Enterable, template: Place): Stand {
  const height = buildingHeight(template.storeys, template.interior !== HOME);
  const skin = facadeSkin(splitFacadeSkin(template.style).style, template.storeys, building.party === true);
  return { prefab: PREFAB.buildingShell, size: [template.depth, height, template.width], skin, still: TERRACE.includes(building) };
}

/** The city's place `template` moved to stand where `placed` does (its door's offset turned with it), with the sides open that `building` says. */
function placeAt(template: Place, placed: Placed, building: Enterable): Place {
  const offsetX = template.doorX - template.x;
  const offsetZ = template.doorZ - template.z;
  // Into the building's own frame (front, across) and back out at the new turn.
  const front = offsetX * detCos(template.yaw) - offsetZ * detSin(template.yaw);
  const across = offsetX * detSin(template.yaw) + offsetZ * detCos(template.yaw);
  return {
    ...template,
    x: placed.x,
    z: placed.z,
    yaw: placed.yaw,
    doorX: placed.x + front * detCos(placed.yaw) + across * detSin(placed.yaw),
    doorZ: placed.z - front * detSin(placed.yaw) + across * detCos(placed.yaw),
    openSides: building.openSides,
    // No yard behind it here.
    backDoor: undefined,
    // The template's seats, counter and aisle are spots in the city: nobody sits or queues in the showcase.
    seats: undefined,
    stoopSeats: undefined,
    counter: undefined,
    standSpots: undefined,
    aisle: undefined,
    standRoom: undefined,
  };
}

/** The middle (z, m) of each row the far block keeps clear for what is not a placement. */
type ClearRows = { civilians: number; streetBodies: number; farFigures: number; armed: number; animals: number; signals: number };

/** What the far block is: every placement (drawn only), the width and depth each was given along its row and across it, the enterable buildings' places (in the order of `ENTERABLES`), those of them whose street doors stand open (the lone rowhomes), and where its clear rows stand. */
type FarBlock = { placed: readonly Placed[]; boxes: readonly { width: number; depth: number }[]; places: readonly Place[]; heldOpen: readonly Place[]; rowZ: ClearRows };

function buildFar(): FarBlock {
  const city = buildOpenWorldMap(layOutLots()).places;
  const templates = new Map(ENTERABLES.map((building) => [building, templateOf(city, building)] as const));
  const standsOf = (buildings: readonly Enterable[]): Stand[] => buildings.map((building) => standOf(building, templates.get(building)!));
  const network = signalNetwork();
  const rows: StandRow[] = [];
  /** `row` joins the block behind the rows before it; its index among them. */
  const lay = (row: StandRow): number => rows.push(row) - 1;
  const people: StandRow = { stands: [], gap: 0, depth: PEOPLE_DEPTH };
  const street: StandRow = { stands: [], gap: 0, depth: STREET_DEPTH };
  lay({ stands: FURNITURE, gap: 1.5 });
  lay({ stands: TREES, gap: 2 });
  lay({ stands: JUNK, gap: 3 });
  lay(street);
  const clear = { civilians: lay(people), streetBodies: lay(people), farFigures: lay(people), armed: lay(people), animals: lay(people) };
  lay({ stands: POOLS, gap: 10 });
  const signals = lay({ stands: [], gap: 0, depth: network.pitchZ + 2 * network.boxHalf });
  lay({ stands: standsOf(HOMES), gap: 3 });
  lay(street);
  lay({ stands: standsOf(TERRACE), gap: 0 });
  lay(street);
  lay({ stands: standsOf(SHOPS), gap: 4 });
  lay({ stands: MEMORIALS, gap: 8 });
  lay({ stands: TOWERS, gap: 12 });
  lay({ stands: HALLS, gap: 20 });
  lay({ stands: CAPITOL, gap: 20 });
  const stood = standRows(SCENERY_EDGE, rows);
  const middle = (row: number): number => stood.centres[row]!;
  const shells = stood.placed.filter((placed) => placed.prefab === PREFAB.buildingShell);
  const places = ENTERABLES.map((building, at) => placeAt(templates.get(building)!, shells[at]!, building));
  const rowZ = { civilians: middle(clear.civilians), streetBodies: middle(clear.streetBodies), farFigures: middle(clear.farFigures), armed: middle(clear.armed), animals: middle(clear.animals), signals: middle(signals) };
  return { placed: stood.placed, boxes: stood.boxes, places, heldOpen: places.slice(0, HOMES.length), rowZ };
}

/** The far block, laid on first asking (the city's layout is its templates). */
export const showcaseFar = once(buildFar);

/** How far (m) the set reaches behind the car rows. */
const FRONT_REACH = 30;

/** The set's footprint (m) from behind its car rows to the far block's farthest corners: the free eye's reach is scaled from it. */
export const showcaseBounds = once(() => {
  const { placed, boxes } = showcaseFar();
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: -FRONT_REACH, maxZ: -Infinity };
  for (let at = 0; at < placed.length; at++) {
    const { x, z } = placed[at]!;
    const { width, depth } = boxes[at]!;
    bounds.minX = Math.min(bounds.minX, x - width / 2);
    bounds.maxX = Math.max(bounds.maxX, x + width / 2);
    bounds.maxZ = Math.max(bounds.maxZ, z + depth / 2);
  }
  return bounds;
});
