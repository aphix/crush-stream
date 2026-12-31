import { newWeather, weatherAt } from "../../world/openworld/weather.ts";
import { PARTY_STREETS } from "../../world/openworld/party-street.ts";
import { DAYS_PER_WEEK, HOURS_PER_GAME_DAY, MINUTES_PER_GAME_HOUR, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { dayOf } from "./civilian-clock.ts";
import type { CityState } from "./civilian-state.ts";

/** The neighbors' party in the street: on a dry afternoon of the weekend, Saturday if they can. Ticks of the city; `street` is one of `PARTY_STREETS`. */
export type BlockParty = { street: number; from: number; until: number };
type Clock = Pick<CityState, "seed" | "startHour" | "startWeekday">;

/** Its weekday, Monday being 0 (`weekdayOf`). */
const SATURDAY = 5;
/** The hours it may begin at, the best liked first, how long it lasts at least, and when it is over at the latest. */
const BEGINS: readonly number[] = [15, 14, 16, 13, 17, 12];
const LEAST_HOURS = 3;
const LATEST_HOUR = 20;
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

function partyOfDay(city: Clock, day: number, street: number): BlockParty | null {
  for (const begins of BEGINS) {
    let hours = 0;
    while (begins + hours < LATEST_HOUR && isDryHour(city, day, begins + hours, hours === 0)) hours++;
    if (hours < LEAST_HOURS) continue;
    const from = (day * HOURS_PER_GAME_DAY + begins - city.startHour) * TICKS_PER_GAME_HOUR;
    return { street, from, until: from + hours * TICKS_PER_GAME_HOUR };
  }
  return null;
}

/** The party of the weekend whose Saturday is game day `saturday`; null when neither day has three dry hours. */
function partyOfWeekend(city: Clock, saturday: number): BlockParty | null {
  const week = Math.floor(saturday / DAYS_PER_WEEK);
  const street = ((week % PARTY_STREETS) + PARTY_STREETS) % PARTY_STREETS;
  return partyOfDay(city, saturday, street) ?? partyOfDay(city, saturday + 1, street);
}

/** The weekends' parties, each worked out once: everybody in the street asks every tick. */
export class PartyCalendar {
  private readonly city: Clock;
  private saturday = NaN;
  private party: BlockParty | null = null;

  constructor(city: Clock) {
    this.city = city;
  }

  /** The party of the week `tick` is in, over or still to come; null: none this week. */
  ofWeek(tick: number): BlockParty | null {
    const day = dayOf(tick, this.city.startHour);
    const saturday = day - ((day + this.city.startWeekday) % DAYS_PER_WEEK) + SATURDAY;
    if (saturday !== this.saturday) {
      this.saturday = saturday;
      this.party = partyOfWeekend(this.city, saturday);
    }
    return this.party;
  }
}

const within = ({ from, until }: BlockParty, tick: number, before: number, after: number): boolean => tick >= from - before * TICKS_PER_GAME_MINUTE && tick < until + after * TICKS_PER_GAME_MINUTE;

/** Whether nobody is to drive into its street at `tick`. */
export const isStreetShut = (party: BlockParty, tick: number): boolean => within(party, tick, SHUT_BEFORE, CLEARED_AFTER);

/** Whether the barriers are to stand across the ends of its street at `tick`. */
export const areBarriersUp = (party: BlockParty, tick: number): boolean => within(party, tick, BARRIERS_BEFORE, 0);
