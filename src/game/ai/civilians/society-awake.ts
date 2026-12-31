import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { ADULT_AGE, OLD_AGE } from "./civilian-ages.ts";
import { noteEvent } from "./civilian-body.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import { FLAG, FRIDAY, HOUR_WEIGHTS, HOURS_PER_GAME_DAY, MIX_INDEX, MIX_RESIDENT, MIX_SALT, NEED, NO_PLACE, PURPOSE, RADIO_HOUR, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, STREAM, TICKS_PER_GAME_DAY, TICKS_PER_GAME_HOUR, TICKS_PER_GAME_MINUTE } from "./civilian-constants.ts";
import { HASH_RANGE } from "./civilian-crowd-constants.ts";
import { residentDraws } from "./civilian-draws.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { tells } from "./civilian-roles.ts";
import { ageOf, type CityState } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import { isLoud, isRadioDark, radioHome, radioRole } from "./feed-signs.ts";
import { isForAdults } from "./society-venues.ts";

/**
 * Who is awake in each home: what the open world's night windows read. The society has no sleep state of its own; it has rest. A resident who came home for rest (`legPurpose` rest) dwells there to
 * relieve the need, and the society's hour table (`HOUR_WEIGHTS`) weighs rest by the hour: 1 from ten at night to five, falling to 0.1 by day. A resident at their own home on rest is asleep while the hour's weight
 * has reached their own bedtime weight, a number from 0.5 to 1 that is theirs for life: so the evening thins from eight (the weight 0.5) to ten (1), the early riser is up from five and the night owl's
 * dawn is seven. Everyone else in a home (a guest, anyone there for another purpose, a child home from school) is awake.
 */

/** The least bedtime weight any resident has (the hour table's 0.5 is eight in the evening): the greatest is 1. */
const BEDTIME_FROM = 0.5;

const BEDTIME_RANKS = 0x1000000;

/** A whole number below `BEDTIME_RANKS` that only the resident's id decides: their bedtime's place between `BEDTIME_FROM` and 1. */
function bedtimeRankOf(resident: number): number {
  const mixed = Math.imul(resident + 1, 0x9e3779b1) ^ Math.imul(resident + 7, 0x85ebca6b);
  return Math.imul(mixed, 0xc2b2ae35) >>> 8;
}

/** The partner `resident` shares a home with; `NO_PLACE` for none. */
function partnerInHouse({ ints }: CityState, resident: number): number {
  const base = resident * RESIDENT_INT_STRIDE;
  const partner = ints[base + RESIDENT_INT.partner]!;
  if (partner === NO_PLACE) return NO_PLACE;
  const other = partner * RESIDENT_INT_STRIDE;
  return ints[other + RESIDENT_INT.partner] !== resident || ints[other + RESIDENT_INT.alive] === 0 || ints[other + RESIDENT_INT.home] !== ints[base + RESIDENT_INT.home] ? NO_PLACE : partner;
}

/** Whose bedtime `resident` keeps: a couple in one home goes to bed, and gets up, by the one of the two who is up later. */
function sleeperOf(state: CityState, resident: number): number {
  const partner = partnerInHouse(state, resident);
  return partner !== NO_PLACE && bedtimeRankOf(partner) > bedtimeRankOf(resident) ? partner : resident;
}

/** The share of a couple's evenings they have to themselves at home (`society-nights-in.ts`), and the hour until which neither goes to bed on one. */
const NIGHTS_IN = 0.4;
const UP_UNTIL_HOUR = 23;

/** Whether `resident` and `partner` have the evening of `day` to themselves: one draw for the two of them, so each decides the same without asking the other. Asked every frame, so it makes nothing. */
export function isNightIn(state: CityState, resident: number, partner: number, day: number): boolean {
  let bits = Math.imul(state.seed ^ Math.imul(Math.min(resident, partner) + 1, MIX_RESIDENT), MIX_SALT) ^ Math.imul(day + 1, MIX_INDEX);
  bits = Math.imul(bits ^ (bits >>> 15), MIX_SALT);
  return ((bits ^ (bits >>> 13)) >>> 0) / HASH_RANGE < NIGHTS_IN;
}

/** Whether `resident`, whose bedtime it is, stays up for an evening in with her partner. */
function staysUp(state: CityState, resident: number, tick: number): boolean {
  const hour = hourOfDay(tick, state.startHour);
  if (hour < HOURS_PER_GAME_DAY / 2 || hour >= UP_UNTIL_HOUR) return false;
  const partner = partnerInHouse(state, resident);
  return partner !== NO_PLACE && isNightIn(state, resident, partner, dayOf(tick, state.startHour));
}

function bedtimeOf(resident: number): number {
  return BEDTIME_FROM + (1 - BEDTIME_FROM) * (bedtimeRankOf(resident) / BEDTIME_RANKS);
}

/** The society's rest weight at `tick`, into `rest[0]` (handed back it would be boxed): the hour table's value for the hour, drawn to the next hour's by the minutes past. */
export function restWeightAt(tick: number, startHour: number, rest: Float64Array): void {
  const hour = hourOfDay(tick, startHour);
  const into = (((tick + startHour * TICKS_PER_GAME_HOUR) % TICKS_PER_GAME_HOUR) + TICKS_PER_GAME_HOUR) % TICKS_PER_GAME_HOUR;
  const now = HOUR_WEIGHTS[NEED.rest][hour]!;
  const next = HOUR_WEIGHTS[NEED.rest][(hour + 1) % HOURS_PER_GAME_DAY]!;
  rest[0] = now + (next - now) * (into / TICKS_PER_GAME_HOUR);
}

/** The last bedtime rank asleep at the rest weight in `rest[0]`, a whole number: V8 does not box it. */
export function lastRankAt(rest: Float64Array): number {
  return Math.floor(((rest[0]! - BEDTIME_FROM) / (1 - BEDTIME_FROM)) * BEDTIME_RANKS);
}

/** Whether a resident resting at their own home is asleep when `lastRank` is the last rank that is. */
export function sleepsAt(lastRank: number, resident: number): boolean {
  return bedtimeRankOf(resident) <= lastRank;
}

/** The share of grown-ups under `OLD_AGE` who stay out late on a night, and on a Friday's or a Saturday's. */
const LATE_SHARE = 0.08;
const LATE_SHARE_WEEKEND = 0.3;

/** The hour of the day (with its fraction) the evening's rest weight reaches `resident`'s bedtime weight. */
function bedHourOf(resident: number): number {
  const rest = HOUR_WEIGHTS[NEED.rest];
  const weight = bedtimeOf(resident);
  let hour = HOURS_PER_GAME_DAY / 2;
  while (rest[hour + 1]! < weight) hour++;
  return hour + (weight - rest[hour]!) / (rest[hour + 1]! - rest[hour]!);
}

/** The hour of the day the morning's rest weight falls under it. */
function wakeHourOf(resident: number): number {
  const rest = HOUR_WEIGHTS[NEED.rest];
  const weight = bedtimeOf(resident);
  let hour = 0;
  while (rest[hour + 1]! >= weight) hour++;
  return hour + (rest[hour]! - weight) / (rest[hour]! - rest[hour + 1]!);
}

/** Whoever works at one of the night places goes to bed, and gets up, this many hours later than she would. */
const NIGHT_SHIFT_HOURS = 7;

function hoursLater(state: CityState, resident: number): number {
  const work = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.work]!;
  return work !== NO_PLACE && isForAdults(state.venues.venueOf[work]!) ? NIGHT_SHIFT_HOURS : 0;
}

export function tickAtHour(state: CityState, day: number, hour: number): number {
  return Math.ceil(day * TICKS_PER_GAME_DAY + (hour - state.startHour) * TICKS_PER_GAME_HOUR);
}

/** The day whose evening the night `resident` is in at `tick` begins on, else the next one's. */
function nightOf(state: CityState, resident: number, tick: number): number {
  const day = dayOf(tick, state.startHour);
  return tick < tickAtHour(state, day, wakeHourOf(sleeperOf(state, resident)) + hoursLater(state, resident)) ? day - 1 : day;
}

/** The tick `resident` goes to bed: of the night she is in at `tick`, else of the next one. */
export function bedTickOf(state: CityState, resident: number, tick: number): number {
  return tickAtHour(state, nightOf(state, resident, tick), bedHourOf(sleeperOf(state, resident)) + hoursLater(state, resident));
}

/** The tick she gets up after that night. */
export function wakeTickOf(state: CityState, resident: number, tick: number): number {
  return tickAtHour(state, nightOf(state, resident, tick) + 1, wakeHourOf(sleeperOf(state, resident)) + hoursLater(state, resident));
}

/** Grown-ups are in at home by midnight, from a bar or a party (`nightOut`) by two; a child this long before bedtime. */
const HOME_BY_HOUR = 24;
const NIGHT_OUT_ENDS_HOUR = 26;
const WIND_DOWN_TICKS = 20 * TICKS_PER_GAME_MINUTE;

/** The tick `resident` has to be in at home, of the night she is in at `tick` or comes to next. */
export function homeByTick(state: CityState, resident: number, tick: number, nightOut: boolean): number {
  const day = nightOf(state, resident, tick);
  if (ageOf(state, resident, day) < ADULT_AGE) return bedTickOf(state, resident, tick) - WIND_DOWN_TICKS;
  return tickAtHour(state, day, (nightOut ? NIGHT_OUT_ENDS_HOUR : HOME_BY_HOUR) + hoursLater(state, resident));
}

/** Whether no bedtime calls `resident` home that night: a criminal, whose work it is, and the grown-ups it is a late night for (never one with a small child along). */
export function keepsLateHours(state: CityState, resident: number, tick: number): boolean {
  const { ints } = state;
  const base = resident * RESIDENT_INT_STRIDE;
  if ((ints[base + RESIDENT_INT.flags]! & FLAG.criminal) !== 0) return true;
  const day = nightOf(state, resident, tick);
  const age = ageOf(state, resident, day);
  if (age < ADULT_AGE || age >= OLD_AGE || ints[base + RESIDENT_INT.charge] !== NO_PLACE) return false;
  const weekday = weekdayOf(state, day);
  return residentDraws(state.seed, resident, STREAM.late, day)() < (weekday === FRIDAY || weekday === FRIDAY + 1 ? LATE_SHARE_WEEKEND : LATE_SHARE);
}

/** The last bedtime rank asleep at the tick last asked for: every resident at home asks it, every frame. One for everybody, one for those who live `NIGHT_SHIFT_HOURS` later. */
const night = { tick: -1, startHour: -1, lastRank: 0 };
const lateNight = { tick: -1, startHour: -1, lastRank: 0 };
const restNow = new Float64Array(1);

function lastRankAsleep(kept: typeof night, tick: number, startHour: number): number {
  if (kept.tick !== tick || kept.startHour !== startHour) {
    kept.tick = tick;
    kept.startHour = startHour;
    restWeightAt(tick, startHour, restNow);
    kept.lastRank = lastRankAt(restNow);
  }
  return kept.lastRank;
}

/** The pirate radio is on the air for this many hours (game) from `RADIO_HOUR`. */
const ON_AIR_HOURS = 3;

/** Who does the pirate radio's show at `tick`, up at its mast or on her way there; `NO_PLACE` when there is none. */
export function hostTonight(state: CityState, tick: number): number {
  const hour = hourOfDay(tick, state.startHour);
  if (hour < RADIO_HOUR || hour >= RADIO_HOUR + ON_AIR_HOURS || isRadioDark(state, tick)) return NO_PLACE;
  const role = radioRole(state);
  for (let host = 0; host < state.capacity; host++) {
    const base = host * RESIDENT_INT_STRIDE;
    if (state.ints[base + RESIDENT_INT.legPurpose] === PURPOSE.midnightShow && state.ints[base + RESIDENT_INT.alive] === 1 && tells(state, host, role)) return host;
  }
  return NO_PLACE;
}

/** Who is on the air at the pirate radio at `tick`, up at its mast; `NO_PLACE` while it is silent. */
export function hostOnAir(state: CityState, tick: number): number {
  const host = hostTonight(state, tick);
  return host === NO_PLACE || tick < state.ints[host * RESIDENT_INT_STRIDE + RESIDENT_INT.arriveTick]! ? NO_PLACE : host;
}

/** The house the pirate radio is on the air from at `tick`; `NO_PLACE` while it is silent. */
export function houseOnAir(state: CityState, tick: number): number {
  return hostOnAir(state, tick) === NO_PLACE ? NO_PLACE : radioHome(state);
}

/** Whether `resident` is asleep at decision tick `tick`: at her own home, come to rest, past her bedtime and not up with her partner (`staysUp`). The windows' light and the bed she is drawn in both read it. */
export function isAsleep(state: CityState, resident: number, tick: number): boolean {
  const base = resident * RESIDENT_INT_STRIDE;
  const { ints } = state;
  if (ints[base + RESIDENT_INT.place] !== ints[base + RESIDENT_INT.home] || ints[base + RESIDENT_INT.legPurpose] !== NEED.rest || tick < ints[base + RESIDENT_INT.arriveTick]!) return false;
  const later = hoursLater(state, resident);
  return sleepsAt(lastRankAsleep(later === 0 ? night : lateNight, tick - later * TICKS_PER_GAME_HOUR, state.startHour), sleeperOf(state, resident)) && !staysUp(state, resident, tick);
}

/** The hour a party's music starts to cost the neighbours their sleep, and how far (m) it carries through the walls: four houses. */
const QUIET_HOUR = 23;
const MUSIC_REACH = 25;
/** A house with a party on has this many more awake: its windows are lit. */
const PARTY_AWAKE = 3;

/** At `QUIET_HOUR` everyone at home within `MUSIC_REACH` of a party is kept up by it. One look at the places a day, and at the people only for a party. */
export function keepNeighboursUp(state: CityState, tick: number): void {
  if (hourOfDay(tick, state.startHour) !== QUIET_HOUR) return;
  const { kindOf, placeX, placeZ } = state.index;
  for (let party = 0; party < state.index.placeCount; party++) {
    if (!isLoud(state, party, tick, QUIET_HOUR)) continue;
    for (let resident = 0; resident < state.capacity; resident++) {
      const base = resident * RESIDENT_INT_STRIDE;
      const home = state.ints[base + RESIDENT_INT.home]!;
      if (state.ints[base + RESIDENT_INT.alive] === 0 || state.ints[base + RESIDENT_INT.species] !== SPECIES.person || state.ints[base + RESIDENT_INT.place] !== home) continue;
      const away = hypot2(placeX[home]! - placeX[party]!, placeZ[home]! - placeZ[party]!);
      // A roof deck's own house stands under it, 0 m away: its people are the hosts.
      if (away === 0 || away > MUSIC_REACH || kindOf[home] !== PLACE_KIND.home || state.ints[base + RESIDENT_INT.arriveTick]! > tick) continue;
      if (state.ints[base + RESIDENT_INT.moodEvent] !== EVENT_CODE.keptAwake || state.ints[base + RESIDENT_INT.moodTick] !== tick) noteEvent(state, resident, EVENT_CODE.keptAwake, party, tick);
    }
  }
}

/** `out[place]` = the people awake at each home at `tick`, those in a flat at the building it is in (its windows are the building's), 0 at every other place: people (not animals) who have arrived and are not asleep, and a party's guests; capped at 255. */
export function fillAwakeAtHomes(state: CityState, tick: number, out: Uint8Array): void {
  out.fill(0);
  const ints = state.ints;
  for (let resident = 0; resident < state.capacity; resident++) {
    const base = resident * RESIDENT_INT_STRIDE;
    if (ints[base + RESIDENT_INT.alive] === 0 || ints[base + RESIDENT_INT.species] !== SPECIES.person) continue;
    const place = ints[base + RESIDENT_INT.place]!;
    if (place === NO_PLACE || tick < ints[base + RESIDENT_INT.arriveTick]! || state.index.kindOf[place] !== PLACE_KIND.home) continue;
    if (isAsleep(state, resident, tick)) continue;
    const building = state.map.places[place]!.host ?? place;
    if (out[building]! < 255) out[building]!++;
  }
  const hour = hourOfDay(tick, state.startHour);
  for (let place = 0; place < state.index.placeCount; place++) {
    const building = state.map.places[place]!.host ?? place;
    if (state.index.kindOf[place] === PLACE_KIND.home && isLoud(state, place, tick, hour)) out[building] = Math.min(255, out[building]! + PARTY_AWAKE);
  }
}
