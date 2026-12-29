import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { noteEvent, settleBody, workOutNeeds } from "./civilian-body.ts";
import { tickAt } from "./civilian-clock.ts";
import { EVENT_KIND, EVENT_LEAD_TICKS, FLAG, NEED, OFF_STREET_TICKS, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { stayPut } from "./civilian-plan.ts";
import { isOffStreet, markDirty, type CityState } from "./civilian-state.ts";
import type { CrowdPoses } from "./crowd-poses.ts";
import { canDriveAbout, isInAtWork } from "./society-aboard.ts";
import { mayDrive } from "./society-cars.ts";
import { isInAt, letGoOfChild, mindsChildren } from "./society-children.ts";
import { hasLogged } from "./society-custody.ts";
import { GROUP } from "./society-groups.ts";
import { releaseSeat } from "./society-seats.ts";

/** No resident found for the call. */
const NOBODY = -1;
/** She stays where she is for so long (ticks) yet: until her row knows of the call. */
const CALL_TICKS = EVENT_LEAD_TICKS + 4;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function isAtLarge(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.alive) === 1 && (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) === 0;
}

function hasTruckOut(state: CityState, resident: number): boolean {
  return isAtLarge(state, resident) && hasLogged(state, resident, EVENT_CODE.towedOut, state.hiddenFromTick[resident]!);
}

/** Whether `resident` is out with the garage's tow truck at `tick` by her row. */
export function isOnTowDuty(state: CityState, resident: number, tick: number): boolean {
  return isOffStreet(state, resident, tick) && hasTruckOut(state, resident);
}

/** She stays in the place she is in for `ticks`, at what she does there. */
function stayIn(state: CityState, resident: number, tick: number, ticks: number): void {
  const place = intAt(state, resident, RESIDENT_INT.place);
  settleBody(state, resident, tick);
  workOutNeeds(state, resident, tick);
  stayPut(state, resident, tick, place, ticks, place === intAt(state, resident, RESIDENT_INT.work) ? NEED.work : NEED.rest);
}

/** She drives the garage's tow truck out (the host's event): till she is back (`applyTowIn`) her day stands still, as one's does who gets away by car (`applyGetaway`). */
export function applyTowOut(state: CityState, resident: number, seconds: number, tick: number): void {
  if (!isAtLarge(state, resident)) return;
  letGoOfChild(state, resident);
  stayIn(state, resident, tick, 1);
  releaseSeat(state, resident);
  const base = resident * RESIDENT_INT_STRIDE;
  const until = tickAt(seconds) + OFF_STREET_TICKS[EVENT_KIND.towOut]!;
  state.ints[base + RESIDENT_INT.arriveTick] = until;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = until + 1;
  noteEvent(state, resident, EVENT_CODE.towedOut, intAt(state, resident, RESIDENT_INT.place), tickAt(seconds));
  markDirty(state, resident);
}

/** The truck is in again (the host's event): she is back where she was called from, and the next tick is hers to think again. */
export function applyTowIn(state: CityState, resident: number, tick: number): void {
  if (hasTruckOut(state, resident) && intAt(state, resident, RESIDENT_INT.arriveTick) > tick) stayIn(state, resident, tick, 1);
}

/** Whether `resident`, who works at `garage`, can be called to its truck at `tick`: at work there or at home, in bed too, fit to drive and with nobody in her care. */
function isOnCall(state: CityState, resident: number, garage: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.work) !== garage || intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick < CALL_TICKS) return false;
  if (!isInAtWork(state, resident, tick) && !isInAt(state, resident, intAt(state, resident, RESIDENT_INT.home), tick)) return false;
  return intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.none && mayDrive(state, resident, tick) && !mindsChildren(state, resident, tick);
}

/** Who can take the garage's tow truck out at `tick`, -1 for nobody: one of its people at work, else one at home, else anybody free to drive (`canDriveAbout`). `isSeen`: whether a player is near (x, z), who would see her gone. */
export function towDriverAt(state: CityState, poses: CrowdPoses, tick: number, isSeen: (x: number, z: number) => boolean): number {
  const garage = state.index.placeByName.get(PLACE_NAMES.garage);
  let atHome = NOBODY;
  let other = NOBODY;
  for (let resident = state.cast.length; resident < state.capacity; resident++) {
    const isDrawn = poses.shown[resident] !== 0 || poses.abed[resident] !== 0;
    if (poses.atWheel[resident] !== 0 || (isDrawn && isSeen(poses.x[resident]!, poses.z[resident]!))) continue;
    if (garage !== undefined && isOnCall(state, resident, garage, tick)) {
      if (intAt(state, resident, RESIDENT_INT.place) === garage) return resident;
      if (atHome === NOBODY) atHome = resident;
    } else if (atHome === NOBODY && other === NOBODY && canDriveAbout(state, resident, poses, tick, CALL_TICKS)) other = resident;
  }
  return atHome !== NOBODY ? atHome : other;
}
