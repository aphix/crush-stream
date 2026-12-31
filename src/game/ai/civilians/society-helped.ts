import { ACTIVITY } from "./civilian-activity.ts";
import { noteMoment } from "./civilian-body.ts";
import { FLAG, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { type CityState, markDirty } from "./civilian-state.ts";
import { isWoken } from "./society-act-reader.ts";
import { stopActing } from "./society-antics.ts";
import { isActing } from "./society-cues.ts";

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

function napsOutside(state: CityState, resident: number, tick: number): boolean {
  return (intAt(state, resident, RESIDENT_INT.act) === ACTIVITY.asleep && isActing(state, resident, tick)) || intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.sleepRough;
}

/** Whether `resident`, drawn asleep, is one a passer-by may wake: on a bench or in a doorway, not in a bed or a cell. */
export function canWake(state: CityState, resident: number, tick: number): boolean {
  return (intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody) === 0 && napsOutside(state, resident, tick) && !isWoken(state, resident);
}

/** A player gave `resident` a hand (the host's event): one asleep outside gets up and goes on, one who fell thinks the better of the day for it. One run down by now, or an animal, has nothing to say to it. */
export function applyHelped(state: CityState, resident: number, tick: number): void {
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || (intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return;
  if (!napsOutside(state, resident, tick)) {
    noteMoment(state, resident, EVENT_CODE.helpedUp, NO_PLACE, tick);
    return;
  }
  stopActing(state, resident, tick);
  // In a doorway for the night: she makes up her mind anew.
  if (intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.sleepRough && intAt(state, resident, RESIDENT_INT.arriveTick) <= tick) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick] = tick + 1;
  noteMoment(state, resident, EVENT_CODE.wokenUp, NO_PLACE, tick);
  markDirty(state, resident);
}
