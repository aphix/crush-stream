import { noteEvent, settleBody, workOutNeeds } from "./civilian-body.ts";
import { tickAt } from "./civilian-clock.ts";
import { FLAG, FLEE_INSIDE_MINUTES, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, NEED, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { type Company, endFight, onFoot, planLeg, stayPut } from "./civilian-plan.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import type { CityState } from "./civilian-state.ts";
import { OUT_HOW } from "./out-of-car.ts";
import { leaveCar } from "./society-outage.ts";

/** One whose nerves are over this runs home from it; a calmer one walks on to where she was driving. */
const SHAKEN = 0.5;

const fromTheCar: Company = { ...onFoot(), from: 0 };

/** `resident` came out of the car she sat in (`EVENT_KIND.outOfCar`): the drive is over for her, and from the walk node she has got to she goes on, on foot: home at a run, or to where she was going. */
export function applyOutOfCar(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  const how = state.outOfCars.how[resident]!;
  if (ints[base + RESIDENT_INT.alive] === 0 || (ints[base + RESIDENT_INT.flags]! & (FLAG.hurt | FLAG.custody)) !== 0) return;
  endFight(state, resident);
  const worked = how === OUT_HOW.work;
  // One on repairs sat in no car: one that only stands at her work is left alone, a trip her row planned meanwhile is off, from before it left.
  if (!worked || tick < ints[base + RESIDENT_INT.arriveTick]!) leaveCar(state, resident, worked ? tickAt(state.outOfCars.second[resident]!) : tick);
  // One who fell out is run down as anyone (`knockResident`): that event is the next.
  if (how === OUT_HOW.fell) return;
  // After `leaveCar`, which works out the needs of whoever rode with her: what is planned next keeps the ones worked out last.
  settleBody(state, resident, tick);
  workOutNeeds(state, resident, tick);
  const bound = ints[base + RESIDENT_INT.place]!;
  const home = ints[base + RESIDENT_INT.home]!;
  const purpose = ints[base + RESIDENT_INT.legPurpose]!;
  const stay = Math.max(1, ints[base + RESIDENT_INT.nextDecisionTick]! - Math.max(tick, ints[base + RESIDENT_INT.arriveTick]!));
  if (!worked) noteEvent(state, resident, how === OUT_HOW.pulled ? EVENT_CODE.pulledFromCar : EVENT_CODE.leftCar, NO_PLACE, tick);
  fromTheCar.start = tick;
  fromTheCar.pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  fromTheCar.from = state.outOfCars.node[resident]!;
  const shaken = !worked && (how === OUT_HOW.fled || traitOf(state, resident, TRAIT.neuroticism) >= SHAKEN);
  if (!shaken && (worked || bound !== home) && bound !== NO_PLACE && planLeg(state, resident, tick, bound, purpose, stay, false, fromTheCar)) return;
  const inside = FLEE_INSIDE_MINUTES * TICKS_PER_GAME_MINUTE;
  if (!planLeg(state, resident, tick, home, shaken ? PURPOSE.flee : NEED.rest, inside, false, fromTheCar)) stayPut(state, resident, tick, home, inside, NEED.rest);
}
