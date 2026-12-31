import { AISLE_STRIDE, NO_SHORTCUTS, SEAT_STRIDE, STAND_COLUMNS, STAND_SPOTS } from "../../world/openworld/walk-graph.ts";
import { COOK_SPOT } from "../../world/openworld/party-street.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { DECISION_HZ, NO_SEAT, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import type { ActivityReading } from "./society-activity.ts";
import { laneOf, roomPoints, SPOT_FLOATS, spotTable, StandSpot } from "./society-seats.ts";
import { easelStairTicks, LEFT_EASEL, LEFT_ROOF, ROOF_WALK_TICKS, roofStairTicks } from "./society-roof.ts";
import { isCounterVenue } from "./society-venues.ts";

/** Slots of `AISLE_WALK`: the walk's ends and the share of it walked (in), its point, heading, metres walked and length (out), what the steps below hand each other, and a stay's seconds for `planRoom` (in). */
export const WALK = { fromX: 0, fromZ: 1, toX: 2, toZ: 3, share: 4, x: 5, z: 6, yaw: 7, walked: 8, length: 9, x0: 10, z0: 11, x1: 12, z1: 13, t: 14, metres: 15, stay: 16, seconds: 17 } as const;
/** The walk being read: a double passed to or returned from a call V8 does not inline is boxed, so they cross here. */
export const AISLE_WALK = new Float64Array(18);

/** The aisle node nearest the point in `AISLE_WALK` slots `slot`, `slot + 1`. */
function nearestNode(aisle: Float32Array, slot: number): number {
  const x = AISLE_WALK[slot]!;
  const z = AISLE_WALK[slot + 1]!;
  let best = 0;
  let bestGap = Infinity;
  for (let node = 0; node * AISLE_STRIDE < aisle.length; node++) {
    const dx = aisle[node * AISLE_STRIDE]! - x;
    const dz = aisle[node * AISLE_STRIDE + 1]! - z;
    const gap = dx * dx + dz * dz;
    if (gap >= bestGap) continue;
    bestGap = gap;
    best = node;
  }
  return best;
}

function depthOf(aisle: Float32Array, node: number): number {
  let depth = 0;
  for (let at = node; aisle[at * AISLE_STRIDE + 2]! >= 0; at = aisle[at * AISLE_STRIDE + 2]!) depth++;
  return depth;
}

/** The node where the paths from the door to `a` and to `b` part. */
function meeting(aisle: Float32Array, a: number, b: number): number {
  let first = a;
  let second = b;
  for (let gap = depthOf(aisle, first) - depthOf(aisle, second); gap > 0; gap--) first = aisle[first * AISLE_STRIDE + 2]!;
  for (let gap = depthOf(aisle, second) - depthOf(aisle, first); gap > 0; gap--) second = aisle[second * AISLE_STRIDE + 2]!;
  while (first !== second) {
    first = aisle[first * AISLE_STRIDE + 2]!;
    second = aisle[second * AISLE_STRIDE + 2]!;
  }
  return first;
}

/** Metres from `node` up the tree to `top`, into `WALK.metres`. */
function climb(aisle: Float32Array, node: number, top: number): void {
  let metres = 0;
  for (let at = node; at !== top; at = aisle[at * AISLE_STRIDE + 2]!) {
    const up = aisle[at * AISLE_STRIDE + 2]!;
    const dx = aisle[up * AISLE_STRIDE]! - aisle[at * AISLE_STRIDE]!;
    const dz = aisle[up * AISLE_STRIDE + 1]! - aisle[at * AISLE_STRIDE + 1]!;
    metres += Math.sqrt(dx * dx + dz * dz);
  }
  AISLE_WALK[WALK.metres] = metres;
}

/** The walk's point `WALK.t` of the way from (`x0`, `z0`) to (`x1`, `z1`). */
function onSegment(): void {
  const x0 = AISLE_WALK[WALK.x0]!;
  const z0 = AISLE_WALK[WALK.z0]!;
  AISLE_WALK[WALK.x] = x0 + (AISLE_WALK[WALK.x1]! - x0) * AISLE_WALK[WALK.t]!;
  AISLE_WALK[WALK.z] = z0 + (AISLE_WALK[WALK.z1]! - z0) * AISLE_WALK[WALK.t]!;
}

/** The node under `top` on the way down to `node` (`node` itself when it is a child of `top`). */
function childBelow(aisle: Float32Array, node: number, top: number): number {
  let at = node;
  while (aisle[at * AISLE_STRIDE + 2]! !== top) at = aisle[at * AISLE_STRIDE + 2]!;
  return at;
}

/** The walk heads along edge `node` -> its parent (`up`) or the other way: the heading stored with the aisle, so no trig a frame. */
function edgeYaw(aisle: Float32Array, node: number, up: boolean): void {
  const yaw = aisle[node * AISLE_STRIDE + 3]!;
  AISLE_WALK[WALK.yaw] = up ? yaw : yaw > 0 ? yaw - Math.PI : yaw + Math.PI;
}

/** Two spots of a room no farther apart (m) are walked between straight across, not by way of the aisle: from a buying lane to every spot and seat this near nothing stands between, and round by the aisle it was up to 7 m for a step of 0.8. */
export const ACROSS = 1.7;

/** Where a walk along `aisle` is, `WALK.share` of the way: from its start to the nearest node, through the tree, from the nearest node to its end. Writes its point, heading (an edge's; on a free end the edge next to it, else the `WALK.yaw` given), metres walked and length. */
export function walkAisle(aisle: Float32Array): void {
  const toX = AISLE_WALK[WALK.toX]!;
  const toZ = AISLE_WALK[WALK.toZ]!;
  const acrossX = toX - AISLE_WALK[WALK.fromX]!;
  const acrossZ = toZ - AISLE_WALK[WALK.fromZ]!;
  const across = Math.sqrt(acrossX * acrossX + acrossZ * acrossZ);
  if (across <= ACROSS && aisle[AISLE_STRIDE - 1] !== NO_SHORTCUTS) {
    // Facing as she will stand there: a step or two back or aside from the counter.
    AISLE_WALK[WALK.length] = across;
    AISLE_WALK[WALK.walked] = AISLE_WALK[WALK.share]! * across;
    AISLE_WALK[WALK.x] = toX - acrossX * (1 - AISLE_WALK[WALK.share]!);
    AISLE_WALK[WALK.z] = toZ - acrossZ * (1 - AISLE_WALK[WALK.share]!);
    return;
  }
  const a = nearestNode(aisle, WALK.fromX);
  const b = nearestNode(aisle, WALK.toX);
  const top = meeting(aisle, a, b);
  const firstX = aisle[a * AISLE_STRIDE]! - AISLE_WALK[WALK.fromX]!;
  const firstZ = aisle[a * AISLE_STRIDE + 1]! - AISLE_WALK[WALK.fromZ]!;
  const first = Math.sqrt(firstX * firstX + firstZ * firstZ);
  climb(aisle, a, top);
  const up = AISLE_WALK[WALK.metres]!;
  climb(aisle, b, top);
  const down = AISLE_WALK[WALK.metres]!;
  const lastX = toX - aisle[b * AISLE_STRIDE]!;
  const lastZ = toZ - aisle[b * AISLE_STRIDE + 1]!;
  const last = Math.sqrt(lastX * lastX + lastZ * lastZ);
  const length = first + up + down + last;
  const s = AISLE_WALK[WALK.share]! * length;
  AISLE_WALK[WALK.length] = length;
  AISLE_WALK[WALK.walked] = s;
  if (s <= first) {
    if (a !== top) edgeYaw(aisle, a, true);
    else if (b !== top) edgeYaw(aisle, childBelow(aisle, b, top), false);
    AISLE_WALK[WALK.x0] = AISLE_WALK[WALK.fromX]!;
    AISLE_WALK[WALK.z0] = AISLE_WALK[WALK.fromZ]!;
    AISLE_WALK[WALK.x1] = aisle[a * AISLE_STRIDE]!;
    AISLE_WALK[WALK.z1] = aisle[a * AISLE_STRIDE + 1]!;
    AISLE_WALK[WALK.t] = first > 0 ? s / first : 1;
  } else if (s <= first + up) {
    AISLE_WALK[WALK.metres] = s - first;
    climbTo(aisle, a, false);
  } else if (s <= first + up + down) {
    AISLE_WALK[WALK.metres] = first + up + down - s;
    climbTo(aisle, b, true);
  } else {
    if (b !== top) edgeYaw(aisle, b, false);
    else if (a !== top) edgeYaw(aisle, childBelow(aisle, a, top), true);
    AISLE_WALK[WALK.x0] = aisle[b * AISLE_STRIDE]!;
    AISLE_WALK[WALK.z0] = aisle[b * AISLE_STRIDE + 1]!;
    AISLE_WALK[WALK.x1] = toX;
    AISLE_WALK[WALK.z1] = toZ;
    AISLE_WALK[WALK.t] = last > 0 ? (s - first - up - down) / last : 1;
  }
  onSegment();
}

/** The segment holding the point `WALK.metres` up the tree from `node`; `descending`: she walks it the other way, toward `node`. */
function climbTo(aisle: Float32Array, node: number, descending: boolean): void {
  let left = AISLE_WALK[WALK.metres]!;
  let at = node;
  for (; aisle[at * AISLE_STRIDE + 2]! >= 0; at = aisle[at * AISLE_STRIDE + 2]!) {
    const up = aisle[at * AISLE_STRIDE + 2]!;
    const dx = aisle[up * AISLE_STRIDE]! - aisle[at * AISLE_STRIDE]!;
    const dz = aisle[up * AISLE_STRIDE + 1]! - aisle[at * AISLE_STRIDE + 1]!;
    const step = Math.sqrt(dx * dx + dz * dz);
    if (left > step) {
      left -= step;
      continue;
    }
    edgeYaw(aisle, at, !descending);
    const near = descending ? up : at;
    const far = descending ? at : up;
    AISLE_WALK[WALK.x0] = aisle[near * AISLE_STRIDE]!;
    AISLE_WALK[WALK.z0] = aisle[near * AISLE_STRIDE + 1]!;
    AISLE_WALK[WALK.x1] = aisle[far * AISLE_STRIDE]!;
    AISLE_WALK[WALK.z1] = aisle[far * AISLE_STRIDE + 1]!;
    const t = step > 0 ? left / step : 0;
    AISLE_WALK[WALK.t] = descending ? 1 - t : t;
    return;
  }
  AISLE_WALK[WALK.x0] = aisle[at * AISLE_STRIDE]!;
  AISLE_WALK[WALK.z0] = aisle[at * AISLE_STRIDE + 1]!;
  AISLE_WALK[WALK.x1] = AISLE_WALK[WALK.x0]!;
  AISLE_WALK[WALK.z1] = AISLE_WALK[WALK.z0]!;
  AISLE_WALK[WALK.t] = 0;
}

/** She walks the aisle as `AISLE_WALK` asks, over `WALK.seconds`: placed, not fixed, at her pace. */
export function walkRoom(aisle: Float32Array, out: ActivityReading): boolean {
  walkAisle(aisle);
  out.placed = true;
  out.fixed = false;
  out.code = ACTIVITY.none;
  out.surfaceY = 0;
  out.x = AISLE_WALK[WALK.x]!;
  out.z = AISLE_WALK[WALK.z]!;
  out.yaw = AISLE_WALK[WALK.yaw]!;
  out.speed = AISLE_WALK[WALK.length]! / AISLE_WALK[WALK.seconds]!;
  out.walked = AISLE_WALK[WALK.walked]!;
  return true;
}

/** Sets `AISLE_WALK`'s walk from `from` to `to` (heading as `to` faces where no aisle edge gives one); the caller sets the share walked and `WALK.seconds`. */
export function aimWalk(from: StandSpot, to: StandSpot): void {
  AISLE_WALK[WALK.yaw] = to.yaw;
  AISLE_WALK[WALK.fromX] = from.x;
  AISLE_WALK[WALK.fromZ] = from.z;
  AISLE_WALK[WALK.toX] = to.x;
  AISLE_WALK[WALK.toZ] = to.z;
}

/**
 * Where `place`'s `table` (`spotTable`) holds the metres of the walk `walkAisle` draws between points `from` and `to` of its room: worked out the first time a pair is asked for, as a stay is planned every frame it is drawn.
 * The slot, not the metres: a double returned from a call is boxed.
 */
function walkSlot(state: CityState, place: number, table: Float64Array, from: StandSpot, to: StandSpot): number {
  const points = roomPoints(state, place);
  const slot = table.length - points * (points - from.point) + to.point;
  if (table[slot]! >= 0) return slot;
  AISLE_WALK[WALK.fromX] = from.x;
  AISLE_WALK[WALK.fromZ] = from.z;
  AISLE_WALK[WALK.toX] = to.x;
  AISLE_WALK[WALK.toZ] = to.z;
  AISLE_WALK[WALK.share] = 0;
  walkAisle(state.map.places[place]!.aisle!);
  table[slot] = AISLE_WALK[WALK.length]!;
  return slot;
}

/** `place`'s door as a point of its room, into `out`; its yaw is left as it was. */
function doorSpot(state: CityState, place: number, out: StandSpot): void {
  const entry = state.map.places[place]!;
  out.x = entry.doorX;
  out.z = entry.doorZ;
  out.point = roomPoints(state, place) - 1;
}

/** `RESIDENT_INT.leftSpot` of someone who was at her buying lane, not a seat or spot of her own; and of someone who was out at the door (`LEFT_ROOF`: up on the roof). */
export const LEFT_LANE = -2;
export const LEFT_DOOR = -3;

/** Where she was in `place` before setting out: `leftSpot` is a seat or owner-table spot of it, or `LEFT_LANE` (her buying lane), into `out`. True for a seat, not for one of a place in the open that she stands at. */
export function leftSpotAt(state: CityState, resident: number, place: number, leftSpot: number, out: StandSpot): boolean {
  const table = spotTable(state, place);
  if (leftSpot === LEFT_LANE) {
    fromSpotTable(table, laneOf(resident), out);
    return false;
  }
  const own = leftSpot - state.venues.seatCount[place]!;
  if (own >= 0) {
    fromSpotTable(table, STAND_COLUMNS + own, out);
    return false;
  }
  const seats = state.map.places[place]!.seats!;
  out.x = seats[leftSpot * SEAT_STRIDE]!;
  out.z = seats[leftSpot * SEAT_STRIDE + 1]!;
  out.yaw = seats[leftSpot * SEAT_STRIDE + 2]!;
  out.surfaceY = seats[leftSpot * SEAT_STRIDE + 3]!;
  out.point = roomPoints(state, place) - 1 - state.venues.seatCount[place]! + leftSpot;
  return out.surfaceY > 0;
}

/** Spot `index` of a `spotTable` into `to`. */
function fromSpotTable(table: Float64Array, index: number, to: StandSpot): void {
  const at = index * SPOT_FLOATS;
  to.x = table[at]!;
  to.z = table[at + 1]!;
  to.yaw = table[at + 2]!;
  to.surfaceY = table[at + 3]!;
  to.point = index;
}

const leftAt = new StandSpot();
const doorAt = new StandSpot();

/** Decision ticks she takes to get from `leftSpot` of `place` out to its door (a seat's standing up first), at her own pace (not a leg's speed, which a re-plan during the walk out changes); 0 where the place has no aisle or she held nothing there. The brain delays her leg by it and the reader draws it, so both work it out here. */
export function walkOutTicks(state: CityState, resident: number, place: number, leftSpot: number): number {
  if (leftSpot <= LEFT_ROOF) return roofStairTicks(state, place) + ROOF_WALK_TICKS;
  if (leftSpot === LEFT_EASEL) return easelStairTicks(state, place);
  const entry = state.map.places[place]!;
  if (entry.aisle === undefined || leftSpot === NO_SEAT || leftSpot === LEFT_DOOR) return 0;
  const seat = leftSpotAt(state, resident, place, leftSpot, leftAt);
  doorSpot(state, place, doorAt);
  const table = spotTable(state, place);
  const seconds = table[walkSlot(state, place, table, leftAt, doorAt)]! / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! + (seat ? ACTIVITY_SECONDS.standUp : 0);
  return Math.ceil(seconds * DECISION_HZ);
}

/** Decision ticks a stay that goes on in `place` takes her to get from where she was (`RESIDENT_INT.leftSpot`) to the seat or spot she holds now; 0 when she kept it. */
export function walkOverTicks(state: CityState, resident: number, place: number): number {
  const left = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.leftSpot]!;
  const seat = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.seat]!;
  if (state.map.places[place]!.aisle === undefined || left === NO_SEAT || left < LEFT_DOOR || seat === NO_SEAT) return 0;
  if (left === LEFT_DOOR) doorSpot(state, place, leftAt);
  else leftSpotAt(state, resident, place, left, leftAt);
  leftSpotAt(state, resident, place, seat, doorAt);
  const table = spotTable(state, place);
  return Math.ceil((table[walkSlot(state, place, table, leftAt, doorAt)]! / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!) * DECISION_HZ);
}

/** Decision ticks she takes to walk in from the door of `place` to her buying lane; 0 where it has no aisle. */
export function walkInTicks(state: CityState, resident: number, place: number): number {
  const entry = state.map.places[place]!;
  if (entry.aisle === undefined) return 0;
  const table = spotTable(state, place);
  fromSpotTable(table, laneOf(resident), leftAt);
  doorSpot(state, place, doorAt);
  return Math.ceil((table[walkSlot(state, place, table, doorAt, leftAt)]! / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!) * DECISION_HZ);
}

/** What she ends at in a room: a seat, a standing or clerk's spot by the counter (fixed), or a loose spot (her standing room, or the lane for a short stop) the crowd keeps her apart on. */
export const ROOM_END = { seat: 0, spot: 1, loose: 2 } as const;

/** A stay in a room with an aisle, as `planRoom` lays it out: where her walk in starts (the door, or where she was when the stay goes on from the last one there), where she buys, where she ends and as what; the seconds of the walk in, the buying and the walk on. */
class RoomPlan {
  readonly from = new StandSpot();
  readonly lane = new StandSpot();
  readonly end = new StandSpot();
  kind: number = ROOM_END.loose;
  /** The place's `spotTable`, looked up once a plan. */
  table: Float64Array = new Float64Array(0);
  walkIn = 0;
  buy = 0;
  walkOn = 0;
}

/** The room plan `planRoom` fills: the reader draws a stay by it and the brain finds where she is in it, so both read one timing. */
export const ROOM = new RoomPlan();

function copySpot(from: StandSpot, to: StandSpot): void {
  to.x = from.x;
  to.z = from.z;
  to.yaw = from.yaw;
  to.surfaceY = from.surfaceY;
  to.point = from.point;
}

/** Where a resident in a room buys and ends: staff at their clerk's spot, a customer at her standing spot by the counter (buying there), or at her seat, her spot of standing room or the lane for a short stop (buying on the lane first), a pupil at her desk with nothing bought. False: she holds nothing to walk to. */
function roomEnds(state: CityState, resident: number, place: number, worker: boolean, spot: number): boolean {
  ROOM.buy = worker ? 0 : ACTIVITY_SECONDS.buy;
  const own = spot - state.venues.seatCount[place]!;
  const table = spotTable(state, place);
  ROOM.table = table;
  if (spot !== NO_SEAT && own >= 0 && (worker || own < STAND_SPOTS || own >= state.venues.standCount[place]!)) {
    fromSpotTable(table, STAND_COLUMNS + own, ROOM.end);
    copySpot(ROOM.end, ROOM.lane);
    ROOM.kind = ROOM_END.spot;
    return true;
  }
  if (worker) return false;
  if (!isCounterVenue(state.venues.venueOf[place]!)) {
    if (spot === NO_SEAT) return false;
    ROOM.kind = leftSpotAt(state, resident, place, spot, ROOM.end) ? ROOM_END.seat : ROOM_END.loose;
    // At the block party a guest takes something off a table on her way to the others; its cook goes straight to the grill.
    if (state.map.places[place]!.handouts !== undefined && spot !== COOK_SPOT) fromSpotTable(table, laneOf(resident), ROOM.lane);
    else {
      copySpot(ROOM.end, ROOM.lane);
      ROOM.buy = 0;
    }
    return true;
  }
  fromSpotTable(table, laneOf(resident), ROOM.lane);
  ROOM.kind = ROOM_END.loose;
  if (own >= 0) fromSpotTable(table, STAND_COLUMNS + own, ROOM.end);
  else if (spot !== NO_SEAT) {
    leftSpotAt(state, resident, place, spot, ROOM.end);
    ROOM.kind = ROOM_END.seat;
  } else copySpot(ROOM.lane, ROOM.end);
  return true;
}

/**
 * `ROOM` for resident `resident`'s stay in `place` holding `spot` (staff: `worker`), `WALK.stay` seconds long: its walks at her pace (`walkSlot`), squeezed to fit a stay too short for them.
 * A stay that goes on from the last one where she is (another round, `RESIDENT_INT.leftSpot`) starts where she was and buys nothing: no walk when she keeps her spot, all of it when she was out at the door. False: nothing to draw.
 */
export function planRoom(state: CityState, resident: number, place: number, worker: boolean, spot: number): boolean {
  if (!roomEnds(state, resident, place, worker, spot)) return false;
  const base = resident * RESIDENT_INT_STRIDE;
  const left = state.ints[base + RESIDENT_INT.leftSpot]!;
  const goesOn = state.ints[base + RESIDENT_INT.pathCount] === 0 && state.ints[base + RESIDENT_INT.fromPlace] === place && left > LEFT_DOOR;
  if (goesOn) {
    ROOM.buy = 0;
    if (left === NO_SEAT) copySpot(ROOM.end, ROOM.lane);
    else leftSpotAt(state, resident, place, left, ROOM.lane);
    copySpot(ROOM.lane, ROOM.from);
  } else {
    doorSpot(state, place, ROOM.from);
    ROOM.from.yaw = ROOM.lane.yaw;
  }
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!;
  const table = ROOM.table;
  const walkIn = table[walkSlot(state, place, table, ROOM.from, ROOM.lane)]! / pace;
  const walkOn = table[walkSlot(state, place, table, ROOM.lane, ROOM.end)]! / pace;
  const stay = AISLE_WALK[WALK.stay]!;
  // The walks come first: a stay too short for them squeezes them, never the walk in to nothing (she would pop in at her lane); the buying takes what is left.
  // In the open she turns back where she is instead (`comeFrom`).
  const fit = walkIn + walkOn > stay && state.map.places[place]!.openAir === undefined ? stay / (walkIn + walkOn) : 1;
  ROOM.walkIn = walkIn * fit;
  ROOM.walkOn = walkOn * fit;
  ROOM.buy = Math.min(ROOM.buy, Math.max(0, stay - ROOM.walkIn - ROOM.walkOn));
  return true;
}

/** Per place, the farthest (m) any of its lanes, spots or seats is from its door by the aisle: the map's alone, so found once. */
const FARTHEST = new WeakMap<object, number>();

function farthestFromDoor(state: CityState, place: number): number {
  const entry = state.map.places[place]!;
  const known = FARTHEST.get(entry);
  if (known !== undefined) return known;
  const table = spotTable(state, place);
  const seats = state.venues.seatCount[place]!;
  const spots = roomPoints(state, place) - 1 - seats;
  let far = 0;
  doorSpot(state, place, doorAt);
  for (let point = 0; point < spots + seats; point++) {
    if (point < spots) fromSpotTable(table, point, leftAt);
    else leftSpotAt(state, 0, place, point - spots, leftAt);
    far = Math.max(far, table[walkSlot(state, place, table, leftAt, doorAt)]!);
  }
  FARTHEST.set(entry, far);
  return far;
}

/** The most decision ticks a walk out of `place` to its door can take her: from its roof, or from its farthest aisle point or seat, a seat's standing up first. For timing a leg out of a place before she holds anything in it. */
export function longestWalkOutTicks(state: CityState, resident: number, place: number): number {
  if (state.map.places[place]!.aisle === undefined) return Math.max(state.map.places[place]!.roofSpots === undefined ? 0 : roofStairTicks(state, place) + ROOF_WALK_TICKS, easelStairTicks(state, place));
  return Math.ceil((farthestFromDoor(state, place) / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]! + ACTIVITY_SECONDS.standUp) * DECISION_HZ);
}
