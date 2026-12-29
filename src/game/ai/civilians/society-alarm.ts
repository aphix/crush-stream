import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { ACTIVITY } from "./civilian-activity.ts";
import { ALONE_AGE } from "./civilian-ages.ts";
import { dayOf } from "./civilian-clock.ts";
import {
  ALARM_DELAY_JITTER_SHARE,
  ALARM_DELAY_MAX_SECONDS,
  ALARM_DELAY_MIN_SECONDS,
  ALARM_DELAY_STEPS,
  ALARM_DELAY_STEPS_PER_SECOND,
  ALARM_SIGHT,
  ATTENTION_DOWNED,
  CALL_MINUTES,
  CENTIMETRES_PER_METRE,
  DECISION_HZ,
  FLAG,
  LOOK_ON_DOWNED_MINUTES,
  NEURO_INDOORS_FLOOR,
  NEURO_INDOORS_SLOPE,
  NEURO_LOOK_ON_FLOOR,
  NEURO_REACT_FLOOR,
  NO_INDEX,
  NO_PLACE,
  PURPOSE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  STREAM,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { legPose } from "./civilian-leg.ts";
import { EVENT_CODE, EVENT_STRESS } from "./civilian-names.ts";
import { standOutside } from "./civilian-plan.ts";
import { ageOf, isOffStreet, logHistory, markDirty, residentName, setVisitMood, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { addStress } from "./civilian-body.ts";
import { nearestPlaceTo } from "./civilian-map-index.ts";
import { isCrossingBetween } from "./society-crossing.ts";
import { CUE, startAct } from "./society-cues.ts";
import { fleeHome, holdWalk, isDwelling, isFreePerson, isInFight, walkFromHere } from "./society-reactions.ts";
import { isOutOfDoors, openAirSpot } from "./society-venues.ts";

/** What a resident can see a hazard from: nowhere (indoors, hurt, held, a named resident, in a car), the street they are walking (their spot is in `state.pose`), or the door they stand out at. */
const SEES = { nothing: 0, walking: 1, standing: 2 } as const;

/** What `resident` sees from at `tick`, with where (m) in `state.pose`. */
function seeingFrom(state: CityState, resident: number, tick: number): number {
  if (!isFreePerson(state, resident) || isInFight(state, resident, tick)) return SEES.nothing;
  const base = resident * RESIDENT_INT_STRIDE;
  if (isDwelling(state, resident, tick)) {
    if (!isOutOfDoors(state, resident)) return SEES.nothing;
    const door = state.map.places[state.ints[base + RESIDENT_INT.place]!]!;
    state.pose.x = door.doorX;
    state.pose.z = door.doorZ;
    openAirSpot(state, resident, state.pose);
    return SEES.standing;
  }
  return legPose(state, resident, tick / DECISION_HZ, state.pose) ? SEES.walking : SEES.nothing;
}

/** A line in the resident's log for what they saw or did, and its mood unless an earlier event's still holds (`setVisitMood`); the row goes out in the answer. */
function noteSight(state: CityState, resident: number, code: number, subject: number, tick: number): void {
  logHistory(state, resident, code, subject, tick);
  setVisitMood(state, resident, code, tick);
  addStress(state, resident, EVENT_STRESS[code]!, tick);
  markDirty(state, resident);
}

/** The step of `ALARM_DELAY_STEPS_PER_SECOND` a person of neuroticism `neuroticism` starts reacting on, `jitter` (a unit draw) moving it a share of the span: the jumpiest first, the calmest last. */
function delayStepOf(neuroticism: number, jitter: number): number {
  const slow = (1 - neuroticism) * (1 - ALARM_DELAY_JITTER_SHARE) + jitter * ALARM_DELAY_JITTER_SHARE;
  return Math.round((ALARM_DELAY_MIN_SECONDS + (ALARM_DELAY_MAX_SECONDS - ALARM_DELAY_MIN_SECONDS) * slow) * ALARM_DELAY_STEPS_PER_SECOND);
}

/** The first step at or after `step` (wrapping) that this alarm has not given out, taken; `step` itself when every one is. */
function takeFreeStep(state: CityState, step: number): number {
  for (let ahead = 0; ahead < ALARM_DELAY_STEPS; ahead++) {
    const candidate = (step + ahead) % ALARM_DELAY_STEPS;
    if (state.alarmSlots[candidate] !== 0) continue;
    state.alarmSlots[candidate] = 1;
    return candidate;
  }
  return step;
}

/**
 * A hazard at (x, z) that `victim` (-1: none) is hurt by, seen at `tick`, drawing `attention`: every free person out within `ALARM_SIGHT` looks up by their own seeded draw and neuroticism (the calm often do not), and
 * their row remembers it (`alarmTick` and the moment they noticed: the drawing flinches them, a step back, then); who is running back, waiting at a kerb or running to the one ahead from an earlier one goes on with that, and who is running on after it dodges this one from where they are (`walkFromHere`). One at a door goes in (the jumpy more than the calm) or looks on for `lookOnMinutes` (the jumpy
 * longer); a walker walks on. Each who reacts has a step of their own to start on.
 */
export function alarmAt(state: CityState, x: number, z: number, tick: number, victim: number, lookOnMinutes: number, attention: number): void {
  const near = nearestPlaceTo(state.index, x, z, NO_PLACE);
  state.alarmSlots.fill(0);
  for (let resident = 0; resident < state.capacity; resident++) {
    if (resident === victim) continue;
    const sees = seeingFrom(state, resident, tick);
    if (sees === SEES.nothing || hypot2(state.pose.x - x, state.pose.z - z) > ALARM_SIGHT) continue;
    const neuroticism = traitOf(state, resident, TRAIT.neuroticism);
    const draw = residentDraws(state.seed, resident, STREAM.alarm, tick);
    if (draw() >= (NEURO_REACT_FLOOR + (1 - NEURO_REACT_FLOOR) * neuroticism) * attention) continue;
    // Clearing a road from an earlier hazard, they are metres off their schedule, and this one in its place would set them back on it until they notice it.
    if (sees === SEES.walking && state.pose.evading && !walkFromHere(state, resident, tick)) continue;
    const base = resident * RESIDENT_INT_STRIDE;
    state.ints[base + RESIDENT_INT.alarmTick] = tick;
    state.ints[base + RESIDENT_INT.alarmDelay] = takeFreeStep(state, delayStepOf(neuroticism, draw()));
    state.ints[base + RESIDENT_INT.alarmX] = Math.round(x * CENTIMETRES_PER_METRE);
    state.ints[base + RESIDENT_INT.alarmZ] = Math.round(z * CENTIMETRES_PER_METRE);
    state.ints[base + RESIDENT_INT.alarmVictim] = victim;
    noteSight(state, resident, EVENT_CODE.sawDanger, near, tick);
    if (sees === SEES.walking) continue;
    if (draw() < NEURO_INDOORS_FLOOR + NEURO_INDOORS_SLOPE * neuroticism) fleeHome(state, resident, tick);
    else standOutside(state, resident, tick, PURPOSE.lookOn, Math.round(lookOnMinutes * (NEURO_LOOK_ON_FLOOR + neuroticism) * TICKS_PER_GAME_MINUTE));
  }
}

/** Someone run down, seen: the knock's spot is where the alarm is, and the one down is who it is about. */
export function alarmAtKnock(state: CityState, victim: number, tick: number): void {
  if ((state.ints[victim * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.hurt) === 0) return;
  const base = victim * RESIDENT_INT_STRIDE;
  alarmAt(state, state.ints[base + RESIDENT_INT.knockX]! / CENTIMETRES_PER_METRE, state.ints[base + RESIDENT_INT.knockZ]! / CENTIMETRES_PER_METRE, tick, victim, LOOK_ON_DOWNED_MINUTES, ATTENTION_DOWNED);
}

/** Whether `resident`, who walks where `state.pose` has her, can stop there and phone: grown, on the pavement, on no way that a car or the bus is timed by, nobody by the hand, and nothing else holding her. */
function canStopToPhone(state: CityState, resident: number, tick: number): boolean {
  const { ints, pose } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if (pose.evading || pose.waiting || pose.speed <= 0 || isCrossingBetween(state, pose.from, pose.to)) return false;
  if (ints[base + RESIDENT_INT.act] !== ACTIVITY.none || ints[base + RESIDENT_INT.driveFirst] !== NO_INDEX || ints[base + RESIDENT_INT.asideTick]! > tick) return false;
  return ints[base + RESIDENT_INT.charge] === NO_PLACE && ints[base + RESIDENT_INT.guardian] === NO_PLACE && ageOf(state, resident, dayOf(tick, state.startHour)) >= ALONE_AGE;
}

/** `resident`, who walks where `state.pose` has her, stops there for the call, facing (x, z), and walks on when it is over. */
function phoneOnTheWay(state: CityState, resident: number, tick: number, x: number, z: number): void {
  const { ints, pose } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  const until = tick + CALL_MINUTES * TICKS_PER_GAME_MINUTE;
  const turn = detAtan2(x - pose.x, z - pose.z) / (2 * Math.PI);
  ints[base + RESIDENT_INT.actX] = Math.round(pose.x * CENTIMETRES_PER_METRE);
  ints[base + RESIDENT_INT.actZ] = Math.round(pose.z * CENTIMETRES_PER_METRE);
  ints[base + RESIDENT_INT.actBearing] = Math.round((turn < 0 ? turn + 1 : turn) * WALKER_BEARING_STEPS) % WALKER_BEARING_STEPS;
  ints[base + RESIDENT_INT.cue] = CUE.none;
  holdWalk(state, resident, tick, 0, pose.x, pose.z, until);
  startAct(state, resident, ACTIVITY.phoneCall, tick, until);
}

/**
 * Who would phone for an ambulance for `victim`, who is down where they were run down, at `tick`: the nearest free person within sight (not the one down) who stands out at a door or walks by (`canStopToPhone`), the generous stepping up from farther off
 * than the selfish, or -1 when there is none or the victim is not down. The host asks it before it sends an ambulance, so none comes unless someone phoned, and passes over (`asHost`) whoever a knock or an arrest took off the street that the rows do not know of yet; the brain may not,
 * since the machines hear of those at different ticks.
 */
export function ambulanceCaller(state: CityState, victim: number, tick: number, asHost = false): number {
  const victimBase = victim * RESIDENT_INT_STRIDE;
  if ((state.ints[victimBase + RESIDENT_INT.flags]! & FLAG.hurt) === 0) return -1;
  const x = state.ints[victimBase + RESIDENT_INT.knockX]! / CENTIMETRES_PER_METRE;
  const z = state.ints[victimBase + RESIDENT_INT.knockZ]! / CENTIMETRES_PER_METRE;
  let caller = -1;
  let nearest = Infinity;
  for (let resident = 0; resident < state.capacity; resident++) {
    if (resident === victim || (asHost && isOffStreet(state, resident, tick))) continue;
    const sees = seeingFrom(state, resident, tick);
    if (sees === SEES.nothing || (sees === SEES.walking && !canStopToPhone(state, resident, tick))) continue;
    const distance = hypot2(state.pose.x - x, state.pose.z - z);
    if (distance >= ALARM_SIGHT) continue;
    const reluctance = distance / (0.5 + traitOf(state, resident, TRAIT.generosity));
    if (reluctance >= nearest) continue;
    nearest = reluctance;
    caller = resident;
  }
  return caller;
}

/** The call for an ambulance for `victim`, who is down where they were run down: the nearest person out within sight (not them) is the one who phones, at her door or where she walks. */
export function callAmbulanceFor(state: CityState, victim: number, tick: number): void {
  const caller = ambulanceCaller(state, victim, tick);
  if (caller === -1) return;
  const victimBase = victim * RESIDENT_INT_STRIDE;
  const x = state.ints[victimBase + RESIDENT_INT.knockX]! / CENTIMETRES_PER_METRE;
  const z = state.ints[victimBase + RESIDENT_INT.knockZ]! / CENTIMETRES_PER_METRE;
  const base = caller * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.alarmTick] = tick;
  state.ints[base + RESIDENT_INT.alarmX] = Math.round(x * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.alarmZ] = Math.round(z * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.alarmVictim] = victim;
  if (seeingFrom(state, caller, tick) === SEES.walking) phoneOnTheWay(state, caller, tick, x, z);
  else standOutside(state, caller, tick, PURPOSE.callAmbulance, CALL_MINUTES * TICKS_PER_GAME_MINUTE);
  noteSight(state, caller, EVENT_CODE.calledAmbulance, residentName(state, victim), tick);
}
