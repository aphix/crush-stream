import { detAtan2, hypot2 } from "../../kernel/physics-core.js";
import { clamp01 } from "../../kernel/scalar.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { drunkOf, exert, noteMoment } from "./civilian-body.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, HISTORY_FIELD, HISTORY_FIELDS, JOB_AGE, LOG_LINES, MINUTES_PER_GAME_HOUR, NEED, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { WALKER_BEARING_STEPS } from "./civilian-crowd-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { legPose } from "./civilian-leg.ts";
import { nearestPlaceTo } from "./civilian-map-index.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { ageOf, residentName, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { carStandsAt } from "./society-cars.ts";
import { isCrossingBetween } from "./society-crossing.ts";
import { ACT_FLAG, ANTIC_PACE, CLIMB_TICKS, CUE, isActing, setCue, startAct, ticksToSpot } from "./society-cues.ts";
import { befriend } from "./society-day.ts";
import { orderHome } from "./society-groups.ts";
import { fleeHome, holdWalk, isDwelling, isFreePerson, isInFight, letGo } from "./society-reactions.ts";
import { rainsAt } from "./society-rain.ts";
import { isHourIn, isOutOfDoors } from "./society-venues.ts";

/** What a silly act needs within reach: nothing, or one of the street's things. */
const NEAR = { nothing: 0, bench: 1, post: 2, bin: 3, car: 4 } as const;

/** A silly thing done in the street: the clip, the line in her log, what it needs near, how long (s), how drunk she has to be at least, whether it wakes people, and whether she does it as she walks. */
type Antic = { act: number; code: number; near: number; seconds: number; drunk: number; loud: boolean; walks: boolean };

const ANTICS: readonly Antic[] = [
  { act: ACTIVITY.sing, code: EVENT_CODE.sang, near: NEAR.nothing, seconds: 15, drunk: 0, loud: true, walks: true },
  { act: ACTIVITY.dance, code: EVENT_CODE.dancedOnBench, near: NEAR.bench, seconds: 12, drunk: 0, loud: false, walks: false },
  { act: ACTIVITY.dance, code: EVENT_CODE.climbedCar, near: NEAR.car, seconds: 10, drunk: 0, loud: true, walks: false },
  { act: ACTIVITY.hugPost, code: EVENT_CODE.huggedPost, near: NEAR.post, seconds: 9, drunk: 0.2, loud: false, walks: false },
  { act: ACTIVITY.wearBin, code: EVENT_CODE.woreBin, near: NEAR.bin, seconds: 10, drunk: 0, loud: false, walks: false },
  { act: ACTIVITY.howl, code: EVENT_CODE.howled, near: NEAR.nothing, seconds: 7, drunk: 0, loud: true, walks: false },
];

/** Whoever is this far gone wants only to lie down: she passes by everything but a bench, and howls at her door when she came by none. */
const NAP: Antic = { act: ACTIVITY.asleep, code: EVENT_CODE.sleptOnBench, near: NEAR.bench, seconds: 70, drunk: 0.35, loud: false, walks: false };

/** Whoever sleeps out in the park lies down on a bench by her way for the night. */
const NIGHT_OUT: Antic = { ...NAP, drunk: 0 };

/** Nobody plays the fool sober and calm: this drunk (a drink and a half in her), or this much after a thrill, she may. */
const MERRY = 0.15;
const DAREDEVIL = 0.8;
/** She goes this far (m) out of her way for it. */
const REACH = 7;
/** A car at the kerb by her counts from this far (m) off its owner's door. */
const CAR_REACH = 12;
/** She stands this far (m) from a post or a bin. */
const BESIDE = { [NEAR.post]: 0.34, [NEAR.bin]: 0.55 } as const;
/** It comes to her between these shares of the walk; with nothing of what she needs in reach she looks again every so many ticks, and this near her door she makes do with a song or a howl. */
const EARLIEST = 0.1;
const LATEST = 0.5;
const LOOK_AGAIN_TICKS = 8;
const LAST_CHANCE_TICKS = 50;
/** Noise wakes people whose door is this near (m) between these hours; this share of them, for someone of average nerves, call the police about it. */
const EARSHOT = 24;
const NIGHT = [22, 7] as const;
const COMPLAIN_SHARE = 0.3;
/** Friends this near (m) see it, and like her the more. */
const SEEN_BY_FRIENDS = 20;
const LAUGH_BOND = 3;
/** Whoever did something silly within this time before she wakes hungover is embarrassed about it. */
const LAST_NIGHT_TICKS = TICKS_PER_GAME_DAY / 2;
/** Somebody who sees the player play the fool joins in this many ticks later. */
const CATCH_ON_TICKS = 2;

/** Where she goes for it, and which way she faces there. */
const spot = { x: 0, z: 0, yaw: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** How ready (0..1) `resident` is at `tick` to do something silly: 0 for everybody neither merry nor a daredevil, more with drink and a love of thrills, less with discipline. */
function sillinessOf(state: CityState, resident: number, tick: number): number {
  const drunk = drunkOf(state, resident, tick);
  const thrill = traitOf(state, resident, TRAIT.thrill);
  if (drunk < MERRY && thrill < DAREDEVIL) return 0;
  return clamp01((drunk + 0.4 * thrill) * (1.4 - traitOf(state, resident, TRAIT.discipline)));
}

/** Each of the first `count` of `party`, on foot by the legs just written, may do something silly on the way. */
export function cueWayHome(state: CityState, party: Int32Array, count: number, tick: number): void {
  for (let at = 0; at < count; at++) {
    const resident = party[at]!;
    if (intAt(state, resident, RESIDENT_INT.pathCount) === 0 || intAt(state, resident, RESIDENT_INT.driveLeaveTick) !== NEVER_TICK) continue;
    if (ageOf(state, resident, dayOf(tick, state.startHour)) < JOB_AGE) continue;
    const draw = residentDraws(state.seed, resident, STREAM.antics, tick);
    if (draw() >= sillinessOf(state, resident, tick)) continue;
    const depart = intAt(state, resident, RESIDENT_INT.departTick);
    setCue(state, resident, CUE.antic, depart + Math.floor((EARLIEST + (LATEST - EARLIEST) * draw()) * (intAt(state, resident, RESIDENT_INT.arriveTick) - depart)));
  }
}

/** The point of `points` (x, z pairs) nearest to (x, z) within `REACH`: its number, -1 for none. */
function nearestOf(points: Float32Array | undefined, x: number, z: number): number {
  let best = -1;
  let bestGap = REACH;
  for (let at = 0; points !== undefined && at * 2 < points.length; at++) {
    const gap = hypot2(points[at * 2]! - x, points[at * 2 + 1]! - z);
    if (gap >= bestGap) continue;
    bestGap = gap;
    best = at;
  }
  return best;
}

/** Whether a resident's car stands at a door near (x, z). */
function isCarNear(state: CityState, x: number, z: number, tick: number): boolean {
  const { placeX, placeZ } = state.index;
  for (let owner = 0; owner < state.capacity; owner++) {
    const place = carStandsAt(state, owner, tick);
    if (place !== NO_PLACE && hypot2(placeX[place]! - x, placeZ[place]! - z) <= CAR_REACH) return true;
  }
  return false;
}

/** Puts `spot` where somebody at (x, z) does an act that needs `near`; false when there is no such thing in reach. */
function findSpot(state: CityState, near: number, x: number, z: number, tick: number): boolean {
  const { map } = state;
  spot.x = x;
  spot.z = z;
  if (near === NEAR.nothing) return true;
  if (near === NEAR.car) return isCarNear(state, x, z, tick);
  // Nobody lies or stands on a wet bench.
  if (near === NEAR.bench && rainsAt(state, tick)) return false;
  const points = near === NEAR.bench ? map.benches : near === NEAR.post ? map.posts : map.bins;
  const at = nearestOf(points, x, z);
  if (at < 0) return false;
  spot.x = points![at * 2]!;
  spot.z = points![at * 2 + 1]!;
  if (near === NEAR.bench) {
    // A bench's front is its local +x: this faces along it, the way she lies on it.
    spot.yaw = map.benchYaws?.[at] ?? 0;
    return true;
  }
  const beside = near === NEAR.post ? BESIDE[NEAR.post] : BESIDE[NEAR.bin];
  const awayX = x - spot.x;
  const awayZ = z - spot.z;
  const away = hypot2(awayX, awayZ);
  if (away > 0) spot.yaw = detAtan2(-awayX, -awayZ);
  spot.x += away > 0 ? (awayX / away) * beside : beside;
  spot.z += away > 0 ? (awayZ / away) * beside : 0;
  return true;
}

function writeSpot(state: CityState, resident: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  state.ints[base + RESIDENT_INT.actX] = Math.round(spot.x * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.actZ] = Math.round(spot.z * CENTIMETRES_PER_METRE);
  state.ints[base + RESIDENT_INT.actBearing] = Math.round((spot.yaw / (2 * Math.PI)) * WALKER_BEARING_STEPS) & (WALKER_BEARING_STEPS - 1);
}

/** Friends of her party near (x, z) laugh, and like her the more. */
function showFriends(state: CityState, resident: number, x: number, z: number, tick: number): void {
  const lead = intAt(state, resident, RESIDENT_INT.groupLead);
  if (lead === NO_PLACE) return;
  for (let friend = 0; friend < state.capacity; friend++) {
    if (friend === resident || intAt(state, friend, RESIDENT_INT.groupLead) !== lead || !isFreePerson(state, friend)) continue;
    if (!legPose(state, friend, tick / DECISION_HZ, state.pose) || hypot2(state.pose.x - x, state.pose.z - z) > SEEN_BY_FRIENDS) continue;
    noteMoment(state, friend, EVENT_CODE.sawAntics, residentName(state, resident), tick);
    befriend(state, friend, resident, LAUGH_BOND, tick);
  }
}

/** At night everybody at home within earshot of (x, z) is woken; the first by number who has had enough calls the police. */
function wakeNeighbours(state: CityState, resident: number, x: number, z: number, tick: number): void {
  if (!isHourIn(hourOfDay(tick, state.startHour), NIGHT[0], NIGHT[1])) return;
  const { placeX, placeZ } = state.index;
  const name = residentName(state, resident);
  let called = false;
  for (let sleeper = 0; sleeper < state.capacity; sleeper++) {
    const home = intAt(state, sleeper, RESIDENT_INT.home);
    if (intAt(state, sleeper, RESIDENT_INT.place) !== home || !isFreePerson(state, sleeper) || !isDwelling(state, sleeper, tick) || intAt(state, sleeper, RESIDENT_INT.legPurpose) !== NEED.rest) continue;
    if (home === intAt(state, resident, RESIDENT_INT.home) || hypot2(placeX[home]! - x, placeZ[home]! - z) > EARSHOT) continue;
    noteMoment(state, sleeper, EVENT_CODE.wokenUp, name, tick);
    if (called || residentDraws(state.seed, sleeper, STREAM.antics, tick)() >= COMPLAIN_SHARE * (0.5 + traitOf(state, sleeper, TRAIT.neuroticism))) continue;
    called = true;
    noteMoment(state, sleeper, EVENT_CODE.complained, name, tick);
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.cue] |= ACT_FLAG.complainedOf;
  }
}

/** `resident`, on the way she has just been given to sleep out, looks for a bench. */
export function cueBench(state: CityState, resident: number, tick: number): void {
  if (intAt(state, resident, RESIDENT_INT.pathCount) > 0) setCue(state, resident, CUE.antic, tick + LOOK_AGAIN_TICKS);
}

/** The act `resident` at (x, z) does, with its `spot`: of those she is drunk enough for, the first from the one she has in mind on this walk whose bench, post, bin or car is in reach; one that needs nothing only when it is what she had in mind, or the `last` time she looks. Null: nothing here for her. */
function anticAt(state: CityState, resident: number, x: number, z: number, tick: number, last: boolean): Antic | null {
  const drunk = drunkOf(state, resident, tick);
  if (drunk >= NAP.drunk) {
    if (findSpot(state, NAP.near, x, z, tick)) return NAP;
    if (!last) return null;
  }
  const first = Math.floor(residentDraws(state.seed, resident, STREAM.antics, intAt(state, resident, RESIDENT_INT.departTick))() * ANTICS.length);
  let makesDo: Antic | null = null;
  for (let step = 0; step < ANTICS.length; step++) {
    const antic = ANTICS[(first + step) % ANTICS.length]!;
    if (drunk < antic.drunk) continue;
    if (antic.near === NEAR.nothing && step > 0) makesDo ??= last ? antic : null;
    else if (findSpot(state, antic.near, x, z, tick)) return antic;
  }
  return makesDo;
}

/** `resident`, whose walk had something silly in it at `tick`, does it, if she still has it in her: on the pavement, where what she needs for it is in reach; else she looks again a little further on. */
export function runAntic(state: CityState, resident: number, tick: number): void {
  const { pose } = state;
  const sleepsOut = intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.sleepRough;
  if (!isFreePerson(state, resident) || isInFight(state, resident, tick) || (!sleepsOut && sillinessOf(state, resident, tick) === 0) || !legPose(state, resident, tick / DECISION_HZ, pose)) return;
  const left = intAt(state, resident, RESIDENT_INT.arriveTick) - tick;
  const { x, z, yaw } = pose;
  spot.yaw = yaw;
  const onPavement = !pose.evading && !pose.waiting && pose.speed > 0 && !isCrossingBetween(state, pose.from, pose.to);
  let antic: Antic | null = null;
  if (onPavement && sleepsOut) antic = findSpot(state, NIGHT_OUT.near, x, z, tick) ? NIGHT_OUT : null;
  else if (onPavement) antic = anticAt(state, resident, x, z, tick, left < LAST_CHANCE_TICKS);
  if (antic === null) {
    if (left > LOOK_AGAIN_TICKS) setCue(state, resident, CUE.antic, tick + LOOK_AGAIN_TICKS);
    return;
  }
  const there = antic.near === NEAR.car ? CLIMB_TICKS : Math.ceil((hypot2(spot.x - x, spot.z - z) / ANTIC_PACE) * DECISION_HZ);
  const base = resident * RESIDENT_INT_STRIDE;
  // Her whole stay, when she sleeps out.
  const until = tick + 2 * there + (sleepsOut ? state.ints[base + RESIDENT_INT.nextDecisionTick]! - state.ints[base + RESIDENT_INT.arriveTick]! : Math.round(antic.seconds * DECISION_HZ));
  if (!antic.walks) holdWalk(state, resident, tick, 0, x, z, until);
  // The night is spent on the bench, not at the end of the way too.
  if (sleepsOut) state.ints[base + RESIDENT_INT.nextDecisionTick] = state.ints[base + RESIDENT_INT.arriveTick]! + 1;
  startAct(state, resident, antic.act, tick, until);
  if (antic.act === ACTIVITY.dance) exert(state, resident, antic.seconds / MINUTES_PER_GAME_HOUR, tick);
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.cue] = antic.near === NEAR.car ? ACT_FLAG.onCar : CUE.none;
  writeSpot(state, resident);
  noteMoment(state, resident, antic.code, nearestPlaceTo(state.index, x, z, NO_PLACE), tick);
  showFriends(state, resident, x, z, tick);
  if (antic.loud) wakeNeighbours(state, resident, x, z, tick);
}

/** `resident` stops the act she is at on her way, and goes back to it. */
export function stopActing(state: CityState, resident: number, tick: number): void {
  if (!isActing(state, resident, tick) || intAt(state, resident, RESIDENT_INT.pathCount) <= 0) return;
  const held = intAt(state, resident, RESIDENT_INT.asideTick) > tick;
  const until = held ? tick + Math.min(tick - intAt(state, resident, RESIDENT_INT.actTick), ticksToSpot(state, resident)) : tick;
  state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.actUntilTick] = until;
  if (held) letGo(state, resident, until);
}

/** The police tell `resident` off (the host's event): she stops what she is doing, goes back to her way and, wherever it led, home. */
export function applySentHome(state: CityState, resident: number, tick: number): void {
  if (!isFreePerson(state, resident)) return;
  stopActing(state, resident, tick);
  if (intAt(state, resident, RESIDENT_INT.cue) === CUE.antic) setCue(state, resident, CUE.none, NEVER_TICK);
  orderHome(state, resident);
  noteMoment(state, resident, EVENT_CODE.toldToGoHome, NO_PLACE, tick);
}

/** Somebody swings a bat or a club at `resident`, a child (the host's event): one who stands about runs home from it, one on the way somewhere goes home from there. */
export function applyScared(state: CityState, resident: number, tick: number): void {
  if (!isFreePerson(state, resident) || intAt(state, resident, RESIDENT_INT.legPurpose) === PURPOSE.flee) return;
  const from = intAt(state, resident, RESIDENT_INT.place);
  if (!isDwelling(state, resident, tick)) orderHome(state, resident);
  else if (isOutOfDoors(state, resident)) fleeHome(state, resident, tick);
  else return;
  noteMoment(state, resident, EVENT_CODE.fledDanger, from, tick);
}

/** `resident` saw the player play the fool (the host's event): one who has it in her joins in, another laughs, as does one on her way to a car or a bus, which leaves at its time. */
export function catchOn(state: CityState, resident: number, tick: number): void {
  if (!isFreePerson(state, resident) || isInFight(state, resident, tick) || intAt(state, resident, RESIDENT_INT.act) !== ACTIVITY.none) return;
  const walking = intAt(state, resident, RESIDENT_INT.pathCount) > 0 && intAt(state, resident, RESIDENT_INT.arriveTick) > tick;
  if (!walking && !isOutOfDoors(state, resident)) return;
  if (walking && intAt(state, resident, RESIDENT_INT.driveLeaveTick) === NEVER_TICK && residentDraws(state.seed, resident, STREAM.antics, tick)() < sillinessOf(state, resident, tick)) setCue(state, resident, CUE.antic, tick + CATCH_ON_TICKS);
  else noteMoment(state, resident, EVENT_CODE.sawAntics, NO_PLACE, tick);
}

/** `resident` wakes with a hangover: what she got up to last night comes back to her. */
export function morningAfter(state: CityState, resident: number, tick: number): void {
  const base = resident * RESIDENT_INT_STRIDE;
  const head = state.ints[base + RESIDENT_INT.historyHead]!;
  for (let back = 1; back <= Math.min(head, LOG_LINES); back++) {
    const line = base + RESIDENT_INT.history + ((head - back) % LOG_LINES) * HISTORY_FIELDS;
    if (tick - state.ints[line + HISTORY_FIELD.tick]! > LAST_NIGHT_TICKS) return;
    const code = state.ints[line + HISTORY_FIELD.code]!;
    if (code !== NAP.code && !ANTICS.some((antic) => antic.code === code)) continue;
    noteMoment(state, resident, EVENT_CODE.embarrassed, NO_PLACE, tick);
    return;
  }
}
