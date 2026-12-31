import { fallsFrozen, freezesWithin, newWeather, WEATHER_CHOICES, weatherAt } from "../../world/openworld/weather.ts";
import { gameTickOf } from "./civilian-clock.ts";
import { HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, MINUTES_PER_GAME_HOUR, NEED, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { EVENT_CODE, VISIT_BASE } from "./civilian-names.ts";
import { MARK, WEAR } from "./civilian-marks.ts";
import type { CityState } from "./civilian-state.ts";
import { isMourning } from "./society-family.ts";
import { isFuneralToday } from "./society-funerals.ts";
import { isOutdoorPurpose } from "./society-venues.ts";

/** The bits of `CrowdPoses.marks` past `marksWord`'s own: winter clothes to go out in, and that she is in bed or at her own table without them (a tow truck's driver is called straight from there). */
export const WINTER_WEAR = 1 << 22;
export const HOUSE_CLOTHES = 1 << 23;
/** What she put on when she last set out from home (`outingWear`) and keeps on for as long as she may be in view: against the cold, in mourning, for a funeral. */
export const OUTING_WEAR = WINTER_WEAR | MARK.mourning | WEAR.funeral;
/** Every bit of the marks that says what a person has on: when one of them changes, she is dressed anew. */
export const CLOTHES_MARKS = OUTING_WEAR | HOUSE_CLOTHES | WEAR.crew;

/** `CityState.worn` of somebody: which of `OUTING_WEAR` she has on, and whether she may be in view, so that she keeps it on. */
const WORN = [WINTER_WEAR, MARK.mourning, WEAR.funeral] as const;
export const WORN_IN_VIEW = 1 << WORN.length;
export const WORN_MOST = 2 * WORN_IN_VIEW - 1;

export function wornOf(marks: number, inView: boolean): number {
  let worn = inView ? WORN_IN_VIEW : 0;
  for (let at = 0; at < WORN.length; at++) if ((marks & WORN[at]!) !== 0) worn |= 1 << at;
  return worn;
}

/** The bits of `OUTING_WEAR` that `worn` stands for. */
export function marksOfWorn(worn: number): number {
  let marks = 0;
  for (let at = 0; at < WORN.length; at++) if ((worn & (1 << at)) !== 0) marks |= WORN[at]!;
  return marks;
}

/** Whoever sets out dresses for this many game hours: the longest anybody was seen on the go without once being out of sight, where alone she changes, is 47. */
const OUTING_HOURS = 48;
/** Under more snow than this nobody sets out in summer clothes, however mild it has grown. */
const SNOWY_FROM = 0.1;
const sky = newWeather();

/** The tick `resident` last set out from home by her life log (`tick` itself while she is at home, or when it has no walk). One out for over `OUTING_HOURS` sets out anew on the way. */
function setOutTick({ ints }: CityState, resident: number, tick: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  const home = ints[base + RESIDENT_INT.home]!;
  if (ints[base + RESIDENT_INT.place] === home && ints[base + RESIDENT_INT.arriveTick]! <= tick) return tick;
  const head = ints[base + RESIDENT_INT.historyHead]!;
  let setOut = tick;
  let newest = -1;
  let wasOut = false;
  for (let back = 1; back <= Math.min(head, LOG_LINES); back++) {
    const line = base + RESIDENT_INT.history + ((head - back) % LOG_LINES) * HISTORY_FIELDS;
    const code = ints[line + HISTORY_FIELD.code]!;
    if (code === EVENT_CODE.backFromHospital && wasOut) return setOut;
    if (code < VISIT_BASE) continue;
    const purpose = code - VISIT_BASE;
    const walked = ints[line + HISTORY_FIELD.tick]!;
    // Whoever moved house since rested at the old one: no place of an outing. A dog's walk is logged as one to her home.
    const isOut = purpose !== NEED.rest && (newest < 0 || ints[line + HISTORY_FIELD.subject] !== home || isOutdoorPurpose(purpose));
    if (newest < 0) newest = walked;
    if ((wasOut && !isOut) || newest - walked > OUTING_HOURS * TICKS_PER_GAME_HOUR) return setOut;
    wasOut ||= isOut;
    setOut = walked;
  }
  return setOut;
}

/** What the weather has whoever sets out in a game hour of a city put on, kept: everybody who set out in it asks, twice a second. */
type Asked = { seed: number; hour: number; isCold: boolean };
/** Over the hours two outings can lie apart, so no two in use share a place; a power of two. */
const HOURS_KEPT = 64;
const asked: readonly Asked[] = Array.from({ length: HOURS_KEPT }, () => ({ seed: 0, hour: -1, isCold: false }));

/** Whether somebody who sets out at `tick` dresses against the cold: it freezes some time in the hours after it, or snow lies then; or the host has picked weather that is frozen. */
export function dressesForCold(state: CityState, tick: number): boolean {
  if (fallsFrozen(WEATHER_CHOICES[state.weather] ?? "auto")) return true;
  const hour = Math.floor(gameTickOf(tick, state.startHour) / TICKS_PER_GAME_HOUR);
  const kept = asked[hour & (HOURS_KEPT - 1)]!;
  if (kept.hour !== hour || kept.seed !== state.seed) {
    kept.seed = state.seed;
    kept.hour = hour;
    kept.isCold = freezesWithin(state.seed, hour, OUTING_HOURS) || weatherAt(state.seed, hour * MINUTES_PER_GAME_HOUR, "auto", sky).snow > SNOWY_FROM;
  }
  return kept.isCold;
}

/**
 * The bits of `OUTING_WEAR` that say what `resident` has on at `tick`: what the weather, her mourning and the day's funeral asked for when she last set out, so she never changes on the way.
 * From the city's rows, seed and clock alone, so every machine has her in the same clothes; who joins hears what those in view have on (`CityState.worn`), which the rows no longer tell of all of them.
 */
export function outingWear(state: CityState, resident: number, tick: number): number {
  const setOut = setOutTick(state, resident, tick);
  return (dressesForCold(state, setOut) ? WINTER_WEAR : 0) | (isMourning(state, resident, setOut) ? MARK.mourning : 0) | (isFuneralToday(state, resident, setOut) ? WEAR.funeral : 0);
}
