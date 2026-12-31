import { detCos, detSin } from "../kernel/physics-core.js";
import { once } from "../kernel/scalar.ts";
import { PARK_BLOCK } from "../world/openworld/openworld-constants.ts";
import type { Building, Lots, Rect } from "../world/openworld/openworld-layout.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { parkPaint } from "../world/openworld/openworld-park.ts";
import { HOME_STYLES, STREETS_X, STREETS_Z } from "../world/openworld/openworld-programme.ts";

/** A street's name and its middle line: x (m) of one that runs north, z of one that runs east. */
type StreetLine = { name: string; at: number };

/** The town inside its walls as a drawing: SVG paths in the world's own meters, north up. */
type CityPlan = {
  /** The whole sheet: `west` and `north` are its top left corner. */
  west: number;
  north: number;
  width: number;
  depth: number;
  /** The blocks between the streets, the ways through them (alleys, lanes, the park's paths), the park's green, the houses, and whatever stands among them that is not one. */
  blocks: string;
  ways: string;
  park: string;
  homes: string;
  others: string;
  avenues: readonly StreetLine[];
  streets: readonly StreetLine[];
};

const metres = (value: number): string => String(Math.round(value * 10) / 10);
const rectPath = ({ x0, z0, x1, z1 }: Rect): string => `M${metres(x0)} ${metres(z0)}H${metres(x1)}V${metres(z1)}H${metres(x0)}Z`;
const polyPath = (poly: readonly (readonly [number, number])[]): string => `M${poly.map(([x, z]) => `${metres(x)} ${metres(z)}`).join("L")}Z`;

/** A building's ground, which stands square to the streets. */
function groundOf({ x, z, yaw, depth, width }: Building): Rect {
  const [cos, sin] = [Math.abs(detCos(yaw)), Math.abs(detSin(yaw))];
  const halfX = (cos * depth + sin * width) / 2;
  const halfZ = (sin * depth + cos * width) / 2;
  return { x0: x - halfX, z0: z - halfZ, x1: x + halfX, z1: z + halfZ };
}

function drawCity(lots: Lots): CityPlan {
  const { geometry } = lots;
  const { halfX, halfZ, blockLength, blockDepth, alley } = geometry;
  const inside = lots.buildings.filter(({ x, z }) => Math.abs(x) < halfX && Math.abs(z) < halfZ);
  const isHome = ({ style }: Building): boolean => HOME_STYLES.includes(style);
  const blockGround = lots.blocks.map(({ centreX, centreZ }): Rect => ({ x0: centreX - blockLength / 2, z0: centreZ - blockDepth / 2, x1: centreX + blockLength / 2, z1: centreZ + blockDepth / 2 }));
  const park = lots.blocks.findIndex(({ column, row }) => column === PARK_BLOCK.column && row === PARK_BLOCK.row);
  const alleys = lots.blocks.flatMap(({ centreZ }, at): Rect[] => (at === park ? [] : [{ ...blockGround[at]!, z0: centreZ - alley / 2, z1: centreZ + alley / 2 }]));
  return {
    west: -halfX,
    north: -halfZ,
    width: 2 * halfX,
    depth: 2 * halfZ,
    blocks: blockGround.map(rectPath).join(""),
    ways: [...alleys.map(rectPath), ...lots.lanes.filter(({ x0, z0 }) => Math.abs(x0) < halfX && Math.abs(z0) < halfZ).map(rectPath), ...parkPaint(lots).map(({ poly }) => polyPath(poly))].join(""),
    park: park < 0 ? "" : rectPath(blockGround[park]!),
    homes: inside.filter(isHome).map((building) => rectPath(groundOf(building))).join(""),
    others: inside.filter((building) => !isHome(building)).map((building) => rectPath(groundOf(building))).join(""),
    avenues: geometry.streetX.map((at, index) => ({ name: STREETS_X[index] ?? "", at })),
    streets: geometry.streetZ.map((at, index) => ({ name: STREETS_Z[index] ?? "", at })),
  };
}

/** The drawing the minimap and the full map share, made from the town's layout the first time one of them is up. */
export const cityPlan = once(() => drawCity(layOutLots()));

/** Where on the drawing (x, z) lies, as styles: percent from its left and its top. */
export function onPlan(x: number, z: number): { left: string; top: string } {
  const { west, north, width, depth } = cityPlan();
  return { left: `${((x - west) / width) * 100}%`, top: `${((z - north) / depth) * 100}%` };
}
