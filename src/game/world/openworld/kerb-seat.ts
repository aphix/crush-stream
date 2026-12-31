import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { PREFAB } from "../constants.ts";
import type { PrefabId } from "../catalog.ts";
import { PLACE_KIND, type OpenWorldMap } from "./walk-graph.ts";

/** Out from the front to the middle of the kerb's furniture strip (m), past everybody who walks by. */
export const KERB_OUT = 3.65;
/** Straight out from the door he goes this far (m), off the foot of the steps, before he turns to his seat. */
const TURN_OUT = 2;
/** The spots along the front tried (m from the door, toward the lot's middle): the first with `ROOM` to every tree, lamp, hydrant and bin, else the one with the most. */
const TRIES = [1.2, 2, 2.8, 0.4, 3.6] as const;
const ROOM = 1.1;
/** The seat of a folding chair is this high (m). */
const CHAIR_SEAT = 0.42;

/** Numbers of a seat's row: its middle, which way he looks from it and how high it is (as a row of `Place.seats`); where he turns on his way; metres from the door to there, and to the seat. */
export const KERB_SEAT = { x: 0, z: 1, yaw: 2, top: 3, turnX: 4, turnZ: 5, turnAt: 6, metres: 7 } as const;
const KERB_SEAT_STRIDE = 8;

const SEATS = new WeakMap<OpenWorldMap, Map<number, Float32Array>>();

/** How far (m) (x, z) is from the nearest of `things` (x, z pairs). */
function roomFrom(things: Float32Array | undefined, x: number, z: number): number {
  let room = Infinity;
  if (things !== undefined) for (let at = 0; at < things.length; at += 2) room = Math.min(room, hypot2(things[at]! - x, things[at + 1]! - z));
  return room;
}

function layKerbSeat({ places, sniffed, bins, benches }: OpenWorldMap, place: number): Float32Array {
  const { doorX, doorZ, x, z, yaw } = places[place]!;
  const sine = detSin(yaw);
  const cosine = detCos(yaw);
  // Out to the street is (cosine, -sine) and along the front (sine, cosine).
  const side = (x - doorX) * sine + (z - doorZ) * cosine > 0 ? 1 : -1;
  let along = 0;
  let most = -1;
  for (const tried of TRIES) {
    const atX = doorX + cosine * KERB_OUT + sine * side * tried;
    const atZ = doorZ - sine * KERB_OUT + cosine * side * tried;
    const room = Math.min(ROOM, roomFrom(sniffed, atX, atZ), roomFrom(bins, atX, atZ), roomFrom(benches, atX, atZ));
    if (room <= most) continue;
    most = room;
    along = side * tried;
  }
  const row = new Float32Array(KERB_SEAT_STRIDE);
  row[KERB_SEAT.x] = doorX + cosine * KERB_OUT + sine * along;
  row[KERB_SEAT.z] = doorZ - sine * KERB_OUT + cosine * along;
  row[KERB_SEAT.yaw] = detAtan2(cosine, -sine);
  row[KERB_SEAT.top] = CHAIR_SEAT;
  row[KERB_SEAT.turnX] = doorX + cosine * TURN_OUT;
  row[KERB_SEAT.turnZ] = doorZ - sine * TURN_OUT;
  row[KERB_SEAT.turnAt] = TURN_OUT;
  row[KERB_SEAT.metres] = TURN_OUT + hypot2(KERB_OUT - TURN_OUT, along);
  return row;
}

/** The street's furniture has its front along +x: turned by this much more than the way it is to look. */
export const FRONT_TURN = -Math.PI / 2;

/** The one lawn chair of the city, before the first home there is until somebody has the story it belongs to (`SavedSpot` puts it where he wants it). Last of the course's things, so that none has another number for it. */
export function lawnChairProps(map: OpenWorldMap): { prefab: PrefabId; x: number; z: number; yaw: number }[] {
  const home = map.places.findIndex(({ kind, host, doorNode }) => kind === PLACE_KIND.home && host === undefined && doorNode >= 0);
  if (home < 0) return [];
  const seat = kerbSeatOf(map, home);
  return [{ prefab: PREFAB.lawnChair, x: seat[KERB_SEAT.x]!, z: seat[KERB_SEAT.z]!, yaw: seat[KERB_SEAT.yaw]! + FRONT_TURN }];
}

/** Where somebody sits at the kerb before the door of `place`, on a chair of his own (`KERB_SEAT`): pure in the map, so every machine has the same spot. Its numbers are read, never written. */
export function kerbSeatOf(map: OpenWorldMap, place: number): Float32Array {
  let seats = SEATS.get(map);
  if (seats === undefined) SEATS.set(map, (seats = new Map()));
  let seat = seats.get(place);
  if (seat === undefined) seats.set(place, (seat = layKerbSeat(map, place)));
  return seat;
}
