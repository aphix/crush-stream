import { detCos, detSin } from "../../kernel/physics-core.js";
import { OPEN_AIR } from "../../world/openworld/open-air.ts";
import { SEAT_STRIDE } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { DECISION_HZ, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { isOffStreet, type CityState } from "./civilian-state.ts";
import type { ActivityReading } from "./society-activity.ts";
import { isWoken, sitsUp } from "./society-act-reader.ts";
import { walkOutTicks } from "./society-aisle.ts";
import { readCatch } from "./society-catch.ts";
import { isOutdoorPurpose } from "./society-venues.ts";

/** What people do at a place in the open (`Place.openAir`) once they are at their spot; how they get to it and away is a room's (`planRoom`). */

/** Whoever sees to a bed bends down to it every so often (s). */
const TEND_EVERY = 8;
/** Seconds of the round one person is off the next. */
const TEND_APART = 1.7;
/** The seated clip's feet stand this far (m) ahead of the hips: where she is once she has got up. */
const STANDS_AHEAD = 0.3;
/** The top (m) of the bedroll of somebody who sleeps on the ground. */
const BEDROLL_TOP = 0.12;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident`, who holds `spot` of `place`, has come to it by `tick` and is there still. */
function isSettled(state: CityState, resident: number, place: number, spot: number, tick: number): boolean {
  const walks = intAt(state, resident, RESIDENT_INT.pathCount) > 0 ? walkOutTicks(state, resident, place, spot) : 0;
  return intAt(state, resident, RESIDENT_INT.arriveTick) + walks <= tick && tick < intAt(state, resident, RESIDENT_INT.nextDecisionTick) && !isOutdoorPurpose(intAt(state, resident, RESIDENT_INT.legPurpose)) && !isOffStreet(state, resident, tick);
}

/** `resident`'s company on the other spot of her pair at `place` (`claimSpot`), if both are there at `tick`; else `NO_PLACE`. */
function companyOf(state: CityState, resident: number, place: number, spot: number, tick: number): number {
  const other = state.seatOwner[state.venues.seatBase[place]! + (spot ^ 1)]!;
  if (other === NO_PLACE || intAt(state, resident, RESIDENT_INT.companion) !== other) return NO_PLACE;
  return isSettled(state, resident, place, spot, tick) && isSettled(state, other, place, spot ^ 1, tick) ? other : NO_PLACE;
}

/** Somebody who sleeps out lies along the bench she has to herself, or on her bedroll by the wall. */
function lieDown(state: CityState, resident: number, place: number, spot: number, seconds: number, out: ActivityReading): void {
  const seats = state.map.places[place]!.seats!;
  const other = (spot ^ 1) * SEAT_STRIDE;
  if (out.surfaceY > 0) {
    out.x = (out.x + seats[other]!) / 2;
    out.z = (out.z + seats[other + 1]!) / 2;
  } else out.surfaceY = BEDROLL_TOP;
  // Along the bench as whoever naps on one lies (`society-antics.ts`).
  out.yaw += out.yaw < -Math.PI / 2 ? 1.5 * Math.PI : -Math.PI / 2;
  out.fixed = true;
  out.code = ACTIVITY.asleep;
  out.sinceSeconds = seconds - intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ;
  if (!isWoken(state, resident)) return;
  if (out.surfaceY > BEDROLL_TOP) sitsUp(out);
  else {
    out.surfaceY = 0;
    out.code = ACTIVITY.idle;
  }
}

/** What `resident`, whom `out` has sitting or standing on her spot `spot` of `place`, does there: talking to whoever has the spot beside hers, seeing to the bed before her, asleep for the night. */
export function readOpenAir(state: CityState, resident: number, place: number, spot: number, seconds: number, out: ActivityReading): void {
  if (out.code !== ACTIVITY.sit && out.code !== ACTIVITY.idle) return;
  if (intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.sleepRough) {
    lieDown(state, resident, place, spot, seconds, out);
    return;
  }
  const like = state.map.places[place]!.openAir![spot]!;
  if (out.code === ACTIVITY.idle && (like & OPEN_AIR.pair) !== 0 && intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.playCatch) {
    readCatch(state, resident, place, spot, seconds, out);
    return;
  }
  if ((like & OPEN_AIR.steps) !== 0) out.code = ACTIVITY.sitSteps;
  if ((like & OPEN_AIR.pair) !== 0) out.partner = companyOf(state, resident, place, spot, Math.floor(seconds * DECISION_HZ));
  if (out.code !== ACTIVITY.idle) return;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (purpose === PURPOSE.toldOff || (purpose === PURPOSE.tellOff && out.partner >= 0)) {
    out.code = purpose === PURPOSE.toldOff ? ACTIVITY.hangHead : ACTIVITY.scold;
    return;
  }
  // Not a double kept across the calls above: V8 would box it.
  const into = (seconds + resident * TEND_APART) % TEND_EVERY;
  if (out.partner >= 0) out.code = ACTIVITY.talk;
  else if ((like & OPEN_AIR.bed) !== 0 && into < ACTIVITY_SECONDS.pickUp) {
    out.code = ACTIVITY.pickUp;
    out.sinceSeconds = into;
    out.leftSeconds = ACTIVITY_SECONDS.pickUp - into;
  }
}

/** Something makes somebody who sits (`out`) get up: over the clip's length she does, then stands before her seat. True while she is getting up; `age`: the seconds since. */
export function getsUp(state: CityState, resident: number, seconds: number, out: ActivityReading): boolean {
  if (out.code !== ACTIVITY.sit && out.code !== ACTIVITY.sitSteps) return false;
  const age = seconds - intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ;
  if (age < ACTIVITY_SECONDS.standUp) {
    out.code = ACTIVITY.standUp;
    out.sinceSeconds = age;
    out.leftSeconds = ACTIVITY_SECONDS.standUp - age;
    return true;
  }
  out.x += STANDS_AHEAD * detSin(out.yaw);
  out.z += STANDS_AHEAD * detCos(out.yaw);
  out.surfaceY = 0;
  out.code = ACTIVITY.idle;
  return false;
}
