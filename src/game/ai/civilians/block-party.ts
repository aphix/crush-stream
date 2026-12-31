import { newWeather, weatherAt } from "../../world/openworld/weather.ts";
import { DAYS_PER_WEEK, HOURS_PER_GAME_DAY, MINUTES_PER_GAME_HOUR, SATURDAY, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { dayOf } from "./civilian-clock.ts";

/** The neighbors' party in the street: on a dry afternoon of the weekend, Saturday if they can. Ticks of the city. */
export type BlockParty = { from: number; until: number };
type Clock = { readonly seed: number; readonly startHour: number; readonly startWeekday: number };

/** The hours it may begin at, the best liked first, and when it is over at the latest: one of the weekend's, and one a player called, when people are back from work and before the trash truck comes through that street. How long it lasts at least. */
type Hours = { readonly begins: readonly number[]; readonly latest: number };
const WEEKEND: Hours = { begins: [15, 14, 16, 13, 17, 12], latest: 20 };
const CALLED: Hours = { begins: [17, 16], latest: 20 };
const LEAST_HOURS = 3;
/** A player calls one a week. */
const CALL_EVERY = DAYS_PER_WEEK * HOURS_PER_GAME_DAY * TICKS_PER_GAME_HOUR;
/** The neighbors look at the sky every this many game minutes of it: no rain to speak of, no ice, and no cold (`Weather.cold`) to stand about in as it begins. */
const LOOK_EVERY = 10;
const DRY = { rain: 0.02, ice: 0.3, cold: 0.6 } as const;
/** No car drives in from this long (game minutes) before it: one that stood at the light still goes through, and the slowest seen was out 74 later, before the barriers stand. The barriers go up this long before. Once it is over there is this long to clear the street. */
const SHUT_BEFORE = 120;
const BARRIERS_BEFORE = 30;
const CLEARED_AFTER = 20;

const sky = newWeather();

/** Whether game hour `hour` of day `day` is fit for it: by the weather the city has of itself, not by one picked by hand. */
function isDryHour({ seed }: Clock, day: number, hour: number, isFirst: boolean): boolean {
  const from = (day * HOURS_PER_GAME_DAY + hour) * MINUTES_PER_GAME_HOUR;
  for (let minute = 0; minute <= MINUTES_PER_GAME_HOUR; minute += LOOK_EVERY) {
    const { rain, ice, cold } = weatherAt(seed, from + minute, "auto", sky);
    if (rain > DRY.rain || ice > DRY.ice || (isFirst && minute === 0 && cold > DRY.cold)) return false;
  }
  return true;
}

function partyOfDay(city: Clock, day: number, { begins: all, latest } = WEEKEND): BlockParty | null {
  for (const begins of all) {
    let hours = 0;
    while (begins + hours < latest && isDryHour(city, day, begins + hours, hours === 0)) hours++;
    if (hours < LEAST_HOURS) continue;
    const from = (day * HOURS_PER_GAME_DAY + begins - city.startHour) * TICKS_PER_GAME_HOUR;
    return { from, until: from + hours * TICKS_PER_GAME_HOUR };
  }
  return null;
}

/** The party of the weekend whose Saturday is game day `saturday`; null when neither day has three dry hours. */
function partyOfWeekend(city: Clock, saturday: number): BlockParty | null {
  return partyOfDay(city, saturday) ?? partyOfDay(city, saturday + 1);
}

/** The weekends' parties, each worked out once: everybody in the street asks every tick. */
export class PartyCalendar {
  private readonly city: Clock;
  private saturday = NaN;
  private party: BlockParty | null = null;
  /** When a player last called one, -1 for never: the one thing of all this the city is told. */
  calledTick = -1;
  private calledFor = -1;
  private called: BlockParty | null = null;

  /** Only these of `city`: it is a field of the city's own. */
  constructor({ seed, startHour, startWeekday }: Clock) {
    this.city = { seed, startHour, startWeekday };
  }

  /** The party that goes on at `tick` or comes next, of the week `tick` is in and the one a player called; once they are over, the weekend's; null: none. */
  ofWeek(tick: number): BlockParty | null {
    const weekends = this.weekendOf(tick);
    const { calledTick } = this;
    if (calledTick < 0 || tick < calledTick) return weekends;
    if (calledTick !== this.calledFor) {
      this.calledFor = calledTick;
      this.called = this.nextDryEvening(calledTick);
    }
    const { called } = this;
    if (called === null || isCleared(called, tick)) return weekends;
    return weekends === null || isCleared(weekends, tick) || called.from < weekends.from ? called : weekends;
  }

  /** The party there would be if a player called one at `tick`; null when he has had his for this week, or no evening of the next days is dry. */
  ifCalled(tick: number): BlockParty | null {
    return this.calledTick >= 0 && tick - this.calledTick < CALL_EVERY ? null : this.nextDryEvening(tick);
  }

  /** A player calls one at `tick`. */
  call(tick: number): void {
    if (this.ifCalled(tick) !== null) this.calledTick = tick;
  }

  /** The party on the first dry evening of the six after `tick`'s day, but for days that have one. */
  private nextDryEvening(tick: number): BlockParty | null {
    const { city } = this;
    const today = dayOf(tick, city.startHour);
    for (let day = today + 1; day < today + DAYS_PER_WEEK; day++) {
      const party = partyOfDay(city, day, CALLED);
      if (party === null) continue;
      const weekends = partyOfWeekend(city, this.saturdayOf(day));
      if (weekends === null || dayOf(weekends.from, city.startHour) !== day) return party;
    }
    return null;
  }

  private saturdayOf(day: number): number {
    return day - ((day + this.city.startWeekday) % DAYS_PER_WEEK) + SATURDAY;
  }

  /** The party of the weekend of the week `tick` is in. */
  private weekendOf(tick: number): BlockParty | null {
    const saturday = this.saturdayOf(dayOf(tick, this.city.startHour));
    if (saturday !== this.saturday) {
      this.saturday = saturday;
      this.party = partyOfWeekend(this.city, saturday);
    }
    return this.party;
  }
}

const within = ({ from, until }: BlockParty, tick: number, before: number, after: number): boolean => tick >= from - before * TICKS_PER_GAME_MINUTE && tick < until + after * TICKS_PER_GAME_MINUTE;

/** Whether its street is open again at `tick`. */
const isCleared = ({ until }: BlockParty, tick: number): boolean => tick >= until + CLEARED_AFTER * TICKS_PER_GAME_MINUTE;

/** Whether it goes on at `tick`. */
export const isPartyOn = (party: BlockParty, tick: number): boolean => within(party, tick, 0, 0);

/** Whether nobody is to drive into its street at `tick`. */
export const isStreetShut = (party: BlockParty, tick: number): boolean => within(party, tick, SHUT_BEFORE, CLEARED_AFTER);

/** Whether the barriers are to stand across the ends of its street at `tick`. */
export const areBarriersUp = (party: BlockParty, tick: number): boolean => within(party, tick, BARRIERS_BEFORE, 0);
