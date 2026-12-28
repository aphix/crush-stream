import { workOutNeeds } from "./civilian-body.ts";
import { hourOfDay } from "./civilian-clock.ts";
import { HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { VISIT_BASE } from "./civilian-names.ts";
import { chooseByUtility } from "./civilian-plan.ts";
import type { CityState, WeighedOption } from "./civilian-state.ts";
import { evolveNeeds } from "./needs.ts";

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The tick `resident` last set out for `place` before tick `before`, by her life log; -1 when it is no longer in it. */
function setOutTick(state: CityState, resident: number, place: number, before: number): number {
  const base = resident * RESIDENT_INT_STRIDE + RESIDENT_INT.history;
  const head = intAt(state, resident, RESIDENT_INT.historyHead);
  for (let back = 1; back <= Math.min(head, LOG_LINES); back++) {
    const line = base + ((head - back) % LOG_LINES) * HISTORY_FIELDS;
    const tick = state.ints[line + HISTORY_FIELD.tick]!;
    if (tick < before && state.ints[line + HISTORY_FIELD.code]! >= VISIT_BASE && state.ints[line + HISTORY_FIELD.subject] === place) return tick;
  }
  return -1;
}

/** The tick of the decision `resident` acts on now: a leg departs only once she has walked out of the room, so a walk's is its line in her log. */
export function lastDecisionTick(state: CityState, resident: number): number {
  const departTick = intAt(state, resident, RESIDENT_INT.departTick);
  if (intAt(state, resident, RESIDENT_INT.pathCount) === 0) return departTick;
  const logged = setOutTick(state, resident, intAt(state, resident, RESIDENT_INT.place), departTick + 1);
  return logged < 0 ? departTick : logged;
}

/** The options of `resident`'s decision number `decision` at `tick` in place `from`, where she had been for `dwelt` ticks, best first: the decision's own code with its draws, over the needs in `state.scratchNeeds`. */
function weigh(state: CityState, resident: number, decision: number, from: number, tick: number, dwelt: number): WeighedOption[] {
  const options: WeighedOption[] = [];
  state.weighing = { options, dwelt };
  try {
    chooseByUtility(state, resident, from, tick, hourOfDay(tick, state.startHour), residentDraws(state.seed, resident, STREAM.decision, decision));
  } finally {
    state.weighing = null;
  }
  return options.sort((first, second) => second.score - first.score);
}

/**
 * What `resident` weighed at her last decision, best first: the decision's own code over again with its needs, hour and draws. The town around her (who is out, what is feared) is as it is now, so ask soon after.
 * Writes only the state's decision scratch, which every decision fills before it reads it.
 */
export function weighLastDecision(state: CityState, resident: number): WeighedOption[] {
  const decisions = intAt(state, resident, RESIDENT_INT.decisionCount);
  if (decisions === 0) return [];
  const tick = lastDecisionTick(state, resident);
  const from = intAt(state, resident, RESIDENT_INT.fromPlace);
  const cameTick = setOutTick(state, resident, from, tick);
  // Her row keeps the needs of the decision, and nothing has risen since at that very tick.
  evolveNeeds(state.floats, resident * RESIDENT_FLOAT_STRIDE, tick, tick, tick, state.index.kindOf[from]!, state.scratchNeeds);
  return weigh(state, resident, decisions - 1, from, tick, cameTick < 0 ? Infinity : tick - cameTick);
}

/** What `resident` will weigh at the decision she has next, best first, if the town stays as it is until then: with that decision's own needs, hour and draws. Changes nothing, as `weighLastDecision` does not. */
export function weighNextDecision(state: CityState, resident: number): WeighedOption[] {
  const tick = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
  workOutNeeds(state, resident, tick);
  return weigh(state, resident, intAt(state, resident, RESIDENT_INT.decisionCount), intAt(state, resident, RESIDENT_INT.place), tick, tick - intAt(state, resident, RESIDENT_INT.arriveTick));
}
