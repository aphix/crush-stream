import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { tickAt } from "./civilian-clock.ts";
import {
  DECISION_HZ,
  FLAG,
  MAX_PATH_NODES,
  NEED,
  NEVER_TICK,
  NO_PLACE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  TICKS_PER_GAME_HOUR,
} from "./civilian-constants.ts";
import { markDirty, measurePath, type CityState } from "./civilian-state.ts";
import { SERVICE, SERVICE_COUNT } from "./litter-table.ts";
import { goesByBus, settleAway, waitsForAwayBus } from "./society-bus.ts";
import { carSeatOf, clearDriveLeg, dropCarLeg } from "./society-cars.ts";
import { clearWaits } from "./society-crossing.ts";
import { stayOnArrival } from "./society-hours.ts";
import { releaseSeat } from "./society-seats.ts";
import { isOutdoorPurpose } from "./society-venues.ts";

/** A wrecked bus, rubbish truck or street sweeper is off the road this long: three game hours. */
const REPAIR_TICKS = 3 * TICKS_PER_GAME_HOUR;

/** No walk node to go on from: the car has not left its kerb yet. */
const NO_NODE = -1;

/** Her ride is off at `tick`: she walks on from the stop or the kerb it would have left, or, on board, from `node` where the bus or the car stands. */
function walkInstead(state: CityState, resident: number, node: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  const { ints } = state;
  const ticksPerMetre = DECISION_HZ / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  if (tick < ints[base + RESIDENT_INT.driveLeaveTick]!) {
    const toStop = Math.ceil(state.pathDistance[first + ints[base + RESIDENT_INT.driveFirst]!]! * ticksPerMetre);
    ints[base + RESIDENT_INT.departTick] = Math.max(ints[base + RESIDENT_INT.departTick]!, tick - toStop);
    onFootNow(state, resident);
  } else walkOnFrom(state, resident, node, tick);
}

/** `resident` walks from walk node `node` at tick `tick` to the place her row has her at or bound for, at the pace of her leg, and stays there as long as she would have; false, nothing written, when there is no way. */
export function walkOnFrom(state: CityState, resident: number, node: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const door = state.index.doorNode[ints[base + RESIDENT_INT.place]!]!;
  const count = state.finder.find(node, door, state.noFear, 1, state.pathNodes, resident * MAX_PATH_NODES, MAX_PATH_NODES);
  if (count === 0) return false;
  ints[base + RESIDENT_INT.pathCount] = count;
  ints[base + RESIDENT_INT.departTick] = tick;
  ints[base + RESIDENT_INT.flags] |= FLAG.fromOutside;
  onFootNow(state, resident);
  return true;
}

/** The leg of `resident`, whose path and departure were just written, is a walk: her arrival and her stay by it. */
export function onFootNow(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const place = ints[base + RESIDENT_INT.place]!;
  const ticksPerMetre = DECISION_HZ / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const stay = ints[base + RESIDENT_INT.nextDecisionTick]! - ints[base + RESIDENT_INT.arriveTick]!;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  const arrive = ints[base + RESIDENT_INT.departTick]! + Math.max(1, Math.ceil(measurePath(state, resident) * ticksPerMetre));
  const left = stayOnArrival(state, resident, place, arrive, stay, purpose !== NEED.work && !isOutdoorPurpose(purpose));
  clearDriveLeg(state, resident);
  clearWaits(state, resident);
  ints[base + RESIDENT_INT.arriveTick] = arrive;
  ints[base + RESIDENT_INT.nextDecisionTick] = arrive + left;
  ints[base + RESIDENT_INT.handTick] = NEVER_TICK;
  if (left === 0) releaseSeat(state, resident);
  markDirty(state, resident);
}

/** The car of `owner` is gone from its kerb at `tick`: whoever was yet to drive or ride off in it walks. */
export function rideIsGone(state: CityState, owner: number, tick: number): void {
  for (let rider = 0; rider < state.capacity; rider++) {
    const base = rider * RESIDENT_INT_STRIDE;
    if (state.ints[base + RESIDENT_INT.alive] === 1 && state.ints[base + RESIDENT_INT.carOwner] === owner && state.ints[base + RESIDENT_INT.pathCount]! > 0 && tick < state.ints[base + RESIDENT_INT.driveLeaveTick]!) walkInstead(state, rider, NO_NODE, tick);
  }
}

/** The walk node the car `driver` drives is nearest to at `tick`, by her row. */
function nodeOnDrive(state: CityState, driver: number, tick: number): number {
  const base = driver * RESIDENT_INT_STRIDE;
  const first = driver * MAX_PATH_NODES;
  const { ints, pathDistance } = state;
  const from = ints[base + RESIDENT_INT.driveFirst]!;
  const to = ints[base + RESIDENT_INT.driveLast]!;
  const share = (tick - ints[base + RESIDENT_INT.driveLeaveTick]!) / Math.max(1, ints[base + RESIDENT_INT.driveParkTick]! - ints[base + RESIDENT_INT.driveLeaveTick]!);
  const driven = pathDistance[first + from]! + Math.min(1, share) * (pathDistance[first + to]! - pathDistance[first + from]!);
  let step = from;
  while (step < to && pathDistance[first + step + 1]! <= driven) step++;
  return state.pathNodes[first + step]!;
}

/** `resident`'s leg is cut short at `tick` (run down, arrested, dead): `dropCarLeg`, and whoever counted on her to drive walks on, from the car if it has not left, else from where it is on the way. */
export function leaveCar(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const owner = ints[base + RESIDENT_INT.carOwner]!;
  const leaves = ints[base + RESIDENT_INT.driveLeaveTick]!;
  const drives = owner !== NO_PLACE && carSeatOf(state, resident) === SEAT_DRIVER && ints[base + RESIDENT_INT.pathCount]! > 0 && tick < ints[base + RESIDENT_INT.driveParkTick]!;
  const node = drives && tick >= leaves ? nodeOnDrive(state, resident, tick) : NO_NODE;
  dropCarLeg(state, resident, tick);
  for (let rider = 0; drives && rider < state.capacity; rider++) {
    const riderBase = rider * RESIDENT_INT_STRIDE;
    if (ints[riderBase + RESIDENT_INT.carOwner] === owner && ints[riderBase + RESIDENT_INT.driveLeaveTick] === leaves && ints[riderBase + RESIDENT_INT.pathCount]! > 0) walkInstead(state, rider, node, tick);
  }
}

/** The subject of a `serviceOut`: `service`'s car is off near walk node `node` of `nodeCount`; `isDrivenOff`: somebody took it and drives it. */
export const outageOf = (service: number, node: number, nodeCount: number, isDrivenOff: boolean): number => ((isDrivenOff ? nodeCount : 0) + node) * SERVICE_COUNT + service;

/** Whether the car of outage `subject` was driven off. */
export const isDrivenOff = ({ index }: CityState, subject: number): boolean => subject >= SERVICE_COUNT * index.nodeCount;

/** A service's car (`subject` % `SERVICE_COUNT`, `SERVICE`) came to grief at crowd second `seconds` near a walk node (`outageOf`): it is out of service for `REPAIR_TICKS`, and whoever counted on the bus walks. */
export function applyServiceOut(state: CityState, subject: number, seconds: number, tick: number): void {
  const service = subject % SERVICE_COUNT;
  const until = tickAt(seconds) + REPAIR_TICKS;
  state.litter.ints[service] = until;
  state.litter.dirty = true;
  if (service !== SERVICE.bus) return;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    // Still on her way to the stop: she gives up there, as no bus will come.
    if (state.ints[base + RESIDENT_INT.alive] === 1 && state.ints[base + RESIDENT_INT.arriveTick]! > tick) settleAway(state, resident);
    if (state.ints[base + RESIDENT_INT.alive] === 1 && waitsForAwayBus(state, resident, tick)) {
      // The next tick is hers to think again.
      state.ints[base + RESIDENT_INT.nextDecisionTick] = tick + 1;
      markDirty(state, resident);
      continue;
    }
    if (state.ints[base + RESIDENT_INT.alive] === 0 || state.ints[base + RESIDENT_INT.pathCount] === 0 || !goesByBus(state, resident)) continue;
    if (state.ints[base + RESIDENT_INT.driveParkTick]! > tick && state.ints[base + RESIDENT_INT.driveLeaveTick]! < until) walkInstead(state, resident, Math.floor(subject / SERVICE_COUNT) % state.index.nodeCount, tick);
  }
}
