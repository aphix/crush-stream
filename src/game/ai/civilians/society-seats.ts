import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { OPEN_AIR } from "../../world/openworld/open-air.ts";
import { COOK_SPOT } from "../../world/openworld/party-street.ts";
import { RITA_SPOT } from "../../world/openworld/repo-lot.ts";
import { isTee, PLAYERS_TEE, RANGE_HOST } from "../../world/openworld/roof-range.ts";
import { AISLE_STRIDE, COUNTER_STRIDE, SEAT_STRIDE, STAND_COLUMNS, STAND_SPOTS, TABLE, TABLE_STRIDE } from "../../world/openworld/walk-graph.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf } from "./civilian-clock.ts";
import { NEED, NO_PLACE, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { ageOf, markDirty, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { GROUP } from "./society-groups.ts";

/** Odd multiplier that scatters resident numbers over the counter's lanes. */
const LANE_HASH = 2654435761;

/** Two whose seats are this near each other (m) with no table before them, stools at a counter or a sofa's, sit side by side. */
const BESIDE = 1.2;
/** Whoever of a company finds no seat at its table takes a chair at most this far (m) from one of them. */
const NEXT_TABLE = 3.5;
/** Somebody is behind a seat when she is this much (cosine) off to the back of whoever sits on it: she would talk over her shoulder. */
const BEHIND = -0.3;

/** `resident` holds `seat` of the owner table of `place` from now on. */
function hold(state: CityState, resident: number, place: number, seat: number): void {
  state.seatOwner[state.venues.seatBase[place]! + seat] = resident;
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.seat] = seat;
}

/** Whether `seat` of `place` is free and in its own room: neither on the stoop nor in a flat over it. */
function isFreeInRoom(state: CityState, place: number, seat: number): boolean {
  const { seats, counter } = state.map.places[place]!;
  if (seat < state.venues.stoopCount[place]! || state.seatOwner[state.venues.seatBase[place]! + seat] !== NO_PLACE) return false;
  return counter === undefined || seats![seat * SEAT_STRIDE + 3]! <= counter[3]!;
}

/** How many of `place`'s standing spots nobody holds. */
function freeStands(state: CityState, place: number): number {
  const { seatBase, seatCount, standCount } = state.venues;
  let free = 0;
  for (let stand = 0; stand < standCount[place]!; stand++) if (state.seatOwner[seatBase[place]! + seatCount[place]! + stand] === NO_PLACE) free++;
  return free;
}

/** Metres between two seats of `place`. */
function seatGap(state: CityState, place: number, one: number, two: number): number {
  const seats = state.map.places[place]!.seats!;
  return hypot2(seats[one * SEAT_STRIDE]! - seats[two * SEAT_STRIDE]!, seats[one * SEAT_STRIDE + 1]! - seats[two * SEAT_STRIDE + 1]!);
}

/** The table before `seat` of `place` (`TABLE.id`), 0 for none of its own. */
function tableBefore(state: CityState, place: number, seat: number): number {
  return state.map.places[place]!.tables?.[seat * TABLE_STRIDE + TABLE.id] ?? 0;
}

/** Whether `two` is behind whoever sits on `one`. */
function isBehind(seats: Float32Array, one: number, two: number): boolean {
  const yaw = seats[one * SEAT_STRIDE + 2]!;
  const x = seats[two * SEAT_STRIDE]! - seats[one * SEAT_STRIDE]!;
  const z = seats[two * SEAT_STRIDE + 1]! - seats[one * SEAT_STRIDE + 1]!;
  return x * detSin(yaw) + z * detCos(yaw) < BEHIND * hypot2(x, z);
}

/** Whether two seats of `place` are at most `reach` m apart and neither has its back to the other. */
function isNear(state: CityState, place: number, one: number, two: number, reach: number): boolean {
  const seats = state.map.places[place]!.seats!;
  return seatGap(state, place, one, two) <= reach && !isBehind(seats, one, two) && !isBehind(seats, two, one);
}

/** Whether two seats of `place` are at one table, or, with none before them, side by side. */
export function isOneTable(state: CityState, place: number, one: number, two: number): boolean {
  const table = tableBefore(state, place, one);
  return table === tableBefore(state, place, two) && (table !== 0 || isNear(state, place, one, two, BESIDE));
}

/** Per place, for each seat a row of the metres to every other at its table or beside it, Infinity to the rest (`gapTable`). Keyed by the place, whose seats never move. */
const GAP_TABLES = new WeakMap<object, Float64Array>();

/** The gaps between the seats of `place`, `seatCount` a row, worked out the first time they are asked for: whoever sits looks for company in every frame. */
export function gapTable(state: CityState, place: number): Float64Array {
  const key = state.map.places[place]!;
  const known = GAP_TABLES.get(key);
  if (known !== undefined) return known;
  const count = state.venues.seatCount[place]!;
  const gaps = new Float64Array(count * count);
  for (let one = 0; one < count; one++) for (let two = 0; two < count; two++) gaps[one * count + two] = isOneTable(state, place, one, two) ? seatGap(state, place, one, two) : Infinity;
  GAP_TABLES.set(key, gaps);
  return gaps;
}

/** The seat of `place`'s room `resident` sits on, `NO_SEAT` when she stands. */
function sitsOn(state: CityState, place: number, resident: number): number {
  const seat = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.seat]!;
  return seat < state.venues.seatCount[place]! ? seat : NO_SEAT;
}

/** Whether `one` and `other`, who are out together at `place`, can talk there: they sit at one table, both stand, or are in the open. */
export function isTogether(state: CityState, place: number, one: number, other: number): boolean {
  if (state.map.places[place]!.openAir !== undefined) return true;
  const hers = sitsOn(state, place, one);
  const his = sitsOn(state, place, other);
  return hers === NO_SEAT || his === NO_SEAT ? hers === his : isOneTable(state, place, hers, his);
}

/** The tables of a place at which somebody keeps the free seats for those of her company who are still to come (`readKept`). */
const kept = new Set<number>();

/** Into `kept` the tables of `place` where that is so, but for the company `lead` leads. */
function readKept(state: CityState, place: number, lead: number): void {
  kept.clear();
  const { seatBase, seatCount } = state.venues;
  for (let resident = 0; resident < state.capacity; resident++) {
    const row = resident * RESIDENT_INT_STRIDE;
    const hers = state.ints[row + RESIDENT_INT.groupLead]!;
    if (hers === NO_PLACE || hers === lead || state.ints[row + RESIDENT_INT.alive] === 0 || state.ints[row + RESIDENT_INT.groupPlace] !== place || state.ints[row + RESIDENT_INT.place] === place) continue;
    for (let seat = 0; seat < seatCount[place]!; seat++) {
      const owner = state.seatOwner[seatBase[place]! + seat]!;
      const table = tableBefore(state, place, seat);
      if (table !== 0 && owner !== NO_PLACE && state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.groupLead] === hers) kept.add(table);
    }
  }
}

/** Whether a company may sit down on `seat` of `place`: free, and nobody keeps it. */
function isFreeForThem(state: CityState, place: number, seat: number): boolean {
  return isFreeInRoom(state, place, seat) && !kept.has(tableBefore(state, place, seat));
}

/** Whether somebody sits at the table before `seat` of `place`. */
function isShared(state: CityState, place: number, seat: number): boolean {
  const table = tableBefore(state, place, seat);
  if (table === 0) return false;
  for (let other = 0; other < state.venues.seatCount[place]!; other++) if (tableBefore(state, place, other) === table && state.seatOwner[state.venues.seatBase[place]! + other] !== NO_PLACE) return true;
  return false;
}

/** How well `seat` of `place` suits the first of a company with `others` to come: a table to themselves with room for all of them, then seats side by side at a counter, a table with strangers, a table and the chairs next to it. 0: there is no room for them all. */
function firstWorth(state: CityState, place: number, seat: number, others: number): number {
  let atTable = 0;
  let near = 0;
  for (let other = 0; other < state.venues.seatCount[place]!; other++) {
    if (other === seat || !isFreeForThem(state, place, other)) continue;
    if (isOneTable(state, place, seat, other)) atTable++;
    else if (isNear(state, place, seat, other, NEXT_TABLE)) near++;
  }
  if (atTable + near < others) return 0;
  // Of two that suit alike the smaller, so that the big ones are there for bigger companies.
  if (atTable < others) return 1 + atTable / (atTable + near + 1);
  const small = 1 / (atTable + 1);
  if (tableBefore(state, place, seat) === 0) return 3 + small;
  return (isShared(state, place, seat) ? 2 : 4) + small;
}

/** Whether `count` who are out together find room together at `place`: seats, or, when they would `stand`, spots for all of them. */
export function hasTableFor(state: CityState, place: number, count: number, stand: boolean): boolean {
  if (stand && freeStands(state, place) >= count) return true;
  readKept(state, place, NO_PLACE);
  for (let seat = 0; seat < state.venues.seatCount[place]!; seat++) if (isFreeForThem(state, place, seat) && firstWorth(state, place, seat, count - 1) > 0) return true;
  return false;
}

/** How well `seat` of `place` suits somebody whose company, led by `lead`, is there: at the table of one of them, else a chair next to one, the nearer the better. 0: not near them. */
function besideWorth(state: CityState, place: number, seat: number, lead: number): number {
  let best = 0;
  for (let other = 0; other < state.venues.seatCount[place]!; other++) {
    const owner = state.seatOwner[state.venues.seatBase[place]! + other]!;
    if (owner === NO_PLACE || state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.groupLead] !== lead) continue;
    const closeness = 1 / (1 + seatGap(state, place, seat, other));
    if (isOneTable(state, place, seat, other)) best = Math.max(best, 1 + closeness);
    else if (isNear(state, place, seat, other, NEXT_TABLE)) best = Math.max(best, closeness);
  }
  return best;
}

/** How many `lead` leads besides `resident`, and whether one of them sits at `place` already: who stands or dances there keeps nobody from a table. */
const company = { others: 0, isThere: false };
function readCompany(state: CityState, resident: number, place: number, lead: number): void {
  company.others = 0;
  company.isThere = false;
  for (let other = 0; other < state.capacity; other++) {
    const row = other * RESIDENT_INT_STRIDE;
    if (other === resident || state.ints[row + RESIDENT_INT.groupLead] !== lead || state.ints[row + RESIDENT_INT.alive] === 0) continue;
    company.others++;
    if (state.ints[row + RESIDENT_INT.place] === place && sitsOn(state, place, other) !== NO_SEAT) company.isThere = true;
  }
}

/** A seat at `place` for `resident`, out with those `lead` leads: the first of them there chooses for all, the others sit down with whoever is there. False when there is none: they stand together. */
export function claimTable(state: CityState, resident: number, place: number, lead: number): boolean {
  readCompany(state, resident, place, lead);
  readKept(state, place, lead);
  let best = NO_SEAT;
  let bestWorth = 0;
  for (let seat = 0; seat < state.venues.seatCount[place]!; seat++) {
    if (!isFreeForThem(state, place, seat)) continue;
    const worth = company.isThere ? besideWorth(state, place, seat, lead) : firstWorth(state, place, seat, company.others);
    if (worth <= bestWorth) continue;
    bestWorth = worth;
    best = seat;
  }
  if (best === NO_SEAT) return false;
  hold(state, resident, place, best);
  return true;
}

/** A spot in the standing room of `place` to dance on, the farthest from its counter first; false when there is none. */
export function claimFloor(state: CityState, resident: number, place: number): boolean {
  const { seatBase, seatCount, standCount } = state.venues;
  for (let stand = standCount[place]! - 1; stand >= STAND_SPOTS; stand--) {
    if (state.seatOwner[seatBase[place]! + seatCount[place]! + stand] !== NO_PLACE) continue;
    hold(state, resident, place, seatCount[place]! + stand);
    return true;
  }
  return false;
}

/** Gives the resident the first free stoop seat (or indoor seat) at `place` from a drawn start; false when none is free. One holder per seat. Nobody sits down at a table with strangers while there is another seat, nor on one kept for somebody while there is any. An indoor seat higher than the counter's top is in a flat over the shop, not its room: never a customer's. */
export function claimSeat(state: CityState, resident: number, place: number, stoop: boolean): boolean {
  const { seatBase, seatCount, stoopCount } = state.venues;
  const { seats, counter } = state.map.places[place]!;
  const highest = stoop || counter === undefined ? Infinity : counter[3]!;
  const first = stoop ? 0 : stoopCount[place]!;
  const count = stoop ? stoopCount[place]! : seatCount[place]! - stoopCount[place]!;
  if (count <= 0) return false;
  const row = resident * RESIDENT_INT_STRIDE;
  const start = Math.floor(residentDraws(state.seed, resident, STREAM.seat, state.ints[row + RESIDENT_INT.decisionCount]!)() * count);
  readKept(state, place, NO_PLACE);
  let shared = NO_SEAT;
  let keptSeat = NO_SEAT;
  for (let step = 0; step < count; step++) {
    const seat = first + ((start + step) % count);
    if (state.seatOwner[seatBase[place]! + seat] !== NO_PLACE || seats![seat * SEAT_STRIDE + 3]! > highest) continue;
    if (kept.has(tableBefore(state, place, seat))) {
      keptSeat = seat;
      continue;
    }
    if (isShared(state, place, seat)) {
      shared = seat;
      continue;
    }
    hold(state, resident, place, seat);
    return true;
  }
  const last = shared === NO_SEAT ? keptSeat : shared;
  if (last === NO_SEAT) return false;
  hold(state, resident, place, last);
  return true;
}

/** Whether those who go to `place` have a spot of it each or do not go: one in the open (`Place.openAir`) or on a roof. */
export function hasSpots(state: CityState, place: number): boolean {
  const entry = state.map.places[place]!;
  return entry.openAir !== undefined || (entry.onRowhomeRoof === true && entry.seats !== undefined);
}

/** Whether such a place has not `count` spots left that a resident may have. */
export function isFull(state: CityState, place: number, count = 1): boolean {
  if (!hasSpots(state, place)) return false;
  const first = state.venues.seatBase[place]!;
  const { placeByName } = state.index;
  const kept = place === placeByName.get(PLACE_NAMES.range) ? PLAYERS_TEE : place === placeByName.get(PLACE_NAMES.party) ? COOK_SPOT : place === placeByName.get(PLACE_NAMES.repoLot) ? RITA_SPOT : NO_SEAT;
  let left = count;
  for (let spot = 0; spot < state.venues.seatCount[place]!; spot++) if (spot !== kept && state.seatOwner[first + spot] === NO_PLACE && --left === 0) return false;
  return true;
}

/** Two who do not know each other talk when their sociability comes to this between them: two in three pairs do. */
export const STRANGERS_TALK = 0.9;

/** Purposes that bring somebody to a place in the open to be let alone. */
const KEEPS_APART: ReadonlySet<number> = new Set([NEED.solitude, PURPOSE.flee, PURPOSE.sleepRough, PURPOSE.busAway]);

/** Whether `resident` and `other` are out together: friends, or a child and whoever minds it. */
function comesWith(state: CityState, resident: number, other: number): boolean {
  const { ints } = state;
  const his = resident * RESIDENT_INT_STRIDE;
  const hers = other * RESIDENT_INT_STRIDE;
  const lead = ints[his + RESIDENT_INT.groupLead]!;
  return (lead !== NO_PLACE && lead === ints[hers + RESIDENT_INT.groupLead]) || ints[his + RESIDENT_INT.guardian] === other || ints[hers + RESIDENT_INT.guardian] === resident;
}

/** Whether `resident`, at a place in the open for `purpose`, falls into talk with `other` beside her. */
function wouldTalk(state: CityState, resident: number, other: number, purpose: number): boolean {
  // At the block party everybody talks to whoever stands across from her.
  if (comesWith(state, resident, other) || purpose === PURPOSE.blockParty) return true;
  if (KEEPS_APART.has(purpose) || KEEPS_APART.has(state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose]!)) return false;
  return traitOf(state, resident, TRAIT.sociability) + traitOf(state, other, TRAIT.sociability) >= STRANGERS_TALK;
}

/** Whoever holds the other spot of the pair `spot` of `place` is one of, `NO_PLACE` for nobody. */
function besideSpot(state: CityState, place: number, spot: number): number {
  const like = state.map.places[place]!.openAir?.[spot] ?? 0;
  return (like & OPEN_AIR.pair) === 0 ? NO_PLACE : state.seatOwner[state.venues.seatBase[place]! + (spot ^ 1)]!;
}

/** `resident`, on a spot of a place in the open for `purpose`, and whoever is beside her are each other's company if they would talk. */
export function joinBeside(state: CityState, resident: number, place: number, purpose: number): void {
  const row = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.companion;
  const other = besideSpot(state, place, state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.seat]!);
  if (other === NO_PLACE || state.ints[row] !== NO_PLACE || !wouldTalk(state, resident, other, purpose)) return;
  const hers = other * RESIDENT_INT_STRIDE + RESIDENT_INT.companion;
  if (state.ints[hers] !== NO_PLACE && state.ints[hers] !== resident) return;
  state.ints[row] = other;
  state.ints[hers] = resident;
  markDirty(state, other);
}

/** Nobody takes the block party's grill for less than this (ticks). */
const COOKS_FOR = 30 * TICKS_PER_GAME_MINUTE;

/** Whether `resident`, a guest of the block party from her arrival or `from` on, takes its grill if it is free: a grown-up with no child by the hand, who stays a while. */
export function wouldCook(state: CityState, resident: number, from = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.arriveTick]!): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.charge] === NO_PLACE && state.ints[base + RESIDENT_INT.nextDecisionTick]! - from >= COOKS_FOR && ageOf(state, resident, dayOf(from, state.startHour)) >= ADULT_AGE;
}

/** How well `spot` of `place` suits `resident` who is there for `purpose` (-1: not at all): best beside whoever she is out with; then, for company, beside somebody to talk to, else with nobody beside her. Whoever sleeps out has a pair, and a bench if there is one, to herself. */
function spotWorth(state: CityState, resident: number, place: number, spot: number, purpose: number): number {
  // On the driving range the first mat is for whoever runs it (who learns it from him watches) and one is the players'; a guest takes a free one before she watches.
  if (purpose === PURPOSE.roofGolf) return spot === RANGE_HOST ? 2 : isTee(spot) ? -1 : 1;
  if (purpose === PURPOSE.golfGuest) return spot === RANGE_HOST || spot === PLAYERS_TEE ? -1 : isTee(spot) ? 2 : 1;
  // Whoever learns it from her stands by.
  if (purpose === PURPOSE.repoLot) return spot === RITA_SPOT ? 4 : 1;
  // The line for paying stands from her spot on.
  if (purpose === PURPOSE.payRita) return spot === RITA_SPOT ? -1 : state.venues.seatCount[place]! - spot;
  if (purpose === PURPOSE.blockParty && spot === COOK_SPOT) return wouldCook(state, resident) ? 4 : -1;
  const beside = besideSpot(state, place, spot);
  const lies = purpose === PURPOSE.sleepRough;
  if (beside === NO_PLACE) return lies && state.map.places[place]!.seats![spot * SEAT_STRIDE + 3]! > 0 ? 3 : 1;
  if (lies || state.ints[beside * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose] === PURPOSE.sleepRough) return -1;
  if (comesWith(state, resident, beside)) return 3;
  // Two who play catch have a pair of spots to themselves.
  if (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.groupKind] === GROUP.catch || state.ints[beside * RESIDENT_INT_STRIDE + RESIDENT_INT.groupKind] === GROUP.catch) return -1;
  return wouldTalk(state, resident, beside, purpose) ? 2 : 0;
}

/** Gives `resident` a free spot of `place` (`hasSpots`), the one that suits her best from a drawn start; false when there is none. */
export function claimSpot(state: CityState, resident: number, place: number, purpose: number): boolean {
  const { seatBase, seatCount } = state.venues;
  const count = seatCount[place]!;
  const start = Math.floor(residentDraws(state.seed, resident, STREAM.seat, state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.decisionCount]!)() * count);
  let best = NO_SEAT;
  let bestWorth = -1;
  for (let step = 0; step < count; step++) {
    const spot = (start + step) % count;
    if (state.seatOwner[seatBase[place]! + spot] !== NO_PLACE) continue;
    const worth = spotWorth(state, resident, place, spot, purpose);
    if (worth <= bestWorth) continue;
    bestWorth = worth;
    best = spot;
  }
  if (best === NO_SEAT) return false;
  hold(state, resident, place, best);
  joinBeside(state, resident, place, purpose);
  return true;
}

/** The spot of `place`, one in the open, nearest (x, z) that `resident` can stand at: free, or hers; `NO_SEAT` for none. */
export function spotNear(state: CityState, resident: number, place: number, x: number, z: number): number {
  const seats = state.map.places[place]!.seats!;
  let best = NO_SEAT;
  let least = Infinity;
  for (let spot = 0; spot < state.venues.seatCount[place]!; spot++) {
    const gap = hypot2(seats[spot * SEAT_STRIDE]! - x, seats[spot * SEAT_STRIDE + 1]! - z);
    const owner = state.seatOwner[state.venues.seatBase[place]! + spot]!;
    if (gap >= least || seats[spot * SEAT_STRIDE + 3]! > 0 || (owner !== NO_PLACE && owner !== resident)) continue;
    least = gap;
    best = spot;
  }
  return best;
}

/** Gives `resident` the spot of `place` nearest (x, z) (`spotNear`): the sweeper goes to what he sweeps. */
export function claimSpotNear(state: CityState, resident: number, place: number, x: number, z: number): void {
  const spot = spotNear(state, resident, place, x, z);
  if (spot !== NO_SEAT) hold(state, resident, place, spot);
}

/** Where a standing spot is, into `out`: the owner table's index `index` of `place` (a customer's spot after the seats, then the clerks'), the counter's spots as its base. */
export class StandSpot {
  x = 0;
  z = 0;
  yaw = 0;
  surfaceY = 0;
  /** Its number among its room's points (`roomPoints`), by which the walks between them are kept. */
  point = 0;
}

/**
 * Fills `out` with a spot of `place` from its published standing spots (`Place.standSpots`): the clerks' `stand` (when `clerk`), a customer's standing spot `stand` (0 for the first), or, with `lane`, the buying lane `stand`
 * (0 to `STAND_COLUMNS` - 1); customers face the way the counter's customer spot does, clerks the clerk's. A customer's spot past `STAND_SPOTS` is the room's standing room (`Place.standRoom`).
 */
export function standSpotAt(state: CityState, place: number, stand: number, clerk: boolean, out: StandSpot, lane = false): void {
  const { counter, aisle, standRoom, standSpots, posts } = state.map.places[place]!;
  if (!clerk && !lane && stand >= STAND_SPOTS) return roomSpotAt(counter!, posts ?? counter!, aisle!, standRoom![stand - STAND_SPOTS]! * AISLE_STRIDE, out);
  const pair = 2 * (lane ? stand : clerk ? STAND_COLUMNS + STAND_SPOTS + stand : STAND_COLUMNS + stand);
  out.x = standSpots![pair]!;
  out.z = standSpots![pair + 1]!;
  // The first of the staff stand at the place's posts, the others behind its counter.
  const atPost = clerk && posts !== undefined && stand * COUNTER_STRIDE < posts.length;
  const from = atPost ? posts : counter!;
  const at = atPost ? stand * COUNTER_STRIDE : clerk ? COUNTER_STRIDE : 0;
  out.yaw = from[at + 2]!;
  out.surfaceY = from[at + 3]!;
}

/** A standing-room spot: the aisle node at float `at`, facing the spot `toward` begins with (whoever plays at a post, else the counter's customer). */
function roomSpotAt(counter: Float32Array, toward: Float32Array, aisle: Float32Array, at: number, out: StandSpot): void {
  out.x = aisle[at]!;
  out.z = aisle[at + 1]!;
  out.yaw = detAtan2(toward[0]! - out.x, toward[1]! - out.z);
  out.surfaceY = counter[3]!;
}

/** The buying lane (0 to `STAND_COLUMNS` - 1) a resident's number gives her. */
export function laneOf(resident: number): number {
  return (Math.imul(resident, LANE_HASH) >>> 0) % STAND_COLUMNS;
}

/** The spot of a customer who buys without a standing spot of their own: a lane along the counter by their number, in front of every standing spot (they may share it; they are not fixed, the crowd keeps them apart). */
export function buyLaneSpot(state: CityState, place: number, resident: number, out: StandSpot): void {
  standSpotAt(state, place, laneOf(resident), false, out, true);
}

/** Floats a spot takes in a `spotTable`: x, z, yaw, surface height. */
export const SPOT_FLOATS = 4;
const SPOT_TABLES = new WeakMap<object, Float64Array>();

/** The points of `place`'s room walks run between, numbered: its buying lanes, its customers' and clerks' spots in owner-table order, its seats, and last its door. */
export function roomPoints(state: CityState, place: number): number {
  return STAND_COLUMNS + state.venues.standCount[place]! + state.venues.clerkCount[place]! + state.venues.seatCount[place]! + 1;
}

/** Every buying lane of `place`, then its customers' and clerks' spots in owner-table order, as `standSpotAt` places them (`SPOT_FLOATS` each): worked out once a map, so a room's walks read them each frame with no trig. */
export function spotTable(state: CityState, place: number): Float64Array {
  return SPOT_TABLES.get(state.map.places[place]!) ?? buildSpotTable(state, place);
}

function buildSpotTable(state: CityState, place: number): Float64Array {
  const stands = state.venues.standCount[place]!;
  const clerks = state.venues.clerkCount[place]!;
  const spots = (STAND_COLUMNS + stands + clerks) * SPOT_FLOATS;
  const points = roomPoints(state, place);
  const table = new Float64Array(spots + points * points).fill(-1, spots);
  const spot = new StandSpot();
  const { counter, handouts, doorX, doorZ } = state.map.places[place]!;
  for (let at = 0; at < STAND_COLUMNS + stands + clerks; at++) {
    if (handouts !== undefined) {
      const from = at * COUNTER_STRIDE;
      spot.x = handouts[from]!;
      spot.z = handouts[from + 1]!;
      spot.yaw = handouts[from + 2]!;
      spot.surfaceY = handouts[from + 3]!;
    } else if (counter === undefined) {
      // Nothing is bought there: its lanes are its door.
      spot.x = doorX;
      spot.z = doorZ;
    } else if (at < STAND_COLUMNS) standSpotAt(state, place, at, false, spot, true);
    else if (at < STAND_COLUMNS + stands) standSpotAt(state, place, at - STAND_COLUMNS, false, spot);
    else standSpotAt(state, place, at - STAND_COLUMNS - stands, true, spot);
    table.set([spot.x, spot.z, spot.yaw, spot.surfaceY], at * SPOT_FLOATS);
  }
  SPOT_TABLES.set(state.map.places[place]!, table);
  return table;
}

/** Gives the resident the lowest free standing spot at `place` (the clerks' when `clerk`) from `from` on; false when none is free. One holder to each. */
export function claimStand(state: CityState, resident: number, place: number, clerk: boolean, from = 0): boolean {
  const { seatBase, seatCount, standCount, clerkCount } = state.venues;
  const first = seatCount[place]! + (clerk ? standCount[place]! : 0);
  const count = clerk ? clerkCount[place]! : standCount[place]!;
  for (let spot = from; spot < count; spot++) {
    const slot = seatBase[place]! + first + spot;
    if (state.seatOwner[slot] !== NO_PLACE) continue;
    hold(state, resident, place, first + spot);
    return true;
  }
  return false;
}

/** Whether she is in `place` as its staff: it employs her, and she holds no customer's seat or spot there. One hired where she sits (the jobs go round at midnight) stays a customer until she leaves: read as staff, her stool's number made a clerk's spot that does not exist. */
export function isStaffIn(state: CityState, resident: number, place: number): boolean {
  const row = resident * RESIDENT_INT_STRIDE;
  const spot = state.ints[row + RESIDENT_INT.seat]!;
  return state.ints[row + RESIDENT_INT.work] === place && (spot === NO_SEAT || spot >= state.venues.seatCount[place]! + state.venues.standCount[place]!);
}

/** `resident` leaves the seat or standing spot she holds, if any, and whoever kept her company beside it (`joinBeside`) is alone again. */
export function releaseSeat(state: CityState, resident: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  const seat = state.ints[row + RESIDENT_INT.seat]!;
  if (seat === NO_SEAT) return;
  const beside = besideSpot(state, state.ints[row + RESIDENT_INT.place]!, seat);
  if (beside !== NO_PLACE && state.ints[beside * RESIDENT_INT_STRIDE + RESIDENT_INT.companion] === resident) {
    state.ints[beside * RESIDENT_INT_STRIDE + RESIDENT_INT.companion] = NO_PLACE;
    markDirty(state, beside);
  }
  freeSeat(state, resident);
}

/** Frees the seat or standing spot a resident holds at the place they are at (their row's place), if any: the owner table's side of it alone. */
export function freeSeat(state: CityState, resident: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  const seat = state.ints[row + RESIDENT_INT.seat]!;
  if (seat === NO_SEAT) return;
  const slot = state.venues.seatBase[state.ints[row + RESIDENT_INT.place]!]! + seat;
  if (state.seatOwner[slot] === resident) state.seatOwner[slot] = NO_PLACE;
  state.ints[row + RESIDENT_INT.seat] = NO_SEAT;
}
