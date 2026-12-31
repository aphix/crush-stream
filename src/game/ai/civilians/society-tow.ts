import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { noteEvent, settleBody, workOutNeeds } from "./civilian-body.ts";
import { tickAt } from "./civilian-clock.ts";
import { EVENT_KIND, EVENT_LEAD_TICKS, FLAG, NEED, OFF_STREET_TICKS, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { REPO_STORY } from "./civilian-cast.ts";
import { tellerOf } from "./civilian-roles.ts";
import { stayPut } from "./civilian-plan.ts";
import { isNamed, isOffStreet, markDirty, type CityState } from "./civilian-state.ts";
import type { CrowdPoses } from "./crowd-poses.ts";
import { canDriveAbout, isInAtWork } from "./society-aboard.ts";
import { SERVICE } from "./litter-table.ts";
import { mayDrive } from "./society-cars.ts";
import { isInAt, letGoOfChild, mindsChildren } from "./society-children.ts";
import { hasLogged } from "./society-custody.ts";
import { GROUP } from "./society-groups.ts";
import { releaseSeat } from "./society-seats.ts";

/** The city's trucks somebody is called to, by the event that has her drive one out: where its people work (null: it is a job for whoever has the time), and what her log says of it. */
const TRUCKS: Readonly<Record<number, { readonly depot: string | null; readonly code: number }>> = {
  [EVENT_KIND.towOut]: { depot: PLACE_NAMES.garage, code: EVENT_CODE.towedOut },
  [EVENT_KIND.sweepOut]: { depot: PLACE_NAMES.busStop, code: EVENT_CODE.sweptOut },
  [EVENT_KIND.iceOut]: { depot: null, code: EVENT_CODE.iceCreamOut },
  [EVENT_KIND.repoOut]: { depot: null, code: EVENT_CODE.repoedOut },
};
const TRUCK_KINDS = Object.keys(TRUCKS).map(Number);

/** The event that has somebody drive out the car of a service that has a driver by name. */
export const CREW_CALL: Readonly<Record<number, number>> = { [SERVICE.sweeper]: EVENT_KIND.sweepOut, [SERVICE.iceCream]: EVENT_KIND.iceOut };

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

function hasTruckOut(state: CityState, resident: number, kind: number): boolean {
  return isAtLarge(state, resident) && hasLogged(state, resident, TRUCKS[kind]!.code, state.hiddenFromTick[resident]!);
}

/** Whether `resident` is out at `tick`, by her row, with the garage's tow truck, or with the truck that event `kind` has her drive. */
export function isOnTowDuty(state: CityState, resident: number, tick: number, kind: number = EVENT_KIND.towOut): boolean {
  return isOffStreet(state, resident, tick) && hasTruckOut(state, resident, kind);
}

/** Whether she is out with any of them. */
export function isOnTruckDuty(state: CityState, resident: number, tick: number): boolean {
  if (!isOffStreet(state, resident, tick)) return false;
  for (let truck = 0; truck < TRUCK_KINDS.length; truck++) if (hasTruckOut(state, resident, TRUCK_KINDS[truck]!)) return true;
  return false;
}

/** She stays in the place she is in for `ticks`, at what she does there. */
function stayIn(state: CityState, resident: number, tick: number, ticks: number): void {
  const place = intAt(state, resident, RESIDENT_INT.place);
  settleBody(state, resident, tick);
  workOutNeeds(state, resident, tick);
  stayPut(state, resident, tick, place, ticks, place === intAt(state, resident, RESIDENT_INT.work) ? NEED.work : NEED.rest);
}

/** She drives one of the city's trucks out (the host's event, `kind`): till she is back (`applyTowIn`) her day stands still, as one's does who gets away by car (`applyGetaway`). */
export function applyTowOut(state: CityState, kind: number, resident: number, seconds: number, tick: number): void {
  if (!isAtLarge(state, resident)) return;
  letGoOfChild(state, resident);
  stayIn(state, resident, tick, 1);
  releaseSeat(state, resident);
  const base = resident * RESIDENT_INT_STRIDE;
  const until = tickAt(seconds) + OFF_STREET_TICKS[kind]!;
  state.ints[base + RESIDENT_INT.arriveTick] = until;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = until + 1;
  noteEvent(state, resident, TRUCKS[kind]!.code, intAt(state, resident, RESIDENT_INT.place), tickAt(seconds));
  markDirty(state, resident);
}

/** The truck is in again (the host's event): she is back where she was called from, and the next tick is hers to think again. */
export function applyTowIn(state: CityState, resident: number, tick: number): void {
  if (TRUCK_KINDS.some((kind) => hasTruckOut(state, resident, kind)) && intAt(state, resident, RESIDENT_INT.arriveTick) > tick) stayIn(state, resident, tick, 1);
}

/** Whether `resident`, who works at `depot`, can be called to its truck at `tick`: at work there or at home, in bed too, fit to drive and with nobody in her care. */
export function isOnCall(state: CityState, resident: number, depot: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.work) !== depot || intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick < CALL_TICKS) return false;
  if (!isInAtWork(state, resident, tick) && !isInAt(state, resident, intAt(state, resident, RESIDENT_INT.home), tick)) return false;
  return intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.none && mayDrive(state, resident, tick) && !mindsChildren(state, resident, tick);
}

/** Whoever tells the story of the private tow truck now, -1 for nobody. */
export function ritaOf(state: CityState): number {
  return tellerOf(state, state.stories.findIndex(({ member }) => member.key === REPO_STORY));
}

/** Whoever has the story of the private tow truck, if she can take it out at `tick`: at her lot or at home, fit to drive, with nobody in her care or looking at her; -1 else. */
export function repoDriverAt(state: CityState, poses: CrowdPoses, tick: number, isSeen: (x: number, z: number) => boolean): number {
  const resident = ritaOf(state);
  if (resident < 0 || !isAtLarge(state, resident) || poses.atWheel[resident] !== 0 || intAt(state, resident, RESIDENT_INT.nextDecisionTick) - tick < CALL_TICKS) return NOBODY;
  const isWaiting = intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.repoLot && tick >= intAt(state, resident, RESIDENT_INT.arriveTick);
  if ((!isWaiting && !isInAt(state, resident, intAt(state, resident, RESIDENT_INT.home), tick)) || (poses.shown[resident] !== 0 && isSeen(poses.x[resident]!, poses.z[resident]!))) return NOBODY;
  return intAt(state, resident, RESIDENT_INT.groupKind) === GROUP.none && mayDrive(state, resident, tick) && (isWaiting || !mindsChildren(state, resident, tick)) ? resident : NOBODY;
}

/** Who can take the garage's tow truck (or the truck of event `kind`: the street sweeper's people are the city's sweepers) out at `tick`, -1 for nobody: one of its people at work, else one at home, else anybody free to drive (`canDriveAbout`). `isSeen`: whether a player is near (x, z), who would see her gone; nobody is taken who is drawn standing in the open, as at the bus stop, where she is seen from afar. */
export function towDriverAt(state: CityState, poses: CrowdPoses, tick: number, isSeen: (x: number, z: number) => boolean, kind: number = EVENT_KIND.towOut): number {
  const depot = state.index.placeByName.get(TRUCKS[kind]!.depot ?? "");
  let atHome = NOBODY;
  let other = NOBODY;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (isNamed(state, resident)) continue;
    const isDrawn = poses.shown[resident] !== 0 || poses.abed[resident] !== 0;
    if (poses.atWheel[resident] !== 0 || (isDrawn && isSeen(poses.x[resident]!, poses.z[resident]!))) continue;
    if (depot !== undefined && isOnCall(state, resident, depot, tick)) {
      if (intAt(state, resident, RESIDENT_INT.place) === depot) {
        if (poses.shown[resident] === 0 || state.map.places[depot]!.openAir === undefined) return resident;
      } else if (atHome === NOBODY) atHome = resident;
    } else if (atHome === NOBODY && other === NOBODY && canDriveAbout(state, resident, poses, tick, CALL_TICKS, isSeen)) other = resident;
  }
  return atHome !== NOBODY ? atHome : other;
}
