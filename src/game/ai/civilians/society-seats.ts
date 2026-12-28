import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { AISLE_STRIDE, COUNTER_STRIDE, SEAT_STRIDE, STAND_COLUMNS, STAND_SPOTS } from "../../world/openworld/walk-graph.ts";
import { NO_PLACE, NO_SEAT, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import type { CityState } from "./civilian-state.ts";

/** Odd multiplier that scatters resident numbers over the counter's lanes. */
const LANE_HASH = 2654435761;

/** Seats this near (m) each other are one table's; a group's other seats are at most `NEXT_TABLE` from the first. */
const TABLE_REACH = 2.2;
const NEXT_TABLE = 3.5;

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

/** How many seats of `place`'s room nobody holds; `freeStands`: how many of its standing spots. */
export function freeSeats(state: CityState, place: number): number {
  let free = 0;
  for (let seat = 0; seat < state.venues.seatCount[place]!; seat++) if (isFreeInRoom(state, place, seat)) free++;
  return free;
}

export function freeStands(state: CityState, place: number): number {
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

/** A seat at `place` for `resident`, out with the group `lead` leads: he takes the one with the most free seats round it, the others the free one nearest his. False: none that near. */
export function claimTable(state: CityState, resident: number, place: number, lead: number): boolean {
  const { seatBase, seatCount } = state.venues;
  const his = state.ints[lead * RESIDENT_INT_STRIDE + RESIDENT_INT.seat]!;
  const seated = lead !== resident && his !== NO_SEAT && his < seatCount[place]! && state.seatOwner[seatBase[place]! + his] === lead;
  let best = NO_SEAT;
  let bestWorth = seated ? -NEXT_TABLE : -1;
  for (let seat = 0; seat < seatCount[place]!; seat++) {
    if (!isFreeInRoom(state, place, seat)) continue;
    let worth = 0;
    if (seated) worth = -seatGap(state, place, seat, his);
    else for (let other = 0; other < seatCount[place]!; other++) if (other !== seat && isFreeInRoom(state, place, other) && seatGap(state, place, seat, other) <= TABLE_REACH) worth++;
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

/** Gives the resident the first free stoop seat (or indoor seat) at `place` from a drawn start; false when none is free. One holder per seat. An indoor seat higher than the counter's top is in a flat over the shop, not its room: never a customer's. */
export function claimSeat(state: CityState, resident: number, place: number, stoop: boolean): boolean {
  const { seatBase, seatCount, stoopCount } = state.venues;
  const { seats, counter } = state.map.places[place]!;
  const highest = stoop || counter === undefined ? Infinity : counter[3]!;
  const first = stoop ? 0 : stoopCount[place]!;
  const count = stoop ? stoopCount[place]! : seatCount[place]! - stoopCount[place]!;
  if (count <= 0) return false;
  const row = resident * RESIDENT_INT_STRIDE;
  const start = Math.floor(residentDraws(state.seed, resident, STREAM.seat, state.ints[row + RESIDENT_INT.decisionCount]!)() * count);
  for (let step = 0; step < count; step++) {
    const seat = first + ((start + step) % count);
    const slot = seatBase[place]! + seat;
    if (state.seatOwner[slot] !== NO_PLACE || seats![seat * SEAT_STRIDE + 3]! > highest) continue;
    hold(state, resident, place, seat);
    return true;
  }
  return false;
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
  for (let at = 0; at < STAND_COLUMNS + stands + clerks; at++) {
    if (at < STAND_COLUMNS) standSpotAt(state, place, at, false, spot, true);
    else if (at < STAND_COLUMNS + stands) standSpotAt(state, place, at - STAND_COLUMNS, false, spot);
    else standSpotAt(state, place, at - STAND_COLUMNS - stands, true, spot);
    table.set([spot.x, spot.z, spot.yaw, spot.surfaceY], at * SPOT_FLOATS);
  }
  SPOT_TABLES.set(state.map.places[place]!, table);
  return table;
}

/** Gives the resident the lowest free standing spot at `place` (the clerks' when `clerk`); false when none is free. One holder to each. */
export function claimStand(state: CityState, resident: number, place: number, clerk: boolean): boolean {
  const { seatBase, seatCount, standCount, clerkCount } = state.venues;
  const first = seatCount[place]! + (clerk ? standCount[place]! : 0);
  const count = clerk ? clerkCount[place]! : standCount[place]!;
  for (let spot = 0; spot < count; spot++) {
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

/** Frees the seat or standing spot a resident holds at the place they are at (their row's place), if any. */
export function releaseSeat(state: CityState, resident: number): void {
  const row = resident * RESIDENT_INT_STRIDE;
  const seat = state.ints[row + RESIDENT_INT.seat]!;
  if (seat === NO_SEAT) return;
  const slot = state.venues.seatBase[state.ints[row + RESIDENT_INT.place]!]! + seat;
  if (state.seatOwner[slot] === resident) state.seatOwner[slot] = NO_PLACE;
  state.ints[row + RESIDENT_INT.seat] = NO_SEAT;
}
