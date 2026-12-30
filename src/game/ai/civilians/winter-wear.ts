import { fallsFrozen, freezesWithin, newWeather, WEATHER_CHOICES, weatherAt } from "../../world/openworld/weather.ts";
import { gameTickOf } from "./civilian-clock.ts";
import { HISTORY_FIELD, HISTORY_FIELDS, LOG_LINES, MINUTES_PER_GAME_HOUR, NEED, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { EVENT_CODE, VISIT_BASE } from "./civilian-names.ts";
import { MARK, WEAR } from "./civilian-marks.ts";
import type { CityState } from "./civilian-state.ts";
import { isOutdoorPurpose } from "./society-venues.ts";

/** The bits of `CrowdPoses.marks` past `marksWord`'s own: winter clothes to go out in, and that she is in bed or at her own table without them (a tow truck's driver is called straight from there). */
export const WINTER_WEAR = 1 << 22;
export const HOUSE_CLOTHES = 1 << 23;
/** Every bit of the marks that says what a person has on: when one of them changes, she is dressed anew. */
export const CLOTHES_MARKS = WINTER_WEAR | HOUSE_CLOTHES | MARK.mourning | WEAR.funeral | WEAR.crew;

/** Whoever sets out dresses for this many game hours: next to nobody is on the go for longer without once being out of sight, and only there does she change. */
const OUTING_HOURS = 30;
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

/**
 * Whether `resident` is dressed against the cold: it freezes some time in the hours after she last left home, or snow lay then, so she never changes on the way; or the host has picked weather that is frozen.
 * From the city's rows, seed and clock alone, so every machine has her in the same clothes.
 */
export function isDressedForCold(state: CityState, resident: number, tick: number): boolean {
  if (fallsFrozen(WEATHER_CHOICES[state.weather] ?? "auto")) return true;
  const hour = Math.floor(gameTickOf(setOutTick(state, resident, tick), state.startHour) / TICKS_PER_GAME_HOUR);
  const kept = asked[hour & (HOURS_KEPT - 1)]!;
  if (kept.hour !== hour || kept.seed !== state.seed) {
    kept.seed = state.seed;
    kept.hour = hour;
    kept.isCold = freezesWithin(state.seed, hour, OUTING_HOURS) || weatherAt(state.seed, hour * MINUTES_PER_GAME_HOUR, "auto", sky).snow > SNOWY_FROM;
  }
  return kept.isCold;
}
