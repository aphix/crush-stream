import { GRAVE_MAX, MOURNER_SPOTS, MOURNER_WAY, mournerWay, mournerWays } from "../../world/openworld/graveyard.ts";
import { ALONE_AGE } from "./civilian-ages.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { dayOf, hourOfDay } from "./civilian-clock.ts";
import {
  DECISION_HZ,
  FLAG,
  GRAVE_FIELD,
  GRAVE_FIELDS,
  NEVER_TICK,
  NO_PLACE,
  RESIDENT_FLOAT,
  RESIDENT_FLOAT_STRIDE,
  RESIDENT_INT,
  RESIDENT_INT_STRIDE,
  SPECIES,
  TICKS_PER_GAME_DAY,
  TICKS_PER_GAME_HOUR,
  TICKS_PER_GAME_MINUTE,
} from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { noteEvent } from "./civilian-body.ts";
import { ageOf, bornDayOf, isKeptForCast, isNamed, markDirty, residentName, type CityState } from "./civilian-state.ts";
import { longestWalkOutTicks } from "./society-aisle.ts";
import { isMourning } from "./society-family.ts";
import { bondOf, FRIEND_BOND } from "./society-friends.ts";
import { walkMetres } from "./society-cars.ts";
import { VENUE } from "./society-venues.ts";

/** Funerals are held on the hour between these, one at a time, from the day after a death on; each lasts this many game minutes. A walk across the city takes hours of the clock, and there is a service first. */
const FUNERAL_FROM_HOUR = 13;
const FUNERAL_LAST_HOUR = 17;
const FUNERAL_MINUTES = 60;
/** The family mourns this many game days; this many friends come to the funeral. */
const MOURNING_DAYS = 2;
const FRIENDS = 4;

function intAt(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Where grave `serial` (counted from the city's first) is kept in `CityState.graves`: the oldest gives its row and its stone's spot to the newest. */
export function graveRow(serial: number): number {
  return (serial % GRAVE_MAX) * GRAVE_FIELDS;
}

/** The next grave, of someone called `name` (`packName`) who lived in `home`; its serial. */
export function digGrave(state: CityState, name: number, bornDay: number, diedDay: number, funeralTick: number, home: number): number {
  const serial = state.graveCount++;
  const row = graveRow(serial);
  state.graves[row + GRAVE_FIELD.name] = name;
  state.graves[row + GRAVE_FIELD.bornDay] = bornDay;
  state.graves[row + GRAVE_FIELD.diedDay] = diedDay;
  state.graves[row + GRAVE_FIELD.funeralTick] = funeralTick;
  state.graves[row + GRAVE_FIELD.home] = home;
  state.gravesDirty = true;
  return serial;
}

/** The tick of `hour` o'clock on game day `day`. */
function tickOfHour(state: CityState, day: number, hour: number): number {
  return day * TICKS_PER_GAME_DAY + (hour - state.startHour) * TICKS_PER_GAME_HOUR;
}

/** The tick of the next free funeral for a death at `tick`: from the next day on, an hour after the last one planned, between the first and the last hour. */
function nextFuneral(state: CityState, tick: number): number {
  const morningOf = (day: number): number => tickOfHour(state, day, FUNERAL_FROM_HOUR);
  const last = state.graveCount === 0 ? -1 : state.graves[graveRow(state.graveCount - 1) + GRAVE_FIELD.funeralTick]!;
  const first = morningOf(dayOf(tick, state.startHour) + 1);
  if (last + TICKS_PER_GAME_HOUR <= first) return first;
  return hourOfDay(last, state.startHour) >= FUNERAL_LAST_HOUR ? morningOf(dayOf(last, state.startHour) + 1) : last + TICKS_PER_GAME_HOUR;
}

/** The tick the funeral `resident` is to go to begins, or `NEVER_TICK` when there is none to come or it is over. */
function funeralOf(state: CityState, resident: number, tick: number): number {
  const serial = intAt(state, resident, RESIDENT_INT.funeral);
  if (serial === NO_PLACE || serial < state.graveCount - GRAVE_MAX) return NEVER_TICK;
  const begins = state.graves[graveRow(serial) + GRAVE_FIELD.funeralTick]!;
  return tick < funeralEnd(begins) ? begins : NEVER_TICK;
}

export function funeralEnd(begins: number): number {
  return begins + FUNERAL_MINUTES * TICKS_PER_GAME_MINUTE;
}

/** Whether a stone stands on spot `grave` (0 to `GRAVE_MAX` - 1) at `tick`: a grave is there and its funeral is over. */
export function stoneStands(state: CityState, grave: number, tick: number): boolean {
  if (grave >= state.graveCount) return false;
  const begins = state.graves[grave * GRAVE_FIELDS + GRAVE_FIELD.funeralTick]!;
  return begins < 0 || tick >= funeralEnd(begins);
}

/** Decision ticks a mourner takes from the graveyard's gate to her spot at the grave, at her own pace. */
function graveWalkTicks(state: CityState, resident: number, graveyard: number): number {
  const ways = mournerWays(state.map.places[graveyard]!);
  const way = mournerWay(intAt(state, resident, RESIDENT_INT.funeral), intAt(state, resident, RESIDENT_INT.funeralSpot));
  return Math.ceil(((ways[way + MOURNER_WAY.pathMetres]! + ways[way + MOURNER_WAY.rowMetres]!) / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ);
}

/** Mourners are at the grave this long before the funeral begins, and nobody sets out who would miss more than half of it. */
export const FUNERAL_LEAD_TICKS = 5 * TICKS_PER_GAME_MINUTE;
const LATEST_ARRIVAL_TICKS = (FUNERAL_MINUTES / 2) * TICKS_PER_GAME_MINUTE;
/** They sit in church this long before they walk out to the grave; whoever would have less than the least of it goes straight to the grave. */
const SERVICE_TICKS = 30 * TICKS_PER_GAME_MINUTE;
const SERVICE_LEAST_TICKS = 5 * TICKS_PER_GAME_MINUTE;
/** A walk to church is reckoned this many times as long as its metres take: the lights on the way hold people up for a fifth to three fifths of it (measured over 21 walks). */
export const LIGHTS_ON_THE_WAY = 1.45;
/** Nobody sets out for a service before this hour. */
const SERVICE_UP_HOUR = 5;

/** The tick `resident` has to leave `from` at for the funeral she is asked to: for its service in church if she can get to it, else for the grave; `NEVER_TICK` when there is none she can still get to from `tick` on. */
export function funeralLeaveTick(state: CityState, resident: number, from: number, tick: number): number {
  const toService = serviceLeaveTick(state, resident, from, tick);
  return toService === NEVER_TICK ? graveLeaveTick(state, resident, from, tick) : toService;
}

/** The church funerals begin in, or none: a city without one, or one that is wrecked, holds them at the grave alone. */
export function funeralChurch(state: CityState, tick: number): number {
  const church = state.venues.byVenue[VENUE.church]![0];
  return church === undefined || state.closedUntilTick[church]! > tick ? NO_PLACE : church;
}

/** The tick `resident` has to leave `from` at to sit through the service of the funeral she is asked to, or `NEVER_TICK`: she is in church or at the grave already, or would come too late. */
export function serviceLeaveTick(state: CityState, resident: number, from: number, tick: number): number {
  const church = funeralChurch(state, tick);
  if (church === NO_PLACE || from === church || from === state.index.placeByName.get(PLACE_NAMES.graveyard)) return NEVER_TICK;
  const over = graveLeaveTick(state, resident, church, tick);
  const metres = over === NEVER_TICK ? -1 : walkMetres(state, from, church);
  if (metres < 0) return NEVER_TICK;
  const walk = Math.ceil(((LIGHTS_ON_THE_WAY * metres) / state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!) * DECISION_HZ) + longestWalkOutTicks(state, resident, from);
  const leaves = Math.max(over - SERVICE_TICKS - walk, tickOfHour(state, dayOf(over, state.startHour), SERVICE_UP_HOUR));
  return Math.max(tick, leaves) + walk > over - SERVICE_LEAST_TICKS ? NEVER_TICK : leaves;
}

/** The tick `resident` has to leave `from` at to be at the grave for the funeral she is asked to, or `NEVER_TICK` when there is none she can still get to from `tick` on. */
export function graveLeaveTick(state: CityState, resident: number, from: number, tick: number): number {
  const begins = funeralOf(state, resident, tick);
  const graveyard = state.index.placeByName.get(PLACE_NAMES.graveyard);
  if (begins === NEVER_TICK || graveyard === undefined || from === graveyard) return NEVER_TICK;
  const metres = walkMetres(state, from, graveyard);
  if (metres < 0) return NEVER_TICK;
  const pace = state.floats[resident * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!;
  const walk = Math.ceil((metres / pace) * DECISION_HZ) + longestWalkOutTicks(state, resident, from) + graveWalkTicks(state, resident, graveyard);
  return tick + walk > begins + LATEST_ARRIVAL_TICKS ? NEVER_TICK : begins - walk - FUNERAL_LEAD_TICKS;
}

/** Whether `resident` has a funeral to go to today: she does not go to work or school first, nor bring a child there. */
export function isFuneralDay(state: CityState, resident: number, tick: number): boolean {
  const begins = funeralOf(state, resident, tick);
  return begins !== NEVER_TICK && dayOf(begins, state.startHour) === dayOf(tick, state.startHour);
}

/** Whether the funeral `resident` is asked to is held today, whatever the hour: she is dressed for it from morning till night. */
export function isFuneralToday(state: CityState, resident: number, tick: number): boolean {
  const serial = intAt(state, resident, RESIDENT_INT.funeral);
  if (serial === NO_PLACE || serial < state.graveCount - GRAVE_MAX) return false;
  return dayOf(state.graves[graveRow(serial) + GRAVE_FIELD.funeralTick]!, state.startHour) === dayOf(tick, state.startHour);
}

/** The tick `resident` is back at the gate of `graveyard` from the funeral she is asked to at `tick`. */
export function funeralOverTick(state: CityState, resident: number, graveyard: number, tick: number): number {
  return funeralEnd(funeralOf(state, resident, tick)) + graveWalkTicks(state, resident, graveyard);
}

function isFamilyOf(state: CityState, other: number, dead: number): boolean {
  return intAt(state, other, RESIDENT_INT.partner) === dead || intAt(state, other, RESIDENT_INT.parent) === dead || intAt(state, dead, RESIDENT_INT.parent) === other || intAt(state, other, RESIDENT_INT.home) === intAt(state, dead, RESIDENT_INT.home);
}

/** Someone who works where the dead one did, or likes the same place to go. */
function hadToDoWith(state: CityState, other: number, dead: number): boolean {
  const work = intAt(state, dead, RESIDENT_INT.work);
  return (work !== NO_PLACE && intAt(state, other, RESIDENT_INT.work) === work) || intAt(state, other, RESIDENT_INT.favouriteHangout) === intAt(state, dead, RESIDENT_INT.favouriteHangout);
}

/** `other` is to stand at grave `serial` at spot `spot`; false when they are `promised` to a funeral still to come, or are a named resident (who keep to their stories) or a small child. */
function invite(state: CityState, other: number, serial: number, spot: number, day: number, promised: boolean): boolean {
  if (promised || spot >= MOURNER_SPOTS || (intAt(state, other, RESIDENT_INT.flags) & FLAG.cast) !== 0 || ageOf(state, other, day) < ALONE_AGE) return false;
  state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.funeral] = serial;
  state.ints[other * RESIDENT_INT_STRIDE + RESIDENT_INT.funeralSpot] = spot;
  markDirty(state, other);
  return true;
}

/** Resident `dead` has died at `tick` (their row still theirs): a grave and a funeral, the family in mourning, and family and friends asked to come. */
export function holdFuneral(state: CityState, dead: number, tick: number): void {
  const day = dayOf(tick, state.startHour);
  const name = residentName(state, dead);
  const serial = digGrave(state, name, bornDayOf(state, dead), day, nextFuneral(state, tick), intAt(state, dead, RESIDENT_INT.home));
  let spots = 0;
  for (let other = 0; other < state.capacity; other++) {
    if (other === dead || intAt(state, other, RESIDENT_INT.alive) === 0 || intAt(state, other, RESIDENT_INT.species) !== SPECIES.person || !isFamilyOf(state, other, dead)) continue;
    const row = other * RESIDENT_INT_STRIDE;
    if (state.ints[row + RESIDENT_INT.partner] === dead) state.ints[row + RESIDENT_INT.partner] = NO_PLACE;
    if (state.ints[row + RESIDENT_INT.parent] === dead) state.ints[row + RESIDENT_INT.parent] = NO_PLACE;
    // One of the family's own dead goes before a friend's.
    const promised = isMourning(state, other, tick) && funeralOf(state, other, tick) !== NEVER_TICK;
    state.ints[row + RESIDENT_INT.mournUntil] = tick + MOURNING_DAYS * TICKS_PER_GAME_DAY;
    noteEvent(state, other, EVENT_CODE.lostSomeone, name, tick);
    if (invite(state, other, serial, spots, day, promised)) spots++;
  }
  const family = spots;
  // Friends first, then those who knew the dead one from work or the usual haunt.
  for (const friends of [true, false]) {
    for (let other = 0; other < state.capacity && spots < family + FRIENDS; other++) {
      if (isNamed(state, other)) continue;
      if (other === dead || intAt(state, other, RESIDENT_INT.alive) === 0 || !(friends ? bondOf(state, other, dead) >= FRIEND_BOND : hadToDoWith(state, other, dead))) continue;
      if (invite(state, other, serial, spots, day, funeralOf(state, other, tick) !== NEVER_TICK)) spots++;
    }
  }
}

/** The home of someone buried, empty since, for somebody new to move into: the longest empty of them, or none. */
export function vacatedHome(state: CityState, tick: number): number {
  for (let serial = Math.max(0, state.graveCount - GRAVE_MAX); serial < state.graveCount; serial++) {
    const home = state.graves[graveRow(serial) + GRAVE_FIELD.home]!;
    if (home !== NO_PLACE && state.graves[graveRow(serial) + GRAVE_FIELD.funeralTick]! < tick && state.occupants[home] === 0 && state.index.homeRoom[home]! > 0 && !isKeptForCast(state, home)) return home;
  }
  return NO_PLACE;
}
