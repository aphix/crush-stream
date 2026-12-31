import { giveSpots, OPEN_AIR, standing } from "./open-air.ts";
import { PLACE_NAMES } from "./openworld-programme.ts";
import { PLACE_KIND, SECTOR, type Place } from "./walk-graph.ts";

/** The kerb spaces of Rita Repo's towing lot, the way its cars face: each car is set down behind her truck's space, so the row fills from the rear. */
export const LOT_SPOTS = [144, 145, 146, 147] as const;

/** She stands on the free stretch of sidewalk between two trees, beside the first two cars; whoever comes to pay before her, the next one behind. */
const DOOR = { x: -57.9, z: -65.4 } as const;
const STAND_X = -58.95;
const RITA_Z = -64.4;
const LINE = [-65.6, -66.6, -67.6, -68.6] as const;
const [SOUTH, NORTH] = [0, Math.PI];

/** The spot that is hers. */
export const RITA_SPOT = 0;

/** Her lot as a place to go to. Whoever has no car there does not know of it (`STORY_PLACE_NAMES`). */
export function repoLotPlace(): Place {
  const { x, z } = DOOR;
  const place: Place = { kind: PLACE_KIND.hangout, name: PLACE_NAMES.repoLot, sector: SECTOR.auto, style: "", storeys: 0, doorNode: -1, doorX: x, doorZ: z, yaw: 0, x: STAND_X, z, width: 2, depth: 6, spaces: LOT_SPOTS };
  const spotAt = (at: number, yaw: number, like: number) => standing(STAND_X, at, yaw, like, [[x, at]]);
  giveSpots(place, [spotAt(RITA_Z, NORTH, OPEN_AIR.pair), ...LINE.map((at, nth) => spotAt(at, SOUTH, nth === 0 ? OPEN_AIR.pair : 0))]);
  return place;
}
