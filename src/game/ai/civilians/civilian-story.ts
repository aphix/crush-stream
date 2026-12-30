import { BLOCK_OF_DAY, CAST, type CastMember } from "./civilian-cast.ts";
import { BLOCK_COUNT, BLOCK_DAY_STEP, DAYS_PER_WEEK, MINUTES_PER_GAME_HOUR, NO_PLACE, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import type { MapIndex } from "./civilian-map-index.ts";
import type { CityState } from "./civilian-state.ts";

/** Marks an appointment whose place is the day's block, not one named place. */
export const BLOCK_OF_DAY_PLACE = -2;

export type ResolvedAppointment = { purpose: number; place: number; minuteOfDay: number; weekday: number; dwellMinutes: number };
export type ResolvedMember = { member: CastMember; home: number; workplace: number; appointments: readonly ResolvedAppointment[] };

/** The next appointment a walker is to keep: the leg's purpose, the place, the tick it ends at the place and how long it stays. */
export type AppointmentSlot = { purpose: number; place: number; arriveTick: number; dwellTicks: number };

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

/** The weekday (Monday 0) of a game day. */
export function weekdayOf(state: CityState, day: number): number {
  return (day + state.startWeekday) % DAYS_PER_WEEK;
}
