import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { CAR_OUT_TICKS, DECISION_HZ, MAX_PATH_NODES, NO_INDEX, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityTransit } from "./city-transit.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import type { CityState } from "./civilian-state.ts";
import type { ActivityReading } from "./society-activity.ts";

/**
 * The line at the ice cream truck. Whoever buys one is on a single leg from home to the truck's stop and back (`PURPOSE.iceCream`) with a pause in the middle, where the leg's ride would be: `driveFirst` and `driveLast` are both the stop's
 * node, `driveLeaveTick` is when she joins the line and `driveParkTick` when she has her cone.
 */

/** Each customer has the hatch to herself this long (s): how far back in the line she stands follows from how long it is until she is served. */
export const SERVE_SECONDS = 8;
/** The hatch is this far behind the truck's middle, the line this far out from it to the kerb side, its places this far apart (m). */
const HATCH_BEHIND = 1.52;
const LINE_OUT = 1.9;
const LINE_GAP = 0.75;
/** Pace (m/s) to the line and up it. */
const LINE_PACE = 1.2;
/** The cone is in her hand this long (s) before she turns from the hatch, and eaten up this long after it. */
const HANDED_SECONDS = 1;
const EATEN_SECONDS = 45;

/** Whether `resident`'s leg is one to the ice cream truck and back. */
export function goesForIceCream(state: CityState, resident: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.iceCream && state.ints[base + RESIDENT_INT.driveFirst] !== NO_INDEX;
}

/** The walk node of the stop `resident` goes to. */
export function lineNode(state: CityState, resident: number): number {
  return state.pathNodes[resident * MAX_PATH_NODES + state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.driveFirst]!]!;
}

/** Which of all the rounds' stops, one round's after the other's, `resident` goes to: its place in `CityState.iceSeen`; `NO_INDEX` for none. */
function stopIndex(state: CityState, resident: number): number {
  const node = lineNode(state, resident);
  const { iceCream } = state.transit!;
  let before = 0;
  for (let round = 0; round < iceCream.length; round++) {
    const { stops } = iceCream[round]!;
    for (let at = 0; at < stops.length; at++) if (stops[at]!.node === node) return before + at;
    before += stops.length;
  }
  return NO_INDEX;
}

/** Stop `index` of them (`stopIndex`). */
function stopAt(state: CityState, index: number): CityTransit["iceCream"][number]["stops"][number] {
  const { iceCream } = state.transit!;
  let round = 0;
  let at = index;
  while (at >= iceCream[round]!.stops.length) at -= iceCream[round++]!.stops.length;
  return iceCream[round]!.stops[at]!;
}

/** Whether the truck stood at stop `index` to serve somebody at crowd second `served`: always in the brain, whose truck is on time. */
function wasThere({ iceSeen }: CityState, index: number, served: number, seconds: number): boolean {
  return iceSeen === null || iceSeen[index]! >= Math.min(served, seconds) - SERVE_SECONDS;
}

const edge = new LegPose();
/** Her way there ends as she joins the line: where she is this long (s) before. */
const AN_INSTANT = 0.001;

/** How much nearer the houses (m) a small child stands in line than whoever brought her: as far to the side as she walks beside her. */
function besideMinder({ ints, floats }: CityState, resident: number): number {
  const minder = ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian]!;
  if (minder === NO_PLACE) return 0;
  const hers = floats[minder * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral]!;
  const out = hers - floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.lateral]!;
  return hers > 0 ? out : -out;
}

/** Somebody between the end of her way there (at tick `joinsTick`) and the start of her way back: she walks up to the line, moves up in it, is served until `served` and walks off with her cone. False before and after. */
export function readLine(state: CityState, resident: number, joinsTick: number, servedTick: number, out: ActivityReading): boolean {
  const seconds = out.clock;
  const joins = joinsTick / DECISION_HZ;
  const served = servedTick / DECISION_HZ;
  const leaves = served + CAR_OUT_TICKS / DECISION_HZ;
  if (seconds < joins || seconds >= leaves) return false;
  const isOff = seconds >= served;
  if (!legPose(state, resident, isOff ? leaves : joins - AN_INSTANT, edge)) return false;
  out.placed = true;
  const index = stopIndex(state, resident);
  // Turned round on her way there, or run after a truck that was driven off, to a corner: no truck, no line.
  if (served <= joins || index === NO_INDEX) {
    out.x = edge.x;
    out.z = edge.z;
    out.yaw = edge.yaw;
    out.code = ACTIVITY.idle;
    out.sinceSeconds = seconds - joins;
    out.leftSeconds = leaves - seconds;
    return true;
  }
  const stop = stopAt(state, index);
  // Her place in whole customers before her, and a step up as each is done.
  const until = Math.max(0, served - seconds) / SERVE_SECONDS;
  const before = Math.max(0, Math.ceil(until) - 1);
  const stepping = Math.max(0, (until - before) * SERVE_SECONDS * LINE_PACE - (SERVE_SECONDS * LINE_PACE - LINE_GAP));
  const back = HATCH_BEHIND + before * LINE_GAP + stepping;
  const side = LINE_OUT + besideMinder(state, resident);
  const lineX = stop.x - stop.dirX * back + stop.kerbX * side;
  const lineZ = stop.z - stop.dirZ * back + stop.kerbZ * side;
  const metres = hypot2(lineX - edge.x, lineZ - edge.z);
  const share = isOff ? (leaves - seconds) / (leaves - served) : Math.min(1, metres === 0 ? 1 : ((seconds - joins) * LINE_PACE) / metres);
  out.x = edge.x + (lineX - edge.x) * share;
  out.z = edge.z + (lineZ - edge.z) * share;
  if (isOff || share < 1) {
    out.yaw = isOff ? detAtan2(edge.x - lineX, edge.z - lineZ) : detAtan2(lineX - edge.x, lineZ - edge.z);
    out.speed = isOff ? metres / (leaves - served) : LINE_PACE;
    out.walked = metres * (isOff ? 1 - share : share);
    return true;
  }
  const atHatch = before === 0 && stepping === 0;
  out.yaw = atHatch ? stop.streetYaw : detAtan2(stop.dirX, stop.dirZ);
  if (stepping > 0) {
    out.speed = LINE_PACE;
    out.walked = LINE_GAP - stepping;
    return true;
  }
  const left = served - seconds;
  const buys = atHatch && left <= ACTIVITY_SECONDS.buy && wasThere(state, index, served, seconds);
  out.code = buys ? ACTIVITY.buy : ACTIVITY.idle;
  out.sinceSeconds = buys ? ACTIVITY_SECONDS.buy - left : seconds - joins;
  out.leftSeconds = left;
  return true;
}

/** How much is left (1 whole, 0 none) of the cone `resident` has at `tick`: she has one from the moment she was served, if the truck was there to serve her, until it is eaten. */
export function coneLeft(state: CityState, resident: number, tick: number): number {
  if (!goesForIceCream(state, resident)) return 0;
  const served = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.driveParkTick]!;
  // Turned round without a turn at the hatch, be it at the stop itself.
  if (served <= state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.driveLeaveTick]!) return 0;
  const since = (tick - served) / DECISION_HZ + HANDED_SECONDS;
  if (since < 0 || since >= EATEN_SECONDS) return 0;
  const index = stopIndex(state, resident);
  return index !== NO_INDEX && wasThere(state, index, served / DECISION_HZ, tick / DECISION_HZ) ? 1 - since / EATEN_SECONDS : 0;
}
