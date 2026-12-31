import { BLOCK_OF_DAY, CAST, OWN_HOME, STORIES, type CastMember, type Story } from "./civilian-cast.ts";
import { BLOCK_COUNT, BLOCK_DAY_STEP, DAYS_PER_WEEK, MINUTES_PER_GAME_HOUR, NO_PLACE, STREAM } from "./civilian-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import type { MapIndex } from "./civilian-map-index.ts";
import type { CityState } from "./civilian-state.ts";

/** Marks an appointment whose place is the day's block, not one named place. */
export const BLOCK_OF_DAY_PLACE = -2;
/** The place of a story, or of an appointment, that is told at the home of whoever has it. */
export const OWN_HOME_PLACE = -3;

/** The place called `name`, one of the two that move with the day or the person among them; undefined where the map has none. */
function placeCalled(index: MapIndex, name: string): number | undefined {
  return name === BLOCK_OF_DAY ? BLOCK_OF_DAY_PLACE : name === OWN_HOME ? OWN_HOME_PLACE : index.placeByName.get(name);
}

export type ResolvedAppointment = { purpose: number; place: number; minuteOfDay: number; weekday: number; dwellMinutes: number };
export type ResolvedStory<Member extends Story = Story> = { member: Member; home: number; workplace: number; appointments: readonly ResolvedAppointment[] };
export type ResolvedMember = ResolvedStory<CastMember>;

/** The next appointment a walker is to keep: the leg's purpose, the place, the tick it ends at the place and how long it stays. */
export type AppointmentSlot = { purpose: number; place: number; arriveTick: number; dwellTicks: number };

export function newAppointmentSlot(): AppointmentSlot {
  return { purpose: 0, place: NO_PLACE, arriveTick: 0, dwellTicks: 0 };
}

/** Those of `members` whose home the map has; an appointment whose place is missing is skipped, not an error. */
function resolved<Member extends Story>(members: readonly Member[], index: MapIndex, workplaceOf: (member: Member) => string | null): ResolvedStory<Member>[] {
  const out: ResolvedStory<Member>[] = [];
  for (const member of members) {
    const home = placeCalled(index, member.home);
    if (home === undefined) continue;
    const appointments: ResolvedAppointment[] = [];
    for (const appointment of member.appointments) {
      const place = placeCalled(index, appointment.place);
      if (place === undefined) continue;
      appointments.push({ purpose: appointment.purpose, place, minuteOfDay: appointment.hour * MINUTES_PER_GAME_HOUR + appointment.minute, weekday: appointment.weekday ?? -1, dwellMinutes: appointment.dwellMinutes });
    }
    appointments.sort((first, second) => first.minuteOfDay - second.minuteOfDay);
    out.push({ member, home, workplace: index.placeByName.get(workplaceOf(member) ?? "") ?? NO_PLACE, appointments });
  }
  return out;
}

/** The cast whose home the map has: a missing home drops the person. */
export function resolveCast(index: MapIndex): ResolvedMember[] {
  return resolved(CAST, index, ({ workplace }) => workplace);
}

/** Every story of a city by its number: the cast's own, then those that have nobody of their own. */
export function storiesOf(cast: readonly ResolvedMember[], index: MapIndex): readonly ResolvedStory[] {
  return [...cast, ...resolved(STORIES, index, () => null)];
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
