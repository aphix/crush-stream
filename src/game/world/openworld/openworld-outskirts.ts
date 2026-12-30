import { detCos, detSin } from "../../kernel/physics-core.js";
import { PREFABS } from "../catalog.ts";
import { PREFAB, SURFACE } from "../constants.ts";
import type { TrackJson } from "../track-schema.ts";
import { buildingHeight } from "./interior-kinds.ts";
import { FACING, LOOP_CORNER_RADIUS, WALL_THICKNESS } from "./openworld-constants.ts";
import { drawnHalf } from "./openworld-facade-solids.ts";
import { QUARTER_TURN } from "./openworld-fabric-constants.ts";
import type { Area, BlockPlan, Geometry, LotPlan, Lots, Rect } from "./openworld-layout.ts";
import { homeStyleOf, yardsOf } from "./openworld-lots.ts";
import { storeysOfFace } from "./openworld-storeys.ts";

type Beyond = NonNullable<TrackJson["environment"]["beyond"]>;
type BeyondProp = Beyond["props"][number];
type BeyondStreet = Beyond["streets"][number];
type EyeWall = TrackJson["environment"]["eyeWalls"][number];

/** Of the storeys a street has, those out here: each count more is a draw call for a house nobody comes near. */
const STOREYS = { least: 3, most: 4 } as const;
/** Paving out here is one slab a block's side, as high as the slabs inside. */
const SLAB_HEIGHT = 0.06;
/** Concrete blocks close a street where the cars' invisible wall crosses it: so long (m), and this clear of the wall. */
const BLOCK_LENGTH = 2;
const BLOCK_CLEAR = 0.6;
const BLOCK_SIZE = [0.64, 0.9, BLOCK_LENGTH] as const;

/** The board that is a row's street doors stands this far (m) in from the wall's face. */
const DOORS_INSET = 0.12;

/** One house in a row: its middle, the way it faces, its storeys and its facade. */
type House = { x: number; z: number; yaw: number; storeys: number; style: string };

const outOfTown = (storeys: number): number => Math.min(STOREYS.most, Math.max(STOREYS.least, storeys));

const shellOf = ({ x, z, yaw, storeys, style }: House, geometry: Geometry): BeyondProp => ({ prefab: PREFAB.buildingShell, x, z, yaw, scale: 1, size: [geometry.houseDepth, buildingHeight(storeys, false), geometry.lotFrontage], style });

function doorsOf(row: readonly House[], { houseDepth, lotFrontage }: Geometry): BeyondProp {
  const [first, last] = [row[0]!, row[row.length - 1]!];
  const [depth, height] = PREFABS[PREFAB.rowDoors].size;
  const out = drawnHalf(houseDepth) - DOORS_INSET;
  return {
    prefab: PREFAB.rowDoors,
    x: (first.x + last.x) / 2 + detCos(first.yaw) * out,
    z: (first.z + last.z) / 2 - detSin(first.yaw) * out,
    yaw: first.yaw,
    scale: 1,
    size: [depth, height, row.length * lotFrontage],
  };
}

const slabOver = ({ x0, z0, x1, z1 }: Rect): BeyondProp => ({ prefab: PREFAB.sidewalk, x: (x0 + x1) / 2, z: (z0 + z1) / 2, yaw: 0, scale: 1, size: [x1 - x0, SLAB_HEIGHT, z1 - z0] });

const eyeWallOver = (ground: Rect): EyeWall => ({ ...ground, y0: 0, y1: buildingHeight(STOREYS.most, false) });

function rowOfFace(plan: BlockPlan, face: LotPlan["face"]): House[] {
  const lots = plan.lots.filter((lot) => lot.face === face);
  const storeys = storeysOfFace(plan.row, plan.column, face === "south", lots.length);
  return lots.map((lot, at) => ({ x: lot.x, z: (lot.house.z0 + lot.house.z1) / 2, yaw: lot.yaw, storeys: outOfTown(storeys[at]!), style: homeStyleOf(plan, lot) }));
}

const faceGround = (plan: BlockPlan, face: LotPlan["face"]): Rect => {
  const lots = plan.lots.filter((lot) => lot.face === face);
  return { ...lots[0]!.house, x1: lots[lots.length - 1]!.house.x1 };
};

function sidewalkRound({ centreX, centreZ }: BlockPlan, { blockLength, blockDepth, sidewalk }: Geometry): Rect[] {
  const [x0, x1] = [centreX - blockLength / 2, centreX + blockLength / 2];
  const [z0, z1] = [centreZ - blockDepth / 2, centreZ + blockDepth / 2];
  return [
    { x0: x0 - sidewalk, x1: x1 + sidewalk, z0: z0 - sidewalk, z1: z0 },
    { x0: x0 - sidewalk, x1: x1 + sidewalk, z0: z1, z1: z1 + sidewalk },
    { x0: x0 - sidewalk, x1: x0, z0, z1 },
    { x0: x1, x1: x1 + sidewalk, z0, z1 },
  ];
}

/** The sidewalks inside the walls are the course's own. */
const isPastWalls = ({ x0, x1, z0, z1 }: Rect, { halfX, halfZ }: Geometry): boolean => Math.abs(x0 + x1) / 2 > halfX || Math.abs(z0 + z1) / 2 > halfZ;

/** Each street's middle where the last one round the outer blocks runs, from the city's. */
const lastStreets = (geometry: Geometry): { x: number; z: number } => ({ x: geometry.streetX.at(-1)! + geometry.pitchX, z: geometry.streetZ.at(-1)! + geometry.pitchZ });

/** The city's streets on through the outer blocks to the last street round them, and that street. */
function streetsOf(geometry: Geometry): BeyondStreet[] {
  const { streetX, streetZ, carriageway: width } = geometry;
  const last = lastStreets(geometry);
  const [edgeX, edgeZ] = [streetX.at(-1)!, streetZ.at(-1)!];
  // The loop rounds the city's corners: a street that leaves from one starts back where the bend does.
  const back = (at: number, edge: number): number => (Math.abs(at) === edge ? LOOP_CORNER_RADIUS : 0);
  const street = (x0: number, z0: number, x1: number, z1: number): BeyondStreet => ({ width, path: [{ x: x0, z: z0 }, { x: x1, z: z1 }] });
  const [endX, endZ] = [last.x + width / 2, last.z + width / 2];
  return [
    ...streetX.flatMap((x) => [-1, 1].map((way) => street(x, way * (edgeZ - back(x, edgeX)), x, way * last.z))),
    ...streetZ.flatMap((z) => [-1, 1].map((way) => street(way * (edgeX - back(z, edgeZ)), z, way * last.x, z))),
    ...[-1, 1].flatMap((way) => [street(-endX, way * last.z, endX, way * last.z), street(way * last.x, -endZ, way * last.x, endZ)]),
  ];
}

/** Whole lots centred on 0, their middles along a row `length` m long. */
function lotsAlong(length: number, frontage: number): number[] {
  const count = Math.floor(length / frontage);
  return Array.from({ length: count }, (_, lot) => (lot - (count - 1) / 2) * frontage);
}

/** The rows across the last street, which every street out of the city ends against. */
function closingRows(geometry: Geometry): { rows: House[][]; grounds: Rect[]; sidewalks: Rect[] } {
  const { faceToFace, sidewalk, setback, houseDepth, lotFrontage, columns, rows } = geometry;
  const last = lastStreets(geometry);
  const line = faceToFace / 2;
  const front = line + setback;
  const sides = [
    { along: "x", way: -1, yaw: FACING.south, row: -2, column: 0 },
    { along: "x", way: 1, yaw: FACING.north, row: rows + 1, column: 0 },
    { along: "z", way: -1, yaw: FACING.east, row: 0, column: -2 },
    { along: "z", way: 1, yaw: FACING.west, row: 0, column: columns + 1 },
  ] as const;
  const closing: House[][] = [];
  const grounds: Rect[] = [];
  const sidewalks: Rect[] = [];
  for (const { along, way, yaw, row, column } of sides) {
    const [run, off] = along === "x" ? [last.x, last.z] : [last.z, last.x];
    const middles = lotsAlong(2 * (run + line), lotFrontage);
    const storeys = storeysOfFace(row, column, way < 0, middles.length);
    const middle = way * (off + front + houseDepth / 2);
    const strip = (from: number, to: number): Rect => {
      const [low, high] = way < 0 ? [-off - to, -off - from] : [off + from, off + to];
      const reach = run + line;
      return along === "x" ? { x0: -reach, x1: reach, z0: low, z1: high } : { x0: low, x1: high, z0: -reach, z1: reach };
    };
    closing.push(middles.map((at, lot): House => ({ ...(along === "x" ? { x: at, z: middle } : { x: middle, z: at }), yaw, storeys: outOfTown(storeys[lot]!), style: homeStyleOf({ row, column }, { index: lot, face: way < 0 ? "south" : "north" }) })));
    grounds.push(strip(front, front + houseDepth));
    sidewalks.push(strip(line - sidewalk, line));
  }
  return { rows: closing, grounds, sidewalks };
}

/** Concrete blocks across every street where the play area's wall stands. */
function roadblocks(geometry: Geometry): BeyondProp[] {
  const { streetX, streetZ, halfX, halfZ, carriageway } = geometry;
  const off = WALL_THICKNESS + BLOCK_CLEAR;
  const block = (x: number, z: number, yaw: number): BeyondProp => ({ prefab: PREFAB.barrierBlock, x, z, yaw, scale: 1, size: [...BLOCK_SIZE] });
  const across = lotsAlong(carriageway, BLOCK_LENGTH);
  return [-1, 1].flatMap((way) => [
    ...streetX.flatMap((x) => across.map((at) => block(x + at, way * (halfZ + off), QUARTER_TURN))),
    ...streetZ.flatMap((z) => across.map((at) => block(way * (halfX + off), z + at, 0))),
  ]);
}

const paintOf = (areas: readonly Area[]): Beyond["paint"] => areas.map(({ surface, x0, z0, x1, z1 }) => ({ surface, poly: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] }));

/** The city past its walls, which nobody enters: the outer blocks as plain rows of houses, the streets on between them, and a last row where those end. `eyeWalls`: the rows as boxes a camera keeps out of. */
export function outskirtsOf({ geometry, outer }: Pick<Lots, "geometry" | "outer">): { beyond: Beyond; eyeWalls: EyeWall[] } | null {
  if (outer.length === 0) return null;
  const closing = closingRows(geometry);
  const rows = [...outer.flatMap((plan) => [rowOfFace(plan, "north"), rowOfFace(plan, "south")]), ...closing.rows];
  const sidewalks = [...outer.flatMap((plan) => sidewalkRound(plan, geometry)), ...closing.sidewalks].filter((ground) => isPastWalls(ground, geometry));
  const grounds = [...outer.flatMap((plan) => [faceGround(plan, "north"), faceGround(plan, "south")]), ...closing.grounds];
  return {
    beyond: {
      streets: streetsOf(geometry),
      paint: paintOf(outer.flatMap((plan) => [{ surface: SURFACE.asphalt, ...plan.alley! }, ...yardsOf(plan)])),
      props: [...rows.flat().map((house) => shellOf(house, geometry)), ...rows.map((row) => doorsOf(row, geometry)), ...sidewalks.map(slabOver), ...roadblocks(geometry)],
    },
    eyeWalls: grounds.map(eyeWallOver),
  };
}
