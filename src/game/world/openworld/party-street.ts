import { once } from "../../kernel/scalar.ts";
import { PREFAB } from "../constants.ts";
import { PREFABS } from "../catalog.ts";
import { LAYOUT } from "./openworld-constants.ts";
import { openWorldGeometry } from "./openworld-layout.ts";
import { buildRoadNetwork, HEADING, HEADING_COUNT, junctionIndex } from "./openworld-roads.ts";

/** A street the neighbors close for a party: its two lanes (`RoadNetwork`), its middle line along z, and how far the closed stretch goes. */
type PartyStreet = { lanes: readonly number[]; x: number; z0: number; z1: number };

/** The two short streets beside the park: no bus, no front door and no shop on them. By column of the grid, both from this row to the next. */
const COLUMNS = [1, 2] as const;
const ROW = 1;
export const PARTY_STREETS = COLUMNS.length;
/** The barriers stand this far (m) past the stop bar, clear of whoever crosses, this far apart at least. */
const PAST_STOP_BAR = 1;
const BARRIER_GAP = 0.25;

export const partyStreets = once((): readonly PartyStreet[] => {
  const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
  return COLUMNS.map((column) => {
    const north = junctionIndex(network, column, ROW);
    const south = junctionIndex(network, column, ROW + 1);
    const inward = network.stopBar + PAST_STOP_BAR;
    return { lanes: [north * HEADING_COUNT + HEADING.south, south * HEADING_COUNT + HEADING.north], x: network.junctionX[north]!, z0: network.junctionZ[north]! + inward, z1: network.junctionZ[south]! - inward };
  });
});

type BarrierProp = { prefab: typeof PREFAB.streetBarrier; x: number; z: number; yaw: number };

/** The barriers of `street` of `PARTY_STREETS`: a row from curb to curb at each end. */
function barriersOf(street: number): BarrierProp[] {
  const { x, z0, z1 } = partyStreets()[street]!;
  const count = Math.floor(LAYOUT.carriageway / (PREFABS[PREFAB.streetBarrier].size[2] + BARRIER_GAP));
  const step = LAYOUT.carriageway / count;
  return [z0, z1].flatMap((z) => Array.from({ length: count }, (_, at): BarrierProp => ({ prefab: PREFAB.streetBarrier, x: x - LAYOUT.carriageway / 2 + (at + 0.5) * step, z, yaw: Math.PI / 2 })));
}

/** Every street's barriers, for the course: there all along, taken away but for the days they are wanted. Street after street, as many each. */
export function barrierProps(): BarrierProp[] {
  return partyStreets().flatMap((_, street) => barriersOf(street));
}
