import { PREFAB } from "../constants.ts";
import { LAMP_FROM_CURB } from "./openworld-constants.ts";
import type { Lots } from "./openworld-layout.ts";
import { sidePoint, sidesOf } from "./openworld-sides.ts";

/** How far (m) from the middle of its alley a pole stands: clear of the alley's mouth, half way between two street trees. */
const OFF_ALLEY = 3.6;

/** The poles that carry the city's power, one a block, each at the mouth of its block's alley on a street inside the city: with it down the block is dark (`PowerTable`). */
export function utilityPoleProps({ blocks, geometry }: Lots): { prefab: typeof PREFAB.utilityPole; x: number; z: number; yaw: number }[] {
  return blocks.map((block) => {
    const side = sidesOf(block, geometry).find((face) => face.side === (block.column === 0 ? "east" : "west"))!;
    return { prefab: PREFAB.utilityPole, ...sidePoint(side, block.centreZ - OFF_ALLEY, geometry.sidewalk - LAMP_FROM_CURB), yaw: side.outwardYaw };
  });
}
