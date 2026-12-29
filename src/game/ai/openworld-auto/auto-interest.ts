import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { EVENT_KIND, PURPOSE } from "../civilians/civilian-constants.ts";
import { MOOD } from "../civilians/civilian-names.ts";
import { ACTIVITY_INTEREST, AMBULANCE_INTEREST, COP_PATROL_INTEREST, COP_PURSUIT_INTEREST, COP_RUN_SPEED, DRIVER_BASE_INTEREST, DRIVER_FULL_SPEED, DRIVER_SPEED_INTEREST, DRIVER_STOPPED_SPEED, EVENT_HEIGHT, EVENT_WATCH, MOOD_INTEREST, PURPOSE_INTEREST, SIREN_INTEREST } from "./auto-constants.ts";

/** `by`, a table by name, as an array by the names' codes; 0 where it has no entry. */
function byCode<K extends string>(codes: Readonly<Record<K, number>>, by: Partial<Readonly<Record<K, number>>>): Float64Array {
  const names = Object.keys(codes) as K[];
  const out = new Float64Array(1 + Math.max(...names.map((name) => codes[name])));
  for (const name of names) out[codes[name]] = by[name] ?? 0;
  return out;
}

const OF_ACTIVITY = byCode(ACTIVITY, ACTIVITY_INTEREST);
const OF_MOOD = byCode(MOOD, MOOD_INTEREST);
const OF_PURPOSE = byCode(PURPOSE, PURPOSE_INTEREST);
const watched = Object.entries(EVENT_WATCH) as [keyof typeof EVENT_KIND, readonly [number, number]][];
const OF_EVENT = byCode(EVENT_KIND, Object.fromEntries(watched.map(([kind, [interest]]) => [kind, interest])));
const EVENT_TIME = byCode(EVENT_KIND, Object.fromEntries(watched.map(([kind, [, seconds]]) => [kind, seconds])));

/** How interesting what a civilian is doing is (0-1), by `ACTIVITY` code. */
export function activityInterest(activity: number): number {
  return OF_ACTIVITY[activity]!;
}

/** How interesting a mood is (0-1), by `MOOD` code. */
export function moodInterest(mood: number): number {
  return OF_MOOD[mood]!;
}

/** How interesting what a walk is for is (0-1), by `PURPOSE` code: 0 for one that says nothing of its walker. */
export function purposeInterest(purpose: number): number {
  return OF_PURPOSE[purpose]!;
}

/** An event `ageSeconds` after it began: the kind's own interest for its height, then falling to nothing at the end of its time; nothing before it began, or for a kind that names nobody to follow. */
export function eventInterest(kind: number, ageSeconds: number): number {
  const seconds = EVENT_TIME[kind]!;
  if (ageSeconds < 0 || ageSeconds >= seconds) return 0;
  return OF_EVENT[kind]! * Math.min(1, (1 - ageSeconds / seconds) / (1 - EVENT_HEIGHT));
}

/** The ambulance by `AMBULANCE` state: its call is the one on screen when it is out, nothing when it is not. */
export function ambulanceInterest(state: number): number {
  return AMBULANCE_INTEREST[state] ?? 0;
}

/** A foot cop: what he is doing, else at a run in pursuit and at a walk on his beat. */
export function copInterest(activity: number, speed: number): number {
  return Math.max(activityInterest(activity), speed >= COP_RUN_SPEED ? COP_PURSUIT_INTEREST : COP_PATROL_INTEREST);
}

/** A car with a driver: a patrol car with its siren lit is the hottest; a car on a trip is more to watch the faster it goes, and a stopped one is not. */
export function driverInterest(speed: number, sirens: boolean): number {
  if (sirens) return SIREN_INTEREST;
  if (speed < DRIVER_STOPPED_SPEED) return DRIVER_BASE_INTEREST / 2;
  return DRIVER_BASE_INTEREST + DRIVER_SPEED_INTEREST * Math.min(1, speed / DRIVER_FULL_SPEED);
}
