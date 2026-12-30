import { SNOW_ROAD } from "../vehicle/snow-relief.ts";
import { LAYOUT, OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";

/** The share of the snow on a race course's road that its cars have packed. */
const RACED = 0.92;

/** What the snow is told of course `id`'s roads: the city's grid of streets, or a road worn all over. */
export function layRoadSnow(id: string): void {
  const { lanes, worn } = SNOW_ROAD;
  if (id !== OPENWORLD_ID) {
    lanes.value.set(0, 0, 0, 0);
    worn.value = RACED;
    return;
  }
  const { pitchX, pitchZ, travelLane, carriageway } = openWorldGeometry(LAYOUT);
  lanes.value.set(pitchX, pitchZ, travelLane / 2, carriageway / 2);
  worn.value = 0;
}
