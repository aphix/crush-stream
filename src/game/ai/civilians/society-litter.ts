import { hypot2 } from "../../kernel/physics-core.js";
import { clamp } from "../../kernel/scalar.ts";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { drunkOf } from "./civilian-body.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { hourOfDay } from "./civilian-clock.ts";
import {
  CAR_OUT_TICKS,
  CENTIMETRES_PER_METRE,
  DECISION_HZ,
  FLAG,
  HOURS_PER_GAME_DAY,
  MAX_PATH_NODES,
  NEVER_TICK,
  NO_PLACE,
  NO_SEAT,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  STREAM,
  TICKS_PER_GAME_DAY,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { boardTicks } from "./civilian-leg.ts";
import { nearestPlaceTo } from "./civilian-map-index.ts";
import { markDirty, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { isBesideWay, readTruck, sweptWay, TruckClock } from "./city-transit.ts";
import { BIN_ROOM, isGear, LITTER, LITTER_CAP, NO_PIECE, PIECE, PIECE_INTS, SERVICE } from "./litter-table.ts";
import { openAirSpot, VENUE } from "./society-venues.ts";

/** How far (m) from her walk a bin and a bench are still in reach, and a piece she bends for: the bins stand by the curb, 1.5 to 2 m from the path, and she walks up to 1 m off it. */
const BIN_ARM = 3.6;
const BENCH_ARM = 3;
const PICK_ARM = 2.6;
/** A bench's seat (m up), and the share of those who pass one with their hands full that leave it there. */
const BENCH_SEAT = 0.46;
const BENCH_SHARE = 0.6;
/** What misses a bin that is full, or falls at her feet, lies within this far (m) of it. */
const SCATTER = 0.45;
/** The chance she takes it to a bin: a base, what discipline adds, and what drink takes away. */
const TIDY = { base: 0.15, discipline: 1.1, drunk: 0.7, least: 0.02, most: 0.97 } as const;
/** A person this disciplined carries it indoors when her way has no bin; one this disciplined picks up after others now and then. */
const TAKES_IT_IN = 0.4;
const PICKS_UP = 0.58;
const PICKS_UP_SHARE = 0.35;
/** She is done with what she bought between these many seconds after setting out. */
const FINISH_SECONDS = { least: 20, most: 110 } as const;
/** A sweeper clears this far (m) round the door he stands at, and the truck's collector this far round a bin. */
const DOORSTEP = 10;
/** A bin with so many pieces in it may have something to eat among them. */
const BIN_HAS_FOOD = 2;
/** The bins stand at the kerb: so far (m) from the door they are by. */
const BIN_BY_DOOR = 14;
const BIN_FOOT = 5;
const SWEEP_SHIFT_HOURS = 8;

/** What people carry out of a place: the share of customers who do, then each kind's share of it. */
const CARRIED_OUT: Readonly<Record<number, { readonly carried: number; readonly kinds: readonly (readonly [kind: number, share: number])[] }>> = {
  [VENUE.coffee]: { carried: 0.8, kinds: [[LITTER.cup, 0.8], [LITTER.wrapper, 1]] },
  [VENUE.diner]: { carried: 0.7, kinds: [[LITTER.takeaway, 0.15], [LITTER.wrapper, 0.7], [LITTER.soda, 1]] },
  [VENUE.bar]: { carried: 0.3, kinds: [[LITTER.bottle, 0.6], [LITTER.can, 1]] },
  [VENUE.shop]: { carried: 0.45, kinds: [[LITTER.can, 0.3], [LITTER.bottle, 0.5], [LITTER.wrapper, 0.8], [LITTER.paper, 1]] },
  [VENUE.supermarket]: { carried: 0.35, kinds: [[LITTER.bottle, 0.4], [LITTER.paper, 1]] },
};

/** What a hand reaches for, as bits by kind: a player everything, a sweeper or somebody tidy what nobody plays with, somebody who lives on the deposit cans and bottles. */
const ANYTHING = -1;
const RUBBISH = Object.values(LITTER).reduce<number>((bits, kind) => (isGear(kind) ? bits : bits | (1 << kind)), 0);
const DEPOSIT = (1 << LITTER.can) | (1 << LITTER.bottle);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** What lies in slot `slot` (`LITTER`), `NO_PIECE` when nothing does. */
export function litterKindAt(state: CityState, slot: number): number {
  return state.litter.ints[state.litter.pieceBase + slot * PIECE_INTS + PIECE.kind]!;
}

/** Puts a piece of `kind` down at (x, z), `y` m up (a bench, a table), in a free slot or that of the oldest piece of rubbish; its slot. */
export function dropLitter(state: CityState, kind: number, x: number, z: number, tick: number, y = 0): number {
  const { litter } = state;
  let slot = 0;
  let oldest = Infinity;
  for (let candidate = 0; candidate < LITTER_CAP; candidate++) {
    const base = litter.pieceBase + candidate * PIECE_INTS;
    if (isGear(litter.ints[base + PIECE.kind]!)) continue;
    const since = litter.ints[base + PIECE.kind] === NO_PIECE ? -Infinity : litter.ints[base + PIECE.tick]!;
    if (since >= oldest) continue;
    oldest = since;
    slot = candidate;
  }
  const base = litter.pieceBase + slot * PIECE_INTS;
  litter.ints[base + PIECE.kind] = kind;
  litter.ints[base + PIECE.x] = Math.round(x * CENTIMETRES_PER_METRE);
  litter.ints[base + PIECE.z] = Math.round(z * CENTIMETRES_PER_METRE);
  litter.ints[base + PIECE.y] = Math.round(y * CENTIMETRES_PER_METRE);
  litter.ints[base + PIECE.tick] = tick;
  litter.dirty = true;
  return slot;
}

/** The piece in slot `slot` is picked up. */
export function takeLitter(state: CityState, slot: number): void {
  state.litter.ints[state.litter.pieceBase + slot * PIECE_INTS + PIECE.kind] = NO_PIECE;
  state.litter.dirty = true;
}

/** The slot of the piece nearest (x, z) within `reach` m of the `kinds` asked for, -1 for none. */
export function litterNear(state: CityState, x: number, z: number, reach: number, kinds = ANYTHING): number {
  const { ints, pieceBase } = state.litter;
  let best = -1;
  let bestGap = reach;
  for (let slot = 0; slot < LITTER_CAP; slot++) {
    const base = pieceBase + slot * PIECE_INTS;
    if (ints[base + PIECE.kind] === NO_PIECE || ((kinds >> ints[base + PIECE.kind]!) & 1) === 0) continue;
    const gap = hypot2(ints[base + PIECE.x]! / CENTIMETRES_PER_METRE - x, ints[base + PIECE.z]! / CENTIMETRES_PER_METRE - z);
    if (gap > bestGap) continue;
    bestGap = gap;
    best = slot;
  }
  return best;
}

/** Where what is played with lies when nobody has it: a kind, a place, and how far (shares of its half width and depth) from its middle. */
const KEPT_AT = [
  { kind: LITTER.bat, place: PLACE_NAMES.parkCourt, across: -0.8, down: 0.7 },
  { kind: LITTER.stick, place: "C2 alley", across: 0.1, down: 0.5 },
] as const;
/** Left anywhere else, somebody brings it back after this long. */
const BROUGHT_BACK_TICKS = TICKS_PER_GAME_DAY;

/** At an hour tick: each thing that is played with lies in its place again when none of its kind lies anywhere, or has lain elsewhere for a day. */
export function keepGear(state: CityState, tick: number): void {
  const { ints, pieceBase } = state.litter;
  for (const { kind, place: name, across, down } of KEPT_AT) {
    const place = state.index.placeByName.get(name);
    if (place === undefined) continue;
    const { x: middleX, z: middleZ, width, depth } = state.map.places[place]!;
    const x = middleX + (across * width) / 2;
    const z = middleZ + (down * depth) / 2;
    let isAbout = false;
    for (let slot = 0; slot < LITTER_CAP; slot++) {
      const base = pieceBase + slot * PIECE_INTS;
      if (ints[base + PIECE.kind] !== kind) continue;
      const isHome = hypot2(ints[base + PIECE.x]! / CENTIMETRES_PER_METRE - x, ints[base + PIECE.z]! / CENTIMETRES_PER_METRE - z) < 1;
      if (isHome || tick - ints[base + PIECE.tick]! < BROUGHT_BACK_TICKS) isAbout = true;
      else takeLitter(state, slot);
    }
    if (!isAbout) dropLitter(state, kind, x, z, tick);
  }
}

/** Takes up every such piece: how many. */
function takeAllNear(state: CityState, x: number, z: number, reach: number, kinds = RUBBISH): number {
  let taken = 0;
  for (let slot = litterNear(state, x, z, reach, kinds); slot >= 0; slot = litterNear(state, x, z, reach, kinds)) {
    takeLitter(state, slot);
    taken++;
  }
  return taken;
}

/** The cans and bottles by the door of `place` are picked up: how many. */
export function takeBottles(state: CityState, place: number): number {
  return takeAllNear(state, state.index.placeX[place]!, state.index.placeZ[place]!, DOORSTEP, DEPOSIT);
}

/** The point of `points` (x, z pairs) nearest (x, z) within `reach` m, -1 for none. */
function pointNear(points: Float32Array, x: number, z: number, reach: number): number {
  let best = -1;
  let bestGap = reach;
  for (let point = 0; point * 2 < points.length; point++) {
    const gap = hypot2(points[point * 2]! - x, points[point * 2 + 1]! - z);
    if (gap > bestGap) continue;
    bestGap = gap;
    best = point;
  }
  return best;
}

/** The tick she is `metres` along her leg, NEVER_TICK where she rides past it. */
function tickAtMetres(state: CityState, resident: number, metres: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  const first = resident * MAX_PATH_NODES;
  const ticksPerMetre = DECISION_HZ / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const depart = state.ints[base + RESIDENT_INT.departTick]!;
  let begins = 0;
  let ticks = depart + metres * ticksPerMetre;
  // Past a ride or a line in the leg, from where it ends.
  if (state.ints[base + RESIDENT_INT.driveLeaveTick] !== NEVER_TICK && metres > state.pathDistance[first + state.ints[base + RESIDENT_INT.driveFirst]!]!) {
    begins = state.pathDistance[first + state.ints[base + RESIDENT_INT.driveLast]!]!;
    if (metres < begins) return NEVER_TICK;
    ticks = state.ints[base + RESIDENT_INT.driveParkTick]! + boardTicks(state, resident, CAR_OUT_TICKS) + (metres - begins) * ticksPerMetre;
  }
  for (let wait = 0; wait < state.ints[base + RESIDENT_INT.waitCount]!; wait++) {
    const at = state.pathDistance[first + state.ints[base + RESIDENT_INT.waitIndex0 + wait]!]!;
    if (at >= begins && at < metres) ticks += state.ints[base + RESIDENT_INT.waitTicks0 + wait]!;
  }
  return Math.ceil(ticks);
}

/** Which of `points` her leg passes first after `tick` within `reach` m (index -1: none), and the tick it does. */
const pass = { index: -1, tick: NEVER_TICK };

/** Tries (x, z) as the next thing on her way: `pass` takes it when she comes by sooner than by what it holds. */
function tryPass(state: CityState, resident: number, tick: number, index: number, x: number, z: number, reach: number): void {
  const { nodeX, nodeZ } = state.map.graph;
  const first = resident * MAX_PATH_NODES;
  const count = intAt(state, resident, RESIDENT_INT.pathCount);
  const last = Math.min(pass.tick, intAt(state, resident, RESIDENT_INT.arriveTick));
  for (let step = 0; step + 1 < count; step++) {
    const fromX = nodeX[state.pathNodes[first + step]!]!;
    const fromZ = nodeZ[state.pathNodes[first + step]!]!;
    const spanX = nodeX[state.pathNodes[first + step + 1]!]! - fromX;
    const spanZ = nodeZ[state.pathNodes[first + step + 1]!]! - fromZ;
    const span = spanX * spanX + spanZ * spanZ;
    if (span === 0) continue;
    const along = clamp(((x - fromX) * spanX + (z - fromZ) * spanZ) / span, 0, 1);
    if (hypot2(fromX + spanX * along - x, fromZ + spanZ * along - z) > reach) continue;
    const at = tickAtMetres(state, resident, state.pathDistance[first + step]! + Math.sqrt(span) * along);
    if (at <= tick || at >= last) continue;
    pass.index = index;
    pass.tick = at;
    return;
  }
}

function nextBin(state: CityState, resident: number, tick: number): number {
  const { bins } = state.litter;
  pass.index = -1;
  pass.tick = NEVER_TICK;
  for (let bin = 0; bin * 2 < bins.length; bin++) tryPass(state, resident, tick, bin, bins[bin * 2]!, bins[bin * 2 + 1]!, BIN_ARM - 1);
  return pass.index;
}

/** Her hands are busy with the next piece on her way, if there is one. */
function reachForNextPiece(state: CityState, resident: number, tick: number): void {
  const { ints, pieceBase } = state.litter;
  pass.index = -1;
  pass.tick = NEVER_TICK;
  for (let slot = 0; slot < LITTER_CAP; slot++) {
    const base = pieceBase + slot * PIECE_INTS;
    if (ints[base + PIECE.kind] !== NO_PIECE && !isGear(ints[base + PIECE.kind]!)) tryPass(state, resident, tick, slot, ints[base + PIECE.x]! / CENTIMETRES_PER_METRE, ints[base + PIECE.z]! / CENTIMETRES_PER_METRE, PICK_ARM - 1);
  }
  if (pass.index >= 0) setHands(state, resident, pass.tick, -1 - pass.index);
}

/** At tick `tick` she is done with what she has (`what` over 0: its kind plus one) or bends for a piece (under 0: -1 less its slot). */
function setHands(state: CityState, resident: number, tick: number, what: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.handTick] = tick;
  state.ints[base + RESIDENT_INT.handWhat] = what;
  markDirty(state, resident);
}

/** Whether `resident` holds a spot of a place in the open to stay on. */
export function isOnSpot(state: CityState, resident: number): boolean {
  return intAt(state, resident, RESIDENT_INT.seat) !== NO_SEAT && intAt(state, resident, RESIDENT_INT.legPurpose) !== PURPOSE.busAway && state.map.places[intAt(state, resident, RESIDENT_INT.place)]!.openAir !== undefined;
}

/** Who she is and how much she has drunk decide whether it goes in a bin, is left on a bench or falls; her way decides which bin. She keeps it while a bin is still to come. */
function discard(state: CityState, resident: number, kind: number, x: number, z: number, tick: number): void {
  const { litter } = state;
  const draw = residentDraws(state.seed, resident, STREAM.litter, 2 * intAt(state, resident, RESIDENT_INT.decisionCount) + 1);
  const discipline = traitOf(state, resident, TRAIT.discipline);
  const tidy = draw() < clamp(TIDY.base + TIDY.discipline * discipline - TIDY.drunk * drunkOf(state, resident, tick), TIDY.least, TIDY.most);
  const besideX = (draw() * 2 - 1) * SCATTER;
  const besideZ = (draw() * 2 - 1) * SCATTER;
  if (tidy) {
    const bin = pointNear(litter.bins, x, z, BIN_ARM);
    if (bin >= 0) {
      if (litter.ints[litter.binBase + bin]! >= BIN_ROOM) dropLitter(state, kind, litter.bins[bin * 2]! + besideX, litter.bins[bin * 2 + 1]! + besideZ, tick);
      else {
        litter.ints[litter.binBase + bin]!++;
        litter.dirty = true;
      }
      return;
    }
    if (intAt(state, resident, RESIDENT_INT.pathCount) > 0 && nextBin(state, resident, tick) >= 0) {
      setHands(state, resident, pass.tick, kind + 1);
      return;
    }
    if (tick >= intAt(state, resident, RESIDENT_INT.arriveTick)) {
      holdOnSpot(state, resident, kind + 1);
      return;
    }
    if (discipline >= TAKES_IT_IN) return;
  }
  const bench = pointNear(litter.benches, x, z, BENCH_ARM);
  if (bench >= 0 && draw() < BENCH_SHARE) dropLitter(state, kind, litter.benches[bench * 2]! + besideX / 2, litter.benches[bench * 2 + 1]!, tick, BENCH_SEAT);
  else dropLitter(state, kind, x + besideX, z + besideZ, tick);
}

/** What `resident`, about to do something else at `tick`, still has in her hand on her spot at a place in the open (`RESIDENT_INT.handWhat`), 0 for nothing. */
export function inHandOnSpot(state: CityState, resident: number, tick: number): number {
  const done = intAt(state, resident, RESIDENT_INT.handTick);
  if (done === NEVER_TICK || done < tick || intAt(state, resident, RESIDENT_INT.arriveTick) > tick || state.map.places[intAt(state, resident, RESIDENT_INT.place)]!.openAir === undefined) return 0;
  return Math.max(0, intAt(state, resident, RESIDENT_INT.handWhat));
}

/** She holds on to `what` for as long as she stays: there is no bin by her spot. */
export function holdOnSpot(state: CityState, resident: number, what: number): void {
  if (what > 0) setHands(state, resident, intAt(state, resident, RESIDENT_INT.nextDecisionTick) + 1, what);
}

/** The tick her hands were set to (`RESIDENT_INT.handTick`) has come: on her way, or on her spot at a place in the open; `state.pose` is where she is. */
export function handsDue(state: CityState, resident: number, tick: number): void {
  const { x, z } = state.pose;
  const what = intAt(state, resident, RESIDENT_INT.handWhat);
  if (what > 0) {
    discard(state, resident, what - 1, x, z, tick);
    return;
  }
  const slot = -1 - what;
  const kind = litterKindAt(state, slot);
  if (intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.sweep) {
    takeAllNear(state, x, z, PICK_ARM);
    reachForNextPiece(state, resident, tick);
  } else if (kind !== NO_PIECE && litterNear(state, x, z, PICK_ARM, RUBBISH) >= 0) {
    takeLitter(state, litterNear(state, x, z, PICK_ARM, RUBBISH));
    if (nextBin(state, resident, tick) >= 0) setHands(state, resident, pass.tick, kind + 1);
  }
}

/** On a leg just planned: what she carries out of the place she leaves and when she is done with it (`has`: what she had in her hand on her spot there, for the first bin on her way), or, a tidy person with free hands, the piece she will pick up on her way. */
export function packHands(state: CityState, resident: number, tick: number, has = 0): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints, litter } = state;
  ints[base + RESIDENT_INT.handTick] = NEVER_TICK;
  if (litter.bins.length === 0 || ints[base + RESIDENT_INT.species] !== SPECIES.person) return;
  if (ints[base + RESIDENT_INT.legPurpose] === PURPOSE.sweep) {
    reachForNextPiece(state, resident, tick);
    return;
  }
  if (has > 0) {
    setHands(state, resident, nextBin(state, resident, tick) >= 0 ? pass.tick : ints[base + RESIDENT_INT.arriveTick]! - 1, has);
    return;
  }
  const from = ints[base + RESIDENT_INT.fromPlace]!;
  const customer = ints[base + RESIDENT_INT.work] !== from && (ints[base + RESIDENT_INT.flags]! & FLAG.fromOutside) === 0;
  const bought = customer ? CARRIED_OUT[state.venues.venueOf[from]!] : undefined;
  const draw = residentDraws(state.seed, resident, STREAM.litter, 2 * ints[base + RESIDENT_INT.decisionCount]!);
  if (bought !== undefined && draw() < bought.carried) {
    const which = draw();
    const kind = bought.kinds.find((entry) => which < entry[1])![0];
    const done = ints[base + RESIDENT_INT.departTick]! + Math.round((FINISH_SECONDS.least + (FINISH_SECONDS.most - FINISH_SECONDS.least) * draw()) * DECISION_HZ);
    // Before she rides off or goes in: nobody is seen with it then.
    const boards = ints[base + RESIDENT_INT.driveLeaveTick]! === NEVER_TICK ? NEVER_TICK : tickAtMetres(state, resident, state.pathDistance[resident * MAX_PATH_NODES + ints[base + RESIDENT_INT.driveFirst]!]!);
    const at = Math.min(done, boards - 1, (isOnSpot(state, resident) ? ints[base + RESIDENT_INT.nextDecisionTick]! : ints[base + RESIDENT_INT.arriveTick]!) - 1);
    if (at > ints[base + RESIDENT_INT.departTick]!) setHands(state, resident, at, kind + 1);
  } else if (traitOf(state, resident, TRAIT.discipline) >= PICKS_UP && draw() < PICKS_UP_SHARE) reachForNextPiece(state, resident, tick);
}

/** Whether `resident` sweeps the streets now: the staff of the city's bus stop do, for the hours of their shift. */
export function isSweeping(state: CityState, resident: number, tick: number): boolean {
  const work = intAt(state, resident, RESIDENT_INT.work);
  if (work === NO_PLACE || state.litter.bins.length === 0 || state.index.kindOf[work] !== PLACE_KIND.transit || (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.laidOff | FLAG.cast)) !== 0) return false;
  return (hourOfDay(tick, state.startHour) - intAt(state, resident, RESIDENT_INT.shiftStart) + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY < SWEEP_SHIFT_HOURS;
}

/** The place by the oldest litter a sweeper at a door, or on a spot in the open, can reach, for `resident` at `current`, who has swept round where he stands; none when there is no such piece. Where it lies is in `sweptNext`. */
export function nextToSweep(state: CityState, resident: number, current: number): number {
  stood.x = state.index.placeX[current]!;
  stood.z = state.index.placeZ[current]!;
  if (intAt(state, resident, RESIDENT_INT.place) === current) openAirSpot(state, resident, stood);
  takeAllNear(state, stood.x, stood.z, DOORSTEP);
  return doorOfOldest(state, current, RUBBISH, OPEN_AIR_REACH);
}

/** The place by the oldest can or bottle somebody at `current` can reach, none when there is no such piece. */
export function nextBottle(state: CityState, current: number): number {
  return doorOfOldest(state, current, DEPOSIT);
}

/** The place by the nearest bin to `current` with something in it to eat, none when there is no such bin. */
export function binToEatFrom(state: CityState, current: number): number {
  const { ints, bins, binBase } = state.litter;
  const x = state.index.placeX[current]!;
  const z = state.index.placeZ[current]!;
  let door = NO_PLACE;
  let least = Infinity;
  for (let bin = 0; bin * 2 < bins.length; bin++) {
    const gap = hypot2(bins[bin * 2]! - x, bins[bin * 2 + 1]! - z);
    if (gap >= least || ints[binBase + bin]! < BIN_HAS_FOOD) continue;
    const place = nearestPlaceTo(state.index, bins[bin * 2]!, bins[bin * 2 + 1]!, current);
    if (hypot2(state.index.placeX[place]! - bins[bin * 2]!, state.index.placeZ[place]! - bins[bin * 2 + 1]!) > BIN_BY_DOOR) continue;
    least = gap;
    door = place;
  }
  return door;
}

/** The spots of a place in the open are up to this far (m) from its point on the walk graph. */
const OPEN_AIR_REACH = 24;
const stood = { x: 0, z: 0 };
/** Where the piece `doorOfOldest` found lies. */
export const sweptNext = { x: 0, z: 0 };

/** The place whose door is by the oldest piece of `kinds` (within `DOORSTEP`; of a place in the open `openReach`). */
function doorOfOldest(state: CityState, current: number, kinds: number, openReach = DOORSTEP): number {
  const { ints, pieceBase } = state.litter;
  let oldest = Infinity;
  let door = NO_PLACE;
  for (let slot = 0; slot < LITTER_CAP; slot++) {
    const base = pieceBase + slot * PIECE_INTS;
    if (ints[base + PIECE.kind] === NO_PIECE || ((kinds >> ints[base + PIECE.kind]!) & 1) === 0 || ints[base + PIECE.tick]! >= oldest) continue;
    const x = ints[base + PIECE.x]! / CENTIMETRES_PER_METRE;
    const z = ints[base + PIECE.z]! / CENTIMETRES_PER_METRE;
    const place = nearestPlaceTo(state.index, x, z, current);
    if (hypot2(state.index.placeX[place]! - x, state.index.placeZ[place]! - z) > (state.map.places[place]!.openAir === undefined ? DOORSTEP : openReach)) continue;
    oldest = ints[base + PIECE.tick]!;
    sweptNext.x = x;
    sweptNext.z = z;
    door = place;
  }
  return door;
}

/** What lay in the street on the way the sweeper has behind it at `tick` is gone; what stands on a bench is not. */
export function sweepStreets(state: CityState, tick: number): void {
  const way = sweptWay(state, tick);
  if (way === null) return;
  const { ints, pieceBase } = state.litter;
  for (let slot = 0; slot < LITTER_CAP; slot++) {
    const base = pieceBase + slot * PIECE_INTS;
    if (ints[base + PIECE.kind] === NO_PIECE || isGear(ints[base + PIECE.kind]!) || ints[base + PIECE.y]! > 0) continue;
    if (isBesideWay(way, ints[base + PIECE.x]! / CENTIMETRES_PER_METRE, ints[base + PIECE.z]! / CENTIMETRES_PER_METRE)) takeLitter(state, slot);
  }
}

const truck = new TruckClock();

/** The bins the truck's collector tips at `tick` are empty, and what lay round them is gone. */
export function tipBins(state: CityState, tick: number): void {
  const { transit, litter } = state;
  if (transit === null || tick < litter.ints[SERVICE.truck]! || !readTruck(transit, state.startHour, state.startWeekday, tick / DECISION_HZ, truck)) return;
  const { tipped } = transit.rounds[truck.round]!;
  for (let bin = 0; bin < tipped.length; bin++) {
    if (tipped[bin]! < 0 || tipped[bin]! > truck.since || tipped[bin]! <= truck.since - 1 / DECISION_HZ) continue;
    litter.ints[litter.binBase + bin] = 0;
    litter.dirty = true;
    takeAllNear(state, litter.bins[bin * 2]!, litter.bins[bin * 2 + 1]!, BIN_FOOT);
  }
}
