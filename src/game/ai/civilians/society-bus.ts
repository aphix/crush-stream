import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY } from "./civilian-activity.ts";
import {
  CAR_OUT_TICKS,
  DECISION_HZ,
  FLAG,
  MAX_PATH_NODES,
  NEED,
  NO_PLACE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
} from "./civilian-constants.ts";
import { measurePath, type CityState } from "./civilian-state.ts";
import { busRuns, type CityTransit } from "./city-transit.ts";
import type { ActivityReading } from "./society-activity.ts";
import { clearDriveLeg, DRIVE_BY_PURPOSE, planRide } from "./society-cars.ts";

/** A walk shorter than this (m) is walked, and a stop farther than this from either door is no use. */
const BUS_LEAST_METRES = 180;
const STOP_NEAR_METRES = 190;
/** The bus is taken when she is out of doors no longer by it than this share of the walk's time; to work it must get her there no later than her feet. */
const BUS_PATIENCE = 1.2;
/** Who can wait for it at home sets out up to this long (s) later than she would on foot: she knows the timetable. */
const HOME_WAIT = 150;
/** She is at the stop this many ticks before the bus leaves, by who she is, and no longer than `WAIT_MOST` where she cannot wait at home. */
const AHEAD_LEAST = 16;
const AHEAD_SPREAD = 24;
const WAIT_MOST = 120;
/** People go on waiting for a late bus, as drawn, up to this long (s) after it was to leave; one seen this long (s) before that has come. */
const LATE_SHOWN = 60;
const COME_BEFORE = 9;
/** Those waiting stand in a row this far (m) apart, this far from the bus's middle to the kerb side; its door is this far ahead of the middle and out from it. */
const QUEUE_PLACES = 7;
const QUEUE_GAP = 0.7;
const QUEUE_OUT = 2.4;
const DOOR_AHEAD = 1.1;
const DOOR_OUT = 1.2;
/** Pace (m/s) between the path, her place in the row and the door. */
const STOP_PACE = 1.3;

/** What `planBus` settled: the tick she sets out and how long the leg is. */
export const busTrip = { start: 0, ticks: 0 };

/** The first second at or after `seconds` the bus leaves stop `stop`. */
function nextBus({ bus }: CityTransit, stop: number, seconds: number): number {
  const first = bus.phase + bus.leaves[stop]!;
  return first + Math.ceil((seconds - first) / bus.seconds) * bus.seconds;
}

/** Seconds from leaving stop `board` until the bus is due at stop `off`. */
function rideSeconds({ bus }: CityTransit, board: number, off: number): number {
  return bus.due[off]! - bus.leaves[board]! + (off <= board ? bus.seconds : 0);
}

/** The walk along the blocks between a place and a stop, near enough to choose by (m). */
function blockMetres(state: CityState, place: number, stop: { readonly x: number; readonly z: number }): number {
  return Math.abs(state.index.placeX[place]! - stop.x) + Math.abs(state.index.placeZ[place]! - stop.z);
}

/**
 * The trip from `current` to `destination` by bus in place of the walk of `walk` m in her row, setting out at `start` at the soonest, or later where she waits for it at home (`waitsHome`): into her row and `busTrip`.
 * False, her walk kept, when no bus gets her there about as soon.
 */
export function planBus(state: CityState, resident: number, start: number, waitsHome: boolean, current: number, destination: number, purpose: number, walk: number, fearWeight: number): boolean {
  const { transit, ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if (transit === null || walk < BUS_LEAST_METRES || DRIVE_BY_PURPOSE[purpose] !== 1 || ints[base + RESIDENT_INT.species] !== SPECIES.person || (ints[base + RESIDENT_INT.flags]! & FLAG.cast) !== 0) return false;
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const walkSeconds = walk / pace;
  const homeWait = purpose === NEED.work || !waitsHome ? 0 : HOME_WAIT;
  const longest = walkSeconds * (purpose === NEED.work ? 1 : BUS_PATIENCE);
  let bestArrival = start / DECISION_HZ + homeWait + longest;
  let board = -1;
  let off = -1;
  for (let from = 0; from < transit.stops.length; from++) {
    const toStop = blockMetres(state, current, transit.stops[from]!);
    if (toStop > STOP_NEAR_METRES) continue;
    const leaves = nextBus(transit, from, (start + AHEAD_LEAST) / DECISION_HZ + toStop / pace);
    for (let to = 0; to < transit.stops.length; to++) {
      const fromStop = blockMetres(state, destination, transit.stops[to]!);
      const arrival = leaves + rideSeconds(transit, from, to) + fromStop / pace;
      const outdoors = homeWait > 0 ? arrival - leaves + toStop / pace + AHEAD_LEAST / DECISION_HZ : 0;
      if (to === from || fromStop > STOP_NEAR_METRES || arrival >= bestArrival || outdoors > longest) continue;
      bestArrival = arrival;
      board = from;
      off = to;
    }
  }
  if (board < 0) return false;
  const { doorNode } = state.index;
  if (!planRide(state, resident, doorNode[current]!, transit.stops[board]!.node, transit.stops[off]!.node, doorNode[destination]!, fearWeight)) return false;
  const metres = measurePath(state, resident);
  const first = resident * MAX_PATH_NODES;
  const toStop = Math.ceil((state.pathDistance[first + ints[base + RESIDENT_INT.driveFirst]!]! / pace) * DECISION_HZ);
  const onward = Math.ceil(((metres - state.pathDistance[first + ints[base + RESIDENT_INT.driveLast]!]!) / pace) * DECISION_HZ);
  const leaves = nextBus(transit, board, (start + toStop + AHEAD_LEAST) / DECISION_HZ);
  const parks = leaves + rideSeconds(transit, board, off);
  const leaveTick = leaves * DECISION_HZ;
  busTrip.start = waitsHome ? Math.max(start, leaveTick - toStop - AHEAD_LEAST - (resident % AHEAD_SPREAD)) : start;
  busTrip.ticks = parks * DECISION_HZ + CAR_OUT_TICKS + onward - busTrip.start;
  const arrives = busTrip.start + busTrip.ticks;
  if (arrives > start + (homeWait + longest) * DECISION_HZ || (homeWait > 0 && busTrip.ticks > longest * DECISION_HZ + AHEAD_SPREAD) || leaveTick - busTrip.start - toStop > WAIT_MOST || !busRuns(state, transit, leaves) || !busRuns(state, transit, parks)) {
    clearDriveLeg(state, resident);
    ints[base + RESIDENT_INT.pathCount] = state.finder.find(doorNode[current]!, doorNode[destination]!, state.fear, fearWeight, state.pathNodes, first, MAX_PATH_NODES);
    measurePath(state, resident);
    return false;
  }
  ints[base + RESIDENT_INT.driveLeaveTick] = leaveTick;
  ints[base + RESIDENT_INT.driveParkTick] = parks * DECISION_HZ;
  return true;
}

/** Whether her leg goes by bus: a ride in nobody's car. */
export function goesByBus(state: CityState, resident: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.transit !== null && state.ints[base + RESIDENT_INT.driveFirst]! >= 0 && state.ints[base + RESIDENT_INT.carOwner] === NO_PLACE;
}

/** She is on her feet from (fromX, fromZ) to (toX, toZ), `seconds` into it. */
function stroll(fromX: number, fromZ: number, toX: number, toZ: number, seconds: number, out: ActivityReading): void {
  const metres = hypot2(toX - fromX, toZ - fromZ);
  const share = metres > 0 ? Math.min(1, (seconds * STOP_PACE) / metres) : 1;
  out.x = fromX + (toX - fromX) * share;
  out.z = fromZ + (toZ - fromZ) * share;
  out.yaw = detAtan2(toX - fromX, toZ - fromZ);
  out.speed = STOP_PACE;
  out.walked = metres * share;
}

/** The stop at walk node `node`. */
function stopAtNode(transit: CityTransit, node: number): number {
  let at = 0;
  while (transit.stops[at]!.node !== node) at++;
  return at;
}

/** Someone at a bus stop at crowd second `seconds`: she walks to her place in the row, waits facing the street and gets on as the bus leaves (at `leaves`), or gets off (at `parks`). A bus that has not come (`CityState.busSeen`) keeps her waiting. False while she is not at one. */
export function readBusStop(state: CityState, resident: number, seconds: number, leaves: number, parks: number, out: ActivityReading): boolean {
  const { transit, ints, pathNodes, pathDistance } = state;
  if (transit === null) return false;
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  if (seconds >= leaves && seconds < parks) {
    if (state.busSeen === null || seconds >= Math.min(parks, leaves + LATE_SHOWN) || state.busSeen[stopAtNode(transit, pathNodes[first + ints[base + RESIDENT_INT.driveFirst]!]!)]! > leaves - COME_BEFORE) return false;
    leaves = seconds + LATE_SHOWN;
  }
  const boards = seconds < leaves;
  const node = first + ints[base + (boards ? RESIDENT_INT.driveFirst : RESIDENT_INT.driveLast)]!;
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const here = boards ? seconds - ints[base + RESIDENT_INT.departTick]! / DECISION_HZ - pathDistance[node]! / pace : seconds - parks;
  if (here < 0 || (!boards && here >= CAR_OUT_TICKS / DECISION_HZ)) return false;
  const stop = transit.stops[stopAtNode(transit, pathNodes[node]!)]!;
  const doorX = stop.x + stop.dirX * DOOR_AHEAD + stop.kerbX * DOOR_OUT;
  const doorZ = stop.z + stop.dirZ * DOOR_AHEAD + stop.kerbZ * DOOR_OUT;
  const pathX = state.map.graph.nodeX[stop.node]!;
  const pathZ = state.map.graph.nodeZ[stop.node]!;
  out.placed = true;
  if (!boards) {
    stroll(doorX, doorZ, pathX, pathZ, here, out);
    return true;
  }
  const along = ((resident % QUEUE_PLACES) - (QUEUE_PLACES - 1) / 2) * QUEUE_GAP;
  const placeX = stop.x + stop.dirX * along + stop.kerbX * QUEUE_OUT;
  const placeZ = stop.z + stop.dirZ * along + stop.kerbZ * QUEUE_OUT;
  const boarding = hypot2(doorX - placeX, doorZ - placeZ) / STOP_PACE;
  if (seconds >= leaves - boarding) stroll(placeX, placeZ, doorX, doorZ, seconds - leaves + boarding, out);
  else if (here * STOP_PACE < hypot2(placeX - pathX, placeZ - pathZ)) stroll(pathX, pathZ, placeX, placeZ, here, out);
  else {
    out.x = placeX;
    out.z = placeZ;
    out.yaw = stop.streetYaw;
    out.code = ACTIVITY.idle;
    out.sinceSeconds = here;
    out.leftSeconds = leaves - boarding - seconds;
  }
  return true;
}
