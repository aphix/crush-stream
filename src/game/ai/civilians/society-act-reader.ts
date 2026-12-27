import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { BENCH_TOP } from "../../world/openworld/street-seats.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { drunkOf } from "./civilian-body.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, NO_SEAT, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { legPose } from "./civilian-leg.ts";
import { isOffStreet, type CityState } from "./civilian-state.ts";
import type { ActivityReading } from "./society-activity.ts";
import { ticksToSpot } from "./society-antics.ts";
import { ACT_FLAG, isActing } from "./society-cues.ts";

/** This drunk she reels as she walks. */
const REELING = 0.45;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The act `resident` is at, into `out`, with the seconds into it at crowd second `seconds` and those left; `margin`: seconds at either end that are the way there and back. */
function playAct(state: CityState, resident: number, seconds: number, margin: number, out: ActivityReading): void {
  out.code = intAt(state, resident, RESIDENT_INT.act);
  out.sinceSeconds = seconds - intAt(state, resident, RESIDENT_INT.actTick) / DECISION_HZ - margin;
  out.leftSeconds = intAt(state, resident, RESIDENT_INT.actUntilTick) / DECISION_HZ - margin - seconds;
}

/** Something silly in the street that holds `resident`'s walk: she goes from it to the bench, the post, the bin or the car, does it there, and comes back to it. */
export function readStreetAct(state: CityState, resident: number, seconds: number, out: ActivityReading): void {
  const { pose } = state;
  const act = intAt(state, resident, RESIDENT_INT.act);
  const there = ticksToSpot(state, resident) / DECISION_HZ;
  legPose(state, resident, seconds, pose);
  const since = seconds - intAt(state, resident, RESIDENT_INT.actTick) / DECISION_HZ;
  const near = Math.min(since, intAt(state, resident, RESIDENT_INT.actUntilTick) / DECISION_HZ - seconds);
  const share = there > 0 ? Math.max(0, Math.min(1, near / there)) : 1;
  const onCar = (intAt(state, resident, RESIDENT_INT.cue) & ACT_FLAG.onCar) !== 0;
  const wayX = intAt(state, resident, RESIDENT_INT.actX) / CENTIMETRES_PER_METRE - pose.x;
  const wayZ = intAt(state, resident, RESIDENT_INT.actZ) / CENTIMETRES_PER_METRE - pose.z;
  out.placed = true;
  out.x = pose.x + wayX * share;
  out.z = pose.z + wayZ * share;
  out.onCar = onCar ? share : 0;
  if (share < 1) {
    const back = near < since ? -1 : 1;
    const metres = hypot2(wayX, wayZ);
    out.yaw = metres > 0 ? detAtan2(back * wayX, back * wayZ) : pose.yaw;
    out.speed = metres / there;
    out.walked = out.speed * since;
    return;
  }
  const bearing = intAt(state, resident, RESIDENT_INT.actBearing);
  out.fixed = true;
  out.yaw = ((bearing > WALKER_BEARING_STEPS / 2 ? bearing - WALKER_BEARING_STEPS : bearing) / WALKER_BEARING_STEPS) * 2 * Math.PI;
  playAct(state, resident, seconds, there, out);
  if (act === ACTIVITY.asleep) out.surfaceY = BENCH_TOP;
  else if (act === ACTIVITY.dance && !onCar) out.feetY = BENCH_TOP;
}

/** What `resident` does as she walks, when nothing else has her: something silly, or reeling. */
export function readWalkingAct(state: CityState, resident: number, seconds: number, out: ActivityReading): void {
  const tick = seconds * DECISION_HZ;
  if (isActing(state, resident, tick)) playAct(state, resident, seconds, 0, out);
  // The row's own number first: it only wears off on a walk, and most are sober.
  else if (state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk]! >= REELING && drunkOf(state, resident, tick) >= REELING) out.code = ACTIVITY.stagger;
}

/** A purpose people have company for indoors. */
function hasCompany(purpose: number): boolean {
  return purpose === PURPOSE.nightOut || purpose === PURPOSE.mealOut || purpose === PURPOSE.drink;
}

/** Whether `companion` is in the room of `place` at `tick`, in a seat or on a spot. */
function isInRoom(state: CityState, companion: number, place: number, tick: number): boolean {
  if (intAt(state, companion, RESIDENT_INT.alive) === 0 || intAt(state, companion, RESIDENT_INT.place) !== place || intAt(state, companion, RESIDENT_INT.seat) === NO_SEAT) return false;
  return hasCompany(intAt(state, companion, RESIDENT_INT.legPurpose)) && intAt(state, companion, RESIDENT_INT.arriveTick) <= tick && tick < intAt(state, companion, RESIDENT_INT.nextDecisionTick) && !isOffStreet(state, companion, tick);
}

/** A guest who has settled at `place` (`out` has her seated, or standing idle): raising a glass, dancing, or talking to whoever she is with. */
export function readRoomAct(state: CityState, resident: number, place: number, seconds: number, out: ActivityReading): void {
  if ((out.code !== ACTIVITY.sit && out.code !== ACTIVITY.idle) || !hasCompany(intAt(state, resident, RESIDENT_INT.legPurpose))) return;
  const tick = seconds * DECISION_HZ;
  const companion = intAt(state, resident, RESIDENT_INT.companion);
  if (companion >= 0 && isInRoom(state, companion, place, tick)) {
    out.partner = companion;
    if (out.code === ACTIVITY.idle) out.code = ACTIVITY.talk;
  }
  if (isActing(state, resident, tick)) playAct(state, resident, seconds, 0, out);
}
