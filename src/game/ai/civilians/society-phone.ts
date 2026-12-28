import { sinCosAt } from "../../kernel/physics-core.js";
import { HELD } from "../../world/openworld/held-items.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { ALONE_AGE, OLD_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import { DECISION_HZ, FLAG, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { legPoseAtClock } from "./civilian-leg.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { ageOf, isOffStreet, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import type { ActivityReading } from "./society-activity.ts";
import { isCrossingBetween } from "./society-crossing.ts";
import { drawnFor, isDrawnUnder, PASTIME, pastime, pastimeOf } from "./society-idle.ts";

/** Reading as she goes, she walks at this share of her pace; it is also what says so in her row (`RESIDENT_FLOAT.speed` under `pace`). */
const TEXTING_PACE = 0.78;
const TEXTING_BELOW = 0.8;
const TEXTING_ABOVE = 0.76;
/** The share of walks on which somebody reads, and of the others on which they talk. */
const READS = { least: 0.08, nervous: 0.16 } as const;
const CALLS = 0.06;
/** The draws of a walk are apart from those of the rounds of standing about. */
const READS_ROUND = 1 << 24;
const CALLS_ROUND = 1 << 25;
/** The phone is put away this long (ticks) before a door and taken out as long after one. */
const DOOR_TICKS = 5;
/** Up and down on the phone: this far (m) each way from where she stood, there and back in this long (s): a call is a whole number of times. */
const UP_AND_DOWN_M = 1.2;
const UP_AND_DOWN_S = 8;

const HURRIED: ReadonlySet<number> = new Set([PURPOSE.flee, PURPOSE.race, PURPOSE.sweep, PURPOSE.walkDog, PURPOSE.seekStray, PURPOSE.funeral, PURPOSE.schoolRun, PURPOSE.mug, PURPOSE.shoplift]);
const trig = new Float64Array(2);

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident` walks by herself, with nobody by the hand, no friends about her and nothing to hurry for. */
function walksAlone(state: CityState, resident: number, purpose: number): boolean {
  return !HURRIED.has(purpose) && intAt(state, resident, RESIDENT_INT.groupLead) === NO_PLACE && intAt(state, resident, RESIDENT_INT.charge) === NO_PLACE && intAt(state, resident, RESIDENT_INT.guardian) === NO_PLACE;
}

/** The share of her pace `resident` goes at on a leg planned at `tick`: less when she will be reading her phone. */
export function paceOnPhone(state: CityState, resident: number, tick: number, purpose: number): number {
  if (intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person || !walksAlone(state, resident, purpose)) return 1;
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  if (age < ALONE_AGE || age >= OLD_AGE) return 1;
  const share = READS.least + READS.nervous * traitOf(state, resident, TRAIT.neuroticism);
  return drawnFor(state, resident, READS_ROUND + intAt(state, resident, RESIDENT_INT.decisionCount)) < share ? TEXTING_PACE : 1;
}

/** What `resident`, on her way at `tick`, does with her phone: she looks up at a kerb and on the road. */
function phoneOnTheWay(state: CityState, resident: number, tick: number): number {
  const row = resident * RESIDENT_FLOAT_STRIDE;
  const { pose } = state;
  if (!walksAlone(state, resident, intAt(state, resident, RESIDENT_INT.legPurpose)) || intAt(state, resident, RESIDENT_INT.handTick) !== NEVER_TICK) return HELD.none;
  if (tick < intAt(state, resident, RESIDENT_INT.departTick) + DOOR_TICKS || tick >= intAt(state, resident, RESIDENT_INT.arriveTick) - DOOR_TICKS) return HELD.none;
  const share = state.floats[row + RESIDENT_FLOAT.speed]! / state.floats[row + RESIDENT_FLOAT.pace]!;
  const reads = share > TEXTING_ABOVE && share < TEXTING_BELOW;
  const talks = !reads && isDrawnUnder(state, resident, CALLS_ROUND + intAt(state, resident, RESIDENT_INT.decisionCount), CALLS) && ageOf(state, resident, dayOf(tick, state.startHour)) >= ALONE_AGE;
  if (!reads && !talks) return HELD.none;
  pose.clock = tick / DECISION_HZ;
  if (!legPoseAtClock(state, resident, pose) || pose.evading) return HELD.none;
  if (talks) return HELD.phone;
  return pose.waiting || isCrossingBetween(state, pose.from, pose.to) ? HELD.none : HELD.screen;
}

/** The phone in `resident`'s hand at `tick`, read (`HELD.screen`) or at her ear (`HELD.phone`), or `HELD.none`. */
export function phoneOf(state: CityState, resident: number, tick: number): number {
  if (intAt(state, resident, RESIDENT_INT.alive) === 0 || intAt(state, resident, RESIDENT_INT.species) !== SPECIES.person) return HELD.none;
  if ((intAt(state, resident, RESIDENT_INT.flags) & (FLAG.hurt | FLAG.custody)) !== 0 || isOffStreet(state, resident, tick)) return HELD.none;
  if (intAt(state, resident, RESIDENT_INT.act) !== ACTIVITY.none || intAt(state, resident, RESIDENT_INT.asideTick) > tick) return HELD.none;
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  const isThere = tick >= intAt(state, resident, RESIDENT_INT.arriveTick);
  if (isThere && (purpose === PURPOSE.callAmbulance || purpose === PURPOSE.report)) return tick < intAt(state, resident, RESIDENT_INT.nextDecisionTick) ? HELD.phone : HELD.none;
  const kind = pastimeOf(state, resident, tick);
  if (kind === PASTIME.call) return HELD.phone;
  if (kind === PASTIME.screen) return HELD.screen;
  return isThere || intAt(state, resident, RESIDENT_INT.pathCount) === 0 ? HELD.none : phoneOnTheWay(state, resident, tick);
}

/** `resident`, whom `out` has standing out at a door, walks up and down along the front while she talks on the phone. */
export function paceOnCall(state: CityState, resident: number, seconds: number, out: ActivityReading): void {
  if (pastimeOf(state, resident, Math.floor(seconds * DECISION_HZ)) !== PASTIME.call) return;
  const into = seconds - pastime.from / DECISION_HZ;
  const quarter = ((into % UP_AND_DOWN_S) / UP_AND_DOWN_S) * 4;
  const isGoing = quarter < 1 || quarter >= 3;
  const along = UP_AND_DOWN_M * (quarter < 1 ? quarter : quarter < 3 ? 2 - quarter : quarter - 4);
  trig[0] = out.yaw;
  sinCosAt(trig, 0);
  out.x += trig[1]! * along;
  out.z -= trig[0]! * along;
  out.yaw += isGoing ? Math.PI / 2 : -Math.PI / 2;
  out.speed = (4 * UP_AND_DOWN_M) / UP_AND_DOWN_S;
  out.walked = out.speed * into;
}

/** Whom `resident` is on the phone with, for the line that says what she is up to: what her rows know, else a call like any other. Empty while she is not. */
export function phoneWords(state: CityState, resident: number, tick: number): string {
  const phone = phoneOf(state, resident, tick);
  if (phone === HELD.none) return "";
  if (phone === HELD.screen) return ", looking at the phone";
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  if (purpose === PURPOSE.callAmbulance) return ", on the phone for an ambulance";
  if (purpose === PURPOSE.report) return ", on the phone to the police";
  const event = intAt(state, resident, RESIDENT_INT.moodEvent);
  if (event === EVENT_CODE.quarrelled || event === EVENT_CODE.breakup) return ", having it out on the phone";
  if (intAt(state, resident, RESIDENT_INT.groupTick) > tick) return ", on the phone about the evening";
  return event === EVENT_CODE.lostSomeone ? ", on the phone to somebody close" : ", on the phone";
}
