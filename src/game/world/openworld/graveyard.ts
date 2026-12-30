import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { PREFAB } from "../constants.ts";
import { HOOP_FENCE } from "../street-kit.ts";
import type { Lots } from "./openworld-layout.ts";
import { SECTOR, type Place } from "./walk-graph.ts";

/** The graveyard's stones: rows across the plot, half of each row either side of the path. Past this many the oldest stone's grave is the next one's. */
const GRAVE_ROWS = 5;
const GRAVE_COLUMNS = 8;
export const GRAVE_MAX = GRAVE_ROWS * GRAVE_COLUMNS;
/** Metres from the gate to the first row, between rows, from the path's middle to the nearest stone, and between stones. */
const FIRST_ROW = 5;
const ROW_PITCH = 4;
const FIRST_COLUMN = 1.9;
const COLUMN_PITCH = 2.2;
/** Mourners stand in two rows this far in front of the stone (m), clear of the grave's mound, this far apart. */
const MOURNER_ROWS = [2.7, 3.3] as const;
const MOURNERS_A_ROW = 6;
const MOURNER_PITCH = 0.62;
export const MOURNER_SPOTS = MOURNER_ROWS.length * MOURNERS_A_ROW;
/** Half the paved path's width and the gate's (m). */
export const GRAVE_PATH_HALF = 1.1;

/** A point of the graveyard in world metres, and a facing (a civilian's yaw). */
type GravePoint = { x: number; z: number; yaw: number };
type Plot = Pick<Place, "x" | "z" | "yaw" | "depth">;

/** The point `deep` m in from the gate's line and `across` m from the path's middle, facing the back of the plot. */
function plotPoint(plot: Plot, deep: number, across: number, out: GravePoint): void {
  const cos = detCos(plot.yaw);
  const sin = detSin(plot.yaw);
  const front = plot.depth / 2 - deep;
  out.x = plot.x + front * cos + across * sin;
  out.z = plot.z - front * sin + across * cos;
  out.yaw = detAtan2(-cos, sin);
}

/** Whoever stands by the path stands this far (m) in from its edge. */
const PATH_EDGE = 0.3;

/** The point `deep` m in from the gate at the edge of the graveyard's path (`side` -1 or 1), or in its middle (0), facing the back. */
export function graveyardPathSpot(plot: Plot, deep: number, side: number): GravePoint {
  const out = { x: 0, z: 0, yaw: 0 };
  plotPoint(plot, deep, side * (GRAVE_PATH_HALF - PATH_EDGE), out);
  return out;
}

const rowDeep = (grave: number): number => FIRST_ROW + Math.floor(grave / GRAVE_COLUMNS) * ROW_PITCH;

function columnAcross(grave: number): number {
  const column = grave % GRAVE_COLUMNS;
  return (column % 2 === 0 ? 1 : -1) * (FIRST_COLUMN + Math.floor(column / 2) * COLUMN_PITCH);
}

/** Where stone `grave` (0 to `GRAVE_MAX` - 1) stands; `yaw` is that of someone looking at its face. */
export function stoneSpot(plot: Plot, grave: number, out: GravePoint): void {
  plotPoint(plot, rowDeep(grave), columnAcross(grave), out);
}

/** Where mourner `spot` (0 to `MOURNER_SPOTS` - 1) of stone `grave` stands, facing it: the first in the middle of the front row, the second row in the gaps between the first's shoulders. */
function mournerSpot(plot: Plot, grave: number, spot: number, out: GravePoint): void {
  const place = spot % MOURNERS_A_ROW;
  const fromMiddle = spot < MOURNERS_A_ROW ? Math.floor(place / 2) + 0.5 : Math.ceil(place / 2);
  const aside = (place % 2 === 0 ? 1 : -1) * fromMiddle * MOURNER_PITCH;
  plotPoint(plot, rowDeep(grave) - MOURNER_ROWS[Math.floor(spot / MOURNERS_A_ROW)]!, columnAcross(grave) + aside, out);
}

/** The point of the graveyard's path that a mourner of stone `grave` turns off at. */
function graveTurn(plot: Plot, grave: number, spot: number, out: GravePoint): void {
  plotPoint(plot, rowDeep(grave) - MOURNER_ROWS[Math.floor(spot / MOURNERS_A_ROW)]!, 0, out);
}

/** One mourner's way in `mournerWays`: the point she turns off the path at, the spot she stands at, her yaw up the path, along the row and at the stone, and the metres up the path and along the row. */
export const MOURNER_WAY = { turnX: 0, turnZ: 1, x: 2, z: 3, pathYaw: 4, rowYaw: 5, stoneYaw: 6, pathMetres: 7, rowMetres: 8 } as const;
const MOURNER_WAY_FLOATS = 9;
const WAYS = new WeakMap<object, Float32Array>();

/** Every way from the gate to a mourner's spot, worked out once a map: they are read every frame of a funeral. */
export function mournerWays(plot: Plot): Float32Array {
  const known = WAYS.get(plot);
  if (known !== undefined) return known;
  const ways = new Float32Array(GRAVE_MAX * MOURNER_SPOTS * MOURNER_WAY_FLOATS);
  const gate = { x: 0, z: 0, yaw: 0 };
  const turn = { x: 0, z: 0, yaw: 0 };
  const spot = { x: 0, z: 0, yaw: 0 };
  plotPoint(plot, 0, 0, gate);
  for (let at = 0; at < GRAVE_MAX * MOURNER_SPOTS; at++) {
    const grave = Math.floor(at / MOURNER_SPOTS);
    graveTurn(plot, grave, at % MOURNER_SPOTS, turn);
    mournerSpot(plot, grave, at % MOURNER_SPOTS, spot);
    const rowYaw = detAtan2(spot.x - turn.x, spot.z - turn.z);
    ways.set([turn.x, turn.z, spot.x, spot.z, gate.yaw, rowYaw, spot.yaw, hypot2(turn.x - gate.x, turn.z - gate.z), hypot2(spot.x - turn.x, spot.z - turn.z)], at * MOURNER_WAY_FLOATS);
  }
  WAYS.set(plot, ways);
  return ways;
}

/** Where the way to spot `spot` at the city's grave number `serial` starts in `mournerWays`. */
export function mournerWay(serial: number, spot: number): number {
  return ((serial % GRAVE_MAX) * MOURNER_SPOTS + spot) * MOURNER_WAY_FLOATS;
}

/** The box every stone, rounded, slab or cross, is solid as (m). */
const STONE_SOLID = { thick: 0.22, tall: 0.85, wide: 0.56 } as const;
const HEADSTONE = "headstone";
/** The `style` of the course prop that is the solid of stone `grave`: it is there from the start and stands once the grave has its stone. */
export const headstoneStyle = (grave: number): string => `${HEADSTONE}:${grave}`;

export function isHeadstone(prop: { style?: string }): boolean {
  return prop.style?.startsWith(HEADSTONE) === true;
}

type StoneProp = { prefab: typeof PREFAB.invisibleWall; x: number; z: number; yaw: number; size: [number, number, number]; style: string };

/** The solids of every stone the graveyard has room for, under the drawn ones. */
export function headstoneProps(lots: Pick<Lots, "places">): StoneProp[] {
  const plot = lots.places.find((place) => place.sector === SECTOR.burial);
  if (plot === undefined) return [];
  const at: GravePoint = { x: 0, z: 0, yaw: 0 };
  return Array.from({ length: GRAVE_MAX }, (_, grave) => {
    stoneSpot(plot, grave, at);
    return { prefab: PREFAB.invisibleWall, x: at.x, z: at.z, yaw: plot.yaw, size: [STONE_SOLID.thick, STONE_SOLID.tall, STONE_SOLID.wide], style: headstoneStyle(grave) };
  });
}

type FenceProp = { prefab: typeof PREFAB.hoopFence; x: number; z: number; yaw: number };

/** Low iron fence round the graveyard, open at the gate. */
export function graveyardProps(lots: Lots): FenceProp[] {
  const props: FenceProp[] = [];
  const plot = lots.places.find((place) => place.sector === SECTOR.burial);
  if (plot === undefined) return props;
  const run = 2 * HOOP_FENCE.halfLength;
  const inset = 0.3;
  const at: GravePoint = { x: 0, z: 0, yaw: 0 };
  const half = plot.width / 2 - inset;
  for (let across = -half + run / 2; across <= half - run / 2 + 1e-6; across += run) {
    for (const deep of [inset, plot.depth - inset]) {
      if (deep === inset && Math.abs(across) < GRAVE_PATH_HALF + run / 2) continue;
      plotPoint(plot, deep, across, at);
      props.push({ prefab: PREFAB.hoopFence, x: at.x, z: at.z, yaw: plot.yaw });
    }
  }
  for (let deep = inset + run / 2; deep <= plot.depth - inset - run / 2 + 1e-6; deep += run) {
    for (const across of [-half, half]) {
      plotPoint(plot, deep, across, at);
      props.push({ prefab: PREFAB.hoopFence, x: at.x, z: at.z, yaw: plot.yaw + Math.PI / 2 });
    }
  }
  return props;
}
