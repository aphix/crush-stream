import { once } from "../../kernel/scalar.ts";
import { PREFAB } from "../constants.ts";
import { PREFABS } from "../catalog.ts";
import { LAYOUT } from "./openworld-constants.ts";
import { openWorldGeometry } from "./openworld-layout.ts";
import { buildRoadNetwork, HEADING, HEADING_COUNT, junctionIndex } from "./openworld-roads.ts";

/** A street the neighbors close for a party: its two lanes (`RoadNetwork`), its middle line along z, and how far the closed stretch goes. */
type PartyStreet = { lanes: readonly number[]; x: number; z0: number; z1: number };

/** The short street west of the park, by column of the grid, from this row to the next: no bus, no front door and no shop on it. The one east of the park is not for closing: the trash truck stops there and the ice cream truck goes through. */
const COLUMN = 1;
const ROW = 1;
/** The barriers stand this far (m) past the stop bar, clear of whoever crosses, this far apart at least. */
const PAST_STOP_BAR = 1;
const BARRIER_GAP = 0.25;

export const partyStreet = once((): PartyStreet => {
  const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
  const north = junctionIndex(network, COLUMN, ROW);
  const south = junctionIndex(network, COLUMN, ROW + 1);
  const inward = network.stopBar + PAST_STOP_BAR;
  return { lanes: [north * HEADING_COUNT + HEADING.south, south * HEADING_COUNT + HEADING.north], x: network.junctionX[north]!, z0: network.junctionZ[north]! + inward, z1: network.junctionZ[south]! - inward };
});

type BarrierProp = { prefab: typeof PREFAB.streetBarrier; x: number; z: number; yaw: number };

/** The street's barriers for the course, a row from curb to curb at each end: there all along, taken away but for the days they are wanted. */
export function barrierProps(): BarrierProp[] {
  const { x, z0, z1 } = partyStreet();
  const count = Math.floor(LAYOUT.carriageway / (PREFABS[PREFAB.streetBarrier].size[2] + BARRIER_GAP));
  const step = LAYOUT.carriageway / count;
  return [z0, z1].flatMap((z) => Array.from({ length: count }, (_, at): BarrierProp => ({ prefab: PREFAB.streetBarrier, x: x - LAYOUT.carriageway / 2 + (at + 0.5) * step, z, yaw: Math.PI / 2 })));
}
