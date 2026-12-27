import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { eat } from "./civilian-body.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { FLAG, JOB_AGE, NEED, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { ageOf, befriend, noteEvent } from "./society-day.ts";
import { cooksAt } from "./society-venues.ts";

/** What someone without a job has to spend, someone in the lowest job, and more for each step up to `TOP_TITLE`. */
const PURSE = { jobless: 0.4, employed: 0.7, step: 0.1 } as const;
const TOP_TITLE = 4;
/** Somebody this generous or more pays for the table; the others split it. */
const TREATS_FROM = 0.5;
const TREAT_BOND = 6;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** What `resident` has to spend, 0 (broke) to about 1. */
export function moneyOf(state: CityState, resident: number): number {
  if ((intAt(state, resident, RESIDENT_INT.flags) & FLAG.broke) !== 0) return 0;
  return intAt(state, resident, RESIDENT_INT.work) === NO_PLACE ? PURSE.jobless : PURSE.employed + PURSE.step * Math.min(TOP_TITLE, intAt(state, resident, RESIDENT_INT.jobTitle));
}

/** Whoever of the first `count` of `party` pays when one of them does: the best off of the generous; -1 when no grown-up among them has money. */
export function payerOf(state: CityState, party: Int32Array, count: number, tick: number): number {
  let payer = -1;
  let most = 0;
  for (let at = 0; at < count; at++) {
    const resident = party[at]!;
    if (ageOf(state, resident, dayOf(tick, state.startHour)) < JOB_AGE) continue;
    const share = moneyOf(state, resident) * (0.4 + traitOf(state, resident, TRAIT.generosity));
    if (share <= most) continue;
    most = share;
    payer = resident;
  }
  return payer;
}

/** The bill of the first `count` of `party` at `place`: a family's is paid by whoever can; friends are treated by the generous, or split it. */
export function settleBill(state: CityState, party: Int32Array, count: number, place: number, family: boolean, tick: number): void {
  const payer = payerOf(state, party, count, tick);
  if (payer < 0 || (!family && traitOf(state, payer, TRAIT.generosity) < TREATS_FROM)) return;
  noteEvent(state, payer, EVENT_CODE.treated, place, tick);
  if (family) return;
  const name = residentName(state, payer);
  for (let at = 0; at < count; at++) {
    if (party[at] === payer) continue;
    noteEvent(state, party[at]!, EVENT_CODE.wasTreated, name, tick);
    befriend(state, party[at]!, payer, TREAT_BOND, tick);
  }
}

/** Whether `resident` cooks for herself: nobody without money eats out. */
export function eatsAtHome(state: CityState, resident: number): boolean {
  return moneyOf(state, resident) === 0;
}

/** Whether `place`, reached at `tick`, serves meals: its kitchen is open and somebody works there. */
export function servesMeals(state: CityState, place: number, tick: number): boolean {
  return state.headcount[place]! > 0 && cooksAt(state.venues.venueOf[place]!, hourOfDay(tick, state.startHour));
}

/** `resident` gets up at `tick` from a meal at home or in a bar: `settleBody` counts an eatery's only. */
export function finishMeal(state: CityState, resident: number, tick: number): void {
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if ((purpose !== NEED.food && purpose !== PURPOSE.mealOut) || intAt(state, resident, RESIDENT_INT.arriveTick) >= tick) return;
  if (state.index.kindOf[intAt(state, resident, RESIDENT_INT.place)] !== PLACE_KIND.food) eat(state, resident, 1, tick);
}
