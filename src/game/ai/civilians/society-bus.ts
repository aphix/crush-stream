import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY } from "./civilian-activity.ts";
import {
  CAR_OUT_TICKS,
  DECISION_HZ,
  FLAG,
  MAX_PATH_NODES,
  NEED,
  NO_PLACE,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
} from "./civilian-constants.ts";
import { measurePath, type CityState } from "./civilian-state.ts";
import { busRuns, type CityTransit } from "./city-transit.ts";
import type { ActivityReading } from "./society-activity.ts";
import { ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { AISLE_WALK, aimWalk, leftSpotAt, WALK, walkAisle, walkRoom } from "./society-aisle.ts";
import { clearDriveLeg, DRIVE_BY_PURPOSE, planRide } from "./society-cars.ts";
import { StandSpot } from "./society-seats.ts";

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

/** Whoever leaves the neighbourhood by the bus (`PURPOSE.busAway`) sets out for one she has no longer than `AWAY_WAIT` (s) to wait for once she has had `AWAY_LEAST` to get to her place at the stop; one it does not come for goes away again after `GIVES_UP`. */
const AWAY_LEAST = 14;
const AWAY_WAIT = 150;
const GIVES_UP = 30;
/** The bus stops this near (m) the point of the place that is its stop. */
const STOP_BY_PLACE = 12;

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
  return state.transit !== null && state.ints[base + RESIDENT_INT.legPurpose] !== PURPOSE.iceCream && state.ints[base + RESIDENT_INT.driveFirst]! >= 0 && state.ints[base + RESIDENT_INT.carOwner] === NO_PLACE;
}

/** The trip `timeAway` found: the second the bus leaves with her and the one it has her back, the tick she is back at the place's point on the walk graph, and the stop. */
const away = { leaves: 0, back: 0, ends: 0, stop: 0 };
const busDoor = new StandSpot();
const from = new StandSpot();

/** The bus's door at `stop`, into `busDoor`. */
function setBusDoor(stop: CityTransit["stops"][number]): void {
  busDoor.x = stop.x + stop.dirX * DOOR_AHEAD + stop.kerbX * DOOR_OUT;
  busDoor.z = stop.z + stop.dirZ * DOOR_AHEAD + stop.kerbZ * DOOR_OUT;
  busDoor.yaw = stop.streetYaw;
}

/** The point of `place` on the walk graph, into `from`. */
function setPlacePoint(state: CityState, place: number): void {
  from.x = state.map.places[place]!.doorX;
  from.z = state.map.places[place]!.doorZ;
  from.yaw = busDoor.yaw;
}

/** The first bus out of the neighbourhood for somebody at `place` from tick `tick` on, into `away`: it has her back when it next comes by. False where no bus stops. By the timetable alone, so her row says whether she took it. */
function timeAway(state: CityState, place: number, tick: number): boolean {
  const { transit } = state;
  const { doorX, doorZ, aisle } = state.map.places[place]!;
  if (transit === null || aisle === undefined) return false;
  away.stop = 0;
  while (away.stop < transit.stops.length && hypot2(transit.stops[away.stop]!.x - doorX, transit.stops[away.stop]!.z - doorZ) > STOP_BY_PLACE) away.stop++;
  if (away.stop === transit.stops.length) return false;
  away.leaves = nextBus(transit, away.stop, tick / DECISION_HZ + AWAY_LEAST);
  away.back = away.leaves + rideSeconds(transit, away.stop, away.stop);
  setBusDoor(transit.stops[away.stop]!);
  setPlacePoint(state, place);
  away.ends = Math.ceil((away.back + wayMetres(aisle, busDoor, from) / STOP_PACE) * DECISION_HZ);
  return true;
}

/** The metres of the walk between two points of a stop. */
function wayMetres(aisle: Float32Array, start: StandSpot, end: StandSpot): number {
  aimWalk(start, end);
  AISLE_WALK[WALK.share] = 0;
  walkAisle(aisle);
  return AISLE_WALK[WALK.length]!;
}

/** Whether somebody who is at `place` at `tick` is soon taken out of the neighbourhood by the bus and is back by `until`. */
export function isAwayBusDue(state: CityState, place: number, tick: number, until: number): boolean {
  const { transit } = state;
  if (transit === null || !timeAway(state, place, tick)) return false;
  return away.leaves - tick / DECISION_HZ - AWAY_LEAST <= AWAY_WAIT && away.ends <= until && busRuns(state, transit, away.leaves) && busRuns(state, transit, away.back);
}

/** `resident`'s stay at a bus stop to leave by it, as her row has it (`PURPOSE.busAway`), ends when the bus has her back; when none comes in time for that, soon. */
export function settleAway(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints, transit } = state;
  if (transit === null || ints[base + RESIDENT_INT.legPurpose] !== PURPOSE.busAway) return;
  const arrive = ints[base + RESIDENT_INT.arriveTick]!;
  const next = base + RESIDENT_INT.nextDecisionTick;
  ints[next] = isAwayBusDue(state, ints[base + RESIDENT_INT.place]!, arrive, ints[next]!) ? away.ends : Math.min(ints[next]!, arrive + GIVES_UP * DECISION_HZ);
}

/** Whether `resident`, at `place`, has been away by the bus from there and got off it: she is at the place's point, not on her spot. */
export function isBackFromAway(state: CityState, resident: number, place: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.busAway && timeAway(state, place, state.ints[base + RESIDENT_INT.arriveTick]!) && state.ints[base + RESIDENT_INT.nextDecisionTick] === away.ends;
}

/** Whether `resident`, at a stop to leave by the bus, has yet to get on it at `tick`: she is not going when it does not come. */
export function waitsForAwayBus(state: CityState, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (ints[base + RESIDENT_INT.legPurpose] !== PURPOSE.busAway || ints[base + RESIDENT_INT.arriveTick]! > tick) return false;
  return timeAway(state, ints[base + RESIDENT_INT.place]!, ints[base + RESIDENT_INT.arriveTick]!) && ints[base + RESIDENT_INT.nextDecisionTick] === away.ends && tick < away.leaves * DECISION_HZ;
}

/** Whether the bus that was to leave at `leaves` from `stop` has not come yet at `seconds`: those at the stop wait on for it, but not for ever. */
function isStillToCome(state: CityState, stop: number, leaves: number, seconds: number, parks: number): boolean {
  return state.busSeen !== null && seconds < Math.min(parks, leaves + LATE_SHOWN) && state.busSeen[stop]! <= leaves - COME_BEFORE;
}

/** The walk between `start` and `end`, `into` seconds into it, along the ways of the stop. */
function walkAtStop(aisle: Float32Array, start: StandSpot, end: StandSpot, into: number, out: ActivityReading): void {
  const metres = wayMetres(aisle, start, end);
  aimWalk(start, end);
  AISLE_WALK[WALK.seconds] = metres / STOP_PACE;
  AISLE_WALK[WALK.share] = Math.min(1, (into * STOP_PACE) / metres);
  walkRoom(aisle, out);
}

/**
 * Somebody at `place` to leave by the bus, who holds `spot` there: from her place in the line to its door as it leaves, away with it (nobody sees her), and from its door when it has her back. False while she
 * waits, or when she is not taking one.
 */
export function readAway(state: CityState, resident: number, place: number, spot: number, out: ActivityReading): boolean {
  const seconds = out.clock;
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (!timeAway(state, place, ints[base + RESIDENT_INT.arriveTick]!) || ints[base + RESIDENT_INT.nextDecisionTick] !== away.ends) return false;
  const aisle = state.map.places[place]!.aisle!;
  if (seconds >= away.back) {
    walkAtStop(aisle, busDoor, from, seconds - away.back, out);
    return true;
  }
  const isLate = seconds >= away.leaves && isStillToCome(state, away.stop, away.leaves, seconds, away.back);
  if (seconds >= away.leaves && !isLate) {
    out.hidden = true;
    return true;
  }
  const sits = leftSpotAt(state, resident, place, spot, from);
  const boards = away.leaves - wayMetres(aisle, from, busDoor) / STOP_PACE;
  if (seconds >= boards) {
    walkAtStop(aisle, from, busDoor, seconds - boards, out);
    if (isLate) {
      // By the curb where its door will be, until it comes.
      out.code = ACTIVITY.idle;
      out.speed = 0;
    }
    return true;
  }
  if (!sits || seconds < boards - ACTIVITY_SECONDS.standUp) return false;
  out.placed = true;
  out.fixed = true;
  out.x = from.x;
  out.z = from.z;
  out.yaw = from.yaw;
  out.surfaceY = from.surfaceY;
  out.code = ACTIVITY.standUp;
  out.sinceSeconds = seconds - boards + ACTIVITY_SECONDS.standUp;
  out.leftSeconds = boards - seconds;
  return true;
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

/** Someone at a bus stop: she walks to her place in the row, waits facing the street and gets on as the bus leaves (at `leaveTick`), or gets off (at `parkTick`). A bus that has not come (`CityState.busSeen`) keeps her waiting. False while she is not at one. */
export function readBusStop(state: CityState, resident: number, leaveTick: number, parkTick: number, out: ActivityReading): boolean {
  const { transit, ints, pathNodes, pathDistance } = state;
  if (transit === null) return false;
  const seconds = out.clock;
  const parks = parkTick / DECISION_HZ;
  let leaves = leaveTick / DECISION_HZ;
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  if (seconds >= leaves && seconds < parks) {
    if (!isStillToCome(state, stopAtNode(transit, pathNodes[first + ints[base + RESIDENT_INT.driveFirst]!]!), leaves, seconds, parks)) return false;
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
