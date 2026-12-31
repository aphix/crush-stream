import { atan2At, hypot2At } from "../../kernel/physics-core.js";
import { BENCH_TOP } from "../../world/openworld/street-seats.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { isWalkingDrunk } from "./civilian-body.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, EVENT_KIND, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { legPoseAtClock } from "./civilian-leg.ts";
import { isOffStreet, isPending, type CityState } from "./civilian-state.ts";
import type { ActivityReading } from "./society-activity.ts";
import { ACT_FLAG, isActing, ticksToSpot } from "./society-cues.ts";
import { gapTable } from "./society-seats.ts";

/** This drunk she reels as she walks. */
const REELING = 0.45;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The act `resident` is at, into `out`, with the seconds into it and those left; `marginTicks`: ticks at either end that are the way there and back. */
function playAct(state: CityState, resident: number, marginTicks: number, out: ActivityReading): void {
  const margin = marginTicks / DECISION_HZ;
  out.code = intAt(state, resident, RESIDENT_INT.act);
  out.sinceSeconds = out.clock - intAt(state, resident, RESIDENT_INT.actTick) / DECISION_HZ - margin;
  out.leftSeconds = intAt(state, resident, RESIDENT_INT.actUntilTick) / DECISION_HZ - margin - out.clock;
}

/** The way (x, z) to where somebody does something silly, and its length (`hypot2At`); then the way she faces (`atan2At`). */
const going = new Float64Array(3);

/** Something silly in the street that holds `resident`'s walk: she goes from it to the bench, the post, the bin or the car, does it there, and comes back to it. */
export function readStreetAct(state: CityState, resident: number, out: ActivityReading): void {
  const { pose } = state;
  const act = intAt(state, resident, RESIDENT_INT.act);
  const thereTicks = ticksToSpot(state, resident);
  const there = thereTicks / DECISION_HZ;
  pose.clock = out.clock;
  legPoseAtClock(state, resident, pose);
  const seconds = out.clock;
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
    going[0] = wayX;
    going[1] = wayZ;
    hypot2At(going, 0);
    const metres = going[2]!;
    going[0] = back * wayX;
    going[1] = back * wayZ;
    atan2At(going, 0);
    out.yaw = metres > 0 ? going[0]! : pose.yaw;
    out.speed = metres / there;
    out.walked = out.speed * since;
    return;
  }
  const bearing = intAt(state, resident, RESIDENT_INT.actBearing);
  out.fixed = true;
  out.yaw = ((bearing > WALKER_BEARING_STEPS / 2 ? bearing - WALKER_BEARING_STEPS : bearing) / WALKER_BEARING_STEPS) * 2 * Math.PI;
  playAct(state, resident, thereTicks, out);
  if (act === ACTIVITY.phoneCall) out.partner = intAt(state, resident, RESIDENT_INT.alarmVictim);
  if (act === ACTIVITY.asleep) {
    out.surfaceY = BENCH_TOP;
    if (isWoken(state, resident)) sitsUp(out);
  } else if (act === ACTIVITY.dance && !onCar) out.feetY = BENCH_TOP;
}

/** Whether `resident`, asleep out of doors, has been woken: she sits up at once and goes when her row hears of it. */
export function isWoken(state: CityState, resident: number): boolean {
  return isPending(state, EVENT_KIND.helped, resident);
}

/** Whoever lay asleep along a bench sits on it, woken: the bench faces a quarter turn off the way she lay. */
export function sitsUp(out: ActivityReading): void {
  out.code = ACTIVITY.sit;
  out.yaw += out.yaw > Math.PI / 2 ? -1.5 * Math.PI : Math.PI / 2;
}

/** What `resident` does as she walks, when nothing else has her: something silly, or reeling. */
export function readWalkingAct(state: CityState, resident: number, out: ActivityReading): void {
  const tick = Math.floor(out.clock * DECISION_HZ);
  if (isActing(state, resident, tick)) playAct(state, resident, 0, out);
  else if (isWalkingDrunk(state, resident, tick, REELING)) out.code = ACTIVITY.stagger;
}

/** A purpose people talk to whoever sits beside them for. */
function isSociable(purpose: number): boolean {
  return purpose === PURPOSE.clubNight || purpose === PURPOSE.redLamp;
}

/** A purpose people have company for indoors. */
function hasCompany(purpose: number): boolean {
  return purpose === PURPOSE.nightOut || purpose === PURPOSE.mealOut || purpose === PURPOSE.drink || isSociable(purpose);
}

/** The guest nearest `resident` at her table in `place`, or beside her at the counter, NO_PLACE for none: she is seated there. */
function seatedBeside(state: CityState, resident: number, place: number, tick: number): number {
  const seats = state.venues.seatCount[place]!;
  const gaps = gapTable(state, place);
  const row = intAt(state, resident, RESIDENT_INT.seat) * seats;
  let nearest = NO_PLACE;
  let least = Infinity;
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.place) !== place) continue;
    const seat = intAt(state, other, RESIDENT_INT.seat);
    if (seat === NO_SEAT || seat >= seats || gaps[row + seat]! >= least || !isInRoom(state, other, place, tick)) continue;
    least = gaps[row + seat]!;
    nearest = other;
  }
  return nearest;
}

/** Whether `companion` is in the room of `place` at `tick`, in a seat or on a spot. */
function isInRoom(state: CityState, companion: number, place: number, tick: number): boolean {
  if (intAt(state, companion, RESIDENT_INT.alive) === 0 || intAt(state, companion, RESIDENT_INT.place) !== place || intAt(state, companion, RESIDENT_INT.seat) === NO_SEAT) return false;
  return hasCompany(intAt(state, companion, RESIDENT_INT.legPurpose)) && intAt(state, companion, RESIDENT_INT.arriveTick) <= tick && tick < intAt(state, companion, RESIDENT_INT.nextDecisionTick) && !isOffStreet(state, companion, tick);
}

/** A guest who has settled at `place` (`out` has her seated, or standing idle): raising a glass, dancing, or talking to whoever she is with. */
export function readRoomAct(state: CityState, resident: number, place: number, out: ActivityReading): void {
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if ((out.code !== ACTIVITY.sit && out.code !== ACTIVITY.idle) || !hasCompany(purpose)) return;
  const tick = Math.floor(out.clock * DECISION_HZ);
  const companion = out.code === ACTIVITY.sit && isSociable(purpose) ? seatedBeside(state, resident, place, tick) : intAt(state, resident, RESIDENT_INT.companion);
  if (companion >= 0 && isInRoom(state, companion, place, tick)) {
    out.partner = companion;
    if (out.code === ACTIVITY.idle) out.code = ACTIVITY.talk;
  }
  if (isActing(state, resident, tick)) playAct(state, resident, 0, out);
}
