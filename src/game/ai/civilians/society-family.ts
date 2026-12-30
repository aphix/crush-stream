import { hypot2 } from "../../kernel/physics-core.js";
import { BED_STRIDE } from "../../world/openworld/walk-graph.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { FLAG, NEED, NO_PLACE, NO_SEAT, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { ageOf, commitResident, isKeptForCast, isNamed, markDirty, retractResident, type CityState } from "./civilian-state.ts";
import { SIGN } from "./feed-shown.ts";
import { raiseSign } from "./feed-signs.ts";
import { moveCarHome } from "./society-cars.ts";
import { releaseSeat } from "./society-seats.ts";

/** Two sleepers this near (m) lie in one double bed. */
const BED_MATE_REACH = 0.8;
/** The beds of the home being looked at that somebody has: no home has more than four upper floors of six. */
const TAKEN = new Uint8Array(64);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` mourns someone of the family now. */
export function isMourning(state: CityState, resident: number, tick: number): boolean {
  return tick < intAt(state, resident, RESIDENT_INT.mournUntil);
}

/** Whether `resident` is expecting a baby. */
export function isExpecting(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.expecting) !== NO_PLACE;
}

/** The other place of the double bed that place `at` is in, or -1 in a single one. */
function mateOf(beds: Float32Array, at: number): number {
  for (const other of [at - 1, at + 1]) {
    if (other < 0 || other * BED_STRIDE >= beds.length || beds[other * BED_STRIDE + 4] !== beds[at * BED_STRIDE + 4]) continue;
    if (hypot2(beds[other * BED_STRIDE]! - beds[at * BED_STRIDE]!, beds[other * BED_STRIDE + 1]! - beds[at * BED_STRIDE + 1]!) < BED_MATE_REACH) return other;
  }
  return -1;
}

/** Gives `resident` a place in her home's beds, hers until she moves: beside her partner, else a bed nobody has, else the first free place; none where the home has no beds or they are all taken. */
export function claimBed(state: CityState, resident: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  const home = state.ints[row + RESIDENT_INT.home]!;
  state.ints[row + RESIDENT_INT.bed] = NO_SEAT;
  const beds = home === NO_PLACE ? undefined : state.map.places[home]!.beds;
  if (beds === undefined) return;
  const count = beds.length / BED_STRIDE;
  TAKEN.fill(0);
  let besidePartner = -1;
  for (let other = 0; other < state.capacity; other++) {
    if (other === resident || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.home) !== home) continue;
    const bed = intAt(state, other, RESIDENT_INT.bed);
    if (bed === NO_SEAT || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person) continue;
    TAKEN[bed] = 1;
    if (state.ints[row + RESIDENT_INT.partner] === other) besidePartner = mateOf(beds, bed);
  }
  let first = besidePartner !== -1 && TAKEN[besidePartner] === 0 ? besidePartner : -1;
  for (let bed = 0; bed < count && first === -1; bed++) {
    const mate = mateOf(beds, bed);
    if (TAKEN[bed] === 0 && (mate === -1 || TAKEN[mate] === 0)) first = bed;
  }
  for (let bed = 0; bed < count && first === -1; bed++) if (TAKEN[bed] === 0) first = bed;
  state.ints[row + RESIDENT_INT.bed] = first;
}

/** Whether `resident` is on the way home at `tick`: whoever moved house then would come to a door that is not theirs any more. */
export function isOnWayHome(state: CityState, resident: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.place) === intAt(state, resident, RESIDENT_INT.home) && intAt(state, resident, RESIDENT_INT.arriveTick) > tick;
}

/** `resident` lives at `home` from now on: the headcounts, her car and her bed follow, and if she is at the old home she is at the new one. */
export function moveHome(state: CityState, resident: number, home: number, tick: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const old = ints[row + RESIDENT_INT.home]!;
  retractResident(state, resident);
  if (state.occupants[old] === 0 && old !== state.index.shelter) raiseSign(state, old, SIGN.forRent, tick);
  moveCarHome(state, resident, old, home, tick);
  ints[row + RESIDENT_INT.home] = home;
  ints[row + RESIDENT_INT.rentMissed] = 0;
  commitResident(state, resident);
  claimBed(state, resident);
  if (ints[row + RESIDENT_INT.place] === old && tick >= ints[row + RESIDENT_INT.arriveTick]!) {
    releaseSeat(state, resident);
    ints[row + RESIDENT_INT.place] = home;
    ints[row + RESIDENT_INT.fromPlace] = home;
    ints[row + RESIDENT_INT.pathCount] = 0;
    ints[row + RESIDENT_INT.legPurpose] = NEED.rest;
    ints[row + RESIDENT_INT.leftSpot] = NO_SEAT;
  } else if (ints[row + RESIDENT_INT.place] === old && ints[row + RESIDENT_INT.legPurpose] === NEED.rest) {
    // On her way there: she finds out at the old door, and goes on to the new one.
    ints[row + RESIDENT_INT.nextDecisionTick] = ints[row + RESIDENT_INT.arriveTick]! + 1;
  }
  markDirty(state, resident);
}

/** A grown-up who lives at `home`, but for `without`: one there to look after children, or (`held`) one the police have; -1: nobody. */
export function grownUpAt(state: CityState, home: number, day: number, without = -1, held = false): number {
  for (let other = 0; other < state.capacity; other++) {
    if (other === without || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person || intAt(state, other, RESIDENT_INT.home) !== home) continue;
    if (((intAt(state, other, RESIDENT_INT.flags) & FLAG.custody) !== 0) === held && ageOf(state, other, day) >= ADULT_AGE) return other;
  }
  return -1;
}

function livesWith(state: CityState, other: number, resident: number): boolean {
  return other !== resident && intAt(state, other, RESIDENT_INT.alive) === 1 && intAt(state, other, RESIDENT_INT.species) === SPECIES.person && intAt(state, other, RESIDENT_INT.home) === intAt(state, resident, RESIDENT_INT.home);
}

/** Whether anybody else lives where `resident` does. */
export function hasHousemates(state: CityState, resident: number): boolean {
  for (let other = 0; other < state.capacity; other++) if (livesWith(state, other, resident)) return true;
  return false;
}

/** Whether children would be left alone at home if `resident` were gone from it. */
export function isNeededAtHome(state: CityState, resident: number, day: number): boolean {
  if (grownUpAt(state, intAt(state, resident, RESIDENT_INT.home), day, resident) !== -1) return false;
  for (let other = 0; other < state.capacity; other++) if (livesWith(state, other, resident) && ageOf(state, other, day) < ADULT_AGE) return true;
  return false;
}

/** `child` is `parent`'s from now on, unless she has a parent living: then she only stays there, and goes home when she can (`goBackHome`). */
export function adopt(state: CityState, child: number, parent: number): void {
  const own = intAt(state, child, RESIDENT_INT.parent);
  if (own !== NO_PLACE && intAt(state, own, RESIDENT_INT.alive) === 1) return;
  state.ints[child * RESIDENT_INT_STRIDE + RESIDENT_INT.parent] = parent;
  markDirty(state, child);
}

/** How many under-age children of `parent` live somewhere else. */
export function childrenElsewhere(state: CityState, parent: number, day: number): number {
  let count = 0;
  for (let child = 0; child < state.capacity; child++) {
    if (isNamed(state, child)) continue;
    if (intAt(state, child, RESIDENT_INT.alive) === 1 && intAt(state, child, RESIDENT_INT.parent) === parent && intAt(state, child, RESIDENT_INT.home) !== intAt(state, parent, RESIDENT_INT.home) && ageOf(state, child, day) < ADULT_AGE) count++;
  }
  return count;
}

/** `parent` moves to `home` with her under-age children, and with any others who have nobody else there (`adopt`); false, and nobody moves, when it has no room for them all. */
export function moveFamily(state: CityState, parent: number, home: number, day: number, tick: number): boolean {
  const alone = isNeededAtHome(state, parent, day);
  const comesAlong = (child: number): boolean => livesWith(state, child, parent) && ageOf(state, child, day) < ADULT_AGE && (alone || intAt(state, child, RESIDENT_INT.parent) === parent);
  let people = 1;
  for (let child = 0; child < state.capacity; child++) if (comesAlong(child)) people++;
  if (state.occupants[home]! + people > state.index.homeRoom[home]!) return false;
  for (let child = 0; child < state.capacity; child++) {
    if (!comesAlong(child)) continue;
    adopt(state, child, parent);
    moveHome(state, child, home, tick);
  }
  moveHome(state, parent, home, tick);
  return true;
}

/** A mover takes one of this many empty homes that are next to fill. */
const EMPTY_CHOICE = 6;

/** An empty home with room for `people`, one of the next to fill by the draw; the least full one with room when none is empty; or none. */
export function homeFor(state: CityState, people: number, draw: number): number {
  const { homesByRank, homeRoom } = state.index;
  let passed = Math.floor(draw * EMPTY_CHOICE);
  let best = NO_PLACE;
  for (let turn = 0; turn < homesByRank.length; turn++) {
    const home = homesByRank[turn]!;
    if (state.occupants[home]! + people > homeRoom[home]! || isKeptForCast(state, home)) continue;
    const empty = state.occupants[home] === 0;
    if (empty && passed-- === 0) return home;
    if (empty || best === NO_PLACE || state.occupants[home]! < state.occupants[best]!) best = home;
  }
  return best;
}

/** The grown-up who takes in the children left alone at `home`: the nearest other household's with room for one more, or -1. `without`: one who lives there and will be away. */
export function foster(state: CityState, home: number, day: number, without = -1): number {
  const { placeX, placeZ } = state.index;
  let best = -1;
  let bestDistance = Infinity;
  for (let other = 0; other < state.capacity; other++) {
    if (isNamed(state, other)) continue;
    if (other === without || intAt(state, other, RESIDENT_INT.alive) === 0 || (intAt(state, other, RESIDENT_INT.flags) & (FLAG.cast | FLAG.custody)) !== 0 || ageOf(state, other, day) < ADULT_AGE) continue;
    const place = intAt(state, other, RESIDENT_INT.home);
    if (place === home) return -1;
    const distance = hypot2(placeX[place]! - placeX[home]!, placeZ[place]! - placeZ[home]!);
    if (distance >= bestDistance || state.occupants[place]! >= state.index.homeRoom[place]!) continue;
    bestDistance = distance;
    best = other;
  }
  return best;
}
