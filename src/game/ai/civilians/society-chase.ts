import { bruise, noteEvent } from "./civilian-body.ts";
import { tickAt } from "./civilian-clock.ts";
import { EVENT_KIND, FIGHT_WANTED_TICKS, FLAG, OFF_STREET_TICKS, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { endFight } from "./civilian-plan.ts";
import { isOffStreet, markDirty, type CityState } from "./civilian-state.ts";
import { letGoOfChild } from "./society-children.ts";
import { hasLogged } from "./society-custody.ts";
import { slipLeash } from "./society-dog-walks.ts";
import { releaseSeat } from "./society-seats.ts";

/** Whether the police can have had anything to do with `resident`: alive, out of hospital, not behind bars already. */
function isAtLarge(state: CityState, resident: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  return state.ints[base + RESIDENT_INT.alive] === 1 && (state.ints[base + RESIDENT_INT.flags]! & (FLAG.hurt | FLAG.custody)) === 0;
}

function note(state: CityState, resident: number, code: number, seconds: number): void {
  noteEvent(state, resident, code, state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!, tickAt(seconds));
}

/** The police want `resident` for `ticks` from `seconds` on, or for as long as they did already. */
function want(state: CityState, resident: number, seconds: number, ticks: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.flags] |= FLAG.wanted;
  state.ints[base + RESIDENT_INT.wantedUntilTick] = Math.max(state.ints[base + RESIDENT_INT.wantedUntilTick]!, tickAt(seconds) + ticks);
}

/** `resident` ran from the police (the host's event): she is wanted for that alone, as long as for a fight, and a fight she was in is over for her. */
export function applyRan(state: CityState, resident: number, seconds: number): void {
  if (!isAtLarge(state, resident)) return;
  want(state, resident, seconds, FIGHT_WANTED_TICKS);
  slipLeash(state, resident, seconds);
  endFight(state, resident);
  note(state, resident, EVENT_CODE.ranFromPolice, seconds);
  markDirty(state, resident);
}

/** She climbed out of a wrecked police car (the host's event): an offence of its own, wanted for it twice as long as for running. */
export function applyBrokeOut(state: CityState, resident: number, seconds: number): void {
  if (!isAtLarge(state, resident)) return;
  want(state, resident, seconds, 2 * FIGHT_WANTED_TICKS);
  note(state, resident, EVENT_CODE.brokeOut, seconds);
  markDirty(state, resident);
}

/** She drove off in a car with the police behind her (the host's event): wanted for it twice as long as for running. Till she is out of it (`applyOutOfCar`) her day stands still: she is in nowhere, minds nobody and decides nothing. */
export function applyGetaway(state: CityState, resident: number, seconds: number): void {
  if (!isAtLarge(state, resident)) return;
  want(state, resident, seconds, 2 * FIGHT_WANTED_TICKS);
  letGoOfChild(state, resident);
  slipLeash(state, resident, seconds);
  releaseSeat(state, resident);
  const base = resident * RESIDENT_INT_STRIDE;
  const until = tickAt(seconds) + OFF_STREET_TICKS[EVENT_KIND.getaway]!;
  state.ints[base + RESIDENT_INT.arriveTick] = until;
  state.ints[base + RESIDENT_INT.nextDecisionTick] = until + 1;
  note(state, resident, EVENT_CODE.getaway, seconds);
  markDirty(state, resident);
}

/** Whether `resident` is off the street at `tick` at the wheel of the car she got away in. */
export function isGettingAway(state: CityState, resident: number, tick: number): boolean {
  return isAtLarge(state, resident) && isOffStreet(state, resident, tick) && hasLogged(state, resident, EVENT_CODE.getaway, state.hiddenFromTick[resident]!);
}

/** Somebody on the run took `owner`'s car (the host's event). */
export function applyCarStolen(state: CityState, owner: number, seconds: number): void {
  if (state.ints[owner * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 0) return;
  note(state, owner, EVENT_CODE.carStolen, seconds);
  markDirty(state, owner);
}

/** The police lost her (the host's event). */
export function applyGotAway(state: CityState, resident: number, seconds: number): void {
  if (isAtLarge(state, resident)) note(state, resident, EVENT_CODE.gotAway, seconds);
}

/** She fought the cop who laid hands on her (the host's event), is wanted for that, whatever he stopped her for, and shows it. */
export function applyResisted(state: CityState, resident: number, seconds: number): void {
  if (!isAtLarge(state, resident)) return;
  want(state, resident, seconds, FIGHT_WANTED_TICKS);
  bruise(state, resident, tickAt(seconds));
  note(state, resident, EVENT_CODE.foughtPolice, seconds);
}
