import { hypot2 } from "../../kernel/physics-core.js";
import { ADULT_AGE } from "./civilian-ages.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  BLOCK_COUNT,
  DAYS_PER_WEEK,
  DECISION_HZ,
  FRIDAY,
  HOURS_PER_GAME_DAY,
  MINUTES_PER_GAME_DAY,
  MINUTES_PER_GAME_HOUR,
  NO_PLACE,
  PURPOSE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { holderOf, learnsOf, roleOf, STAGE, tells } from "./civilian-roles.ts";
import { ageOf, isNamed, type CityState } from "./civilian-state.ts";
import { type AppointmentSlot, BLOCK_OF_DAY_PLACE, blockOfDay, newAppointmentSlot, OWN_HOME_PLACE, type ResolvedAppointment, weekdayOf } from "./civilian-story.ts";
import { isRadioDark } from "./feed-signs.ts";
import { isRainedOff } from "./society-rain.ts";

/** Whether `place` is within its hours from `fromTick` to `toTick`, ends included (both hours read). */
function openThrough(state: CityState, place: number, fromTick: number, toTick: number): boolean {
  const { hourWeight } = state.venues;
  return hourWeight[place * HOURS_PER_GAME_DAY + hourOfDay(fromTick, state.startHour)]! >= 1 && hourWeight[place * HOURS_PER_GAME_DAY + hourOfDay(toTick, state.startHour)]! >= 1;
}

/** The day's block's place for an appointment `sequence` from `arriveTick` for `dwellTicks`: the `sequence`th, else the next of the block open all that while (a shut one is no place to stand in), else the next block's. */
function placeOnBlockOfDay(state: CityState, day: number, sequence: number, arriveTick: number, dwellTicks: number): number {
  const block = blockOfDay(state.seed, day);
  for (let step = 0; step < BLOCK_COUNT; step++) {
    const places = state.index.placesOfBlock[(block + step) % BLOCK_COUNT]!;
    for (let at = 0; at < places.length; at++) {
      const place = places[(sequence + at) % places.length]!;
      if (openThrough(state, place, arriveTick, arriveTick + dwellTicks - 1)) return place;
    }
  }
  return NO_PLACE;
}

/** The appointment of the story she learns, while the one of her own is in the slot she asked with. */
const lesson = newAppointmentSlot();

/** Fills `slot` with the first appointment after `afterTick` of the story `resident` has or the one she learns, within the coming week; false when there is none. A pure function of the rows, the signs and the clock, so every peer keeps the same one. */
export function nextAppointment(state: CityState, resident: number, afterTick: number, slot: AppointmentSlot): boolean {
  const role = roleOf(state, resident);
  const learns = learnsOf(state, resident);
  const hasOwn = role !== NO_PLACE && nextOfStory(state, resident, role, afterTick, slot);
  if (learns === NO_PLACE || !nextOfStory(state, resident, learns, afterTick, lesson)) return hasOwn;
  if (!hasOwn || lesson.arriveTick < slot.arriveTick) Object.assign(slot, lesson);
  return true;
}

/** The appointment `isStorySoon` looks at. */
const soon = newAppointmentSlot();
/** Nobody goes along with others whose story has an appointment within this: an evening out takes six game hours and more, the walks with it. */
const STORY_CLEAR_TICKS = 8 * TICKS_PER_GAME_HOUR;
/** Whoever lives far from where it is told needs so many times the straight line more: home once and there once, by streets half as long again. */
const STORY_WAYS = 3;

/** Whether a story `resident` has or learns has an appointment too soon after `tick` for her to go along with anybody. */
export function isStorySoon(state: CityState, resident: number, tick: number): boolean {
  if (!nextAppointment(state, resident, tick, soon)) return false;
  const { placeX, placeZ } = state.index;
  const home = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!;
  const metres = home === NO_PLACE ? 0 : hypot2(placeX[soon.place]! - placeX[home]!, placeZ[soon.place]! - placeZ[home]!);
  const ways = (STORY_WAYS * metres * DECISION_HZ) / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  return soon.arriveTick < tick + STORY_CLEAR_TICKS + ways;
}

/** A pupil has lessons of the school's in these hours of a weekday: a story waits for the weekend. */
const SCHOOL_HOURS = [8, 16] as const;
/** Whoever is late still joins an appointment in the first part of it, this share of its stay. */
const LATE_SHARE = 1 / 3;
/** What is told from this hour on goes with the night it leads into. */
const EVE_HOUR = 20;

/** Whether `resident` has no part in story `role`'s appointment at `minuteOfDay` of game day `day`, which begins at `tick`. */
function isLeftOut(state: CityState, resident: number, role: number, { purpose, weekday, minuteOfDay }: ResolvedAppointment, day: number, tick: number): boolean {
  if (purpose === PURPOSE.midnightShow && isRadioDark(state, tick)) return true;
  if (isRainedOff(state, purpose, tick)) return true;
  const hour = minuteOfDay / MINUTES_PER_GAME_HOUR;
  if (!isNamed(state, resident) && weekdayOf(state, day) <= FRIDAY && hour >= SCHOOL_HOURS[0] && hour < SCHOOL_HOURS[1] && ageOf(state, resident, day) < ADULT_AGE) return true;
  if (learnsOf(state, resident) !== role) return !tells(state, resident, role);
  // Every other day, until it is hers alone or nearly hers.
  return weekday === -1 && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.stage] === STAGE.learning && (day + (hour >= EVE_HOUR ? 1 : 0) + resident) % 2 === 0;
}

/** The home a story told at its holder's own is told at: whoever learns it comes there, too. */
function homeOfStory(state: CityState, resident: number, role: number): number {
  const holder = roleOf(state, resident) === role ? resident : holderOf(state, role);
  return state.ints[(holder === NO_PLACE ? resident : holder) * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!;
}

function nextOfStory(state: CityState, resident: number, role: number, afterTick: number, slot: AppointmentSlot): boolean {
  const story = state.stories[role]!;
  const keptTick = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.storyTick]!;
  const firstDay = dayOf(Math.max(afterTick, 0), state.startHour);
  for (let dayStep = 0; dayStep <= DAYS_PER_WEEK; dayStep++) {
    const day = firstDay + dayStep;
    const weekday = weekdayOf(state, day);
    for (let at = 0; at < story.appointments.length; at++) {
      const appointment = story.appointments[at]!;
      if (appointment.weekday !== -1 && appointment.weekday !== weekday) continue;
      const arriveTick = (day * MINUTES_PER_GAME_DAY + appointment.minuteOfDay) * TICKS_PER_GAME_MINUTE - state.startHour * TICKS_PER_GAME_HOUR;
      const dwellTicks = appointment.dwellMinutes * TICKS_PER_GAME_MINUTE;
      if (arriveTick <= keptTick || arriveTick + LATE_SHARE * dwellTicks <= afterTick || isLeftOut(state, resident, role, appointment, day, arriveTick)) continue;
      const place =
        appointment.place === BLOCK_OF_DAY_PLACE
          ? placeOnBlockOfDay(state, day, at, arriveTick, dwellTicks)
          : appointment.place === OWN_HOME_PLACE
            ? homeOfStory(state, resident, role)
            : appointment.place;
      if (place === NO_PLACE) continue;
      slot.purpose = appointment.purpose;
      slot.place = place;
      slot.arriveTick = arriveTick;
      slot.dwellTicks = dwellTicks;
      return true;
    }
  }
  return false;
}
