import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { bunkOfHeld, cellOfHeld, type Bunk, type Cell, type CellSpot } from "../../world/openworld/openworld-cells.ts";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { hourOfDay, ticksIntoHour } from "./civilian-clock.ts";
import { DECISION_HZ, EVENT_LEAD_TICKS, FLAG, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { residentPick } from "./civilian-draws.ts";
import type { CityState } from "./civilian-state.ts";
import type { ActivityReading } from "./society-activity.ts";
import { cellOf } from "./society-custody.ts";

/** The rows hear of an arrest this long (s) after it: only then can she be seen inside. */
const HEARD_S = EVENT_LEAD_TICKS / DECISION_HZ;
/** Through the station to her cell and out again, and about in the cell (m/s). */
const LED_PACE = 1.1;
const CELL_PACE = 0.8;
/** What is left of an hour before she goes, or after she comes, is stood through when it is shorter than this (s). */
const LEAST_S = 12;
/** Of the way from where she stands to where she sits she takes this share on her feet; the rest is the sitting down. */
const STEP_TO_COT = 0.45;
/** Lying down from sitting takes this long (s), and at each end of her pacing she stands this long. */
const LIE_DOWN_S = 0.9;
const TURN_S = 1.6;
/** Lights out in the cells. */
const NIGHT = { from: 23, to: 7 } as const;

const ACT = { stand: 0, bars: 1, pace: 2, sit: 3, lie: 4 } as const;
/** What she does with an hour, drawn from four: only one of two in a cell is up and about in the same hour. */
const ON_HER_FEET = Uint8Array.of(ACT.bars, ACT.bars, ACT.pace, ACT.sit);
const OFF_HER_FEET = Uint8Array.of(ACT.sit, ACT.sit, ACT.sit, ACT.lie);

/** Scratch of the readers below: metres still to go along a way, and the stay's seconds (doubles handed across a call are boxed). */
const GONE = 0;
const COME = 1;
const GOES = 2;
const NOW = 3;
const AGE = 4;
const REST = 5;
const scratch = new Float64Array(6);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function putAt(spot: CellSpot, out: ActivityReading): void {
  out.x = spot.x;
  out.z = spot.z;
  out.yaw = spot.yaw;
}

/** `out` `scratch[GONE]` metres from `from` toward `to` at `pace`; false once she is past it, the rest left in `scratch[GONE]`. */
function walks(from: CellSpot, to: CellSpot, pace: number, out: ActivityReading): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const metres = hypot2(dx, dz);
  if (scratch[GONE]! >= metres) {
    scratch[GONE] = scratch[GONE]! - metres;
    return false;
  }
  const share = scratch[GONE]! / metres;
  out.x = from.x + dx * share;
  out.z = from.z + dz * share;
  out.yaw = detAtan2(dx, dz);
  out.speed = pace;
  out.walked = pace * scratch[NOW]!;
  return true;
}

const gapOf = (from: CellSpot, to: CellSpot): number => hypot2(to.x - from.x, to.z - from.z);

/** Seconds from the station's door to where she stands in her cell. */
function ledSeconds(cell: Cell, bunk: Bunk): number {
  return (cell.length + gapOf(cell.way[cell.way.length - 1]!, bunk.stand)) / LED_PACE;
}

/** `out` on the way between the station's door and her place in the cell, `scratch[GONE]` metres from the door; `leaving`: she walks it backwards. */
function readWay(cell: Cell, bunk: Bunk, leaving: boolean, out: ActivityReading): void {
  let from = cell.way[0]!;
  for (let at = 1; at <= cell.way.length; at++) {
    const to = at === cell.way.length ? bunk.stand : cell.way[at]!;
    if (walks(from, to, LED_PACE, out)) {
      if (leaving) out.yaw += out.yaw > 0 ? -Math.PI : Math.PI;
      return;
    }
    from = to;
  }
  putAt(bunk.stand, out);
}

/** What `resident` on cot `side` of her cell does in the game hour that begins at `hourTick`. */
function actOf(state: CityState, resident: number, hourTick: number, side: number): number {
  const hour = hourOfDay(hourTick, state.startHour);
  if (hour >= NIGHT.from || hour < NIGHT.to) return ACT.lie;
  const index = Math.floor(hourTick / TICKS_PER_GAME_HOUR);
  const acts = (index + side) % 2 === 0 ? ON_HER_FEET : OFF_HER_FEET;
  return acts[residentPick(state.seed, resident, STREAM.cell, index, acts.length)]!;
}

/** `actOf` for as much of that hour as she is in the cell (`scratch[COME]` to `scratch[GOES]`): too little of it is stood through. */
function actIn(state: CityState, resident: number, hourTick: number, side: number): number {
  const from = Math.max(hourTick / DECISION_HZ, scratch[COME]!);
  const to = Math.min((hourTick + TICKS_PER_GAME_HOUR) / DECISION_HZ, scratch[GOES]!);
  return to - from < LEAST_S ? ACT.stand : actOf(state, resident, hourTick, side);
}

/** The hour's act, and how long she has been at it and has left (`scratch[AGE]`, `[REST]`): the same one over several hours goes on, but for pacing. */
function readAct(state: CityState, resident: number, tick: number, side: number): number {
  const hourTick = tick - ticksIntoHour(tick, state.startHour);
  const act = actIn(state, resident, hourTick, side);
  let from = hourTick;
  let to = hourTick + TICKS_PER_GAME_HOUR;
  if (act !== ACT.pace) {
    while (from / DECISION_HZ > scratch[COME]! && actIn(state, resident, from - TICKS_PER_GAME_HOUR, side) === act) from -= TICKS_PER_GAME_HOUR;
    if (to / DECISION_HZ < scratch[GOES]! && actIn(state, resident, to, side) === act) to += TICKS_PER_GAME_HOUR;
  }
  scratch[AGE] = scratch[NOW]! - Math.max(from / DECISION_HZ, scratch[COME]!);
  scratch[REST] = Math.min(to / DECISION_HZ, scratch[GOES]!) - scratch[NOW]!;
  return act;
}

function stands(spot: CellSpot, out: ActivityReading): void {
  putAt(spot, out);
  out.code = ACTIVITY.idle;
  out.sinceSeconds = scratch[AGE]!;
}

/** She walks from her cot to `spot` first and back to it last; false while she is there. */
function comesAndGoes(bunk: Bunk, spot: CellSpot, out: ActivityReading): boolean {
  scratch[GONE] = Math.max(0, scratch[AGE]! * CELL_PACE);
  if (walks(bunk.stand, spot, CELL_PACE, out)) return true;
  const metres = gapOf(spot, bunk.stand);
  scratch[GONE] = metres - scratch[REST]! * CELL_PACE;
  return scratch[GONE]! >= 0 && walks(spot, bunk.stand, CELL_PACE, out);
}

function readPacing(bunk: Bunk, out: ActivityReading): void {
  if (comesAndGoes(bunk, bunk.paceFrom, out)) return;
  const there = gapOf(bunk.stand, bunk.paceFrom) / CELL_PACE;
  const lap = gapOf(bunk.paceFrom, bunk.paceTo) / CELL_PACE + TURN_S;
  const since = scratch[AGE]! - there;
  // To and fro as often as there is time for, so she ends where she began.
  const laps = 2 * Math.floor((since + scratch[REST]! - there) / (2 * lap));
  const gone = Math.floor(since / lap);
  const from = gone % 2 === 0 ? bunk.paceFrom : bunk.paceTo;
  const to = gone % 2 === 0 ? bunk.paceTo : bunk.paceFrom;
  if (gone >= laps) {
    stands(bunk.paceFrom, out);
    return;
  }
  scratch[GONE] = (since - gone * lap) * CELL_PACE;
  if (!walks(from, to, CELL_PACE, out)) stands(to, out);
}

const easedShare = (share: number): number => share * share * (3 - 2 * share);

/** On her cot, sitting or, once she has sat down, lying: `scratch[AGE]` and `[REST]` run from her feet and back to them. */
function readCot(cell: Cell, bunk: Bunk, lies: boolean, out: ActivityReading): void {
  const step = (STEP_TO_COT * gapOf(bunk.stand, bunk.sit)) / CELL_PACE;
  const age = scratch[AGE]! - step;
  const rest = scratch[REST]! - step;
  if (age < 0 || rest < 0) {
    scratch[GONE] = (age < 0 ? scratch[AGE]! : scratch[REST]!) * CELL_PACE;
    if (!walks(bunk.stand, bunk.sit, CELL_PACE, out)) putAt(bunk.stand, out);
    // The step back to the cot and the step off it are taken with her back to it.
    out.yaw = bunk.sit.yaw;
    return;
  }
  const { sitDown, standUp } = ACTIVITY_SECONDS;
  out.surfaceY = cell.cotTop;
  out.yaw = bunk.sit.yaw;
  if (age < sitDown || rest < standUp) {
    const share = STEP_TO_COT + (1 - STEP_TO_COT) * easedShare(age < sitDown ? age / sitDown : rest / standUp);
    out.x = bunk.stand.x + (bunk.sit.x - bunk.stand.x) * share;
    out.z = bunk.stand.z + (bunk.sit.z - bunk.stand.z) * share;
    out.code = age < sitDown ? ACTIVITY.sitDown : ACTIVITY.standUp;
    out.sinceSeconds = age < sitDown ? age : standUp - rest;
    out.leftSeconds = age < sitDown ? sitDown - age : rest;
    return;
  }
  const down = age - sitDown;
  const up = rest - standUp;
  if (!lies) {
    putAt(bunk.sit, out);
    out.code = ACTIVITY.sit;
    out.sinceSeconds = down;
    out.leftSeconds = up;
    return;
  }
  const share = easedShare(Math.min(1, down / LIE_DOWN_S, up / LIE_DOWN_S));
  out.x = bunk.sit.x + (bunk.lie.x - bunk.sit.x) * share;
  out.z = bunk.sit.z + (bunk.lie.z - bunk.sit.z) * share;
  const turn = bunk.lie.yaw - bunk.sit.yaw;
  out.yaw = bunk.sit.yaw + (turn > Math.PI ? turn - 2 * Math.PI : turn < -Math.PI ? turn + 2 * Math.PI : turn) * share;
  out.floorY = cell.floorY;
  out.abed = true;
  out.code = ACTIVITY.asleep;
  out.sinceSeconds = down;
  out.leftSeconds = up;
}

/** `resident` in custody at crowd second `seconds`: brought in from the station's door to her cell, in it, or on her way out, to be at the door when she is free. Not placed (nobody sees her) before the rows have heard of it, with no cell to put her in, or no station. */
export function readCell(state: CityState, resident: number, seconds: number, out: ActivityReading): void {
  const cells = state.map.places[intAt(state, resident, RESIDENT_INT.place)]?.cells;
  const tick = Math.floor(seconds * DECISION_HZ);
  const held = cellOf(state, resident, tick);
  if (cells === undefined || held < 0) return;
  const number = cellOfHeld(held, cells.length);
  if (number < 0) return;
  const cell = cells[number]!;
  const side = bunkOfHeld(held, cells.length);
  const bunk = cell.bunks[side]!;
  const heard = intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ + HEARD_S;
  const free = intAt(state, resident, RESIDENT_INT.nextDecisionTick) / DECISION_HZ;
  if (seconds < heard) return;
  const led = ledSeconds(cell, bunk);
  out.placed = true;
  out.fixed = true;
  scratch[NOW] = seconds;
  scratch[COME] = heard + led;
  scratch[GOES] = free - led;
  if (seconds < scratch[COME]! || seconds >= scratch[GOES]!) {
    const leaving = seconds >= scratch[COME]!;
    scratch[GONE] = (leaving ? free - seconds : seconds - heard) * LED_PACE;
    readWay(cell, bunk, leaving, out);
    if (!leaving) out.code = ACTIVITY.cuffed;
    out.sinceSeconds = leaving ? 0 : seconds - heard;
    return;
  }
  const act = readAct(state, resident, tick, side);
  if (act === ACT.pace) readPacing(bunk, out);
  else if (act === ACT.sit || act === ACT.lie) readCot(cell, bunk, act === ACT.lie, out);
  else if (act === ACT.stand) stands(bunk.stand, out);
  else if (!comesAndGoes(bunk, bunk.bars, out)) stands(bunk.bars, out);
}

/** A cell's door stands open from this far (m) before somebody comes to it until she is this far past it. */
const DOOR_BEFORE = 1.6;
const DOOR_PAST = 0.6;

/** 1 into `out` at the number of each of `cells` whose door is open for one of the held at crowd second `seconds`, 0 at the rest. */
export function fillCellDoors(state: CityState, cells: readonly Cell[], seconds: number, out: Uint8Array): void {
  out.fill(0);
  const tick = Math.floor(seconds * DECISION_HZ);
  for (let resident = 0; resident < state.capacity; resident++) {
    if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) === 0) continue;
    const held = cellOf(state, resident, tick);
    const number = held < 0 ? -1 : cellOfHeld(held, cells.length);
    if (number < 0) continue;
    const since = seconds - intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ - HEARD_S;
    const left = intAt(state, resident, RESIDENT_INT.nextDecisionTick) / DECISION_HZ - seconds;
    const cell = cells[number]!;
    const inward = since * LED_PACE - cell.doorAt;
    const outward = left * LED_PACE - cell.doorAt;
    if ((inward > -DOOR_BEFORE && inward < DOOR_PAST) || (outward > -DOOR_PAST && outward < DOOR_BEFORE)) out[number] = 1;
  }
}
