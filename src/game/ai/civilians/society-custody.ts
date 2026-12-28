import { FLAG, NO_CELL, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` is held at the police station at `tick`: from her arrest until she is let out. The one place that says so. While a patrol car takes her there she is held already and not there yet (`OpenWorldLaw.riderOf`). */
export function isHeld(state: CityState, resident: number, tick: number): boolean {
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || (intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) === 0) return false;
  return tick >= intAt(state, resident, RESIDENT_INT.arriveTick) && tick < intAt(state, resident, RESIDENT_INT.nextDecisionTick);
}

/** The cell `resident` is in at `tick`, from 0; -1 when she is not held. Hers from her arrest until she is let out, whoever comes and goes; one to a cell, so with more held than the station has cells the number runs on past them. */
export function cellOf(state: CityState, resident: number, tick: number): number {
  return isHeld(state, resident, tick) ? intAt(state, resident, RESIDENT_INT.cell) : NO_CELL;
}

/** The lowest cell nobody is in at `tick`. */
export function freeCell(state: CityState, tick: number): number {
  for (let cell = 0; ; cell++) {
    let taken = false;
    for (let other = 0; other < state.capacity && !taken; other++) taken = cellOf(state, other, tick) === cell;
    if (!taken) return cell;
  }
}
