import { WEATHER_CHOICES, newWeather, weatherAt } from "../../world/openworld/weather.ts";
import type { ServiceCity, TruckClock } from "./city-transit.ts";
import { DAYS_PER_WEEK, HOURS_PER_GAME_DAY, LEAST_RAIN, MINUTES_PER_GAME_HOUR } from "./civilian-constants.ts";

/** Which of its rounds the ice cream truck goes, by the weekday (Monday first). */
const ROUND_OF_WEEKDAY = [0, 1, 0, 1, 0, 1, 0] as const;
/** It is at its first stop, by the school, at the first of these hours, half an hour apart, from which it is dry and warm for `FAIR_HOURS`, five minutes before the bell if it can; with none it stays in. */
const EARLIEST = 15 - 5 / MINUTES_PER_GAME_HOUR;
const LATEST = 17.5;
const FAIR_HOURS = 2;
/** Its jingle is heard this long (crowd s, a game minute each) before it is due at a stop. */
export const HEARD_SECONDS = 110;
/** By this hour it is home, whatever is left of its round: its customers are in bed. */
const HOME_BY = 21;
/** The weather is looked at this often (game minutes), and it is no weather for ice cream from this cold on, or with ice on the street. It sets out with no more than a drop falling, and stays out until people go in from the rain. */
const LOOK_MINUTES = 5;
const TOO_COLD = 0.5;
const DROP = 0.05;
const MINUTES_PER_GAME_DAY = HOURS_PER_GAME_DAY * MINUTES_PER_GAME_HOUR;

const sky = newWeather();
type Outing = { seed: number; startHour: number; weather: number; day: number; from: number; until: number };
const unread = (): Outing => ({ seed: 0, startHour: 0, weather: -1, day: -1, from: Infinity, until: Infinity });
/** The even and the odd day last asked about, since late in the evening every step asks for today and for tomorrow: when (crowd s) the truck sets out, Infinity for not at all, and when the weather sends it home. */
const evenDay = unread();
const oddDay = unread();

function isFair(seed: number, weather: number, minute: number, wet: number): boolean {
  weatherAt(seed, minute, WEATHER_CHOICES[weather] ?? "auto", sky);
  return sky.cold < TOO_COLD && sky.rain < wet && sky.snow < DROP && sky.ice < DROP;
}

/** How many minutes on end from `minute` it is fair with less rain than `wet`, `most` at the most: up to the last dry look, so that the truck is gone before the first wet one. */
function fairFor(seed: number, weather: number, minute: number, most: number, wet: number): number {
  let fair = 0;
  while (fair < most && isFair(seed, weather, minute + fair, wet)) fair += LOOK_MINUTES;
  return fair < most ? fair - LOOK_MINUTES : most;
}

function outingOn({ seed, startHour, weather }: ServiceCity, day: number): Outing {
  const outing = (day & 1) === 0 ? evenDay : oddDay;
  if (outing.day === day && outing.weather === weather && outing.seed === seed && outing.startHour === startHour) return outing;
  Object.assign(outing, { seed, startHour, weather, day, from: Infinity, until: Infinity });
  for (let hour = EARLIEST; hour <= LATEST; hour += 0.5) {
    const minute = day * MINUTES_PER_GAME_DAY + hour * MINUTES_PER_GAME_HOUR;
    if (fairFor(seed, weather, minute, FAIR_HOURS * MINUTES_PER_GAME_HOUR, DROP) < FAIR_HOURS * MINUTES_PER_GAME_HOUR) continue;
    // A crowd second is a game minute.
    outing.from = Math.round(minute) - startHour * MINUTES_PER_GAME_HOUR;
    outing.until = minute - startHour * MINUTES_PER_GAME_HOUR + fairFor(seed, weather, minute, (HOME_BY - hour) * MINUTES_PER_GAME_HOUR, LEAST_RAIN);
    return outing;
  }
  return outing;
}

/** The ice cream truck's round at crowd second `seconds` into `out`, as `readTruck` reads the rubbish truck's; false while it is on none. By the clock and the weather alone, so every machine has it out at the same moment. */
export function readIceCream(city: ServiceCity, seconds: number, out: TruckClock): boolean {
  const { transit, startHour, startWeekday } = city;
  if (transit === null || transit.iceCream.length === 0) return false;
  const day = Math.floor((seconds / MINUTES_PER_GAME_HOUR + startHour) / HOURS_PER_GAME_DAY);
  const outing = outingOn(city, day);
  out.round = ROUND_OF_WEEKDAY[(((day + startWeekday) % DAYS_PER_WEEK) + DAYS_PER_WEEK) % DAYS_PER_WEEK]!;
  out.since = seconds - outing.from;
  return out.since >= 0 && seconds < outing.until && out.since < transit.iceCream[out.round]!.seconds;
}
