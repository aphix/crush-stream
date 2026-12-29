import { detAtan2, detCos, detSin } from "../../kernel/physics-core.js";
import { PREFAB } from "../constants.ts";
import type { Placed } from "../placements.ts";
import { CAFE_CHAIR_OUT } from "../street-kit.ts";
import { STOOP_SEAT_OUT } from "./interior-kinds.ts";
import { HIPS_BACK } from "./interior-seat-ways.ts";
import { STOOP } from "./openworld-facade-solids.ts";
import { PLAZA_SEAT, plazaSeatAngles } from "./openworld-plaza.ts";
import { ROOF_SPOT_STRIDE, SEAT_STRIDE, type Place } from "./walk-graph.ts";

/** The floats of one seat: the hips' spot, the way they face (a walking yaw), the seat top (world y), the spot stood on just before sitting, the spot walked to (clear of the piece), the piece's index (-1: nothing knocks it over), and the floor under the sitter (world y; the seat top itself on a stoop, whose step he climbs to). */
export const SEAT = { hipX: 0, hipZ: 1, yaw: 2, top: 3, standX: 4, standZ: 5, walkX: 6, walkZ: 7, prop: 8, floor: 9, FLOATS: 10 } as const;
/** How high (m) a bench's seat is. */
export const BENCH_TOP = 0.48;
/** A bench (m, its front along its local +x): its seat runs to 0.245, a standing body clears it at 0.45. */
const BENCH = { hip: 0.03, walk: 0.45, along: 0.4, height: BENCH_TOP } as const;
/** A café chair (m): its middle, the gap before the table where he stands, and the way in from either end, clear of the set's 0.55 m half depth by a body turned sideways. */
const CHAIR = { hip: CAFE_CHAIR_OUT, stand: 0.47, walk: 0.9, height: 0.47 } as const;
/** The bus shelter's bench (m): its middle seat and one either side; its board runs to -0.17 of the open front. */
const SHELTER = { hip: -0.27, walk: 0.35, along: 0.75, height: 0.475 } as const;
/** The plaza ring (m from its middle): its stone runs to 5.75. */
const RING = { hip: 5.92, walk: 5.5 } as const;
/** He walks to a spot this far (m) before a stoop's foot, or before the hips of a roof's folding chair. */
const STOOP_WALK = 0.35;
const FOLDING_WALK = 0.55;

/** What a seat is made from: a piece of street furniture and where it stands. */
type Piece = Pick<Placed, "prefab" | "x" | "y" | "z" | "yaw">;

/** Local (along, across) of a placed piece in the world, added to `out`. */
function pushSpot(out: number[], prop: Piece, along: number, across: number): void {
  const cos = detCos(prop.yaw);
  const sin = detSin(prop.yaw);
  out.push(prop.x + along * cos + across * sin, prop.z - along * sin + across * cos);
}

/** One seat of `prop`: hips, standing and walking spots as local [along, across] pairs, facing from the hips to the standing spot. */
function pushSeat(out: number[], prop: Piece, index: number, height: number, hip: readonly [number, number], stand: readonly [number, number], walk: readonly [number, number]): void {
  const at = out.length;
  pushSpot(out, prop, hip[0], hip[1]);
  out.push(0, prop.y + height);
  pushSpot(out, prop, stand[0], stand[1]);
  pushSpot(out, prop, walk[0], walk[1]);
  out.push(index, prop.y);
  out[at + SEAT.yaw] = detAtan2(out[at + SEAT.standX]! - out[at + SEAT.hipX]!, out[at + SEAT.standZ]! - out[at + SEAT.hipZ]!);
}

/** The row of a seat somebody walks straight up to: `stand` and `walk` m ahead of the hips at (x, z), which face `yaw`. */
function pushAhead(out: number[], x: number, z: number, yaw: number, top: number, floor: number, stand: number, walk: number): void {
  const [aheadX, aheadZ] = [detSin(yaw), detCos(yaw)];
  out.push(x, z, yaw, top, x + stand * aheadX, z + stand * aheadZ, x + walk * aheadX, z + walk * aheadZ, -1, floor);
}

/** The seats at `place` the player may take: its stoop's, its rooms' (`Place.sits`) and the folding chairs on its roof. */
function pushPlace(out: number[], { seats, sits, stoopSeats = 0, roofSpots }: Place): void {
  for (let at = 0; at < stoopSeats * SEAT_STRIDE; at += SEAT_STRIDE) pushAhead(out, seats![at]!, seats![at + 1]!, seats![at + 2]!, seats![at + 3]!, seats![at + 3]!, 0, STOOP.run - STOOP_SEAT_OUT + STOOP_WALK);
  if (sits !== undefined) for (let at = 0; at < sits.length; at++) out.push(sits[at]!);
  if (roofSpots === undefined) return;
  // A spot with no seat is where somebody stands.
  for (let at = 0; at < roofSpots.length; at += ROOF_SPOT_STRIDE) if (roofSpots[at + 3] !== 0) pushAhead(out, roofSpots[at]!, roofSpots[at + 1]!, roofSpots[at + 2]!, roofSpots[at + 3]!, roofSpots[at + 4]!, HIPS_BACK, FOLDING_WALK);
}

/** The seats of the street furniture among `placed`, `SEAT.FLOATS` floats a way in: two a bench, three a bus shelter, two a café set (each once for either way in), one a stone of the plaza's ring. */
export function streetSeats(placed: readonly Piece[]): number[] {
  const out: number[] = [];
  for (const [index, prop] of placed.entries()) {
    if (prop.prefab === PREFAB.bench) {
      for (const side of [-BENCH.along, BENCH.along]) pushSeat(out, prop, index, BENCH.height, [BENCH.hip, side], [BENCH.hip + HIPS_BACK, side], [BENCH.walk, side]);
    } else if (prop.prefab === PREFAB.busShelter) {
      for (const side of [-SHELTER.along, 0, SHELTER.along]) pushSeat(out, prop, -1, SHELTER.height, [SHELTER.hip, side], [SHELTER.hip + HIPS_BACK, side], [SHELTER.walk, side]);
    } else if (prop.prefab === PREFAB.cafeSet) {
      for (const side of [-1, 1]) {
        for (const way of [-CHAIR.walk, CHAIR.walk]) pushSeat(out, prop, index, CHAIR.height, [0, side * CHAIR.hip], [0, side * CHAIR.stand], [way, side * CHAIR.stand]);
      }
    } else if (prop.prefab === PREFAB.plaza) {
      for (const angle of plazaSeatAngles()) {
        const cos = detCos(angle);
        const sin = -detSin(angle);
        const spot = (radius: number): [number, number] => [radius * cos, radius * sin];
        pushSeat(out, prop, -1, PLAZA_SEAT.height, spot(RING.hip), spot(RING.hip - HIPS_BACK), spot(RING.walk));
      }
    }
  }
  return out;
}

/** Every seat of the city the player may take, `SEAT.FLOATS` floats a way in: the street furniture's among `placed` (two a bench, three a bus shelter, two a café set, each once for either way in, one a stone of the plaza's ring), then those at `places`. */
export function citySeats(placed: readonly Placed[], places: readonly Place[]): Float64Array {
  const out = streetSeats(placed);
  for (const place of places) pushPlace(out, place);
  return Float64Array.from(out);
}
