import { hypot2 } from "../../kernel/physics-core.js";
import { SEAT_DRIVER, seatCount } from "../../vehicle/car-seats.ts";
import { CAR_STYLES } from "../../vehicle/car-variants.ts";
import { residentBody } from "../openworld-traffic/traffic-look.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { drunkOf } from "./civilian-body.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf } from "./civilian-clock.ts";
import {
  CAR_IN_TICKS,
  CAR_OUT_TICKS,
  CAR_WALK_METRES,
  DECISION_HZ,
  DRIVE_MIN_METRES,
  DRIVE_SPEED,
  FETCH_CAR_METRES,
  FLAG,
  MAX_PATH_NODES,
  NEVER_TICK,
  NO_INDEX,
  NO_PLACE,
  PARK_TICKS,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SHARED_DRIVE_METRES,
  SPECIES,
} from "./civilian-constants.ts";
import { boardTicks } from "./civilian-leg.ts";
import { ageOf, isHomeless, markDirty, measurePath, type CityState } from "./civilian-state.ts";
import { LEG_PURPOSES, flagsOf } from "./resident-spine.ts";

/** One byte per purpose, 1 for reasons that take a car: the commute, home, errands, meals, company, a coffee or a drink. The stories, the bus, crime, a fight and hiding go on foot. */
export const DRIVE_BY_PURPOSE = flagsOf(LEG_PURPOSES, (row) => row.drive);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The place whose kerb an owner's car stands at at `tick`, or none: before its trip leaves it is where it was, once parked at the trip's end, and in between it is away. */
export function carStandsAt(state: CityState, owner: number, tick: number): number {
  if (intAt(state, owner, RESIDENT_INT.alive) === 0 || (intAt(state, owner, RESIDENT_INT.flags) & FLAG.hasCar) === 0) return NO_PLACE;
  const to = intAt(state, owner, RESIDENT_INT.carTo);
  if (to === NO_PLACE || tick < intAt(state, owner, RESIDENT_INT.carLeaveTick)) return intAt(state, owner, RESIDENT_INT.carPlace);
  return tick < intAt(state, owner, RESIDENT_INT.carParkTick) ? NO_PLACE : to;
}

/** Nobody has the car reserved or on the road: it is anyone of the household's to take. */
function carIsFree(state: CityState, owner: number, tick: number): boolean {
  return intAt(state, owner, RESIDENT_INT.carTo) === NO_PLACE || tick >= intAt(state, owner, RESIDENT_INT.carParkTick);
}

/** Metres of the walk from one place's door to another's, or -1 when there is none: the shortest (fear ignored) unless `fear` weighed by `fearWeight` is given, the way a leg's walk is found (`planLeg`). */
export function walkMetres(state: CityState, from: number, to: number, fear = state.noFear, fearWeight = 1): number {
  const { doorNode } = state.index;
  return metresBetweenNodes(state, doorNode[from]!, doorNode[to]!, fear, fearWeight);
}

/** `walkMetres` between two nodes of the walk graph. */
export function metresBetweenNodes(state: CityState, from: number, to: number, fear = state.noFear, fearWeight = 1): number {
  const count = state.finder.find(from, to, fear, fearWeight, state.scratchPath, 0, MAX_PATH_NODES);
  if (count === 0) return -1;
  const { nodeX, nodeZ } = state.map.graph;
  let metres = 0;
  for (let step = 1; step < count; step++) {
    const before = state.scratchPath[step - 1]!;
    const here = state.scratchPath[step]!;
    metres += hypot2(nodeX[here]! - nodeX[before]!, nodeZ[here]! - nodeZ[before]!);
  }
  return metres;
}

/** Somebody this drunk or more takes no wheel. */
const SOBER_ENOUGH = 0.25;

/** Whether `resident` may take a wheel at `tick`: of age, near enough sober, no arm in plaster, and with a home (whoever has none is not a household with the others at the shelter, to share a car). */
export function mayDrive(state: CityState, resident: number, tick: number): boolean {
  return tick >= intAt(state, resident, RESIDENT_INT.plasterUntilTick) && drivesAnyway(state, resident, tick);
}

/** The same for somebody no arm in plaster keeps from the wheel. */
function drivesAnyway(state: CityState, resident: number, tick: number): boolean {
  return ageOf(state, resident, dayOf(tick, state.startHour)) >= ADULT_AGE && drunkOf(state, resident, tick) < SOBER_ENOUGH && !isHomeless(state, resident);
}

/** A car with a rear bench has this many seats: no small child rides in front. */
export const BENCH_SEATS = 4;

/** The people the car of `owner` seats, the driver one of them. */
export function seatsOf(owner: number): number {
  return seatCount(CAR_STYLES[residentBody(owner)]);
}

/** Two flags hold a seat as `car-seats.ts` numbers it: a row's two sides, then the rear bench's. */
const SEAT_MASK = FLAG.seatAcross | FLAG.seatBehind;

/** The seat `resident` has on a leg by car (0, `SEAT_DRIVER`: she drives). */
export function carSeatOf(state: Pick<CityState, "ints">, resident: number): number {
  return (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & SEAT_MASK) / FLAG.seatAcross;
}

/** Whether `resident` gets in and out by the door across from the driver's. */
export function usesFarDoor(state: Pick<CityState, "ints">, resident: number): boolean {
  return (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.seatAcross) !== 0;
}

/** The seat `resident` has on her leg by car, and whether two of them `turns` at one of its doors. */
export function takeCarSeat(state: CityState, resident: number, seat: number, turns: boolean): void {
  const at = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags;
  state.ints[at] = (state.ints[at]! & ~(SEAT_MASK | FLAG.takesTurns)) | (seat * FLAG.seatAcross) | (turns ? FLAG.takesTurns : 0);
}

/** The tick `resident` has got in the car she goes by: those for the bench first where two share a door. */
export function satTick(state: CityState, resident: number): number {
  const behind = (intAt(state, resident, RESIDENT_INT.flags) & FLAG.seatBehind) !== 0;
  return intAt(state, resident, RESIDENT_INT.driveLeaveTick) - (behind ? boardTicks(state, resident, CAR_IN_TICKS) - CAR_IN_TICKS : 0);
}

/** The tick she starts getting out: those on the bench last where two share a door. */
export function getOutTick(state: CityState, resident: number): number {
  const behind = (intAt(state, resident, RESIDENT_INT.flags) & FLAG.seatBehind) !== 0;
  return intAt(state, resident, RESIDENT_INT.driveParkTick) + (behind ? boardTicks(state, resident, CAR_OUT_TICKS) - CAR_OUT_TICKS : 0);
}

/** Rita Repo's lot. */
export const repoLot = (state: CityState): number => state.index.placeByName.get(PLACE_NAMES.repoLot) ?? NO_PLACE;

/** Whether the car of `resident` stands at Rita's lot by the rows every machine has. */
export function isTowed(state: CityState, resident: number): boolean {
  return (intAt(state, resident, RESIDENT_INT.flags) & FLAG.hasCar) !== 0 && intAt(state, resident, RESIDENT_INT.carPlace) === repoLot(state) && intAt(state, resident, RESIDENT_INT.carTo) === NO_PLACE;
}

/** Whether the car of `owner` is free and stands within `reach` m of the door of `current`. */
function carIsHandy(state: CityState, owner: number, current: number, tick: number, reach = CAR_WALK_METRES): boolean {
  if (intAt(state, owner, RESIDENT_INT.alive) === 0 || !carIsFree(state, owner, tick)) return false;
  // From Rita's lot it goes with whoever has just paid for it, and with nobody else.
  if (isTowed(state, owner) && (current !== repoLot(state) || intAt(state, owner, RESIDENT_INT.legPurpose) !== PURPOSE.payRita)) return false;
  const stand = carStandsAt(state, owner, tick);
  if (stand === NO_PLACE || state.index.doorNode[stand]! < 0) return false;
  if (stand === current) return true;
  const walk = walkMetres(state, current, stand);
  return walk >= 0 && walk <= reach;
}

/** The owner of the car with `seats` or more `resident` could take from `current` at `tick`, no farther off than `reach` m, or none: their own, else a housemate's (the lowest numbered that is free and handy). */
export function handyCar(state: CityState, resident: number, current: number, tick: number, seats: number, reach = CAR_WALK_METRES): number {
  if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.hasCar) !== 0 && seatsOf(resident) >= seats && carIsHandy(state, resident, current, tick, reach)) return resident;
  const home = intAt(state, resident, RESIDENT_INT.home);
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person || (intAt(state, other, RESIDENT_INT.flags) & FLAG.hasCar) === 0) continue;
    if (intAt(state, other, RESIDENT_INT.home) === home && seatsOf(other) >= seats && carIsHandy(state, other, current, tick, reach)) return other;
  }
  return NO_PLACE;
}

/** He takes the car however near he goes (`PURPOSE.driveOut`), but not when it stands farther off than this (m). */
const OWN_CAR_BY = 60;

/**
 * The owner of the car `resident` takes from `current` to `destination`, `metres` away, for `purpose` at `tick` with `seats` people in it, or none (`handyCar`). Only for the purposes that drive, by someone who may, and
 * only long trips: shorter ones when two or more go, and to bring a car of theirs home that was left about. The car stands no farther off than half the way, and one to be brought home no farther than home is: beyond that
 * they would be there sooner on foot.
 */
export function chooseCar(state: CityState, resident: number, current: number, destination: number, purpose: number, metres: number, tick: number, seats = 1): number {
  if (DRIVE_BY_PURPOSE[purpose] !== 1) return NO_PLACE;
  // An arm in plaster keeps him neither from driving off nor from bringing the car back to its spot.
  if (purpose === PURPOSE.guardSpot && destination === intAt(state, resident, RESIDENT_INT.home) && carStandsAt(state, resident, tick) !== destination && carIsHandy(state, resident, current, tick) && drivesAnyway(state, resident, tick)) return resident;
  if (purpose === PURPOSE.driveOut) return drivesAnyway(state, resident, tick) && (intAt(state, resident, RESIDENT_INT.flags) & FLAG.hasCar) !== 0 && carIsHandy(state, resident, current, tick, OWN_CAR_BY) ? resident : NO_PLACE;
  if (metres >= (seats > 1 ? SHARED_DRIVE_METRES : DRIVE_MIN_METRES)) return mayDrive(state, resident, tick) ? handyCar(state, resident, current, tick, seats, Math.min(CAR_WALK_METRES, metres / 2)) : NO_PLACE;
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (destination !== home || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.hasCar) === 0 || seatsOf(resident) < seats || carStandsAt(state, resident, tick) === home) return NO_PLACE;
  return carIsHandy(state, resident, current, tick, Math.min(FETCH_CAR_METRES, metres)) && mayDrive(state, resident, tick) ? resident : NO_PLACE;
}

/**
 * The trip by car as one path in `state.pathNodes` for `resident` (nothing written, false, when no such path fits): the walk from `current`'s door to the node by `owner`'s car beside `stand`'s door, the way by the graph from there to the node
 * beside the destination's door (the car's drive, in sidewalk metres), and the walk in. The nodes where the driver gets in and out are left in the resident's row.
 */
export function planCarPath(state: CityState, resident: number, owner: number, current: number, stand: number, destination: number, fearWeight: number): boolean {
  const { doorNode } = state.index;
  return planRide(state, resident, doorNode[current]!, nodeByCar(state, owner, stand), nodeByCar(state, owner, destination), doorNode[destination]!, fearWeight);
}

/** Nearer than this (m, on foot) there is hardly a street to drive between two doors: the car's two spaces are beside each other. */
const LEAST_DRIVE_METRES = 100;

/** Whether from `from` to `to` is far enough to drive at all (`PURPOSE.driveOut` is however near). */
export function isADrive(state: CityState, from: number, to: number): boolean {
  return walkMetres(state, from, to) >= LEAST_DRIVE_METRES;
}

/** The node beside the car of `owner` where it stands for `place`. */
export function nodeByCar(state: CityState, owner: number, place: number): number {
  const { kerbNodes } = state.map.places[place]!;
  return kerbNodes === undefined ? state.index.carNode[place]! : kerbNodes[owner % kerbNodes.length]!;
}

/** `planCarPath` between walk-graph nodes: from `start` to where she gets in, to where she gets out, to `end`. */
export function planRide(state: CityState, resident: number, start: number, inNode: number, outNode: number, end: number, fearWeight: number): boolean {
  if (inNode === outNode) return false;
  const { finder, carPath, scratchPath } = state;
  let count = finder.find(start, inNode, state.fear, fearWeight, carPath, 0, MAX_PATH_NODES);
  if (count === 0) return false;
  const getIn = count - 1;
  const drive = finder.find(inNode, outNode, state.noFear, 1, scratchPath, 0, MAX_PATH_NODES);
  if (drive === 0 || count + drive - 1 > MAX_PATH_NODES) return false;
  for (let step = 1; step < drive; step++) carPath[count++] = scratchPath[step]!;
  const getOut = count - 1;
  const walkIn = finder.find(outNode, end, state.fear, fearWeight, scratchPath, 0, MAX_PATH_NODES);
  if (walkIn === 0 || count + walkIn - 1 > MAX_PATH_NODES) return false;
  for (let step = 1; step < walkIn; step++) carPath[count++] = scratchPath[step]!;
  const base = resident * RESIDENT_INT_STRIDE;
  state.pathNodes.set(carPath.subarray(0, count), resident * MAX_PATH_NODES);
  state.ints[base + RESIDENT_INT.pathCount] = count;
  state.ints[base + RESIDENT_INT.driveFirst] = getIn;
  state.ints[base + RESIDENT_INT.driveLast] = getOut;
  return true;
}

/** The resident's leg goes by no car. */
export function clearDriveLeg(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.carOwner] = NO_PLACE;
  state.ints[base + RESIDENT_INT.driveFirst] = NO_INDEX;
  state.ints[base + RESIDENT_INT.driveLast] = NO_INDEX;
  state.ints[base + RESIDENT_INT.driveLeaveTick] = NEVER_TICK;
  state.ints[base + RESIDENT_INT.driveParkTick] = NEVER_TICK;
  state.ints[base + RESIDENT_INT.flags] &= ~(SEAT_MASK | FLAG.takesTurns);
}

/** `resident` goes the way `lead` goes, step by step and at his pace, in seat `seat` of the car if `lead` drives one. */
export function rideAlong(state: CityState, resident: number, lead: number, seat: number): void {
  const { floats, ints } = state;
  floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed] = floats[lead * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const base = resident * RESIDENT_INT_STRIDE;
  const leadBase = lead * RESIDENT_INT_STRIDE;
  const nodes = lead * MAX_PATH_NODES;
  const count = ints[leadBase + RESIDENT_INT.pathCount]!;
  state.pathNodes.copyWithin(resident * MAX_PATH_NODES, nodes, nodes + count);
  state.pathDistance.copyWithin(resident * MAX_PATH_NODES, nodes, nodes + count);
  ints[base + RESIDENT_INT.pathCount] = count;
  clearDriveLeg(state, resident);
  if (ints[leadBase + RESIDENT_INT.carOwner] === NO_PLACE) return;
  for (const field of [RESIDENT_INT.carOwner, RESIDENT_INT.driveFirst, RESIDENT_INT.driveLast, RESIDENT_INT.driveLeaveTick, RESIDENT_INT.driveParkTick]) ints[base + field] = ints[leadBase + field]!;
  takeCarSeat(state, resident, seat, (ints[leadBase + RESIDENT_INT.flags]! & FLAG.takesTurns) !== 0);
}

/** When a rider sets out for the car and how long her leg is, as `rideWith` last found it (ticks). */
export const carRide = { start: 0, ticks: 0 };

/** `resident` at `current` goes to `destination` in seat `seat` of the car `lead` drives there or near it, from the same door or another near the car, in time for when it leaves (`carRide`); false when she finds no way. */
export function rideWith(state: CityState, resident: number, lead: number, seat: number, current: number, destination: number): boolean {
  const { ints, pathNodes, pathDistance } = state;
  const leadBase = lead * RESIDENT_INT_STRIDE;
  if (current === ints[leadBase + RESIDENT_INT.fromPlace] && destination === ints[leadBase + RESIDENT_INT.place]) {
    rideAlong(state, resident, lead, seat);
    carRide.start = ints[leadBase + RESIDENT_INT.departTick]!;
    carRide.ticks = ints[leadBase + RESIDENT_INT.arriveTick]! - carRide.start;
    return true;
  }
  const nodes = lead * MAX_PATH_NODES;
  const { doorNode } = state.index;
  clearDriveLeg(state, resident);
  if (!planRide(state, resident, doorNode[current]!, pathNodes[nodes + ints[leadBase + RESIDENT_INT.driveFirst]!]!, pathNodes[nodes + ints[leadBase + RESIDENT_INT.driveLast]!]!, doorNode[destination]!, 1)) return false;
  const base = resident * RESIDENT_INT_STRIDE;
  for (const field of [RESIDENT_INT.carOwner, RESIDENT_INT.driveLeaveTick, RESIDENT_INT.driveParkTick]) ints[base + field] = ints[leadBase + field]!;
  takeCarSeat(state, resident, seat, (ints[leadBase + RESIDENT_INT.flags]! & FLAG.takesTurns) !== 0);
  const metres = measurePath(state, resident);
  const first = resident * MAX_PATH_NODES;
  const ticksPerMetre = DECISION_HZ / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  carRide.start = ints[base + RESIDENT_INT.driveLeaveTick]! - boardTicks(state, resident, CAR_IN_TICKS) - Math.ceil(pathDistance[first + ints[base + RESIDENT_INT.driveFirst]!]! * ticksPerMetre);
  carRide.ticks = ints[base + RESIDENT_INT.driveParkTick]! + boardTicks(state, resident, CAR_OUT_TICKS) + Math.ceil((metres - pathDistance[first + ints[base + RESIDENT_INT.driveLast]!]!) * ticksPerMetre) - carRide.start;
  return true;
}

/** The ticks a trip of `metres` from `from` takes in the car of `owner`, at `pace` to it: reckoned. */
export function driveTicks(state: CityState, from: number, owner: number, metres: number, pace: number, tick: number): number {
  const { placeX, placeZ } = state.index;
  const stand = carStandsAt(state, owner, tick);
  // The drive goes round no feared corner, a walk's metres do: with up to eight wrecks about, still nobody was at the door too early for it.
  const toCar = hypot2(placeX[stand]! - placeX[from]!, placeZ[stand]! - placeZ[from]!);
  return Math.ceil((toCar / pace + metres / DRIVE_SPEED) * DECISION_HZ) + CAR_IN_TICKS + PARK_TICKS + CAR_OUT_TICKS;
}

/** By how many ticks a car cuts the `walk` ticks `resident`, a child with them there or on the way back, needs from `from` to `to`: 0 when they walk. */
export function ticksSavedByCar(state: CityState, resident: number, from: number, to: number, purpose: number, walk: number, tick: number): number {
  const metres = walkMetres(state, from, to);
  const owner = metres < 0 ? NO_PLACE : chooseCar(state, resident, from, to, purpose, metres, tick, BENCH_SEATS);
  return owner === NO_PLACE ? 0 : Math.max(0, walk - driveTicks(state, from, owner, metres, state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!, tick));
}

/** `owner`'s car is taken from `stand` to `destination`: it leaves at `leaveTick` with its driver in it and is parked at `parkTick`; the driver's leg carries the same. */
export function reserveCar(state: CityState, driver: number, owner: number, stand: number, destination: number, leaveTick: number, parkTick: number): void {
  const ownerBase = owner * RESIDENT_INT_STRIDE;
  state.ints[ownerBase + RESIDENT_INT.carPlace] = stand;
  state.ints[ownerBase + RESIDENT_INT.carTo] = destination;
  state.ints[ownerBase + RESIDENT_INT.carLeaveTick] = leaveTick;
  state.ints[ownerBase + RESIDENT_INT.carParkTick] = parkTick;
  markDirty(state, owner);
  const base = driver * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.carOwner] = owner;
  state.ints[base + RESIDENT_INT.driveLeaveTick] = leaveTick;
  state.ints[base + RESIDENT_INT.driveParkTick] = parkTick;
}

/**
 * The resident's leg is cut short (run down, arrested, dead) at `tick`: a car trip only reserved, whose driver has not got in yet, is given up and the car stays where it stands; one under way or done stands, with or without
 * its driver. Somebody who only rode in it leaves it to the rest. The leg's drive fields are cleared either way.
 */
export function dropCarLeg(state: CityState, resident: number, tick: number): void {
  const owner = intAt(state, resident, RESIDENT_INT.carOwner);
  if (owner !== NO_PLACE && carSeatOf(state, resident) === SEAT_DRIVER && tick < intAt(state, owner, RESIDENT_INT.carLeaveTick) && intAt(state, owner, RESIDENT_INT.carTo) !== NO_PLACE) {
    const ownerBase = owner * RESIDENT_INT_STRIDE;
    state.ints[ownerBase + RESIDENT_INT.carTo] = NO_PLACE;
    state.ints[ownerBase + RESIDENT_INT.carLeaveTick] = NEVER_TICK;
    state.ints[ownerBase + RESIDENT_INT.carParkTick] = NEVER_TICK;
    markDirty(state, owner);
  }
  clearDriveLeg(state, resident);
}

/** Someone who moves house takes a car that stands at their old home to the new one, unless it is out on a trip. */
export function moveCarHome(state: CityState, owner: number, oldHome: number, newHome: number, tick: number): void {
  if (carStandsAt(state, owner, tick) !== oldHome || !carIsFree(state, owner, tick)) return;
  const base = owner * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.carPlace] = newHome;
  state.ints[base + RESIDENT_INT.carTo] = NO_PLACE;
  state.ints[base + RESIDENT_INT.carLeaveTick] = NEVER_TICK;
  state.ints[base + RESIDENT_INT.carParkTick] = NEVER_TICK;
}
