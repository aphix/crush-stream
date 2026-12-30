import { hypot2 } from "../../kernel/physics-core.js";
import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { ALONE_AGE } from "./civilian-ages.ts";
import { settleBody, workOutNeeds } from "./civilian-body.ts";
import { dayOf } from "./civilian-clock.ts";
import {
  CAR_IN_TICKS,
  DECISION_HZ,
  FLAG,
  MAX_PATH_NODES,
  NEED,
  NEVER_TICK,
  NO_PLACE,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SHIFT_LEAST_MINUTES,
  STREAM,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { cutDwellForDuty, cutDwellForShift, doorTick, onFoot, planLeg } from "./civilian-plan.ts";
import { ageOf, isNamed, markDirty, type CityState } from "./civilian-state.ts";
import { dwellTicksOf } from "./needs.ts";
import { isStorySoon } from "./society-appointments.ts";
import { isAsleep } from "./society-awake.ts";
import { boardTicks } from "./civilian-leg.ts";
import { carSeatOf, dropCarLeg, metresBetweenNodes, rideAlong } from "./society-cars.ts";
import { hasTimeBeforeShift, mindsChildren, NOT_FREE } from "./society-children.ts";
import { goesByBus } from "./society-bus.ts";
import { clearWaits } from "./society-crossing.ts";
import { GROUP } from "./society-groups.ts";
import { noteReading } from "./society-phone.ts";
import { shiftStartOf, staffTicksLeft } from "./society-hours.ts";
import { isSweeping } from "./society-litter.ts";
import { isDwelling } from "./society-reactions.ts";
import { isSpokenFor } from "./society-school.ts";

/** Two doors this near (m) are the same way: colleagues and neighbours share a car between them. */
const SAME_WAY_METRES = 80;
/** The driver waits this long (ticks) at most for whoever comes along to be at the car. */
const DRIVER_WAITS = 24;
/** Somebody whose shift starts this much before or after the car is there goes along to work (ticks); one who would set out for home this soon goes along home. */
const SHIFT_SPAN = [-20 * TICKS_PER_GAME_MINUTE, 75 * TICKS_PER_GAME_MINUTE] as const;
const HOME_SOON = 45 * TICKS_PER_GAME_MINUTE;
/** A housemate comes along for what the driver goes for with this much of the same need, her partner with less; with this many hours to spare. */
const WANTS_IT = 0.45;
const PARTNER_WANTS_IT = 0.2;
const SPARE_HOURS = 4;
/** She decides this many ticks after the driver does, so she is asked along home. */
const FOLLOW_TICKS = 4;
/** Somebody who set out this many ticks ago or less has not gone far from the door. */
const JUST_NOW = 2;

/** In a leader's car, in the seat beside the driver. */
const company = { ...onFoot(), seat: SEAT_DRIVER + 1 };
/** What the one asked along is going there for (`wishOf`). */
const wish = { place: NO_PLACE, purpose: NEED.rest as number, dwell: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function isNear(state: CityState, one: number, two: number): boolean {
  if (one === two) return true;
  const { placeX, placeZ } = state.index;
  return one !== NO_PLACE && two !== NO_PLACE && hypot2(placeX[two]! - placeX[one]!, placeZ[two]! - placeZ[one]!) <= SAME_WAY_METRES;
}

/** The need `purpose` answers, or -1: what a housemate comes along for. */
function needFor(purpose: number): number {
  if (purpose === NEED.food || purpose === PURPOSE.coffee) return NEED.food;
  if (purpose === NEED.social || purpose === PURPOSE.drink) return NEED.social;
  return purpose === NEED.errand ? NEED.errand : -1;
}

/** Whether the shift of `other` at `work` starts about when she would be there at `arrive`, and there is work for her. */
function startsBy(state: CityState, other: number, work: number, arrive: number): boolean {
  const least = SHIFT_LEAST_MINUTES * TICKS_PER_GAME_MINUTE;
  const ofDay = (arrive + state.startHour * TICKS_PER_GAME_HOUR) % TICKS_PER_GAME_DAY;
  const early = ((shiftStartOf(state, other) * TICKS_PER_GAME_HOUR - ofDay + 1.5 * TICKS_PER_GAME_DAY) % TICKS_PER_GAME_DAY) - TICKS_PER_GAME_DAY / 2;
  if (early < SHIFT_SPAN[0] || early > SHIFT_SPAN[1] || (intAt(state, other, RESIDENT_INT.flags) & FLAG.laidOff) !== 0) return false;
  return state.closedUntilTick[work]! <= arrive && staffTicksLeft(state, work, arrive, least) >= least;
}

/** Whether `other`, who could, wants to go where the car of `driver` goes at `tick`, or next door to it, from where she is: to work, home, or along with a housemate; what for in `wish`. */
function wishes(state: CityState, other: number, driver: number, tick: number): boolean {
  const from = intAt(state, driver, RESIDENT_INT.fromPlace);
  const to = intAt(state, driver, RESIDENT_INT.place);
  const purpose = intAt(state, driver, RESIDENT_INT.legPurpose);
  const arrive = intAt(state, driver, RESIDENT_INT.arriveTick);
  const place = intAt(state, other, RESIDENT_INT.place);
  const home = intAt(state, other, RESIDENT_INT.home);
  const work = intAt(state, other, RESIDENT_INT.work);
  const unit = residentDraws(state.seed, other, STREAM.ride, tick)();
  if (place === home && isNear(state, work, to) && startsBy(state, other, work, arrive)) {
    wish.place = work;
    wish.purpose = NEED.work;
    wish.dwell = dwellTicksOf(PLACE_KIND.work, unit);
    return true;
  }
  if (place !== home && isNear(state, home, to) && intAt(state, other, RESIDENT_INT.nextDecisionTick) - tick <= HOME_SOON) {
    wish.place = home;
    wish.purpose = NEED.rest;
    wish.dwell = dwellTicksOf(PLACE_KIND.home, unit);
    return true;
  }
  const need = needFor(purpose);
  if (place !== home || place !== from || need === -1 || isAsleep(state, other, tick) || !hasTimeBeforeShift(state, other, tick, SPARE_HOURS)) return false;
  workOutNeeds(state, other, tick);
  if (state.scratchNeeds[need]! < (intAt(state, driver, RESIDENT_INT.partner) === other ? PARTNER_WANTS_IT : WANTS_IT)) return false;
  if (mindsChildren(state, other, tick) || isSpokenFor(state, other, tick, SPARE_HOURS)) return false;
  wish.place = to;
  wish.purpose = purpose;
  wish.dwell = Math.max(1, intAt(state, driver, RESIDENT_INT.nextDecisionTick) - arrive + FOLLOW_TICKS);
  return true;
}

/** Whether `other` is about with nothing on, near the door `driver` sets out from, and has no story to tell soon: she can be asked along. */
function canCome(state: CityState, other: number, driver: number, tick: number): boolean {
  if (other === driver || !isDwelling(state, other, tick) || intAt(state, other, RESIDENT_INT.legPurpose) === PURPOSE.busAway || (intAt(state, other, RESIDENT_INT.flags) & NOT_FREE) !== 0 || ageOf(state, other, dayOf(tick, state.startHour)) < ALONE_AGE) return false;
  if (intAt(state, other, RESIDENT_INT.groupKind) !== GROUP.none || intAt(state, other, RESIDENT_INT.charge) !== NO_PLACE || intAt(state, other, RESIDENT_INT.guardian) !== NO_PLACE || intAt(state, other, RESIDENT_INT.act) !== 0) return false;
  return intAt(state, other, RESIDENT_INT.fightTick) === NEVER_TICK && !isSweeping(state, other, tick) && isNear(state, intAt(state, other, RESIDENT_INT.place), intAt(state, driver, RESIDENT_INT.fromPlace)) && !isStorySoon(state, other, tick);
}

/** Ticks the driver would have to wait for `other` to be at the car: 0 when she is there in time, more than `DRIVER_WAITS` when she finds no way. */
function lateBy(state: CityState, other: number, driver: number, tick: number): number {
  const ready = doorTick(state, other, tick);
  if (intAt(state, other, RESIDENT_INT.place) === intAt(state, driver, RESIDENT_INT.fromPlace) && wish.place === intAt(state, driver, RESIDENT_INT.place)) return ready - intAt(state, driver, RESIDENT_INT.departTick);
  const inNode = state.pathNodes[driver * MAX_PATH_NODES + intAt(state, driver, RESIDENT_INT.driveFirst)]!;
  const walk = metresBetweenNodes(state, state.index.doorNode[intAt(state, other, RESIDENT_INT.place)]!, inNode, state.fear);
  if (walk < 0) return Infinity;
  const pace = state.floats[other * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  return ready + Math.ceil((walk / pace) * DECISION_HZ) - (intAt(state, driver, RESIDENT_INT.driveLeaveTick) - boardTicks(state, driver, CAR_IN_TICKS));
}

/** The whole trip of `driver`'s car, and all who go by it, is `ticks` later. */
function putOff(state: CityState, driver: number, ticks: number): void {
  if (ticks <= 0) return;
  const { ints } = state;
  const owner = intAt(state, driver, RESIDENT_INT.carOwner);
  const leaves = intAt(state, driver, RESIDENT_INT.driveLeaveTick);
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (ints[base + RESIDENT_INT.carOwner] !== owner || ints[base + RESIDENT_INT.driveLeaveTick] !== leaves) continue;
    const noStay = ints[base + RESIDENT_INT.nextDecisionTick] === ints[base + RESIDENT_INT.arriveTick];
    for (const field of [RESIDENT_INT.departTick, RESIDENT_INT.arriveTick, RESIDENT_INT.driveLeaveTick, RESIDENT_INT.driveParkTick]) ints[base + field]! += ticks;
    ints[base + RESIDENT_INT.nextDecisionTick] = noStay ? ints[base + RESIDENT_INT.arriveTick]! : Math.max(ints[base + RESIDENT_INT.nextDecisionTick]!, ints[base + RESIDENT_INT.arriveTick]! + 1);
    if (ints[base + RESIDENT_INT.handTick] !== NEVER_TICK) ints[base + RESIDENT_INT.handTick]! += ticks;
    if (ints[base + RESIDENT_INT.cueTick] !== NEVER_TICK) ints[base + RESIDENT_INT.cueTick]! += ticks;
    markDirty(state, resident);
  }
  ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.carLeaveTick]! += ticks;
  ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.carParkTick]! += ticks;
  markDirty(state, owner);
}

/** Whether `resident` has just set out at `tick` at the wheel of a car with nobody else in it: a leg planned now that has yet to reach the car. */
function setsOutAlone(state: CityState, resident: number, tick: number): boolean {
  const owner = intAt(state, resident, RESIDENT_INT.carOwner);
  if (owner === NO_PLACE || carSeatOf(state, resident) !== SEAT_DRIVER || intAt(state, resident, RESIDENT_INT.driveLeaveTick) <= tick || intAt(state, resident, RESIDENT_INT.groupKind) !== GROUP.none) return false;
  return intAt(state, resident, RESIDENT_INT.charge) === NO_PLACE;
}

/** Whether `resident` set out on her own within the last moment, on foot or at the wheel of a car with nobody else in it, and can still turn to another car. */
function hasJustSetOut(state: CityState, resident: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.pathCount) === 0 || intAt(state, resident, RESIDENT_INT.departTick) < tick - JUST_NOW || goesByBus(state, resident)) return false;
  if (intAt(state, resident, RESIDENT_INT.groupKind) !== GROUP.none || intAt(state, resident, RESIDENT_INT.charge) !== NO_PLACE || intAt(state, resident, RESIDENT_INT.guardian) !== NO_PLACE) return false;
  return intAt(state, resident, RESIDENT_INT.carOwner) === NO_PLACE || (setsOutAlone(state, resident, tick) && !hasRider(state, resident));
}

/** Whether somebody rides in the car `driver` is about to take. */
function hasRider(state: CityState, driver: number): boolean {
  const owner = intAt(state, driver, RESIDENT_INT.carOwner);
  const leaves = intAt(state, driver, RESIDENT_INT.driveLeaveTick);
  for (let other = 0; other < state.capacity; other++) if (!isNamed(state, other) && other !== driver && intAt(state, other, RESIDENT_INT.carOwner) === owner && intAt(state, other, RESIDENT_INT.driveLeaveTick) === leaves) return true;
  return false;
}

/** `resident`, who has just set out from the door and to the place her housemate `driver` drives to alone, gets in beside him instead of going there on her own; he waits for her a little. False when she would be too late. */
function getInBeside(state: CityState, resident: number, driver: number, tick: number): boolean {
  const late = intAt(state, resident, RESIDENT_INT.departTick) - intAt(state, driver, RESIDENT_INT.departTick);
  if (late > DRIVER_WAITS || ageOf(state, resident, dayOf(tick, state.startHour)) < ALONE_AGE) return false;
  putOff(state, driver, late);
  dropCarLeg(state, resident, tick);
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const stay = ints[base + RESIDENT_INT.nextDecisionTick]! - ints[base + RESIDENT_INT.arriveTick]!;
  rideAlong(state, resident, driver, SEAT_DRIVER + 1);
  clearWaits(state, resident);
  noteReading(state, resident, tick, false);
  ints[base + RESIDENT_INT.departTick] = intAt(state, driver, RESIDENT_INT.departTick);
  ints[base + RESIDENT_INT.arriveTick] = intAt(state, driver, RESIDENT_INT.arriveTick);
  ints[base + RESIDENT_INT.nextDecisionTick] = ints[base + RESIDENT_INT.arriveTick]! + stay;
  markDirty(state, resident);
  return true;
}

/** Whether `one` and `other` live together and are on their way from one door to one place. */
function goTheSameWay(state: CityState, one: number, other: number): boolean {
  for (const field of [RESIDENT_INT.home, RESIDENT_INT.fromPlace, RESIDENT_INT.place]) if (intAt(state, one, field) !== intAt(state, other, field)) return false;
  return one !== other;
}

/** `resident` has just set out on her own: a housemate who is about to drive the same way alone takes her along, or she him if he only walks. */
export function shareTheWay(state: CityState, resident: number, tick: number): void {
  if (!hasJustSetOut(state, resident, tick)) return;
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (!goTheSameWay(state, resident, other) || intAt(state, other, RESIDENT_INT.alive) === 0 || !hasJustSetOut(state, other, tick)) continue;
    const drives = intAt(state, other, RESIDENT_INT.carOwner) !== NO_PLACE;
    if (!drives && intAt(state, resident, RESIDENT_INT.carOwner) === NO_PLACE) continue;
    if (drives ? getInBeside(state, resident, other, tick) : getInBeside(state, other, resident, tick)) return;
  }
}

/** `driver`, who has just planned a trip by car alone, takes along the first who is going the same way: a housemate, a colleague or a neighbour with the same shift, whoever would soon go home to the same door or next to it; waited for, a little. */
export function offerSeats(state: CityState, driver: number, tick: number): void {
  if (!setsOutAlone(state, driver, tick) || hasRider(state, driver)) return;
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (!canCome(state, other, driver, tick) || !wishes(state, other, driver, tick)) continue;
    const late = lateBy(state, other, driver, tick);
    if (late > DRIVER_WAITS) continue;
    putOff(state, driver, late);
    settleBody(state, other, tick);
    workOutNeeds(state, other, tick);
    company.lead = driver;
    company.pace = state.floats[other * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
    if (!planLeg(state, other, tick, wish.place, wish.purpose, wish.dwell, wish.purpose !== NEED.work && wish.purpose !== NEED.rest, company)) continue;
    cutDwellForShift(state, other, tick);
    cutDwellForDuty(state, other, tick);
    return;
  }
}
