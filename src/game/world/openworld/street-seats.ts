import { detAtan2, detCos, detSin } from "../../kernel/physics-core.js";
import { PREFAB } from "../constants.ts";
import type { Placed } from "../placements.ts";
import { PLAZA_SEAT, plazaSeatAngles } from "./openworld-plaza.ts";

/** The floats of one seat: the hips' spot, the way they face (a walking yaw), the seat top (world y), the spot stood on just before sitting, the spot walked to (clear of the piece), and the piece's index (-1: nothing knocks it over). */
export const SEAT = { hipX: 0, hipZ: 1, yaw: 2, top: 3, standX: 4, standZ: 5, walkX: 6, walkZ: 7, prop: 8, FLOATS: 9 } as const;

/** The seated clip's feet stand this far (m) ahead of the hips, so hips that go back by it leave the feet where they stood. */
const HIPS_BACK = 0.3;
/** How high (m) a bench's seat is. */
export const BENCH_TOP = 0.48;
/** A bench (m, its front along its local +x): its seat runs to 0.245, a standing body clears it at 0.45. */
const BENCH = { hip: 0.03, walk: 0.45, along: 0.4, height: BENCH_TOP } as const;
/** A café chair (m): its middle, the gap before the table where he stands, and the way in from either end, clear of the set's 0.55 m half depth by a body turned sideways. */
const CHAIR = { hip: 0.62, stand: 0.47, walk: 0.9, height: 0.47 } as const;
/** The plaza ring (m from its middle): its stone runs to 5.75. */
const RING = { hip: 5.92, walk: 5.5 } as const;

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
  out.push(index);
  out[at + SEAT.yaw] = detAtan2(out[at + SEAT.standX]! - out[at + SEAT.hipX]!, out[at + SEAT.standZ]! - out[at + SEAT.hipZ]!);
}

/** The seats of the street furniture among `placed`, `SEAT.FLOATS` floats each: two a bench, two a café set (each once for either way in), one a stone of the plaza's ring. */
export function streetSeats(placed: readonly Piece[]): Float64Array {
  const out: number[] = [];
  for (const [index, prop] of placed.entries()) {
    if (prop.prefab === PREFAB.bench) {
      for (const side of [-BENCH.along, BENCH.along]) pushSeat(out, prop, index, BENCH.height, [BENCH.hip, side], [BENCH.hip + HIPS_BACK, side], [BENCH.walk, side]);
    } else if (prop.prefab === PREFAB.cafeSet) {
      for (const side of [-1, 1]) {
        for (const way of [-CHAIR.walk, CHAIR.walk]) pushSeat(out, prop, -1, CHAIR.height, [0, side * CHAIR.hip], [0, side * CHAIR.stand], [way, side * CHAIR.stand]);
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
  return Float64Array.from(out);
}
