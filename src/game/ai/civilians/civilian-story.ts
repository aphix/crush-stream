import { ADULT_AGE } from "./civilian-ages.ts";
import { BLOCK_OF_DAY, CAST, type CastMember } from "./civilian-cast.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  BLOCK_COUNT,
  BLOCK_DAY_STEP,
  DAYS_PER_WEEK,
  FRIDAY,
  HOURS_PER_GAME_DAY,
  MINUTES_PER_GAME_DAY,
  MINUTES_PER_GAME_HOUR,
  NO_PLACE,
  PURPOSE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  STREAM,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import type { MapIndex } from "./civilian-map-index.ts";
import { learnsOf, roleOf, STAGE, tells } from "./civilian-roles.ts";
import { ageOf, isNamed, type CityState } from "./civilian-state.ts";
import { isRadioDark } from "./feed-signs.ts";

/** Marks an appointment whose place is the day's block, not one named place. */
const BLOCK_OF_DAY_PLACE = -2;

type ResolvedAppointment = { purpose: number; place: number; minuteOfDay: number; weekday: number; dwellMinutes: number };
export type ResolvedMember = { member: CastMember; home: number; workplace: number; appointments: readonly ResolvedAppointment[] };

/** The next appointment a walker is to keep: the leg's purpose, the place, the tick it ends at the place and how long it stays. */
type AppointmentSlot = { purpose: number; place: number; arriveTick: number; dwellTicks: number };

export function newAppointmentSlot(): AppointmentSlot {
  return { purpose: 0, place: NO_PLACE, arriveTick: 0, dwellTicks: 0 };
}

/** The cast whose home the map has (a missing home drops the person); a story whose place is missing is skipped, not an error. */
export function resolveCast(index: MapIndex): ResolvedMember[] {
  const resolved: ResolvedMember[] = [];
  for (const member of CAST) {
    const home = index.placeByName.get(member.home);
    if (home === undefined) continue;
    const appointments: ResolvedAppointment[] = [];
    for (const appointment of member.appointments) {
      const place = appointment.place === BLOCK_OF_DAY ? BLOCK_OF_DAY_PLACE : index.placeByName.get(appointment.place);
      if (place === undefined) continue;
      appointments.push({ purpose: appointment.purpose, place, minuteOfDay: appointment.hour * MINUTES_PER_GAME_HOUR + appointment.minute, weekday: appointment.weekday ?? -1, dwellMinutes: appointment.dwellMinutes });
    }
    appointments.sort((first, second) => first.minuteOfDay - second.minuteOfDay);
    resolved.push({ member, home, workplace: member.workplace === null ? NO_PLACE : (index.placeByName.get(member.workplace) ?? NO_PLACE), appointments });
  }
  return resolved;
}

/** The places the named residents live at: a newcomer or a mover does not take a room there. */
export function castHomesOf(cast: readonly ResolvedMember[]): ReadonlySet<number> {
  return new Set(cast.map((resolved) => resolved.home));
}

/** The block (0-8) a flyer-poster walks on a game day: a step of `BLOCK_DAY_STEP` blocks from a seeded start, so no two days in a row share one. */
export function blockOfDay(seed: number, day: number): number {
  const start = Math.floor(residentDraws(seed, 0, STREAM.block, 0)() * BLOCK_COUNT);
  return (start + day * BLOCK_DAY_STEP) % BLOCK_COUNT;
}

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

/** The weekday (Monday 0) of a game day. */
export function weekdayOf(state: CityState, day: number): number {
  return (day + state.startWeekday) % DAYS_PER_WEEK;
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

/** A pupil has lessons of the school's in these hours of a weekday: a story waits for the weekend. */
const SCHOOL_HOURS = [8, 16] as const;
/** Whoever is late still joins an appointment in the first part of it, this share of its stay. */
const LATE_SHARE = 1 / 3;
/** What is told from this hour on goes with the night it leads into. */
const EVE_HOUR = 20;

/** Whether `resident` has no part in story `role`'s appointment at `minuteOfDay` of game day `day`, which begins at `tick`. */
function isLeftOut(state: CityState, resident: number, role: number, { purpose, weekday, minuteOfDay }: ResolvedAppointment, day: number, tick: number): boolean {
  if (purpose === PURPOSE.midnightShow && isRadioDark(state, tick)) return true;
  const hour = minuteOfDay / MINUTES_PER_GAME_HOUR;
  if (!isNamed(state, resident) && weekdayOf(state, day) <= FRIDAY && hour >= SCHOOL_HOURS[0] && hour < SCHOOL_HOURS[1] && ageOf(state, resident, day) < ADULT_AGE) return true;
  if (learnsOf(state, resident) !== role) return !tells(state, resident, role);
  // Every other day, until it is hers alone or nearly hers.
  return weekday === -1 && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.stage] === STAGE.learning && (day + (hour >= EVE_HOUR ? 1 : 0) + resident) % 2 === 0;
}

function nextOfStory(state: CityState, resident: number, role: number, afterTick: number, slot: AppointmentSlot): boolean {
  const member = state.cast[role]!;
  const keptTick = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.storyTick]!;
  const firstDay = dayOf(Math.max(afterTick, 0), state.startHour);
  for (let dayStep = 0; dayStep <= DAYS_PER_WEEK; dayStep++) {
    const day = firstDay + dayStep;
    const weekday = weekdayOf(state, day);
    for (let at = 0; at < member.appointments.length; at++) {
      const appointment = member.appointments[at]!;
      if (appointment.weekday !== -1 && appointment.weekday !== weekday) continue;
      const arriveTick = (day * MINUTES_PER_GAME_DAY + appointment.minuteOfDay) * TICKS_PER_GAME_MINUTE - state.startHour * TICKS_PER_GAME_HOUR;
      const dwellTicks = appointment.dwellMinutes * TICKS_PER_GAME_MINUTE;
      if (arriveTick <= keptTick || arriveTick + LATE_SHARE * dwellTicks <= afterTick || isLeftOut(state, resident, role, appointment, day, arriveTick)) continue;
      const place = appointment.place === BLOCK_OF_DAY_PLACE ? placeOnBlockOfDay(state, day, at, arriveTick, dwellTicks) : appointment.place;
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
