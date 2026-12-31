import { hourOfDay, tickAt } from "./civilian-clock.ts";
import { FLAG, NEED, NEVER_TICK, NO_PLACE, PURPOSE, RENT, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { noteEvent } from "./civilian-body.ts";
import { sendResidentTo } from "./civilian-plan.ts";
import { isNamed, markDirty, type CityState } from "./civilian-state.ts";
import { tellerOf } from "./civilian-roles.ts";
import { isAsleep } from "./society-awake.ts";
import { carStandsAt, isADrive, isTowed, mayDrive, nodeByCar, repoLot } from "./society-cars.ts";
import { hasTimeBeforeShift, isInAt, mindsChildren } from "./society-children.ts";
import { isFuneralDay } from "./society-funerals.ts";
import { GROUP } from "./society-groups.ts";
import { runToCorner } from "./society-ice-cream.ts";
import { rideIsGone } from "./society-outage.ts";

/** What Rita Repo asks for a car: three meals. Whoever has less gives what she has. */
const FEE = 6;
/** Her lot takes money from this hour until the last: past her own hours there is a box, or nobody with a day shift got a car back. */
const PAY_HOURS = { from: 15, last: 20 } as const;
/** So long paying takes, and so long before a shift she still goes (game hours). */
const PAY_TICKS = 8 * TICKS_PER_GAME_MINUTE;
const TIME_TO_SPARE = 4;
const HOME_TICKS = 2 * TICKS_PER_GAME_HOUR;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether Rita may tow the car of `resident`: nobody's with a story of their own (it needs the car where it is), nor a neighbor's of the lot, who would not drive so short a way home. */
export function isFairGame(state: CityState, resident: number): boolean {
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.hasCar) === 0 || home === NO_PLACE || isNamed(state, resident)) return false;
  for (let story = 0; story < state.stories.length; story++) if (tellerOf(state, story) === resident) return false;
  return isADrive(state, home, repoLot(state));
}

/** Her car is on the hook before her own door and she is up: out she runs. */
function runAfterIt(state: CityState, owner: number, tick: number, stands: number): void {
  const home = intAt(state, owner, RESIDENT_INT.home);
  if (stands !== home || !isInAt(state, owner, home, tick) || isAsleep(state, owner, tick) || intAt(state, owner, RESIDENT_INT.groupKind) !== GROUP.none || mindsChildren(state, owner, tick)) return;
  const { nodeX, nodeZ } = state.map.graph;
  const node = nodeByCar(state, owner, home);
  const lot = state.index.doorNode[repoLot(state)]!;
  if (node < 0 || lot < 0) return;
  const [dx, dz] = [nodeX[lot]! - nodeX[node]!, nodeZ[lot]! - nodeZ[node]!];
  const isAlongX = Math.abs(dx) > Math.abs(dz);
  runToCorner(state, owner, tick, node, isAlongX ? Math.sign(dx) : 0, isAlongX ? 0 : Math.sign(dz), PURPOSE.chaseTruck);
}

/** Rita has the car of `owner` on her hook (the host's event): it stands at her lot for whoever wants to go by it, and who counted on it goes on foot. */
export function applyRepoed(state: CityState, owner: number, seconds: number, tick: number): void {
  const lot = repoLot(state);
  // Its trip had begun after all: it is out of her reach.
  const isOut = intAt(state, owner, RESIDENT_INT.carTo) !== NO_PLACE && tick >= intAt(state, owner, RESIDENT_INT.carLeaveTick) && tick < intAt(state, owner, RESIDENT_INT.carParkTick);
  if (lot === NO_PLACE || isOut || !isFairGame(state, owner)) return;
  const stands = carStandsAt(state, owner, tick);
  rideIsGone(state, owner, tick);
  const base = owner * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.carPlace] = lot;
  state.ints[base + RESIDENT_INT.carTo] = NO_PLACE;
  state.ints[base + RESIDENT_INT.carLeaveTick] = NEVER_TICK;
  state.ints[base + RESIDENT_INT.carParkTick] = NEVER_TICK;
  if (stands !== NO_PLACE) runAfterIt(state, owner, tick, stands);
  noteEvent(state, owner, EVENT_CODE.wasTowed, intAt(state, owner, RESIDENT_INT.place), tickAt(seconds));
  markDirty(state, owner);
}

/** What she pays when the police catch her with a car behind her at most what she has: as the pirate radio's fine. */
const REPO_FINE = RENT / 2;

/** The car of `owner` came off Rita's hook on the way (the host's event): it is brought home. */
export function applyRepoLost(state: CityState, owner: number): void {
  if (!isTowed(state, owner)) return;
  state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.carPlace] = intAt(state, owner, RESIDENT_INT.home);
  markDirty(state, owner);
}

/** The police have stopped `rita` with a car behind her (the host's event). */
export function applyRepoFined(state: CityState, rita: number, tick: number): void {
  if (intAt(state, rita, RESIDENT_INT.alive) === 0) return;
  noteEvent(state, rita, EVENT_CODE.repoFined, NO_PLACE, tick);
  const purse = rita * RESIDENT_INT_STRIDE + RESIDENT_INT.purse;
  if (state.ints[purse]! > 0) state.ints[purse] = Math.max(0, state.ints[purse]! - REPO_FINE);
  markDirty(state, rita);
}

/** Whether `resident` stands at the lot, her money on the table, at `tick`. */
export function isPayingRita(state: CityState, resident: number, tick: number): boolean {
  return intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.payRita && tick >= intAt(state, resident, RESIDENT_INT.arriveTick);
}

/** Whoever has a car at Rita's lot goes there once she is free, pays, and drives it home. True: her next leg is planned. */
export function fetchTowedCar(state: CityState, resident: number, tick: number, current: number): boolean {
  if (!isTowed(state, resident)) return false;
  const lot = repoLot(state);
  const home = intAt(state, resident, RESIDENT_INT.home);
  if (current === lot && isPayingRita(state, resident, tick)) {
    if (home === NO_PLACE || !sendResidentTo(state, resident, tick, home, NEED.rest, HOME_TICKS)) return false;
    // Whoever cannot drive just now goes home on foot, keeps her money and comes again.
    if (isTowed(state, resident)) return true;
    const at = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.purse;
    state.ints[at] = state.ints[at]! - Math.max(0, Math.min(FEE, state.ints[at]!));
    markDirty(state, resident);
    return true;
  }
  const hour = hourOfDay(tick, state.startHour);
  if (hour < PAY_HOURS.from || hour > PAY_HOURS.last || !mayDrive(state, resident, tick) || mindsChildren(state, resident, tick) || isFuneralDay(state, resident, tick) || !hasTimeBeforeShift(state, resident, tick, TIME_TO_SPARE)) return false;
  return sendResidentTo(state, resident, tick, lot, PURPOSE.payRita, PAY_TICKS);
}
