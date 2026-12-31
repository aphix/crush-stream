import { sinCosAt } from "../../kernel/physics-core.js";
import { ACTIVITY, ACTIVITY_SECONDS } from "./civilian-activity.ts";
import { dayOf, hourOfDay, ticksIntoHour } from "./civilian-clock.ts";
import { DECISION_HZ, FRIDAY, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import type { ActivityReading } from "./society-activity.ts";
import { walkOverTicks } from "./society-aisle.ts";
import { isTooWetToPlay } from "./society-rain.ts";

/**
 * Two who play catch, as they are drawn: from the pair of spots they hold in the open (`OPEN_AIR.pair`) each walks back until they are a throw apart, the ball goes to and fro between them, and before they leave they come together
 * again. All of it is read from their rows and the clock, so every machine sees the same throw.
 */

/** Each stands a moment, turns, walks this far (m) back from the spot over this long (s), and turns to the other again; they end up 6 m apart. */
const STANDS = 1.6;
const TURNS = 0.35;
const BACK_METRES = 2.55;
const BACK_SECONDS = 2.2;
/** The ball is thrown first this long (s) after they began, and then every so often: both have come to where they play by then. */
const FIRST_THROW = 8;
const THROW_EVERY = 2.6;
/** It leaves the hand this long (s) into a throw and is in the air this long; the other's hands are up for it this much sooner. */
const LEAVES_HAND = 0.42;
const IN_THE_AIR = 0.8;
const HANDS_UP = 0.4;

/** What `ActivityReading.ball` is with no ball to be seen. */
export const NO_BALL = -1;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Children play from this hour on, on a school day and on a day off. */
const PLAY_FROM = { schoolDay: 15, dayOff: 10 } as const;
/** The street lamps are half lit at this hour (`day-cycle.ts`): time to go home. */
const LAMPS_HOUR = 18.6;
/** Nobody comes for less than this, and nobody plays longer than the most; they stop up to this long before the lamps. */
export const LEAST_PLAY_TICKS = 30 * TICKS_PER_GAME_MINUTE;
const MOST_PLAY_TICKS = 2 * TICKS_PER_GAME_HOUR;
const STOPS_EARLY_TICKS = 15 * TICKS_PER_GAME_MINUTE;
export const STAYS_LATE_TICKS = 2 * TICKS_PER_GAME_HOUR;

/** The tick the street lamps come on on the day of `tick`. */
export function lampsTick(state: CityState, tick: number): number {
  return tick - ticksIntoHour(tick, state.startHour) + Math.round((LAMPS_HOUR - hourOfDay(tick, state.startHour)) * TICKS_PER_GAME_HOUR);
}

/** Whether children may be out playing at `tick`: after school, or from the morning on a day off, till the lamps come on. */
export function isPlayTime(state: CityState, tick: number): boolean {
  const from = weekdayOf(state, dayOf(tick, state.startHour)) > FRIDAY ? PLAY_FROM.dayOff : PLAY_FROM.schoolDay;
  return hourOfDay(tick, state.startHour) >= from && tick + LEAST_PLAY_TICKS <= lampsTick(state, tick);
}

/** Whether two more can play catch at `place` at `tick`: it is not shut, no more than a light rain falls, and a pair of its spots is free. */
export function canPlayAt(state: CityState, place: number, tick: number): boolean {
  if (state.closedUntilTick[place]! > tick || isTooWetToPlay(state, tick)) return false;
  const first = state.venues.seatBase[place]!;
  for (let spot = 0; spot < state.venues.seatCount[place]!; spot += 2) if (state.seatOwner[first + spot] === NO_PLACE && state.seatOwner[first + spot + 1] === NO_PLACE) return true;
  return false;
}

/** How long (ticks) a game begun at `tick` goes on by the unit draw `unit`: till shortly before the lamps come on, or `late`, well after, unless somebody comes for them. */
export function playTicks(state: CityState, tick: number, unit: number, late: boolean): number {
  const lamps = lampsTick(state, tick) - tick;
  if (late && lamps <= MOST_PLAY_TICKS) return lamps + STAYS_LATE_TICKS;
  return Math.max(LEAST_PLAY_TICKS, Math.min(MOST_PLAY_TICKS, lamps - Math.round(STOPS_EARLY_TICKS * unit)));
}

/** Whoever plays catch with `resident` from the other spot of the pair `spot` of `place`, `NO_PLACE` for nobody. */
function playsWith(state: CityState, resident: number, place: number, spot: number): number {
  const other = state.seatOwner[state.venues.seatBase[place]! + (spot ^ 1)]!;
  if (other === NO_PLACE || intAt(state, resident, RESIDENT_INT.companion) !== other) return NO_PLACE;
  return intAt(state, other, RESIDENT_INT.legPurpose) === PURPOSE.playCatch && intAt(state, other, RESIDENT_INT.place) === place ? other : NO_PLACE;
}

/** The way she faces in, its [sin, cos] out (`sinCosAt`). */
const faces = new Float64Array(2);

/** `resident`, whom `out` has standing on `spot` of `place` to play catch there: where she is by now, and what she does with the ball. */
export function readCatch(state: CityState, resident: number, place: number, spot: number, out: ActivityReading): void {
  const other = playsWith(state, resident, place, spot);
  // Alone she is back on her spot a tick early: when the other goes at the end of the game, that tick is all she has left.
  const ends = other === NO_PLACE ? intAt(state, resident, RESIDENT_INT.nextDecisionTick) - 1 : Math.min(intAt(state, resident, RESIDENT_INT.nextDecisionTick), intAt(state, other, RESIDENT_INT.nextDecisionTick));
  // The other has just left: she stands where she is till she goes too.
  if (other === NO_PLACE && intAt(state, resident, RESIDENT_INT.nextDecisionTick) - intAt(state, resident, RESIDENT_INT.arriveTick) < LEAST_PLAY_TICKS) return;
  // By her own clock at the spot, so she goes on from where she is when the other is knocked down or called away.
  const since = out.sinceSeconds - STANDS;
  const left = ends / DECISION_HZ - out.clock;
  if (since < 0) return;
  const goes = Math.min(1, Math.max(0, since - TURNS) / BACK_SECONDS);
  const stays = Math.min(1, Math.max(0, left) / BACK_SECONDS);
  const back = BACK_METRES * Math.min(goes, stays);
  faces[0] = out.yaw;
  sinCosAt(faces, 0);
  out.x -= back * faces[0]!;
  out.z -= back * faces[1]!;
  if (goes < 1) {
    const turned = Math.min(1, since / TURNS);
    out.yaw += Math.PI * turned;
    out.code = ACTIVITY.none;
    out.speed = turned < 1 ? 0 : BACK_METRES / BACK_SECONDS;
    out.walked = back;
    return;
  }
  if (stays < 1) {
    out.code = ACTIVITY.none;
    out.speed = BACK_METRES / BACK_SECONDS;
    out.walked = BACK_METRES - back;
    return;
  }
  const turnedBack = Math.min(1, (since - TURNS - BACK_SECONDS) / TURNS);
  if (turnedBack < 1) out.yaw += Math.PI * (1 - turnedBack);
  out.code = ACTIVITY.awaitBall;
  out.partner = other;
  if (other !== NO_PLACE) throwAbout(state, resident, other, ends, out);
}

/** How many ticks later than `FIRST_THROW` after their game began the first ball is thrown: whoever changed to the spot beside the other for it has come there by then, and out from it. */
function comeOverTicks(state: CityState, resident: number, other: number): number {
  const place = intAt(state, resident, RESIDENT_INT.place);
  return Math.max(walkOverTicks(state, resident, place), walkOverTicks(state, other, place));
}

/** The ball between `resident` and `other`, whose game ends at tick `ends`: whoever has the lower number throws first. A throw that would not come down before they walk in is not thrown. */
function throwAbout(state: CityState, resident: number, other: number, ends: number, out: ActivityReading): void {
  const first = FIRST_THROW + comeOverTicks(state, resident, other) / DECISION_HZ;
  const since = out.clock - intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ - first;
  const lasts = (ends - intAt(state, resident, RESIDENT_INT.arriveTick)) / DECISION_HZ - first - BACK_SECONDS;
  const throws = Math.max(0, Math.floor(lasts / THROW_EVERY));
  const at = Math.floor(since / THROW_EVERY);
  const isFirst = resident < other;
  // Before the first throw and after the last the ball is with whoever would throw next.
  if (at < 0 || at >= throws) {
    out.ball = ((at < 0 ? 0 : throws) % 2 === 0) === isFirst ? 0 : NO_BALL;
    return;
  }
  const into = since - at * THROW_EVERY;
  if ((at % 2 === 0) === isFirst) {
    if (into < ACTIVITY_SECONDS.throwBall) {
      out.code = ACTIVITY.throwBall;
      out.sinceSeconds = into;
      out.leftSeconds = ACTIVITY_SECONDS.throwBall - into;
    }
    const flown = (into - LEAVES_HAND) / IN_THE_AIR;
    out.ball = flown < 0 ? 0 : flown < 1 ? Math.max(flown, 1e-6) : NO_BALL;
    return;
  }
  const caught = into - LEAVES_HAND - IN_THE_AIR;
  if (caught >= -HANDS_UP && caught + HANDS_UP < ACTIVITY_SECONDS.catchBall) {
    out.code = ACTIVITY.catchBall;
    out.sinceSeconds = caught + HANDS_UP;
    out.leftSeconds = ACTIVITY_SECONDS.catchBall - (caught + HANDS_UP);
  }
  out.ball = caught < 0 ? NO_BALL : 0;
}
