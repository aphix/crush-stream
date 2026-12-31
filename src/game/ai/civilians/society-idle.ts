import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { OLD_AGE, TEEN_AGE } from "./civilian-ages.ts";
import { drunkOf, stressOf, workOutNeeds } from "./civilian-body.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { DECISION_HZ, MAX_PATH_NODES, MIX_INDEX, MIX_RESIDENT, MIX_SALT, NEED, NEED_COUNT, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { HASH_RANGE } from "./civilian-crowd-constants.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import type { ActivityReading } from "./society-activity.ts";
import { isAsleep } from "./society-awake.ts";
import { goesByBus } from "./society-bus.ts";
import { isHourIn, isOutOfDoors } from "./society-venues.ts";

/** The small things people do with themselves standing about, or on their way (`readFidget`): nothing they could not break off. */
export const HABITS: ReadonlySet<number> = new Set([ACTIVITY.handsInPockets, ACTIVITY.stretch, ACTIVITY.checkWatch, ACTIVITY.shiver, ACTIVITY.wipeSweat, ACTIVITY.sway]);

/** What somebody with nothing to do for a while does with the time. */
export const PASTIME = { none: 0, call: 1, screen: 2, pockets: 3, stretch: 4, watch: 5, shiver: 6, sweat: 7, sway: 8 } as const;

/** Soon after she has come somewhere she thinks of something to do, and again every so many ticks: when, and how often, is her own (up to `OWN_TICKS` more of each), so two who came together do not do it together. Tuned by feel. */
const ROUND_TICKS = 66;
const OWN_TICKS = 13;
/** It is not begun this near (ticks) the start of a stay, nor lasts to this near its end: she comes in, sits down and gets up again first. */
const SETTLES_TICKS = 4;

type Pastime = { readonly activity: number; readonly ticks: number };
/** What each is drawn as (a phone's is `ACTIVITY.none`: it is in the hand, whatever the body does) and how long it lasts. */
const PASTIMES: readonly Pastime[] = [
  { activity: ACTIVITY.none, ticks: 0 },
  { activity: ACTIVITY.none, ticks: 64 },
  { activity: ACTIVITY.none, ticks: 48 },
  { activity: ACTIVITY.handsInPockets, ticks: 40 },
  { activity: ACTIVITY.stretch, ticks: ACTIVITY_SECONDS.stretch * DECISION_HZ },
  { activity: ACTIVITY.checkWatch, ticks: ACTIVITY_SECONDS.checkWatch * DECISION_HZ },
  { activity: ACTIVITY.shiver, ticks: 24 },
  { activity: ACTIVITY.wipeSweat, ticks: ACTIVITY_SECONDS.wipeSweat * DECISION_HZ },
  { activity: ACTIVITY.sway, ticks: 44 },
];

/** Old enough for a phone. */
const PHONE_AGE = 10;
const COLD_HOURS = [23, 6] as const;
const HOT_HOURS = [11, 15] as const;
const MORNING_HOURS = [5, 9] as const;
/** As drunk as this she cannot stand still. */
const UNSTEADY = 0.15;

/** Purposes that leave nobody a moment for it, or have something else in their hands. */
const KEEPS_STILL: ReadonlySet<number> = new Set([PURPOSE.blockParty, PURPOSE.flee, PURPOSE.race, PURPOSE.funeral, PURPOSE.service, PURPOSE.school, PURPOSE.walkDog, PURPOSE.sweep, PURPOSE.fight, PURPOSE.partFight, PURPOSE.lookOn, PURPOSE.shoplift, PURPOSE.mug, PURPOSE.breakIn, PURPOSE.callAmbulance, PURPOSE.report]);

const weights = new Float64Array(PASTIMES.length);
const needs = new Float32Array(NEED_COUNT);
/** The stay `findStay` found, or the walk: from tick to tick. */
const stay = { from: 0, until: 0, isWalk: false };
/** The pastime `pastimeOf` found, from tick to tick. */
export const pastime = { from: 0, until: 0 };

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** The bits of a draw of `resident`'s own for `index`, a whole number, which V8 returns unboxed: a hash, since a stream made for every person every time is garbage. */
function drawnBits(state: CityState, resident: number, index: number): number {
  let hash = Math.imul(state.seed ^ MIX_SALT, MIX_RESIDENT);
  hash = Math.imul(hash ^ (resident + 1), MIX_SALT);
  hash = Math.imul(hash ^ (hash >>> 15) ^ (index + 1), MIX_INDEX);
  hash = Math.imul(hash ^ (hash >>> 13), MIX_RESIDENT);
  return hash ^ (hash >>> 16);
}

/** A unit draw of `resident`'s own for `index`. */
export function drawnFor(state: CityState, resident: number, index: number): number {
  return (drawnBits(state, resident, index) >>> 0) / HASH_RANGE;
}

/** Whether that draw is under `share`: for who asks every frame, since a fraction returned from a call that is not inlined is boxed. */
export function isDrawnUnder(state: CityState, resident: number, index: number, share: number): boolean {
  return (drawnBits(state, resident, index) >>> 0) / HASH_RANGE < share;
}

/** The time `resident` spends where she is at `tick`, a stay or the wait for her bus, or on foot between two doors, into `stay`; false when she rides. */
function findStay(state: CityState, resident: number, tick: number): boolean {
  const arrive = intAt(state, resident, RESIDENT_INT.arriveTick);
  stay.isWalk = false;
  if (tick >= arrive) {
    stay.from = arrive;
    stay.until = intAt(state, resident, RESIDENT_INT.nextDecisionTick);
    return tick < stay.until;
  }
  const leaves = intAt(state, resident, RESIDENT_INT.driveLeaveTick);
  if (leaves === NEVER_TICK) {
    stay.from = intAt(state, resident, RESIDENT_INT.departTick);
    stay.until = arrive;
    stay.isWalk = true;
    return tick >= stay.from;
  }
  if (!goesByBus(state, resident)) return false;
  const metres = state.pathDistance[resident * MAX_PATH_NODES + intAt(state, resident, RESIDENT_INT.driveFirst)]!;
  stay.from = intAt(state, resident, RESIDENT_INT.departTick) + Math.ceil((metres / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.speed]!) * DECISION_HZ);
  stay.until = leaves;
  return tick >= stay.from && tick < stay.until;
}

/** How likely each pastime is for `resident` in a round that begins at `tick`, into `weights`: her years, her traits, how tired and how strained she is, the hour, the drink in her and whether she is out of doors. */
function weigh(state: CityState, resident: number, tick: number): void {
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  const hour = hourOfDay(tick, state.startHour);
  if (stay.isWalk) {
    weights.fill(0);
    weights[PASTIME.none] = 1;
    weights[PASTIME.watch] = age < PHONE_AGE ? 0 : 0.2 * traitOf(state, resident, TRAIT.discipline);
    weights[PASTIME.shiver] = isHourIn(hour, COLD_HOURS[0], COLD_HOURS[1]) ? 0.7 : 0;
    weights[PASTIME.sweat] = isHourIn(hour, HOT_HOURS[0], HOT_HOURS[1]) ? 0.5 : 0;
    return;
  }
  const purpose = intAt(state, resident, RESIDENT_INT.legPurpose);
  const isOut = isOutOfDoors(state, resident) || tick < intAt(state, resident, RESIDENT_INT.arriveTick);
  const atWork = purpose === NEED.work;
  const phoneShare = age < PHONE_AGE ? 0 : (age >= OLD_AGE ? 0.35 : age < TEEN_AGE + 7 ? 1.5 : 1) * (atWork ? 0.3 : 1);
  const sociable = traitOf(state, resident, TRAIT.sociability);
  const strain = stressOf(state, resident, tick);
  workOutNeeds(state, resident, tick, needs);
  // The strained do not stand still, and look at their phones; the tired stretch.
  weights[PASTIME.none] = 0.9 - 0.6 * strain;
  weights[PASTIME.call] = phoneShare * (0.1 + 0.25 * sociable);
  weights[PASTIME.screen] = phoneShare * (0.7 + 0.5 * traitOf(state, resident, TRAIT.neuroticism) + 0.6 * strain);
  weights[PASTIME.pockets] = 0.6 * (1.3 - traitOf(state, resident, TRAIT.discipline));
  weights[PASTIME.stretch] = (isHourIn(hour, MORNING_HOURS[0], MORNING_HOURS[1]) || atWork ? 0.45 : 0.12) + 0.8 * needs[NEED.rest]! ** 2;
  weights[PASTIME.watch] = age < PHONE_AGE ? 0 : 0.15 + 0.6 * traitOf(state, resident, TRAIT.discipline) * (isOut ? 1 : 0.3);
  weights[PASTIME.shiver] = isOut && isHourIn(hour, COLD_HOURS[0], COLD_HOURS[1]) ? 1.6 : 0;
  weights[PASTIME.sweat] = isOut && isHourIn(hour, HOT_HOURS[0], HOT_HOURS[1]) ? 1.2 : 0;
  weights[PASTIME.sway] = drunkOf(state, resident, tick) >= UNSTEADY ? 6 : 0;
}

/** Whether whoever keeps `resident` company is with her: on their way together, or both where she is. */
function hasCompanyAt(state: CityState, resident: number, tick: number): boolean {
  const companion = intAt(state, resident, RESIDENT_INT.companion);
  return companion !== NO_PLACE && (tick < intAt(state, resident, RESIDENT_INT.arriveTick) || intAt(state, companion, RESIDENT_INT.arriveTick) <= tick);
}

function drawPastime(state: CityState, resident: number, begins: number): number {
  weigh(state, resident, begins);
  let total = 0;
  for (let kind = 0; kind < weights.length; kind++) total += weights[kind]!;
  let left = drawnFor(state, resident, begins) * total;
  for (let kind = 0; kind < weights.length; kind++) {
    left -= weights[kind]!;
    if (left < 0) return kind;
  }
  return PASTIME.none;
}

/** What `resident`, who stands, sits or walks with nothing else to do, does at `tick` (`PASTIME`), its first and last tick into `pastime`: from her rows and the clock alone. */
export function pastimeOf(state: CityState, resident: number, tick: number): number {
  if (!findStay(state, resident, tick) || KEEPS_STILL.has(intAt(state, resident, RESIDENT_INT.legPurpose)) || hasCompanyAt(state, resident, tick)) return PASTIME.none;
  const first = stay.from + SETTLES_TICKS + (resident % OWN_TICKS);
  if (tick < first) return PASTIME.none;
  const every = ROUND_TICKS + ((resident >> 1) % OWN_TICKS);
  const begins = first + Math.floor((tick - first) / every) * every;
  if (state.pastimeRound[resident] !== begins) {
    state.pastimeRound[resident] = begins;
    // Asked once a round: `isAsleep` keeps how late it is for one tick, and everybody's round begins at another.
    state.pastimeDrawn[resident] = isAsleep(state, resident, begins) ? PASTIME.none : drawPastime(state, resident, begins);
  }
  const drawn = state.pastimeDrawn[resident]!;
  pastime.from = begins;
  pastime.until = begins + PASTIMES[drawn]!.ticks;
  return tick < pastime.until && pastime.until <= stay.until - SETTLES_TICKS ? drawn : PASTIME.none;
}

/** `resident`, whom `out` has standing about or walking, in the middle of a stretch or a look at her watch, if that is what she does now. */
export function readFidget(state: CityState, resident: number, seconds: number, out: ActivityReading): void {
  const { activity } = PASTIMES[pastimeOf(state, resident, Math.floor(seconds * DECISION_HZ))]!;
  if (activity === ACTIVITY.none) return;
  out.code = activity;
  out.sinceSeconds = seconds - pastime.from / DECISION_HZ;
  out.leftSeconds = pastime.until / DECISION_HZ - seconds;
}
